import { describe, expect, it, vi } from "vitest";

import {
  CHAIN_LAG_MS,
  KEEPER_INTERVAL_MS,
  type KeeperPolicy,
  keeperTick,
  MAX_GROUPS_PER_TICK,
  MAX_SETTLES_PER_HOUR,
  RETRY_MS,
  SETTLE_BATCH,
  startKeeper,
  WET_SKIP_MS,
} from "./keeper.js";
import { ReadingError, type WeatherReadings } from "./weather.js";

const NOW = 1_800_000_000_000;
const policy = (n: number, over: Partial<KeeperPolicy> = {}): KeeperPolicy => ({
  ref: `${"ab".repeat(32)}#${n}`,
  area: "s8p3b",
  windowStart: NOW - 120_000,
  windowEnd: NOW - CHAIN_LAG_MS - 1,
  threshold: 100,
  ...over,
});
/** Members 0, 1 and 2 read `rainfall`, or the three figures given. */
const reading = (...rainfall: number[]) =>
  vi.fn(
    async (area: string, windowStart: number, windowEnd: number): Promise<WeatherReadings> => ({
      area,
      windowStart,
      windowEnd,
      readings: [0, 1, 2].map((member) => ({ member, rainfall: rainfall[member] ?? rainfall[0], signature: "00" })),
      sources: [],
    }),
  );
const members = (call: unknown[]) => (call[1] as { member: number }[]).map((r) => r.member);

