import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pubKeyAddress, serializeAddressObj, type UTxO } from "@meshsdk/core";
import { afterAll, describe, expect, it, vi } from "vitest";

import { BAG_COMPANY_ACCOUNT, type DemoBag } from "./bags.js";
import { createPhoneChain, DEMO_TERMS, MAX_REFUNDS_PER_HOUR, type PhoneContract, type PhoneWeather } from "./chain.js";
import { MaybeSentError, PhoneError } from "./menu.js";

const NOW = 1_800_000_000_000;
const keyHash = (n: number) => n.toString(16).padStart(56, "0");
const addrOf = (account: number) => serializeAddressObj(pubKeyAddress(keyHash(account)), 0);
const DEPLOYER = addrOf(0);
const STABLE = "aa".repeat(28) + "7455534400";
const BAG: DemoBag = { code: "12345678", batchName: "5f".repeat(16), index: 2, bagCode: "0f".repeat(16), proof: ["01".repeat(32)], sellBy: NOW + 1, used: true };

const utxo = (amount: { unit: string; quantity: string }[]): UTxO =>
  ({ input: { txHash: "00".repeat(32), outputIndex: 0 }, output: { address: "", amount } }) as UTxO;
/** A policy UTxO at the weather script, by out ref. */
const at = (txHash: string, outputIndex: number): UTxO => ({ input: { txHash, outputIndex }, output: { address: "", amount: [] } }) as UTxO;
/** The rain cover tx: its policy is output 0, its change output 1. */
const ISSUED = "d4".repeat(32);

function built(txHash: string) {
  return { txHash, signedTx: `84${txHash}`, sign: vi.fn(async () => undefined), submit: vi.fn(async () => txHash) };
}

