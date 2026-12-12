import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { BagPool, type DemoBag } from "./bags.js";
import { DEMO_DATA, MAIN, MaybeSentError, PhoneError, type PhoneCover, SCREEN_MAX, txLink } from "./menu.js";
import { ClaimError } from "../claims.js";
import { DEMO_FARM } from "../location.js";
import { geohashEncode } from "../weather.js";
import { type CommitteeAnswer, committeeClaims, createPhone, type PhoneChain, type PhoneDeps, RAIN_DEMO_WINDOW_MS } from "./service.js";
import { PHONE_ACCOUNT_BASE, PhoneWallets } from "./wallets.js";

const NOW = 1_800_000_000_000;
const TX = "cd".repeat(32);
const PAY_TX = "ef".repeat(32);
const FARMER = "0a".repeat(28);
const VOTES = [
  { member: 1, signature: "11".repeat(64) },
  { member: 2, signature: "22".repeat(64) },
];
const OPTS = { waitMs: 5_000, origin: "ip1" };

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

async function setup(
  over: {
    chain?: Partial<PhoneChain>;
    answer?: Partial<CommitteeAnswer>;
    fund?: () => Promise<string>;
    canFund?: () => Promise<boolean>;
    telegramChats?: PhoneDeps["telegramChats"];
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "phone-"));
  dirs.push(dir);
  const log = vi.fn();
  const wallets = new PhoneWallets({ path: join(dir, "w.json"), fund: vi.fn(over.fund ?? (async () => "fa".repeat(32))), log });
  const bags = new BagPool({
    path: join(dir, "b.json"),
    register: async () => ({ batchName: "5f3a".repeat(8), sellBy: NOW + 86_400_000 }),
    now: () => NOW,
    log,
  });
  await bags.topUp();
  const covers: PhoneCover[] = [];
  const chain: PhoneChain = {
    activate: vi.fn(async (_account: number, bag: DemoBag) => {
      covers.push({ batchName: bag.batchName, index: bag.index, opensAt: NOW - 1, closesAt: NOW + 3_600_000, upfront: 20_000_000n });
      return TX;
    }),
    covers: vi.fn(async () => covers),
    pay: vi.fn(async () => PAY_TX),
    keyHash: vi.fn(async () => FARMER),
    ...over.chain,
  };
  const submitClaim = vi.fn(async () => ({
    decision: "approved" as const,
    votes: VOTES,
    quorum: 2,
    evidence: "ee".repeat(32),
    validUntil: NOW + 1_800_000,
    approvals: 2,
    rejects: 0,
    demo: false,
    ...over.answer,
  }));
  const canFund = vi.fn(over.canFund ?? (async () => true));
  const deps: PhoneDeps = { wallets, bags, chain, submitClaim, canFund, telegramChats: over.telegramChats, now: () => NOW, log };
  const phone = createPhone(deps);
  // The first dial makes the wallet and funds it.
  expect(await phone.answer("u1", "", OPTS)).toBe(MAIN);
  if (!over.fund) await vi.waitFor(() => expect(wallets.get("u1")?.fundTx).toBeDefined());
  return { phone, deps, chain, submitClaim, wallets, bags, log, canFund };
}

describe("committeeClaims", () => {
  const claim = { batchName: "5f".repeat(16), index: 1, farmer: FARMER };

  it("maps the verifier's claim answer, with no photo unless one was sent", async () => {
    const judge = vi.fn(async () => ({
      decision: "approved" as const,
      votes: VOTES,
      committee: { quorum: 2, members: [{ vote: "abstain" }, { vote: "approve" }, { vote: "approve" }] },
      evidence: "ee".repeat(32),
      validUntil: NOW,
      field: { source: "pin" },
    }));
    const submit = committeeClaims(judge);
    expect(await submit(claim)).toEqual({
      decision: "approved",
      votes: VOTES,
      quorum: 2,
      evidence: "ee".repeat(32),
      validUntil: NOW,
      approvals: 2,
      rejects: 0,
      demo: false,
    });
    expect(judge).toHaveBeenCalledWith(claim, null);
    const photo = { bytes: new Uint8Array([1]), mime: "image/jpeg" };
    await submit({ ...claim, photo });
    expect(judge).toHaveBeenLastCalledWith(claim, photo);
  });

  it("counts a reject, and says when the demo farm's stored season answered", async () => {
    const judge = async () => ({
      decision: "manual_review" as const,
      votes: [],
      committee: { quorum: 2, members: [{ vote: "approve" }, { vote: "reject" }, { vote: "approve" }] },
      evidence: "ee".repeat(32),
      field: { source: "demo" },
    });
    expect(await committeeClaims(judge)(claim)).toMatchObject({ decision: "manual_review", votes: [], approvals: 2, rejects: 1, demo: true });
  });

  it("shows the verifier's refusals to the farmer", async () => {
    const submit = committeeClaims(async () => Promise.reject(new ClaimError("No active cover for this bag and farmer", 404)));
    await expect(submit(claim)).rejects.toThrow(PhoneError);
    await expect(submit(claim)).rejects.toThrow("No active cover for this bag and farmer.");
    const broken = committeeClaims(async () => Promise.reject(new Error("chain down")));
    await expect(broken(claim)).rejects.not.toThrow(PhoneError);
  });
});

