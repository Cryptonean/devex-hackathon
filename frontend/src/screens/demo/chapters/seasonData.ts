import { DEMO_BAGS } from "../../../lib/autoplay";
import { fmtUnits, shortHash } from "../../../lib/format";
import type { RunFacts } from "../../../lib/replay";

// What the chapters read out of the run: the cover tag's rows, the refusing
// script, the rain readings and where the money ends up. Real values only:
// anything the run does not say is left out.

/** "addr_test1qp…xkpg6" */
export const shortAddr = (a: string): string => (a.length > 18 ? `${a.slice(0, 12)}…${a.slice(-5)}` : a);
/** "12 Dec, 14:02" */
export const fmtWhen = (ms: number): string =>
  new Date(ms).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** A cover tag's rows: real values only, so a value not known yet is left out. */
export function coverRows(facts: Partial<RunFacts>, payout: bigint, bag: number, claimUntil?: number): [string, string][] {
  const rows: [string, string | undefined][] = [
    ["Batch", facts.batchName && shortHash(facts.batchName, 6)],
    ["Bag", `${bag} of ${DEMO_BAGS}`],
    ["Pays", `${fmtUnits(payout)} tUSD`],
    ["Held by", facts.farmerAddress && shortAddr(facts.farmerAddress)],
    ["Claim until", claimUntil === undefined ? undefined : fmtWhen(claimUntil)],
  ];
  return rows.filter((r): r is [string, string] => Boolean(r[1]));
}

/** "Refused by script f762c832…: covers can't be moved" → "f762c832…48b5"; undefined without a script hash. */
export function refusingScript(detail: readonly string[] = []): string | undefined {
  const hash = detail.map((l) => /script\s+([0-9a-f]{56})\b/i.exec(l)?.[1]).find(Boolean);
  return hash && `${hash.slice(0, 8)}…${hash.slice(-4)}`;
}

/** The two rain sources the committee reads, in member order (lib/committee MEMBERS). */
export const RAIN_SOURCES = ["Open-Meteo", "NASA POWER"] as const;
export type RainReading = { source: (typeof RAIN_SOURCES)[number]; mm?: number };

/** Each source's millimetres from readingLines ("Photo AI (Open-Meteo): 16.9 mm, under 20 mm"); no mm when it did not read. */
export function rainReadings(detail: readonly string[] = []): RainReading[] {
  return RAIN_SOURCES.map((source) => {
    const mm = detail.map((l) => (l.includes(`(${source}):`) ? /:\s*(\d+(?:\.\d+)?) mm/.exec(l)?.[1] : undefined)).find(Boolean);
    return mm === undefined ? { source } : { source, mm: Number(mm) };
  });
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * The past dry spell the verifier read for a demo window, from its note
 * ("… in a past dry spell (2026-06-16 to 2026-06-29), not in this window")
 * → "16 to 29 June 2026". Undefined when the readings are for the window itself.
 */
export function drySpell(detail: readonly string[] = []): string | undefined {
  const m = detail.map((l) => /dry spell \((\d{4})-(\d{2})-(\d{2}) to (\d{4})-(\d{2})-(\d{2})\)/.exec(l)).find(Boolean);
  if (!m) return undefined;
  const [, y1, m1, d1, y2, m2, d2] = m;
  const day = (d: string) => String(Number(d));
  const month = (n: string) => MONTHS[Number(n) - 1];
  const from = y1 !== y2 ? `${day(d1)} ${month(m1)} ${y1}` : m1 !== m2 ? `${day(d1)} ${month(m1)}` : day(d1);
  return `${from} to ${day(d2)} ${month(m2)} ${y2}`;
}

/** liveRun issues two rain policies, one per covered bag ([terms, terms]); the keeper pays each its payout. */
export const RAIN_POLICIES = 2;

/** Where the batch's money ends up at the season's end, in tUSD units. */
export type SeasonMoney = { upfront: bigint; vested: bigint; rain: bigint; deposit: bigint; back: bigint };

export function seasonMoney(terms: { payoutPerBag: bigint; upfrontPerBag: bigint }, rainPerPolicy: bigint): SeasonMoney {
  const deposit = terms.payoutPerBag * BigInt(DEMO_BAGS);
  return {
    upfront: terms.upfrontPerBag,
    vested: terms.payoutPerBag - terms.upfrontPerBag,
    rain: rainPerPolicy * BigInt(RAIN_POLICIES),
    deposit,
    // Bag 1 was paid out; the other bags' money goes back to the company.
    back: deposit - terms.payoutPerBag,
  };
}

/** The farmer's tUSD and the line under it, once the rain cover paid (or not) and the vested part was collected (or not). */
export function farmerHolds(m: SeasonMoney, rainPaid: boolean, collected: boolean): { total: bigint; sub: string } {
  const total = m.upfront + (rainPaid ? m.rain : 0n) + (collected ? m.vested : 0n);
  const up = fmtUnits(m.upfront);
  if (!rainPaid && !collected) return { total, sub: `${up} from the seed claim` };
  const claim = collected ? `${up} + ${fmtUnits(m.vested)} claim` : `${up} claim`;
  if (!rainPaid) return { total, sub: claim };
  // "12 claim + 10 rain cover", then "12 + 8 claim, 10 rain cover".
  return { total, sub: `${claim}${collected ? "," : " +"} ${fmtUnits(m.rain)} rain cover` };
}
