import type { Reading } from "devex-hackathon-off-chain";

import { QUORUM } from "./committee.js";
import { messageOf } from "./http.js";
import type { WeatherReadings } from "./weather.js";

// The weather keeper: every 30 s it lists the policies at the weather address,
// takes those whose window has ended, gets the committee's signed readings
// once per (area, window), and settles the policies they pay through
// `settle`, which builds and submits the payout from the verifier's wallet
// (fees only: the money can only go to the farmer). A policy is paid when at
// least QUORUM readings are below its threshold, with exactly those readings.
// A submitted policy is not sent again until it is gone from the list or
// RETRY_MS passed.
//
// Groups are read newest window first, so a window that just ended (the demo
// farm's) never waits behind old ones. A group whose readings pay none of its
// policies is wet: its policies go to `refundWet` (the phone demo company
// takes back the rain cover it issued) and the group is held while that is
// pending, then not read again for WET_SKIP_MS once the refund is submitted
// or there was nothing to refund, or for RETRY_MS if it failed. A policy
// joining a held group makes it read again. A group whose reading fails, has
// fewer than QUORUM members, or whose payouts all failed or met the hourly
// limit, waits RETRY_MS, so such groups never take every slot of a scan.

export const KEEPER_INTERVAL_MS = 30_000;
export const RETRY_MS = 5 * 60_000;
export const WET_SKIP_MS = 24 * 3_600_000;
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
  reading: (area: string, windowStart: number, windowEnd: number) => Promise<WeatherReadings>;
  /** Build, sign and submit one payout of `policies` with `readings` (member order); resolves to the tx hash. */
  settle: (policies: P[], readings: Reading[]) => Promise<string>;
  /** After each submitted payout, in the background (e.g. tell the farmers); its failures are only logged. */
  onPaid?: (policies: P[], txHash: string) => void | Promise<void>;
  /**
   * When a group is wet, in the background: policies with a quorum of
   * readings at or above their threshold, with those readings (member order),
   * for their company to take back. Resolves to the refund's tx hash, or
   * undefined when there was nothing to refund; a failure is logged and the
   * group read again after RETRY_MS.
   */
  refundWet?: (policies: P[], readings: Reading[]) => Promise<string | undefined> | undefined;
  now: () => number;
  log?: (message: string) => void;
};

/** Readings asked per scan: anyone can put policies at the script, so the weather APIs are not hammered. */
export const MAX_GROUPS_PER_TICK = 5;
/** Payouts per hour: the keeper pays the fees, so fake policies can cost at most this many fees an hour. */
export const MAX_SETTLES_PER_HOUR = 30;
/** The chain's clock lags: a window counts as over this long after it ends. */
export const CHAIN_LAG_MS = 60_000;

/** `group`'s policies with at least QUORUM readings on `side` of their threshold, by those readings (member order). */
function byReadings<P extends KeeperPolicy>(group: P[], readings: Reading[], side: (r: Reading, p: P) => boolean) {
  const sets = new Map<string, { readings: Reading[]; policies: P[] }>();
  for (const p of group) {
    const these = readings
      .filter((r) => side(r, p))
      .sort((a, b) => a.member - b.member)
      .map(({ member, rainfall, signature }) => ({ member, rainfall, signature }));
    if (these.length < QUORUM) continue;
    const key = these.map((r) => r.member).join(",");
    sets.set(key, { readings: these, policies: [...(sets.get(key)?.policies ?? []), p] });
  }
  return [...sets.values()];
}

/**
 * One scan. `sent` maps out refs already submitted to when; `held` maps
 * groups (area, window and policy refs) not to read before a time. Both are
 * updated in place; a wet group's hold is set again once its refunds are known.
 */