describe("keeper", () => {
  it("settles ended policies the reading pays, one reading per area and window", async () => {
    const policies = [
      policy(0),
      policy(1),
      policy(2, { threshold: 20 }), // 37 >= 20: not paid
      policy(3, { windowEnd: NOW + 60_000 }), // not ended
      policy(4, { area: "s8p3c" }),
    ];
    const settle = vi.fn(async (ps: KeeperPolicy[]) => `tx-${ps.map((p) => p.ref.slice(-1)).join("")}`);
    const read = reading(37);
    const hashes = await keeperTick({ listPolicies: async () => policies, reading: read, settle, now: () => NOW }, new Map());
    expect(hashes).toEqual(["tx-01", "tx-4"]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(settle.mock.calls[0][1]).toEqual([0, 1, 2].map((member) => ({ member, rainfall: 37, signature: "00" })));
  });

  it("pays with the readings below each threshold, only when at least a quorum of them are", async () => {
    // The demo spell: Open-Meteo 16.9 mm, NASA POWER 3.4 mm, mean 10.2 mm.
    const policies = [
      policy(0, { threshold: 200 }), // all three below
      policy(1, { threshold: 150 }), // members 1 and 2 below
      policy(2, { threshold: 100 }), // only member 1 below: not paid
      policy(3, { threshold: 160 }), // members 1 and 2 below, with policy 1
    ];
    const settle = vi.fn(async (ps: KeeperPolicy[]) => `tx-${ps.map((p) => p.ref.slice(-1)).join("")}`);
    const hashes = await keeperTick({ listPolicies: async () => policies, reading: reading(169, 34, 102), settle, now: () => NOW }, new Map());
    expect(hashes).toEqual(["tx-0", "tx-13"]);
    expect(settle.mock.calls.map(members)).toEqual([
      [0, 1, 2],
      [1, 2],
    ]);
  });

  it("does not pay when fewer than a quorum of members could read", async () => {
    const settle = vi.fn(async () => "tx");
    const one = vi.fn(async (area: string, windowStart: number, windowEnd: number): Promise<WeatherReadings> => ({
      area,
      windowStart,
      windowEnd,
      readings: [{ member: 2, rainfall: 0, signature: "00" }],
      sources: [],
    }));
    expect(await keeperTick({ listPolicies: async () => [policy(0)], reading: one, settle, now: () => NOW }, new Map())).toEqual([]);
    expect(settle).not.toHaveBeenCalled();
  });

  it("does not resend a submitted policy until it is gone or the retry time passed, and retries failures", async () => {
    const sent = new Map<string, number>();
    let now = NOW;
    const settle = vi.fn().mockRejectedValueOnce(new Error("node busy")).mockResolvedValue("tx");
    const d = { listPolicies: async () => [policy(0)], reading: reading(0), settle, now: () => now };
    expect(await keeperTick(d, sent)).toEqual([]); // failed: retried next scan
    expect(await keeperTick(d, sent)).toEqual(["tx"]);
    expect(await keeperTick(d, sent)).toEqual([]); // in flight
    now += RETRY_MS;
    expect(await keeperTick(d, sent)).toEqual(["tx"]);
    expect(await keeperTick({ ...d, listPolicies: async () => [] }, sent)).toEqual([]);
    expect(sent.size).toBe(0);
  });

  it("skips a group whose reading is not ready, and batches large groups", async () => {
    const notReady = vi.fn(async () => Promise.reject(new Error("409")));
    const settle = vi.fn(async () => "tx");
    expect(await keeperTick({ listPolicies: async () => [policy(0)], reading: notReady, settle, now: () => NOW }, new Map())).toEqual([]);
    const many = Array.from({ length: SETTLE_BATCH + 3 }, (_, i) => policy(i));
    await keeperTick({ listPolicies: async () => many, reading: reading(0), settle, now: () => NOW }, new Map());
    expect(settle.mock.calls.map((c) => (c as unknown as [KeeperPolicy[]])[0].length)).toEqual([SETTLE_BATCH, 3]);
  });

  it("waits for the chain's clock: a window that just ended is not paid yet", async () => {
    const settle = vi.fn(async () => "tx");
    const fresh = policy(0, { windowEnd: NOW - 1 });
    expect(await keeperTick({ listPolicies: async () => [fresh], reading: reading(0), settle, now: () => NOW }, new Map())).toEqual([]);
    expect(settle).not.toHaveBeenCalled();
  });

  it("retries a failed batch one policy at a time", async () => {
    const settle = vi.fn(async (ps: KeeperPolicy[]) => {
      if (ps.length > 1 || ps[0]!.ref.endsWith("#1")) throw new Error("bad policy");
      return `tx-${ps[0]!.ref.slice(-1)}`;
    });
    const hashes = await keeperTick({ listPolicies: async () => [policy(0), policy(1), policy(2)], reading: reading(0), settle, now: () => NOW }, new Map());
    expect(hashes).toEqual(["tx-0", "tx-2"]);
  });

  it("pays at most the hourly number of payouts", async () => {
    const settle = vi.fn(async () => "tx");
    const settled = Array.from({ length: MAX_SETTLES_PER_HOUR }, () => NOW - 1_000);
    expect(await keeperTick({ listPolicies: async () => [policy(0)], reading: reading(0), settle, now: () => NOW }, new Map(), settled)).toEqual([]);
    expect(settle).not.toHaveBeenCalled();
  });

  it("holds a group whose payout failed, so failing groups cannot keep an older one from being paid", async () => {
    let now = NOW;
    // The newest groups fill every slot of a scan, and their payouts always fail.
    const failing = Array.from({ length: MAX_GROUPS_PER_TICK }, (_, i) => policy(i, { area: `bad0${i}` }));
    const older = policy(99, { area: "s8p3c", windowStart: NOW - 3 * 86_400_000, windowEnd: NOW - 2 * 86_400_000 });
    const settle = vi.fn(async (ps: KeeperPolicy[]) => {
      if (ps[0]!.area.startsWith("bad")) throw new Error("node busy");
      return "tx-older";
    });
    const read = reading(0);
    const d = { listPolicies: async () => [...failing, older], reading: read, settle, now: () => now };
    const sent = new Map<string, number>();
    const held = new Map<string, number>();
    const paid: string[] = [];
    for (let i = 0; i < 3; i++) {
      paid.push(...(await keeperTick(d, sent, [], held)));
      now += KEEPER_INTERVAL_MS;
    }
    expect(paid).toEqual(["tx-older"]);
    // The failing groups are tried again once their hold ends.
    now += RETRY_MS;
    await keeperTick(d, sent, [], held);
    expect(read.mock.calls.filter(([area]) => area === "bad00")).toHaveLength(2);
  });

  it("holds a payable group while the hourly payout limit is reached, instead of reading it every scan", async () => {
    let now = NOW;
    const read = reading(0);
    const settle = vi.fn(async () => "tx");
    const settled = Array.from({ length: MAX_SETTLES_PER_HOUR }, () => NOW - 1_000);
    const d = { listPolicies: async () => [policy(0)], reading: read, settle, now: () => now };
    const held = new Map<string, number>();
    await keeperTick(d, new Map(), settled, held);
    now += KEEPER_INTERVAL_MS;
    await keeperTick(d, new Map(), settled, held);
    expect(read).toHaveBeenCalledTimes(1);
    expect(settle).not.toHaveBeenCalled();
    now += 3_600_000;
    expect(await keeperTick(d, new Map(), settled, held)).toEqual(["tx"]);
  });

  it("tells onPaid of each submitted payout, and of no failed one", async () => {
    const settle = vi.fn(async (ps: KeeperPolicy[]) => {
      if (ps[0]!.area === "s8p3c") throw new Error("node busy");
      return "tx-1";
    });
    const onPaid = vi.fn();
    const policies = [policy(0), policy(1), policy(2, { area: "s8p3c" })];
    expect(await keeperTick({ listPolicies: async () => policies, reading: reading(0), settle, onPaid, now: () => NOW }, new Map())).toEqual(["tx-1"]);
    await vi.waitFor(() => expect(onPaid).toHaveBeenCalledTimes(1));
    expect(onPaid).toHaveBeenCalledWith([policies[0], policies[1]], "tx-1");
  });

  it("keeps paying when onPaid throws or rejects", async () => {
    const log = vi.fn();
    const d = { listPolicies: async () => [policy(0)], reading: reading(0), settle: async () => "tx", now: () => NOW, log };
    const throws = () => {
      throw new Error("bad notice");
    };
    expect(await keeperTick({ ...d, onPaid: throws }, new Map())).toEqual(["tx"]);
    expect(await keeperTick({ ...d, onPaid: async () => Promise.reject(new Error("telegram down")) }, new Map())).toEqual(["tx"]);
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith("Keeper: payout notice failed (telegram down)"));
    expect(log).toHaveBeenCalledWith("Keeper: payout notice failed (bad notice)");
  });

  it("skips a wet group for a day and says so once, but reads it again when a policy joins it", async () => {
    let now = NOW;
    const log = vi.fn();
    let policies = [policy(0)];
    const read = reading(300);
    const d = { listPolicies: async () => policies, reading: read, settle: vi.fn(async () => "tx"), now: () => now, log };
    const sent = new Map<string, number>();
    const held = new Map<string, number>();
    await keeperTick(d, sent, [], held);
    now += KEEPER_INTERVAL_MS;
    await keeperTick(d, sent, [], held);
    expect(read).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.filter(([m]) => /wet/.test(m as string))).toHaveLength(1);
    policies = [policy(0), policy(1)]; // a new policy in the same area and window
    await keeperTick(d, sent, [], held);
    expect(read).toHaveBeenCalledTimes(2);
    now += WET_SKIP_MS;
    await keeperTick(d, sent, [], held);
    expect(read).toHaveBeenCalledTimes(3);
    expect(d.settle).not.toHaveBeenCalled();
  });

  it("pays a new dry demo window within two scans even behind ten old wet groups, reading each wet group once", async () => {
    let now = NOW;
    const wet = Array.from({ length: 10 }, (_, i) =>
      policy(i, { area: `wet0${i}`, windowStart: NOW - 30 * 86_400_000 + i, windowEnd: NOW - 16 * 86_400_000 + i }),
    );
    const demo = policy(99, { area: "s8p3b" });
    const read = vi.fn(async (area: string, windowStart: number, windowEnd: number): Promise<WeatherReadings> => ({
      area,
      windowStart,
      windowEnd,
      readings: [0, 1, 2].map((member) => ({ member, rainfall: area === "s8p3b" ? 0 : 300, signature: "00", source: "x" })),
      sources: [],
    }));
    const settle = vi.fn(async () => "tx");
    const d = { listPolicies: async () => [...wet, demo], reading: read, settle, now: () => now };
    const sent = new Map<string, number>();
    const held = new Map<string, number>();
    await keeperTick(d, sent, [], held);
    now += KEEPER_INTERVAL_MS;
    await keeperTick(d, sent, [], held);
    expect(settle).toHaveBeenCalledWith([demo], expect.anything());
    for (let i = 0; i < 5; i++) {
      now += KEEPER_INTERVAL_MS;
      await keeperTick(d, sent, [], held);
    }
    const reads = read.mock.calls.map(([area]) => area);
    for (const p of wet) expect(reads.filter((a) => a === p.area)).toHaveLength(1);
  });

  it("backs off a group whose reading failed or is short of a quorum, without taking it for wet", async () => {
    let now = NOW;
    const log = vi.fn();
    const read = reading(0)
      .mockRejectedValueOnce(new ReadingError("The rain data for this window is not complete yet: try again later", 409))
      .mockResolvedValueOnce({ area: "s8p3b", windowStart: 0, windowEnd: 0, readings: [{ member: 0, rainfall: 0, signature: "00", source: "x" }], sources: [] });
    const settle = vi.fn(async () => "tx");
    const d = { listPolicies: async () => [policy(0)], reading: read, settle, now: () => now, log };
    const sent = new Map<string, number>();
    const held = new Map<string, number>();
    await keeperTick(d, sent, [], held); // not ready
    now += KEEPER_INTERVAL_MS;
    await keeperTick(d, sent, [], held);
    expect(read).toHaveBeenCalledTimes(1);
    now += RETRY_MS;
    await keeperTick(d, sent, [], held); // one member only
    now += KEEPER_INTERVAL_MS;
    await keeperTick(d, sent, [], held);
    expect(read).toHaveBeenCalledTimes(2);
    now += RETRY_MS;
    expect(await keeperTick(d, sent, [], held)).toEqual(["tx"]);
    expect(log.mock.calls.some(([m]) => /wet/.test(m as string))).toBe(false);
  });

  it("hands each wet policy to refundWet once, with the readings at or above its threshold", async () => {
    let now = NOW;
    const refundWet = vi.fn(async () => "tx-refund");
    const log = vi.fn();
    const policies = [policy(0, { threshold: 100 }), policy(1, { threshold: 150 })];
    // 20, 12 and 16 mm: no policy has a quorum below its threshold.
    const d = { listPolicies: async () => policies, reading: reading(200, 120, 160), settle: vi.fn(async () => "tx"), refundWet, now: () => now, log };
    const held = new Map<string, number>();
    await keeperTick(d, new Map(), [], held);
    now += KEEPER_INTERVAL_MS;
    await keeperTick(d, new Map(), [], held);
    await vi.waitFor(() => expect(refundWet).toHaveBeenCalledTimes(2));
    expect(refundWet.mock.calls.map((c) => (c as unknown[])[0])).toEqual([[policies[0]], [policies[1]]]);
    expect(refundWet.mock.calls.map((c) => members(c as unknown[]))).toEqual([
      [0, 1, 2],
      [0, 2],
    ]);
    expect(d.settle).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith("Keeper: refund tx-refund submitted"));
  });

  it("holds a wet group for a day from when its refund is submitted, and does not send it twice while it waits", async () => {
    let now = NOW;
    const read = reading(300);
    let submitted!: (hash: string) => void;
    const refundWet = vi.fn(() => new Promise<string>((r) => (submitted = r)));
    const d = { listPolicies: async () => [policy(0)], reading: read, settle: vi.fn(async () => "tx"), refundWet, now: () => now };
    const held = new Map<string, number>();
    await keeperTick(d, new Map(), [], held);
    now += RETRY_MS; // the refund waits behind the demo company's other txs
    await keeperTick(d, new Map(), [], held);
    expect(refundWet).toHaveBeenCalledTimes(1);
    submitted("tx-refund");
    await vi.waitFor(() => expect([...held.values()]).toEqual([now + WET_SKIP_MS]));
    now += WET_SKIP_MS - 1;
    await keeperTick(d, new Map(), [], held);
    expect(read).toHaveBeenCalledTimes(1);
    now += 1;
    await keeperTick(d, new Map(), [], held);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reads a wet group again after the retry time when its refund failed", async () => {
    let now = NOW;
    const read = reading(300);
    const refundWet = vi.fn().mockRejectedValueOnce(new Error("company busy")).mockResolvedValue("tx-refund");
    const d = { listPolicies: async () => [policy(0)], reading: read, settle: vi.fn(async () => "tx"), refundWet, now: () => now };
    const held = new Map<string, number>();
    await keeperTick(d, new Map(), [], held);
    await vi.waitFor(() => expect([...held.values()]).toEqual([NOW + RETRY_MS]));
    now += RETRY_MS;
    await keeperTick(d, new Map(), [], held);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(refundWet).toHaveBeenCalledTimes(2));
  });

  it("keeps scanning when refundWet fails", async () => {
    const log = vi.fn();
    const refundWet = vi.fn(async () => Promise.reject(new Error("company busy")));
    const d = { listPolicies: async () => [policy(0)], reading: reading(300), settle: async () => "tx", refundWet, now: () => NOW, log };
    expect(await keeperTick(d, new Map())).toEqual([]);
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith("Keeper: refund failed (company busy)"));
  });

  it("scans on start and on every interval until stopped", async () => {
    vi.useFakeTimers();
    const listPolicies = vi.fn(async () => []);
    const stop = startKeeper({ listPolicies, reading: reading(0), settle: async () => "tx", now: () => NOW }, 1000);
    await vi.advanceTimersByTimeAsync(2500);
    expect(listPolicies).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(listPolicies).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});
