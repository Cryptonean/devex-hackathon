import type { Reading, Vote } from "devex-hackathon-off-chain";

import { askVerifier, type ClaimResult, UNREADABLE, type VerifierOptions } from "./claim";

// The 2-of-3 verifier committee: Photo AI, Satellite, and Weather and
// records. Each member signs only when it approves; a claim pays with a
// quorum of signatures, and weather pays with a quorum of dry readings.

export type { Reading, Vote };
export type VoteKind = "approve" | "reject" | "abstain";
export type MemberVote = { member: 0 | 1 | 2; name: string; vote: VoteKind; reasons: string[] };
export type Committee = { quorum: number; members: MemberVote[] };

/** The members' names and the rain source each reads, by member number. */
export const MEMBERS = [
  { name: "Photo AI", rain: "Open-Meteo" },
  { name: "Satellite", rain: "NASA POWER" },
  { name: "Weather and records", rain: "mean of the sources" },
] as const;

/** The deployed committee's quorum, used where an answer does not carry it. */
export const QUORUM = 2;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const mm = (tenths: number) => `${tenths / 10} mm`;

/** Members that reject: one reject vetoes the claim, and then no member signs. */
export const rejecters = (committee: Committee): MemberVote[] => committee.members.filter((m) => m.vote === "reject");

export function quorumLine(committee: Committee, votes: Vote[]): string {
  const of = `${votes.length} of ${committee.members.length} signed`;
  if (votes.length >= committee.quorum) return `${of} → payout`;
  const vetoes = rejecters(committee);
  if (vetoes.length > 0) {
    const who = vetoes.map((m) => m.name).join(" and ");
    return `${who} ${vetoes.length === 1 ? "rejects" : "reject"}: one reject vetoes the claim, so no one signs → manual review`;
  }
  return `${of}: ${committee.quorum} needed → manual review`;
}

export const voteLabel = (v: VoteKind): string => ({ approve: "Approves", reject: "Rejects", abstain: "Abstains" })[v];

/** Whether the claim carries enough live votes to send the payout. */
export function canPay(claim: ClaimResult, now: number): boolean {
  const quorum = claim.committee?.quorum ?? QUORUM;
  return (
    claim.decision === "approved" && (claim.votes?.length ?? 0) >= quorum && claim.validUntil !== undefined && claim.validUntil > now
  );
}

/** One line per member's reading, then the count against the quorum. */
export function readingLines(readings: Reading[], thresholdTenths: number): string[] {
  const limit = mm(thresholdTenths);
  const lines = readings.map((r) => {
    const who = MEMBERS[r.member];
    const name = who ? `${who.name} (${who.rain})` : `Member ${r.member + 1}`;
    return `${name}: ${mm(r.rainfall)}, ${r.rainfall < thresholdTenths ? "under" : "not under"} ${limit}`;
  });
  const dry = readings.filter((r) => r.rainfall < thresholdTenths).length;
  const count = `${dry} of ${plural(readings.length, "reading")} under ${limit}`;
  return [...lines, `${count}: ${QUORUM} needed → ${dry >= QUORUM ? "payout" : "no payout"}`];
}

export type Readings = { readings: Reading[]; note?: string };

const isReading = (r: unknown): r is Reading =>
  Number.isInteger((r as Reading)?.member) && Number.isInteger((r as Reading)?.rainfall) && typeof (r as Reading)?.signature === "string";

/** The members' signed readings for a weather window that has ended. */
export async function fetchReadings(
  q: { area: string; windowStart: number; windowEnd: number },
  opts: VerifierOptions = {},
): Promise<Readings> {
  const query = new URLSearchParams({ area: q.area, windowStart: String(q.windowStart), windowEnd: String(q.windowEnd) });
  const body = await askVerifier<{ readings?: unknown; note?: unknown }>(`/api/weather/reading?${query}`, {}, opts, 30_000);
  if (!Array.isArray(body.readings) || !body.readings.every(isReading)) throw new Error(UNREADABLE);
  return { readings: body.readings, ...(typeof body.note === "string" ? { note: body.note } : {}) };
}
