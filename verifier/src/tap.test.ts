import { pubKeyAddress, serializeAddressObj, type UTxO } from "@meshsdk/core";
import { describe, expect, it, vi } from "vitest";

import {
  createTapper,
  KIT_LOVELACE,
  KIT_TARGET,
  KitPool,
  OWN_RESERVE,
  ownTap,
  queueLength,
  RESERVATION_MS,
  refillPlan,
  refOf,
  serial,
  TAP_STABLE,
  TapBusyError,
  TapLimiter,
  tapParts,
} from "./tap.js";

const HOUR = 3_600_000;
const addr = (n: number): string => serializeAddressObj(pubKeyAddress(n.toString(16).padStart(56, "0")), 0);
const STABLE = "5d935634b8d2bc83277a3b09490d103d400227e5b860e1e7766a5a3b74555344";

describe("TapLimiter", () => {
  const limiter = () => new TapLimiter({ perIpPerHour: 5, perDay: 300 });

  it("allows a new pair", () => {
    expect(limiter().check("1.2.3.4", [addr(1), addr(2)], 0)).toBeNull();
  });

  it("refuses a repeated address", () => {
    const l = limiter();
    l.record("1.2.3.4", [addr(1), addr(2)], 0);
    expect(l.check("5.6.7.8", [addr(3), addr(2)], 1)).toBe("This wallet was already funded");
    // A failed tap gives the addresses back.
    l.release([addr(1), addr(2)]);
    expect(l.check("5.6.7.8", [addr(3), addr(2)], 1)).toBeNull();
  });

  it("refuses the 6th tap from one IP in an hour", () => {
    const l = limiter();
    for (let i = 0; i < 5; i++) l.record("1.2.3.4", [addr(10 + 2 * i), addr(11 + 2 * i)], i);
    expect(l.check("1.2.3.4", [addr(100), addr(101)], 10)).toMatch(/Too many/);
    expect(l.check("9.9.9.9", [addr(100), addr(101)], 10)).toBeNull();
    expect(l.check("1.2.3.4", [addr(100), addr(101)], HOUR + 5)).toBeNull();
  });

  it("refuses after the daily cap", () => {
    const l = new TapLimiter({ perIpPerHour: 5, perDay: 3 });
    for (let i = 0; i < 3; i++) l.record(`10.0.0.${i}`, [addr(20 + 2 * i), addr(21 + 2 * i)], i);
    expect(l.check("10.0.0.9", [addr(100), addr(101)], 10)).toMatch(/today/);
    expect(l.check("10.0.0.9", [addr(100), addr(101)], 24 * HOUR + 5)).toBeNull();
  });
});

describe("tapParts", () => {
  it("tapParts sends the agreed amounts", () => {
    const company = addr(1);
    const farmer = addr(2);
    const outputs = tapParts({ company, farmer }, STABLE).map((p) => {
      const o = (p as { output: { address: string; amount: { coin: string; multiasset?: Record<string, Record<string, string>> } } }).output;
      return { address: o.address, coin: o.amount.coin, multiasset: o.amount.multiasset };
    });
    expect(outputs).toEqual([
      { address: company, coin: "15000000", multiasset: { [STABLE.slice(0, 56)]: { [STABLE.slice(56)]: "1000000000" } } },
      { address: company, coin: "5000000", multiasset: undefined },
      { address: farmer, coin: "15000000", multiasset: undefined },
      { address: farmer, coin: "5000000", multiasset: undefined },
    ]);
  });
});

describe("serial", () => {
  it("serial runs in order, one at a time", async () => {
    const log: string[] = [];
    let running = 0;
    const job = (name: string, ms: number) => async () => {
      running += 1;
      expect(running).toBe(1);
      log.push(`start ${name}`);
      await new Promise((r) => setTimeout(r, ms));
      log.push(`end ${name}`);
      running -= 1;
      return name;
    };
    const failing = serial(async () => Promise.reject(new Error("boom")));
    const results = Promise.all([serial(job("a", 20)), serial(job("b", 1)), serial(job("c", 5))]);
    expect(queueLength()).toBe(4);
    await expect(failing).rejects.toThrow("boom");
    expect(await results).toEqual(["a", "b", "c"]);
    expect(log).toEqual(["start a", "end a", "start b", "end b", "start c", "end c"]);
    expect(queueLength()).toBe(0);
  });
});

const DEPLOYER = addr(99);
const utxo = (n: number, lovelace: bigint, stable = 0n, extra: Partial<UTxO["output"]> = {}): UTxO => ({
  input: { txHash: n.toString(16).padStart(64, "0"), outputIndex: 0 },
  output: {
    address: DEPLOYER,
    amount: [
      { unit: "lovelace", quantity: String(lovelace) },
      ...(stable > 0n ? [{ unit: STABLE, quantity: String(stable) }] : []),
    ],
    ...extra,
  },
});
const kit = (n: number) => utxo(n, KIT_LOVELACE, TAP_STABLE);

