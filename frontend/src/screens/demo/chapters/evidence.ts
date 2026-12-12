import type { ClaimResult } from "../../../lib/claim";
import { MEMBERS, QUORUM, voteLabel } from "../../../lib/committee";
import { fieldOutcome, type FieldResult, type Lot, type Outcome } from "../../../lib/lots";

// Chapter 4 reads the committee's answer. Each member explains its checks in
// plain sentences (verifier/src/decide.ts writes them); these pull out the
// numbers the evidence cards show. A sentence that does not match gives
// undefined, and the card then says only what it knows.

/**
 * Rain (mm in 14 days) the records member needs before it calls the rain
 * enough: the verifier's MIN_RAIN_MM (verifier/src/server.ts, default 20).
 * The answer does not carry it.
 */
export const RAIN_NEEDED_MM = 20;
/** The rain bars' full length: 180 mm, so 20 mm sits at 11% as in the sketch. Longer bars stop at the end. */
export const RAIN_AXIS_MM = 180;

export type Member = 0 | 1 | 2;
export type CardText = { title: string; sub: string };

const first = (reasons: readonly string[], re: RegExp): RegExpExecArray | undefined => {
  for (const r of reasons) {
    const m = re.exec(r);
    if (m) return m;
  }
  return undefined;
};

/** "0.10" → 0.1; the verifier writes "none" when it had no value. */
const ndviOf = (s: string | undefined): number | null => (s === undefined || s === "none" ? null : Number(s));

// ---------- satellite (member 1) ----------

export type SatEvidence = { status: "not_green" | "green" | "inconclusive"; before: number | null; after: number | null };

const NDVI = /\(NDVI (-?[\d.]+|none) before planting, (-?[\d.]+|none) after\)/;

export function parseSatellite(reasons: readonly string[]): SatEvidence | undefined {
  const m = first(reasons, /^Satellite images (show no green-up|show the field turning green|could not settle)/);
  if (!m) return undefined;
  if (m[1] === "could not settle") return { status: "inconclusive", before: null, after: null };
  const v = NDVI.exec(m.input);
  return { status: m[1] === "show no green-up" ? "not_green" : "green", before: ndviOf(v?.[1]), after: ndviOf(v?.[2]) };
}

const ndviText = (v: number | null): string => (v === null ? "not seen" : v.toFixed(2));

export function satText(e: SatEvidence | undefined): CardText {
  if (!e) return { title: "No satellite reading", sub: "the answer has none" };
  const values = `NDVI ${ndviText(e.before)}, then ${ndviText(e.after)}`;
  switch (e.status) {
    case "not_green":
      return { title: "The field is still bare", sub: `${values}: no green-up` };
    case "green":
      return { title: "The field turned green", sub: `${values}: green-up` };
    case "inconclusive":
      return { title: "No clear answer", sub: "the images could not settle it" };
  }
}

// ---------- rain (member 2) ----------

export type RainSource = "Open-Meteo" | "NASA POWER";
export const RAIN_SOURCES: readonly RainSource[] = ["Open-Meteo", "NASA POWER"];

export type RainEvidence = {
  status: "adequate" | "low" | "unknown";
  /** The lowest source's total, which the verifier judges by. */
  mm: number | null;
  days: number | null;
  /** Each source that answered: its total in mm. */
  sources: Partial<Record<RainSource, number>>;
  /** The days summed, "2026-09-08" to "2026-09-21". */
  window?: { from: string; to: string };
};

export function parseRain(reasons: readonly string[]): RainEvidence | undefined {
  const m = first(reasons, /^(?:There was (enough|too little) rain for seed to sprout(?: \(([\d.]+) mm in (\d+) days\))?|Rainfall could not be checked)/);
  if (!m) return undefined;
  const sources: Partial<Record<RainSource, number>> = {};
  for (const s of m.input.matchAll(/(Open-Meteo|NASA POWER) ([\d.]+) mm/g)) sources[s[1] as RainSource] = Number(s[2]);
  const w = /(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/.exec(m.input);
  return {
    status: m[1] === "enough" ? "adequate" : m[1] === "too little" ? "low" : "unknown",
    mm: m[2] === undefined ? null : Number(m[2]),
    days: m[3] === undefined ? null : Number(m[3]),
    sources,
    ...(w ? { window: { from: w[1]!, to: w[2]! } } : {}),
  };
}

export function rainText(e: RainEvidence | undefined): CardText {
  switch (e?.status) {
    case "adequate":
      return { title: "Enough rain fell", sub: "so drought is not the cause" };
    case "low":
      return { title: "Too little rain", sub: "drought may be the cause" };
    default:
      return { title: "Rain not checked", sub: "no rain source answered" };
  }
}

/** A bar's length, 0 to 1, on the RAIN_AXIS_MM scale. */
export const rainFraction = (mm: number): number => Math.min(1, Math.max(0, mm / RAIN_AXIS_MM));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-09-08" → "8 Sep" (fixed names: some locales write "Sept"). */
export const dayMonth = (iso: string): string => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
};

