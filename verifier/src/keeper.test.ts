import { describe, expect, it, vi } from "vitest";

import { CHAIN_LAG_MS, type KeeperPolicy, keeperTick, MAX_SETTLES_PER_HOUR, RETRY_MS, SETTLE_BATCH, startKeeper } from "./keeper.js";
import type { WeatherReadings } from "./weather.js";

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