describe("KitPool", () => {
  it("reserves each kit once and frees it on release or after the reservation", () => {
    const pool = new KitPool(STABLE);
    const utxos = [kit(1), kit(2), utxo(3, 100_000_000n)];
    const a = pool.reserve(utxos, 0);
    const b = pool.reserve(utxos, 0);
    expect(a && b && refOf(a) !== refOf(b)).toBe(true);
    expect(pool.reserve(utxos, 0)).toBeNull(); // the plain UTxO is never a kit
    pool.release(refOf(a!));
    expect(pool.reserve(utxos, 1)).toEqual(a);
    expect(pool.free(utxos, RESERVATION_MS - 1)).toHaveLength(0);
    expect(pool.free(utxos, RESERVATION_MS + 1)).toHaveLength(2);
  });
});

describe("refillPlan", () => {
  it("spends only plain non-kit UTxOs and makes what the funds allow", () => {
    const script = utxo(10, 50_000_000n, 0n, { scriptRef: "82025901" });
    const datum = utxo(11, 50_000_000n, 0n, { plutusData: "d87980" });
    const token = { ...utxo(12, 50_000_000n), output: { ...utxo(12, 50_000_000n).output, amount: [{ unit: "lovelace", quantity: "50000000" }, { unit: "ab".repeat(28), quantity: "1" }] } };
    const funds = utxo(13, 10n * KIT_LOVELACE, 5n * TAP_STABLE);
    const plan = refillPlan([kit(1), script, datum, token, funds], STABLE, 1);
    expect(plan.spend).toEqual([funds]);
    expect(plan.count).toBe(5); // tUSD for 5 kits; ADA for 9
    const rich = refillPlan([utxo(14, 1000n * KIT_LOVELACE, 1000n * TAP_STABLE)], STABLE, 25);
    expect(rich.count).toBe(KIT_TARGET - 25);
    expect(refillPlan([kit(1)], STABLE, 0).count).toBe(0);
  });
});