export async function keeperTick<P extends KeeperPolicy>(
  d: KeeperDeps<P>,
  sent: Map<string, number>,
  settled: number[] = [],
  held: Map<string, number> = new Map(),
): Promise<string[]> {
  const policies = await d.listPolicies();
  const now = d.now();
  const listed = new Set(policies.map((p) => p.ref));
  for (const [ref, at] of sent) if (!listed.has(ref) || at + RETRY_MS <= now) sent.delete(ref);
  for (const [key, until] of held) if (until <= now) held.delete(key);

  const groups = new Map<string, P[]>();
  for (const p of policies) {
    if (p.windowEnd + CHAIN_LAG_MS >= now || sent.has(p.ref)) continue;
    const key = `${p.area}|${p.windowStart}|${p.windowEnd}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  // A new policy in a held group makes a new key, so it is still read.
  const heldKey = (group: P[]) => [group[0].area, group[0].windowStart, group[0].windowEnd, ...group.map((p) => p.ref).sort()].join("|");
  const due = [...groups.values()]
    .filter((group) => !held.has(heldKey(group)))
    .sort((a, b) => b[0].windowEnd - a[0].windowEnd)
    .slice(0, MAX_GROUPS_PER_TICK);

  const hashes: string[] = [];
  const recent = () => settled.filter((t) => t > now - 3_600_000).length;
  const settle = async (batch: P[], readings: Reading[]): Promise<boolean> => {
    if (recent() >= MAX_SETTLES_PER_HOUR) {
      d.log?.("Keeper: hourly payout limit reached; waiting");
      return false;
    }
    batch.forEach((p) => sent.set(p.ref, now));
    try {
      const hash = await d.settle(batch, readings);
      settled.push(now);
      hashes.push(hash);
      d.log?.(`Keeper: paid ${batch.length} policy(ies) in ${hash}`);
      void Promise.resolve()
        .then(() => d.onPaid?.(batch, hash))
        .catch((e: unknown) => d.log?.(`Keeper: payout notice failed (${messageOf(e)})`));
      return true;
    } catch (e) {
      batch.forEach((p) => sent.delete(p.ref));
      d.log?.(`Keeper: payout failed (${messageOf(e)})`);
      return false;
    }
  };
  for (const group of due) {
    const { area, windowStart, windowEnd } = group[0];
    let readings: Reading[];
    try {
      ({ readings } = await d.reading(area, windowStart, windowEnd));
      if (readings.length < QUORUM) throw new Error(`only ${readings.length} member(s) could read`);
    } catch (e) {
      held.set(heldKey(group), now + RETRY_MS);
      d.log?.(`Keeper: no reading for ${area} yet (${messageOf(e)})`);
      continue;
    }
    // Policies paid by the same readings go out together.
    const payouts = byReadings(group, readings, (r, p) => r.rainfall < p.threshold);
    if (payouts.length === 0) {
      const key = heldKey(group);
      // Held at most WET_SKIP_MS while the refunds wait in the company's queue, so none is sent twice.
      held.set(key, now + WET_SKIP_MS);
      d.log?.(
        `Keeper: ${area} was wet in the window ending ${new Date(windowEnd).toISOString()}: ` +
          `its ${group.length} policy(ies) are not read again for ${WET_SKIP_MS / 3_600_000} h unless a refund fails`,
      );
      const refunds = byReadings(group, readings, (r, p) => r.rainfall >= p.threshold).map((wet) =>
        Promise.resolve()
          .then(() => d.refundWet?.(wet.policies, wet.readings))
          .then(
            (hash) => {
              if (hash) d.log?.(`Keeper: refund ${hash} submitted`);
              return true;
            },
            (e: unknown) => {
              d.log?.(`Keeper: refund failed (${messageOf(e)})`);
              return false;
            },
          ),
      );
      void Promise.all(refunds).then((ok) => held.set(key, d.now() + (ok.every(Boolean) ? WET_SKIP_MS : RETRY_MS)));
      continue;
    }
    const paidBefore = hashes.length;
    for (const { readings: dry, policies: payable } of payouts) {
      for (let i = 0; i < payable.length; i += SETTLE_BATCH) {
        const batch = payable.slice(i, i + SETTLE_BATCH);
        // A batch that fails is tried one policy at a time, so one bad policy blocks no other.
        if (!(await settle(batch, dry)) && batch.length > 1) {
          for (const p of batch) await settle([p], dry);
        }
      }
    }
    if (hashes.length === paidBefore || recent() >= MAX_SETTLES_PER_HOUR) held.set(heldKey(group), now + RETRY_MS);
  }
  return hashes;
}

/** Scan now and then every `intervalMs`, never two scans at once. Returns a stop function. */
export function startKeeper<P extends KeeperPolicy>(d: KeeperDeps<P>, intervalMs = KEEPER_INTERVAL_MS): () => void {
  const sent = new Map<string, number>();
  const settled: number[] = [];
  // In memory only: after a restart each wet group is read once more.
  const held = new Map<string, number>();
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const loop = async (): Promise<void> => {
    try {
      await keeperTick(d, sent, settled, held);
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
