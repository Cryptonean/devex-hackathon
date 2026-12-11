import { messageOf } from "./http.js";
import type { WeatherReading } from "./weather.js";

// The weather keeper: every 30 s it lists the policies at the weather address,
// takes those whose window has ended, gets one signed reading per (area,
// window), and settles the ones that reading pays (rainfall below their
// threshold) through `settle`, which builds and submits the payout from the
// verifier's wallet (fees only: the money can only go to the farmer). Policies
// a reading does not pay are left for the company to refund. A submitted
// policy is not sent again until it is gone from the list or RETRY_MS passed.

export const KEEPER_INTERVAL_MS = 30_000;
export const RETRY_MS = 5 * 60_000;
/** Policies per payout transaction. */
export const SETTLE_BATCH = 10;

export type KeeperPolicy = {
  /** Out ref, "txHash#index". */
  ref: string;
  area: string;
  windowStart: number;
  windowEnd: number;
  /** Tenths of a millimetre. */
  threshold: number;
};

export type KeeperDeps<P extends KeeperPolicy> = {
  listPolicies: () => Promise<P[]>;
  reading: (area: string, windowStart: number, windowEnd: number) => Promise<WeatherReading>;
  /** Build, sign and submit one payout of `policies` with `reading`; resolves to the tx hash. */
  settle: (policies: P[], reading: WeatherReading) => Promise<string>;
  now: () => number;
  log?: (message: string) => void;
};

/** One scan. `sent` maps out refs already submitted to when; it is updated in place. */
/** Readings asked per scan: anyone can put policies at the script, so the weather APIs are not hammered. */
export const MAX_GROUPS_PER_TICK = 5;
/** Payouts per hour: the keeper pays the fees, so fake policies can cost at most this many fees an hour. */
export const MAX_SETTLES_PER_HOUR = 30;
/** The chain's clock lags: a window counts as over this long after it ends. */
export const CHAIN_LAG_MS = 60_000;

export async function keeperTick<P extends KeeperPolicy>(
  d: KeeperDeps<P>,
  sent: Map<string, number>,
  settled: number[] = [],
): Promise<string[]> {
  const policies = await d.listPolicies();
  const now = d.now();
  const listed = new Set(policies.map((p) => p.ref));
  for (const [ref, at] of sent) if (!listed.has(ref) || at + RETRY_MS <= now) sent.delete(ref);

  const groups = new Map<string, P[]>();
  for (const p of policies) {
    if (p.windowEnd + CHAIN_LAG_MS >= now || sent.has(p.ref)) continue;
    const key = `${p.area}|${p.windowStart}|${p.windowEnd}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }

  const hashes: string[] = [];
  const recent = () => settled.filter((t) => t > now - 3_600_000).length;
  const settle = async (batch: P[], reading: WeatherReading): Promise<boolean> => {
    if (recent() >= MAX_SETTLES_PER_HOUR) {
      d.log?.("Keeper: hourly payout limit reached; waiting");
      return false;
    }
    batch.forEach((p) => sent.set(p.ref, now));
    try {
      const hash = await d.settle(batch, reading);
      settled.push(now);
      hashes.push(hash);
      d.log?.(`Keeper: paid ${batch.length} policy(ies) in ${hash}`);
      return true;
    } catch (e) {
      batch.forEach((p) => sent.delete(p.ref));
      d.log?.(`Keeper: payout failed (${messageOf(e)})`);
      return false;
    }
  };
  for (const group of [...groups.values()].slice(0, MAX_GROUPS_PER_TICK)) {
    const { area, windowStart, windowEnd } = group[0];
    let reading: WeatherReading;
    try {
      reading = await d.reading(area, windowStart, windowEnd);
    } catch (e) {
      d.log?.(`Keeper: no reading for ${area} yet (${messageOf(e)})`);
      continue;
    }
    const payable = group.filter((p) => reading.rainfall < p.threshold);
    for (let i = 0; i < payable.length; i += SETTLE_BATCH) {
      const batch = payable.slice(i, i + SETTLE_BATCH);
      // A batch that fails is tried one policy at a time, so one bad policy blocks no other.
      if (!(await settle(batch, reading)) && batch.length > 1) {
        for (const p of batch) await settle([p], reading);
      }
    }
  }
  return hashes;
}

/** Scan now and then every `intervalMs`, never two scans at once. Returns a stop function. */
export function startKeeper<P extends KeeperPolicy>(d: KeeperDeps<P>, intervalMs = KEEPER_INTERVAL_MS): () => void {
  const sent = new Map<string, number>();
  const settled: number[] = [];
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const loop = async (): Promise<void> => {
    try {
      await keeperTick(d, sent, settled);
    } catch (e) {
      d.log?.(`Keeper: scan failed (${messageOf(e)})`);
    }
    if (!stopped) timer = setTimeout(loop, intervalMs);
  };
  void loop();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