describe("createTapper", () => {
  function fakes(utxos: UTxO[], fail = false) {
    const built = (n: number) => ({
      txHash: n.toString(16).padStart(64, "0"),
      signedTx: "84a4",
      sign: vi.fn(async () => undefined),
      submit: vi.fn(async () => undefined),
    });
    let n = 0;
    const build = vi.fn(async (_parts: unknown, opts: { payer: { utxos: UTxO[] } }) => {
      if (fail) throw new Error("build failed");
      return { ...built((n += 1)), opts };
    });
    const provider = {
      fetchAddressUTxOs: vi.fn(async () => utxos),
      fetchUTxOs: vi.fn(async () => []),
      submitTx: vi.fn(async () => ""),
    };
    return { build, provider };
  }

  it("two taps at once spend two different kits and return the signed CBOR", async () => {
    const kits = Array.from({ length: KIT_TARGET }, (_, i) => kit(i + 1));
    const { build, provider } = fakes(kits);
    const pool = new KitPool(STABLE);
    const tapper = createTapper({ builder: { build } as never, signer: {} as never, provider: provider as never, address: DEPLOYER, pool, now: () => 0 });
    const to = { company: addr(1), farmer: addr(2) };
    const [a, b] = await Promise.all([tapper.tap(to), tapper.tap(to)]);
    expect(a).toEqual({ txHash: expect.stringMatching(/^[0-9a-f]{64}$/), cbor: "84a4" });
    expect(b.txHash).not.toBe(a.txHash);
    const spent = build.mock.calls.map((c) => c[1].payer.utxos.map(refOf));
    expect(spent[0]).toHaveLength(1);
    expect(spent[0][0]).not.toBe(spent[1][0]);
  });

  it("gives the kit back when the build fails, and is busy with no kit", async () => {
    const pool = new KitPool(STABLE);
    const { build, provider } = fakes([kit(1)], true);
    const tapper = createTapper({ builder: { build } as never, signer: {} as never, provider: provider as never, address: DEPLOYER, pool, now: () => 0 });
    const to = { company: addr(1), farmer: addr(2) };
    await expect(tapper.tap(to)).rejects.toThrow("build failed");
    expect(pool.free([kit(1)], 0)).toHaveLength(1);

    const empty = createTapper({ builder: { build } as never, signer: {} as never, provider: fakes([]).provider as never, address: DEPLOYER, pool, now: () => 0 });
    await expect(empty.tap(to)).rejects.toBeInstanceOf(TapBusyError);
  });

  it("refill splits the free funds into kits and never spends a kit", async () => {
    const funds = utxo(50, 100n * KIT_LOVELACE, 100n * TAP_STABLE);
    const { build, provider } = fakes([kit(1), funds]);
    provider.fetchUTxOs.mockResolvedValue([{}] as never);
    // The refill's hash (…01) shows up at once: kit(1) was made by tx …01 too.
    const tapper = createTapper({ builder: { build } as never, signer: {} as never, provider: provider as never, address: DEPLOYER, pool: new KitPool(STABLE), now: () => 0 });
    expect(await tapper.refill()).toMatch(/^[0-9a-f]{64}$/);
    const [parts, opts] = build.mock.calls[0] as unknown as [unknown[], { payer: { utxos: UTxO[] } }];
    expect(parts).toHaveLength(KIT_TARGET - 1);
    expect(opts.payer.utxos.map(refOf)).not.toContain(refOf(kit(1)));
  });
  it("relays each tap and refill tx it submitted to a second node", async () => {
    const funds = utxo(50, 100n * KIT_LOVELACE, 100n * TAP_STABLE);
    const { build, provider } = fakes([kit(1), funds]);
    provider.fetchUTxOs.mockResolvedValue([{}] as never);
    const relay = vi.fn(async () => undefined);
    const tapper = createTapper({ builder: { build } as never, signer: {} as never, provider: provider as never, address: DEPLOYER, pool: new KitPool(STABLE), now: () => 0, relay });
    const refill = await tapper.refill();
    const { txHash } = await tapper.tap({ company: addr(1), farmer: addr(2) });
    expect(relay.mock.calls.map((c) => (c as unknown as [{ txHash: string; signedTx: string }])[0])).toEqual([
      expect.objectContaining({ txHash: refill, signedTx: "84a4" }),
      expect.objectContaining({ txHash, signedTx: "84a4" }),
    ]);
  });

  it("counts the free kits no tap holds", async () => {
    const kits = Array.from({ length: 8 }, (_, i) => kit(i + 1));
    const { build, provider } = fakes([...kits, utxo(50, 100_000_000n)]);
    const tapper = createTapper({ builder: { build } as never, signer: {} as never, provider: provider as never, address: DEPLOYER, pool: new KitPool(STABLE), now: () => 0 });
    expect(await tapper.freeKits()).toBe(8);
    await tapper.tap({ company: addr(1), farmer: addr(2) });
    expect(await tapper.freeKits()).toBe(7);
  });

  it("gives the slot back when a tap fails, so retries do not use up the hour", () => {
    const limiter = new TapLimiter({ perIpPerHour: 1, perDay: 300 });
    limiter.record("1.2.3.4", ["addr_a", "addr_b"], 1_000);
    expect(limiter.check("1.2.3.4", ["addr_c", "addr_d"], 2_000)).not.toBeNull();
    limiter.release(["addr_a", "addr_b"], "1.2.3.4", 1_000);
    expect(limiter.check("1.2.3.4", ["addr_a", "addr_b"], 2_000)).toBeNull();
  });
});

describe("ownTap", () => {
  const to = { company: addr(1), farmer: addr(2) };

  it("counts the verifier's own fundings in the demo tap's daily budget", async () => {
    const limiter = new TapLimiter({ perIpPerHour: 5, perDay: 2 });
    const tap = vi.fn().mockRejectedValueOnce(new Error("node down")).mockResolvedValue({ txHash: "ab".repeat(32), cbor: "84" });
    const own = ownTap({ tap, freeKits: async () => 20 }, limiter, () => 1_000);
    await expect(own.tap(to)).rejects.toThrow("node down");
    expect(limiter.leftToday(1_000)).toBe(2); // a failed tap gives its slot back
    expect(await own.canTap()).toBe(true);
    await own.tap(to);
    await own.tap(to);
    // The judges' tap sees the phone fundings in today's budget.
    expect(limiter.check("9.9.9.9", [addr(3), addr(4)], 1_000)).toMatch(/today/);
    expect(await own.canTap()).toBe(false);
    await expect(own.tap(to)).rejects.toThrow(/today/);
    expect(tap).toHaveBeenCalledTimes(3);
  });

  it("keeps the last kits for the demo tap", async () => {
    const limiter = new TapLimiter({ perIpPerHour: 5, perDay: 300 });
    const tap = vi.fn(async () => ({ txHash: "ab".repeat(32), cbor: "84" }));
    let free = OWN_RESERVE;
    const own = ownTap({ tap, freeKits: async () => free }, limiter, () => 1_000);
    expect(await own.canTap()).toBe(true);
    free = OWN_RESERVE - 1;
    expect(await own.canTap()).toBe(false);
    await expect(own.tap(to)).rejects.toBeInstanceOf(TapBusyError);
    expect(tap).not.toHaveBeenCalled();
    expect(limiter.leftToday(1_000)).toBe(300);
  });
});