/** "Rain over 14 days, 8 Sep to 21 Sep 2026." from the answer, or undefined. */
export function rainWindowText(e: RainEvidence | undefined): string | undefined {
  if (!e?.window) return undefined;
  const { from, to } = e.window;
  const days = e.days === null ? "" : ` over ${e.days} days`;
  return `Rain${days}, ${dayMonth(from)} to ${dayMonth(to)} ${to.slice(0, 4)}.`;
}

// ---------- photo (member 0) ----------

export type PhotoEvidence = { status: "failed" | "sprouted" | "unsure" | "unclear" | "skipped"; percent: number | null };

const PHOTO: [RegExp, PhotoEvidence["status"]][] = [
  [/^The photo shows seed that did not sprout \((\d+)% sure\)/, "failed"],
  [/^The photo looks like the seed sprouted \((\d+)% sure\)/, "sprouted"],
  [/^The photo may show sprouted seed, but the check is unsure \((\d+)%\)/, "unsure"],
  [/^The photo check could not tell/, "unclear"],
  [/^The photo check was skipped/, "skipped"],
];

export function parsePhoto(reasons: readonly string[]): PhotoEvidence | undefined {
  for (const [re, status] of PHOTO) {
    const m = first(reasons, re);
    if (m) return { status, percent: m[1] === undefined ? null : Number(m[1]) };
  }
  return undefined;
}

export function photoText(e: PhotoEvidence | undefined): CardText {
  switch (e?.status) {
    case "failed":
      return { title: "Seed did not sprout", sub: `Photo AI, ${e.percent}% sure` };
    case "sprouted":
      return { title: "Seed looks sprouted", sub: `Photo AI, ${e.percent}% sure` };
    case "unsure":
      return { title: "Maybe sprouted", sub: `Photo AI is unsure (${e.percent}%)` };
    case "unclear":
      return { title: "Photo unclear", sub: "could not tell if seed sprouted" };
    case "skipped":
      return { title: "No photo checked", sub: "the photo check was skipped" };
    default:
      return { title: "No photo reading", sub: "the answer has none" };
  }
}

// ---------- the committee ----------

export type MemberView = {
  /** The member's own sentences (all of the answer's when it has no committee). */
  reasons: string[];
  /** Its signature is in the answer: a dot flies and its punch closes. */
  signed: boolean;
  /** The card's status: Signed, or the real vote of a member that did not sign. */
  status: string;
  tone: "ok" | "no" | "soft";
};

export function memberView(claim: ClaimResult, member: Member): MemberView {
  const m = claim.committee?.members.find((x) => x.member === member);
  const signed = claim.votes?.some((v) => v.member === member) ?? false;
  return {
    reasons: m?.reasons ?? claim.reasons,
    signed,
    status: signed ? "Signed" : m ? voteLabel(m.vote) : "No vote",
    tone: signed ? "ok" : m?.vote === "reject" ? "no" : "soft",
  };
}

/** How many sign, how many are needed: from the answer, else the deployed committee. */
export const quorumOf = (claim: ClaimResult | undefined): { need: number; of: number } => ({
  need: claim?.committee?.quorum ?? QUORUM,
  of: claim?.committee?.members.length || MEMBERS.length,
});

// ---------- the seed lot ----------

export const greenedCount = (fields: readonly FieldResult[]): number => fields.filter((f) => fieldOutcome(f) === "greened").length;

export type Dot = { x: number; y: number; outcome: Outcome; lot: boolean; me: boolean };

/**
 * The lot's fields and the nearby ones by latitude and longitude, on one
 * scale both ways, as percentages of a square map (10% to 90%). `me` marks
 * the farmer's field.
 */
export function plotLot(lot: Lot, farm: { lat: number; lon: number }): Dot[] {
  const all = [...lot.fields.map((f) => ({ f, lot: true })), ...lot.controls.map((f) => ({ f, lot: false }))];
  const lats = all.map(({ f }) => f.lat);
  const lons = all.map(({ f }) => f.lon);
  const span = Math.max(Math.max(...lats) - Math.min(...lats), Math.max(...lons) - Math.min(...lons)) || 1;
  const midLat = (Math.max(...lats) + Math.min(...lats)) / 2;
  const midLon = (Math.max(...lons) + Math.min(...lons)) / 2;
  return all.map(({ f, lot }) => ({
    x: 50 + ((f.lon - midLon) / span) * 80,
    y: 50 - ((f.lat - midLat) / span) * 80,
    outcome: fieldOutcome(f),
    lot,
    me: lot && Math.abs(f.lat - farm.lat) < 1e-4 && Math.abs(f.lon - farm.lon) < 1e-4,
  }));
}