const dir = mkdtempSync(join(tmpdir(), "phone-chain-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let files = 0;

function setup(funds: Record<string, UTxO[]> = {}, o: { weather?: boolean; issuedPath?: string } = {}) {
  const contracts = new Map<number, PhoneContract>();
  const contractFor = vi.fn((wallet: { account: number }) => {
    const c = {
      activate: vi.fn(async () => built("a1".repeat(32))),
      pay: vi.fn(async () => built("b2".repeat(32))),
      registerBatch: vi.fn(async () => ({ built: built("c3".repeat(32)), batchName: "de".repeat(32) })),
      coversOf: vi.fn(async () => [
        { datum: { batch: "5f".repeat(16), index: 2, activatedAt: NOW + 2, claimUntil: NOW + 100 }, coverName: "x", utxo: {} },
        { datum: { batch: "6f".repeat(16), index: 0, activatedAt: NOW, claimUntil: NOW + 50 }, coverName: "y", utxo: {} },
      ]),
      findBatch: vi.fn(async (name: string) => {
        if (name.startsWith("6f")) throw new Error("Batch not found");
        return { datum: { claimFromMs: 10, upfrontPerBag: 20_000_000n } };
      }),
    } as unknown as PhoneContract;
    contracts.set(wallet.account, c);
    return c;
  });
  const provider = { fetchAddressUTxOs: vi.fn(async (address: string) => funds[address] ?? []) };
  const tap = vi.fn(async () => ({ txHash: "fa".repeat(32), cbor: "84" }));
  const wait = vi.fn(async () => undefined);
  const relay = vi.fn(async () => undefined);
  const issue = vi.fn(async () => ({
    ...built(ISSUED),
    outputs: [
      { txHash: ISSUED, outputIndex: 0, label: "policy0" },
      { txHash: ISSUED, outputIndex: 1, change: true },
    ],
  }));
  const refund = vi.fn(async () => built("e5".repeat(32)));
  const weatherFor = vi.fn((wallet: { account: number }) => ({ account: wallet.account, issue, refund }) as unknown as PhoneWeather);
  const now = vi.fn(() => NOW);
  const phoneChain = createPhoneChain({
    relay,
    provider,
    walletFor: async (account) => ({ account, getChangeAddress: async () => addrOf(account) }),
    contractFor,
    weatherFor: o.weather === false ? undefined : weatherFor,
    issuedPath: o.issuedPath ?? join(dir, `issued-${files++}.json`),
    tap,
    deployerAddress: DEPLOYER,
    stableUnit: STABLE,
    now,
    waitForTx: wait,
  });
  return { ...phoneChain, contracts, provider, tap, wait, relay, issue, refund, weatherFor, now };
}

const RAIN = { area: "s8p3b", windowStart: NOW, windowEnd: NOW + 120_000, threshold: 200, payout: 5_000_000n };
const RICH = [utxo([{ unit: "lovelace", quantity: "40000000" }, { unit: STABLE, quantity: "1000000000" }])];

describe("createPhoneChain", () => {
  it("activates from the phone wallet with the bag's full code, once it holds funds", async () => {
    const empty = setup();
    await expect(empty.chain.activate(1000, BAG)).rejects.toThrow(PhoneError);
    const { chain, contracts } = setup({ [addrOf(1000)]: [utxo([{ unit: "lovelace", quantity: "20000000" }])] });
    const field = { lat: 0.5, lon: 32.5 };
    expect(await chain.activate(1000, BAG, field)).toBe("a1".repeat(32));
    expect(contracts.get(1000)!.activate).toHaveBeenCalledWith({
      batchName: BAG.batchName,
      index: 2,
      code: BAG.bagCode,
      proof: BAG.proof,
      farmer: keyHash(1000),
      field,
    });
  });

  it("lists covers with their claim windows and upfront payout", async () => {
    const { chain } = setup();
    expect(await chain.covers(1000)).toEqual([
      { batchName: "6f".repeat(16), index: 0, opensAt: NOW, closesAt: NOW + 50, upfront: 0n },
      { batchName: "5f".repeat(16), index: 2, opensAt: NOW + 12, closesAt: NOW + 100, upfront: 20_000_000n },
    ]);
  });

  it("pays with the committee's votes to the phone wallet", async () => {
    const { chain, contracts } = setup();
    const claim = { batchName: BAG.batchName, index: 2, evidence: "ee".repeat(32), validUntil: NOW + 9, votes: [{ member: 0, signature: "11".repeat(64) }] };
    expect(await chain.pay(1000, claim)).toBe("b2".repeat(32));
    expect(contracts.get(1000)!.pay).toHaveBeenCalledWith({ ...claim, farmerAddress: addrOf(1000) });
    expect(await chain.keyHash(1000)).toBe(keyHash(1000));
  });

  it("funds a phone wallet with a tap kit whose company half goes to the demo company", async () => {
    const { fund, tap } = setup();
    expect(await fund(1000)).toBe("fa".repeat(32));
    expect(tap).toHaveBeenCalledWith({ company: addrOf(BAG_COMPANY_ACCOUNT), farmer: addrOf(1000) });
  });

  it("registers a demo batch, funding the demo company first when it is short", async () => {
    const { register, tap, wait, contracts } = setup();
    const tree = { root: "00".repeat(32), size: 8, proof: () => [] };
    expect(await register(tree)).toEqual({ batchName: "de".repeat(32), sellBy: NOW + DEMO_TERMS.sellByMs });
    expect(tap).toHaveBeenCalledWith({ company: addrOf(BAG_COMPANY_ACCOUNT), farmer: DEPLOYER });
    expect(contracts.get(BAG_COMPANY_ACCOUNT)!.registerBatch).toHaveBeenCalledWith(tree, {
      payoutPerBag: DEMO_TERMS.payoutPerBag,
      upfrontPerBag: DEMO_TERMS.payoutPerBag,
      vestMs: DEMO_TERMS.vestMs,
      sellBy: NOW + DEMO_TERMS.sellByMs,
      claimFromMs: 0,
      claimUntilMs: DEMO_TERMS.claimUntilMs,
    });
    expect(wait).toHaveBeenCalledWith("c3".repeat(32), addrOf(BAG_COMPANY_ACCOUNT));
  });

  it("relays each tx it submitted to a second node, in the background", async () => {
    const { chain, register, relay } = setup({ [addrOf(1000)]: [utxo([{ unit: "lovelace", quantity: "20000000" }])] });
    await chain.activate(1000, BAG);
    await chain.pay(1000, { batchName: BAG.batchName, index: 2, evidence: "ee".repeat(32), validUntil: NOW + 9, votes: [] });
    await register({ root: "00".repeat(32), size: 8, proof: () => [] });
    expect(relay.mock.calls.map((c) => (c as unknown as [{ txHash: string; signedTx: string }])[0])).toEqual([
      expect.objectContaining({ txHash: "a1".repeat(32), signedTx: `84${"a1".repeat(32)}` }),
      expect.objectContaining({ txHash: "b2".repeat(32) }),
      expect.objectContaining({ txHash: "c3".repeat(32) }),
    ]);
  });

  it("says a tx may be on chain when its submit fails", async () => {
    const { chain, contracts, relay } = setup({ [addrOf(1000)]: [utxo([{ unit: "lovelace", quantity: "20000000" }])] });
    await chain.covers(1000);
    const failing = { txHash: "a1".repeat(32), sign: vi.fn(async () => undefined), submit: vi.fn(async () => Promise.reject(new Error("504"))) };
    vi.mocked(contracts.get(1000)!.activate).mockResolvedValueOnce(failing as never);
    const err = await chain.activate(1000, BAG).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MaybeSentError);
    expect((err as Error).cause).toEqual(new Error("504"));
    expect(relay).not.toHaveBeenCalled();
  });

  it("waits for a company funding already sent instead of tapping again", async () => {
    const funds: Record<string, UTxO[]> = {};
    const { register, tap, wait } = setup(funds);
    wait.mockRejectedValueOnce(new Error("not confirmed in time"));
    const tree = { root: "00".repeat(32), size: 8, proof: () => [] };
    await expect(register(tree)).rejects.toThrow("not confirmed in time");
    // The kit lands after all.
    funds[addrOf(BAG_COMPANY_ACCOUNT)] = [utxo([{ unit: "lovelace", quantity: "40000000" }, { unit: STABLE, quantity: "1000000000" }])];
    await register(tree);
    expect(tap).toHaveBeenCalledTimes(1);
    expect(wait.mock.calls[1]).toEqual(["fa".repeat(32), addrOf(BAG_COMPANY_ACCOUNT)]);
  });

  it("issues rain cover from the demo company for the phone wallet's key, and relays it", async () => {
    const { chain, issue, weatherFor, tap, relay } = setup({ [addrOf(BAG_COMPANY_ACCOUNT)]: RICH });
    expect(await chain.rainCover!(1000, RAIN)).toBe("d4".repeat(32));
    expect(weatherFor).toHaveBeenCalledWith(expect.objectContaining({ account: BAG_COMPANY_ACCOUNT }));
    expect(issue).toHaveBeenCalledWith([{ ...RAIN, farmer: keyHash(1000) }]);
    expect(tap).not.toHaveBeenCalled();
    expect(relay).toHaveBeenCalledWith(expect.objectContaining({ txHash: "d4".repeat(32) }));
  });

  it("funds the demo company with a kit before rain cover when it is short", async () => {
    const { chain, tap, wait } = setup();
    await chain.rainCover!(1000, RAIN);
    expect(tap).toHaveBeenCalledWith({ company: addrOf(BAG_COMPANY_ACCOUNT), farmer: DEPLOYER });
    expect(wait).toHaveBeenCalledWith("fa".repeat(32), addrOf(BAG_COMPANY_ACCOUNT));
  });

  it("runs the demo company's txs one at a time, each after the last is on chain", async () => {
    const { chain, register, wait, contracts } = setup({ [addrOf(BAG_COMPANY_ACCOUNT)]: RICH });
    let landed!: () => void;
    wait.mockImplementationOnce(() => new Promise<undefined>((r) => (landed = () => r(undefined))));
    // The rain cover's hash comes back once submitted, without waiting for the chain.
    expect(await chain.rainCover!(1000, RAIN)).toBe("d4".repeat(32));
    const registering = register({ root: "00".repeat(32), size: 8, proof: () => [] });
    await new Promise((r) => setTimeout(r, 10));
    expect(wait).toHaveBeenCalledWith("d4".repeat(32), addrOf(BAG_COMPANY_ACCOUNT));
    expect(contracts.get(BAG_COMPANY_ACCOUNT)?.registerBatch).toBeUndefined();
    landed();
    await registering;
    expect(contracts.get(BAG_COMPANY_ACCOUNT)!.registerBatch).toHaveBeenCalled();
  });

  it("has no rain cover without the weather contract", () => {
    expect(setup({}, { weather: false }).chain.rainCover).toBeUndefined();
    expect(setup({}, { weather: false }).refundWet).toBeUndefined();
  });

  it("takes back only the rain cover it issued itself, from the company, and relays it", async () => {
    const { chain, refundWet, refund, weatherFor, relay, tap, wait } = setup({ [addrOf(BAG_COMPANY_ACCOUNT)]: RICH });
    const wet = [{ member: 0, rainfall: 300, signature: "00" }, { member: 2, rainfall: 250, signature: "00" }];
    // Anyone can put a funded policy naming the demo company at the script.
    const fake = { utxo: at("99".repeat(32), 0), company: keyHash(BAG_COMPANY_ACCOUNT) };
    expect(await refundWet!([fake], wet)).toBeUndefined();
    // Nothing went into the demo company's queue.
    expect(weatherFor).not.toHaveBeenCalled();
    expect(wait).not.toHaveBeenCalled();
    await chain.rainCover!(1000, RAIN);
    // The rain cover tx's change is not a policy.
    expect(await refundWet!([{ utxo: at(ISSUED, 1) }], wet)).toBeUndefined();
    const ours = { utxo: at(ISSUED, 0), company: keyHash(BAG_COMPANY_ACCOUNT) };
    expect(await refundWet!([fake, ours], wet)).toBe("e5".repeat(32));
    expect(weatherFor).toHaveBeenCalledWith(expect.objectContaining({ account: BAG_COMPANY_ACCOUNT }));
    expect(refund).toHaveBeenCalledTimes(1);
    expect(refund).toHaveBeenCalledWith([ours.utxo], wet);
    expect(relay).toHaveBeenCalledWith(expect.objectContaining({ txHash: "e5".repeat(32) }));
    expect(tap).not.toHaveBeenCalled();
  });

  it("keeps the rain cover it issued in a file only the server's user can read, across restarts", async () => {
    const issuedPath = join(dir, "kept.json");
    await setup({ [addrOf(BAG_COMPANY_ACCOUNT)]: RICH }, { issuedPath }).chain.rainCover!(1000, RAIN);
    expect(statSync(issuedPath).mode & 0o777).toBe(0o600);
    const { refundWet, refund } = setup({ [addrOf(BAG_COMPANY_ACCOUNT)]: RICH }, { issuedPath });
    expect(await refundWet!([{ utxo: at(ISSUED, 0) }], [])).toBe("e5".repeat(32));
    expect(refund).toHaveBeenCalledWith([at(ISSUED, 0)], []);
  });

  it("sends at most MAX_REFUNDS_PER_HOUR refunds an hour", async () => {
    const { chain, refundWet, refund, now } = setup({ [addrOf(BAG_COMPANY_ACCOUNT)]: RICH });
    await chain.rainCover!(1000, RAIN);
    const ours = [{ utxo: at(ISSUED, 0) }];
    for (let i = 0; i < MAX_REFUNDS_PER_HOUR; i++) await refundWet!(ours, []);
    await expect(refundWet!(ours, [])).rejects.toThrow(/hourly refund limit/);
    expect(refund).toHaveBeenCalledTimes(MAX_REFUNDS_PER_HOUR);
    now.mockReturnValue(NOW + 3_600_000);
    expect(await refundWet!(ours, [])).toBe("e5".repeat(32));
  });

  it("queues a refund behind the demo company's last tx", async () => {
    const { chain, refundWet, refund, wait } = setup({ [addrOf(BAG_COMPANY_ACCOUNT)]: RICH });
    let landed!: () => void;
    wait.mockImplementationOnce(() => new Promise<undefined>((r) => (landed = () => r(undefined))));
    await chain.rainCover!(1000, RAIN);
    const refunding = refundWet!([{ utxo: at(ISSUED, 0) }], []);
    await new Promise((r) => setTimeout(r, 10));
    expect(refund).not.toHaveBeenCalled();
    landed();
    expect(await refunding).toBe("e5".repeat(32));
    // The next company tx waits for the refund to land.
    await vi.waitFor(() => expect(wait).toHaveBeenLastCalledWith("e5".repeat(32), addrOf(BAG_COMPANY_ACCOUNT)));
  });

  it("gives the node's own error when a refund's submit fails", async () => {
    const { chain, refundWet, refund } = setup({ [addrOf(BAG_COMPANY_ACCOUNT)]: RICH });
    await chain.rainCover!(1000, RAIN);
    refund.mockResolvedValueOnce({ ...built("e5".repeat(32)), submit: vi.fn(async () => Promise.reject(new Error("504"))) });
    await expect(refundWet!([{ utxo: at(ISSUED, 0) }], [])).rejects.toThrow(/^504$/);
  });

  it("does not tap when the demo company has enough", async () => {
    const rich = [utxo([{ unit: "lovelace", quantity: "40000000" }, { unit: STABLE, quantity: "1000000000" }])];
    const { register, tap } = setup({ [addrOf(BAG_COMPANY_ACCOUNT)]: rich });
    await register({ root: "00".repeat(32), size: 8, proof: () => [] });
    expect(tap).not.toHaveBeenCalled();
  });
});