describe("createPhone", () => {
  it("activates a demo bag from the phone wallet, with the field pin when set", async () => {
    const { phone, chain, bags } = await setup();
    expect(await phone.answer("u1", "4*2*-1.28333,36.81667", OPTS)).toMatch(/^END Field set/);
    const shown = bags.show()!;
    const reply = await phone.answer("u1", `1*${shown.code}`, OPTS);
    expect(reply).toBe(`END Covered: bag ${shown.bag}. Seeds don't sprout? Choose 3. Tx ${txLink(TX)}`);
    expect(chain.activate).toHaveBeenCalledWith(
      PHONE_ACCOUNT_BASE,
      expect.objectContaining({ code: shown.code, index: shown.bag - 1, bagCode: expect.stringMatching(/^[0-9a-f]{32}$/) }),
      { lat: -1.28333, lon: 36.81667 },
    );
    expect(await phone.answer("u1", `1*${shown.code}`, OPTS)).toMatch(/already used/);
  });

  it("activates without a pin when none is set", async () => {
    const { phone, chain, bags } = await setup();
    await phone.answer("u1", `1*${bags.show()!.code}`, OPTS);
    expect(chain.activate).toHaveBeenCalledWith(PHONE_ACCOUNT_BASE, expect.anything(), undefined);
  });

  it("asks to wait while the phone wallet is not funded, and keeps the code", async () => {
    const { phone, bags, chain } = await setup({ fund: () => new Promise(() => undefined) });
    const code = bags.show()!.code;
    expect(await phone.answer("u1", `1*${code}`, OPTS)).toMatch(/being set up/);
    expect(chain.activate).not.toHaveBeenCalled();
    expect(bags.take(code).code).toBe(code);
  });

  it("gives the code back when the activation fails", async () => {
    const { phone, bags } = await setup({ chain: { activate: async () => Promise.reject(new PhoneError("Your phone wallet is being set up. Try again in a minute.")) } });
    const code = bags.show()!.code;
    expect(await phone.answer("u1", `1*${code}`, OPTS)).toMatch(/being set up/);
    expect(bags.take(code).code).toBe(code);
  });

  it("sends a no-photo claim to the committee and pays with its votes", async () => {
    const { phone, bags, chain, submitClaim } = await setup();
    const shown = bags.show()!;
    await phone.answer("u1", `1*${shown.code}`, OPTS);
    const reply = await phone.answer("u1", "3*1", OPTS);
    expect(submitClaim).toHaveBeenCalledWith({ batchName: "5f3a".repeat(8), index: shown.bag - 1, farmer: FARMER, photo: undefined });
    expect(chain.pay).toHaveBeenCalledWith(PHONE_ACCOUNT_BASE, {
      batchName: "5f3a".repeat(8),
      index: shown.bag - 1,
      evidence: "ee".repeat(32),
      validUntil: NOW + 1_800_000,
      votes: VOTES,
    });
    expect(reply).toBe(`END Paid 20 tUSD. Cash-out to mobile money: simulated in this demo. Tx ${txLink(PAY_TX)}`);
  });

  it("says the demo farm's stored season answered when the field has no real pin", async () => {
    const { phone, bags } = await setup({ answer: { demo: true } });
    await phone.answer("u1", `1*${bags.show()!.code}`, OPTS);
    // No field set: the claim is judged on the demo farm.
    expect(await phone.answer("u1", "3", OPTS)).toContain(DEMO_DATA);
    expect(await phone.answer("u1", "3*1", OPTS)).toMatch(new RegExp(`^END Paid 20 tUSD\\. ${DEMO_DATA}`));
    expect(await phone.answer("u1", "4*1", OPTS)).toMatch(/^END Field set: demo farm/);
    expect(await phone.answer("u1", "3", OPTS)).toContain(DEMO_DATA);
    // A real pin: the satellites check that field.
    await phone.answer("u1", "4*2*-1.28333,36.81667", OPTS);
    const pick = await phone.answer("u1", "3", OPTS);
    expect(pick).not.toContain(DEMO_DATA);
    expect(pick).toContain("satellites check your field");
  });

  it("sends an attached photo with the next claim only", async () => {
    const { phone, bags, submitClaim } = await setup();
    await phone.answer("u1", `1*${bags.show()!.code}`, OPTS);
    const photo = { bytes: new Uint8Array([1, 2, 3]), mime: "image/jpeg" };
    phone.attachPhoto("u1", photo);
    await phone.answer("u1", "3*1", OPTS);
    expect(submitClaim).toHaveBeenLastCalledWith(expect.objectContaining({ photo }));
    await phone.answer("u1", "3*1", OPTS);
    expect(submitClaim).toHaveBeenLastCalledWith(expect.objectContaining({ photo: undefined }));
  });

  it("does not pay a claim the committee did not approve", async () => {
    const { phone, bags, chain } = await setup({ answer: { decision: "manual_review", votes: [], approvals: 1, validUntil: undefined } });
    await phone.answer("u1", `1*${bags.show()!.code}`, OPTS);
    expect(await phone.answer("u1", "3*1", OPTS)).toMatch(/^END Not paid yet: 1 of 2 checks agree/);
    expect(chain.pay).not.toHaveBeenCalled();
  });

  it("does not pay a vetoed claim, and says a check disagreed", async () => {
    const { phone, bags, chain } = await setup({ answer: { decision: "manual_review", votes: [], approvals: 2, rejects: 1, validUntil: undefined } });
    await phone.answer("u1", `1*${bags.show()!.code}`, OPTS);
    expect(await phone.answer("u1", "3*1", OPTS)).toMatch(/^END Not paid yet: 1 check disagrees/);
    expect(chain.pay).not.toHaveBeenCalled();
  });

  it("refuses new phones while the tap is low on kits, and keeps serving known phones", async () => {
    let ready = true;
    const { phone, wallets } = await setup({ canFund: async () => ready });
    ready = false;
    expect(await phone.answer("u2", "", OPTS)).toBe("END Phone demo is busy, try again later.");
    expect(wallets.has("u2")).toBe(false);
    expect(await phone.answer("u1", "", OPTS)).toBe(MAIN);
    ready = true;
    expect(await phone.answer("u2", "", OPTS)).toBe(MAIN);
  });

  it("limits new phones per network, per channel, and requests per phone", async () => {
    const { phone } = await setup();
    // u1 was the first new phone from ip1.
    for (let i = 2; i <= 10; i++) expect(await phone.answer(`u${i}`, "", OPTS)).toBe(MAIN);
    expect(await phone.answer("u11", "", OPTS)).toMatch(/^END Too many new phones/);
    expect(await phone.answer("u11", "", { ...OPTS, origin: "ip2" })).toBe(MAIN);
    for (let i = 0; i < 20; i++) expect(await phone.answer(`t${i}`, "", { ...OPTS, origin: "telegram" })).toBe(MAIN);
    expect(await phone.answer("t20", "", { ...OPTS, origin: "telegram" })).toMatch(/^END Too many new phones/);
    for (let i = 0; i < 40; i++) await phone.answer("u1", "5", OPTS);
    expect(await phone.answer("u1", "5", OPTS)).toMatch(/^END Too many requests from this phone/);
  });

  it("limits claims per phone", async () => {
    const { phone, bags, submitClaim } = await setup();
    await phone.answer("u1", `1*${bags.show()!.code}`, OPTS);
    for (let i = 0; i < 5; i++) await phone.answer("u1", "3*1", OPTS);
    expect(await phone.answer("u1", "3*1", OPTS)).toMatch(/^END Too many reports from this phone/);
    expect(submitClaim).toHaveBeenCalledTimes(5);
  });

  it("keeps the code when the activation may have reached the chain", async () => {
    const { phone, bags } = await setup({ chain: { activate: async () => Promise.reject(new MaybeSentError(new Error("504"))) } });
    const code = bags.show()!.code;
    expect(await phone.answer("u1", `1*${code}`, OPTS)).toMatch(/^END Sent, but not confirmed yet/);
    expect(() => bags.take(code)).toThrow(/already used/);
  });

  describe("rain cover", () => {
    const RAIN_TX = "9a".repeat(32);
    const PIN = { lat: -1.28333, lon: 36.81667 };
    const terms = (at: { lat: number; lon: number }, windowMs: number) => ({
      area: geohashEncode(at),
      windowStart: NOW,
      windowEnd: NOW + windowMs,
      threshold: 200,
      payout: 5_000_000n,
    });

    it("is issued with each activation on the demo farm, for a 2-minute window", async () => {
      const rainCover = vi.fn(async () => RAIN_TX);
      const { phone, bags } = await setup({ chain: { rainCover } });
      await phone.answer("u1", "4*1", OPTS);
      const shown = bags.show()!;
      const reply = await phone.answer("u1", `1*${shown.code}`, OPTS);
      expect(rainCover).toHaveBeenCalledWith(PHONE_ACCOUNT_BASE, terms(DEMO_FARM, 120_000));
      expect(RAIN_DEMO_WINDOW_MS).toBe(120_000);
      expect(reply).toBe(`END Covered: bag ${shown.bag} + rain cover 5 tUSD. Seeds don't sprout? Choose 3. Tx ${txLink(TX)}`);
      expect(reply.length).toBeLessThanOrEqual(SCREEN_MAX);
    });

    it("comes with a demo bag: the demo farm fills in a missing field, never a set one, and opens no wallet", async () => {
      const { phone, wallets } = await setup();
      await phone.demoFieldIfNone("u1");
      expect(wallets.get("u1")?.field).toEqual({ lat: DEMO_FARM.lat, lon: DEMO_FARM.lon });
      await phone.answer("u1", `4*2*${PIN.lat},${PIN.lon}`, OPTS);
      await phone.demoFieldIfNone("u1");
      expect(wallets.get("u1")?.field).toEqual(PIN);
      await phone.demoFieldIfNone("stranger");
      expect(wallets.has("stranger")).toBe(false);
    });

    it("covers a real field pin for 14 days", async () => {
      const rainCover = vi.fn(async () => RAIN_TX);
      const { phone, bags } = await setup({ chain: { rainCover } });
      await phone.answer("u1", `4*2*${PIN.lat},${PIN.lon}`, OPTS);
      await phone.answer("u1", `1*${bags.show()!.code}`, OPTS);
      expect(rainCover).toHaveBeenCalledWith(PHONE_ACCOUNT_BASE, terms(PIN, 14 * 86_400_000));
    });

    it("is not issued without a field pin", async () => {
      const rainCover = vi.fn(async () => RAIN_TX);
      const { phone, bags } = await setup({ chain: { rainCover } });
      const shown = bags.show()!;
      expect(await phone.answer("u1", `1*${shown.code}`, OPTS)).toBe(`END Covered: bag ${shown.bag}. Seeds don't sprout? Choose 3. Tx ${txLink(TX)}`);
      expect(rainCover).not.toHaveBeenCalled();
    });

    it("never fails the activation when it cannot be issued", async () => {
      const rainCover = vi.fn(async () => Promise.reject(new Error("UTxO balance insufficient")));
      const { phone, bags, log } = await setup({ chain: { rainCover } });
      await phone.answer("u1", "4*1", OPTS);
      const shown = bags.show()!;
      expect(await phone.answer("u1", `1*${shown.code}`, OPTS)).toBe(`END Covered: bag ${shown.bag}. Seeds don't sprout? Choose 3. Tx ${txLink(TX)}`);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/no rain cover \(UTxO balance insufficient\)/));
    });
  });

  it("records the Telegram chat of a Telegram user's activation only", async () => {
    const record = vi.fn();
    const { phone, bags } = await setup({ telegramChats: { record } });
    await phone.answer("u1", `1*${bags.show()!.code}`, OPTS);
    expect(record).not.toHaveBeenCalled();
    // A failed activation records nothing either.
    expect(await phone.answer("u1", "1*99999999", { ...OPTS, telegramChat: 7 })).toMatch(/not in our list/);
    expect(record).not.toHaveBeenCalled();
    await phone.answer("u1", `1*${bags.show()!.code}`, { ...OPTS, telegramChat: 7 });
    expect(record).toHaveBeenCalledWith(FARMER, 7);
  });

  it("keeps a code the chain says is used, and says so", async () => {
    const { phone, bags } = await setup({ chain: { activate: async () => Promise.reject(new Error("This code was already used: the bag may be fake")) } });
    const code = bags.show()!.code;
    expect(await phone.answer("u1", `1*${code}`, OPTS)).toBe("END That code was already used: the bag may be fake.");
    expect(() => bags.take(code)).toThrow(/already used/);
  });
});
