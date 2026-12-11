import { type Member, MEMBERS, type MemberVote, QUORUM } from "./committee.js";

// The verifier's decision rule: three committee members, each judging its own
// checks, each check explained in one plain sentence, so the judge always sees
// why a claim was approved or held back. A member rejects when any of its
// checks fails, approves when none fails and one gives positive evidence of
// failed seed, and abstains otherwise. Two approvals approve the claim, unless
// any member rejects: one reject sends it to a person, so a fake photo plus
// the rain records cannot outvote a satellite that saw the field turn green.

export type PhotoCheck = {
  status: "failed" | "sprouted" | "unclear" | "skipped";
  confidence: number;
  note: string;
};

export type RainCheck = { status: "adequate" | "low" | "unknown"; mm: number | null; note: string };

/** Sentinel-2 NDVI before planting vs the highest 3-8 weeks after. */
export type NdviCheck = {
  status: "green" | "not_green" | "inconclusive";
  before: number | null;
  after: number | null;
  scenes: { date: string; ndvi: number; when: "before" | "after" }[];
  note: string;
};

/** ESA WorldCover 2021 class at the field (40 = cropland). */
export type LandCheck = { status: "cropland" | "other" | "unknown"; worldCoverClass: number | null; note: string };

/** Where the photo says it was taken (EXIF GPS), against the field. */
export type ExifCheck = { status: "near" | "far" | "none"; metres: number | null; note: string };

export type LotStatus = "flagged" | "healthy" | "too_early" | "not_enough_fields" | "unclear";

/** The Seed-Lot Index of the claim's batch; "none" when it has no result yet. */
export type LotCheck = { status: LotStatus | "none"; score: number | null; note: string };

export type Decision = { decision: "approved" | "manual_review"; reasons: string[] };

/** "Sprouted" blocks automatic approval only at or above this confidence. */
export const SPROUTED_CONFIDENCE = 0.7;

const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

function photoReason(p: PhotoCheck): { ok: boolean; reason: string } {
  const pct = Math.round(p.confidence * 100);
  const note = p.note ? ` ${sentence(p.note)}` : "";
  switch (p.status) {
    case "failed":
      return { ok: true, reason: `The photo shows seed that did not sprout (${pct}% sure).${note}` };
    case "sprouted":
      return p.confidence >= SPROUTED_CONFIDENCE
        ? { ok: false, reason: `The photo looks like the seed sprouted (${pct}% sure).${note}` }
        : { ok: true, reason: `The photo may show sprouted seed, but the check is unsure (${pct}%).${note}` };
    case "unclear":
      return { ok: true, reason: `The photo check could not tell whether the seed sprouted.${note}` };
    case "skipped":
      return { ok: true, reason: `The photo check was skipped.${note}` };
  }
}

function rainReason(r: RainCheck): { ok: boolean; reason: string } {
  const mm = r.mm === null ? "" : ` (${r.mm} mm in 14 days)`;
  const note = r.note ? ` ${sentence(r.note)}` : "";
  switch (r.status) {
    case "adequate":
      return { ok: true, reason: `There was enough rain for seed to sprout${mm}.${note}` };
    case "low":
      return { ok: false, reason: `There was too little rain for seed to sprout${mm}.${note}` };
    case "unknown":
      return { ok: true, reason: `Rainfall could not be checked.${note}` };
  }
}

const ndviValue = (v: number | null): string => (v === null ? "none" : v.toFixed(2));

function ndviReason(n: NdviCheck): { ok: boolean; reason: string } {
  const values = `NDVI ${ndviValue(n.before)} before planting, ${ndviValue(n.after)} after`;
  const note = n.note ? ` ${sentence(n.note)}` : "";
  switch (n.status) {
    case "green":
      return { ok: false, reason: `Satellite images show the field turning green after planting (${values}).${note}` };
    case "not_green":
      return { ok: true, reason: `Satellite images show no green-up after planting (${values}).${note}` };
    case "inconclusive":
      return { ok: true, reason: `Satellite images could not settle whether the field turned green.${note}` };
  }
}

const WORLD_COVER: Record<number, string> = {
  10: "tree cover", 20: "shrubland", 30: "grassland", 40: "cropland", 50: "built-up", 60: "bare or sparse vegetation",
  70: "snow and ice", 80: "water", 90: "wetland", 95: "mangroves", 100: "moss and lichen",
};

function landReason(l: LandCheck): { ok: boolean; reason: string } {
  const note = l.note ? ` ${sentence(l.note)}` : "";
  switch (l.status) {
    case "cropland":
      return { ok: true, reason: `The field is cropland on the ESA WorldCover 2021 map.${note}` };
    case "other": {
      const kind = WORLD_COVER[l.worldCoverClass ?? -1] ?? `class ${l.worldCoverClass}`;
      return { ok: false, reason: `The field is not cropland on the ESA WorldCover 2021 map (${kind}).${note}` };
    }
    case "unknown":
      return { ok: true, reason: `The land cover map could not be checked.${note}` };
  }
}

function exifReason(e: ExifCheck): { ok: boolean; reason: string } {
  const km = e.metres === null ? "" : e.metres < 1000 ? `${Math.round(e.metres)} m` : `${(e.metres / 1000).toFixed(1)} km`;
  switch (e.status) {
    case "near":
      return { ok: true, reason: `The photo's GPS tag puts it ${km} from the field.` };
    case "far":
      return { ok: false, reason: `The photo's GPS tag puts it ${km} from the field, too far to show it.` };
    case "none":
      return { ok: true, reason: "The photo has no GPS tag, so where it was taken was not checked." };
  }
}

const scoreText = (score: number | null): string => (score === null ? "" : ` (score ${score} of 100)`);

function lotReason(l: LotCheck): { ok: boolean; reason: string } {
  const note = l.note ? ` ${sentence(l.note)}` : "";
  switch (l.status) {
    case "flagged":
      return { ok: true, reason: `The Seed-Lot Index flags this seed lot: most of its fields did not turn green while nearby fields did${scoreText(l.score)}.${note}` };
    case "healthy":
      return { ok: true, reason: `The Seed-Lot Index finds this seed lot healthy: most of its fields turned green${scoreText(l.score)}.${note}` };
    case "too_early":
      return { ok: true, reason: `It is too early for the Seed-Lot Index on this lot: it needs 3 weeks after activation.${note}` };
    case "not_enough_fields":
      return { ok: true, reason: `The Seed-Lot Index has fewer than 3 fields with a satellite result for this lot.${note}` };
    case "unclear":
      return { ok: true, reason: `The Seed-Lot Index cannot tell whether this seed lot failed${scoreText(l.score)}.${note}` };
    case "none":
      return { ok: true, reason: `The Seed-Lot Index has no result for this lot yet.${note}` };
  }
}

function claimsReason(batchClaims: number, minBatchClaims: number): { ok: boolean; reason: string } {
  return batchClaims >= minBatchClaims
    ? { ok: true, reason: `This batch has ${batchClaims} claim(s), at least the ${minBatchClaims} needed.` }
    : { ok: true, reason: `This batch has ${batchClaims} claim(s); the records count as evidence from ${minBatchClaims}.` };
}

/** Reject on any failed check; approve with positive evidence; else abstain. */
function vote(member: Member, checks: { ok: boolean; reason: string }[], positive: boolean): MemberVote {
  const { name } = MEMBERS[member];
  const reasons = checks.map((c) => c.reason);
  return { member, name, vote: checks.some((c) => !c.ok) ? "reject" : positive ? "approve" : "abstain", reasons };
}

const approvals = (members: MemberVote[]): number => members.filter((m) => m.vote === "approve").length;
const rejecters = (members: MemberVote[]): string[] => members.filter((m) => m.vote === "reject").map((m) => m.name);

/** Approved: at least QUORUM members approve and none rejects. */
const isApproved = (members: MemberVote[]): boolean => approvals(members) >= QUORUM && rejecters(members).length === 0;

/** The last reason: how the committee voted, and what that means. `reviewed`: a person approved it at the review desk. */
export function outcome(members: MemberVote[], reviewed = false): string {
  const yes = approvals(members);
  const no = rejecters(members);
  if (reviewed) return `A reviewer approved this claim for the committee: ${yes} of ${members.length} members signed, at least the ${QUORUM} needed.`;
  if (no.length) {
    return `The committee did not approve: ${no.join(" and ")} rejected this claim, so a person reviews it (${yes} of ${members.length} approved).`;
  }
  return yes >= QUORUM
    ? `The committee approved: ${yes} of ${members.length} members, at least the ${QUORUM} needed.`
    : `Only ${yes} of ${members.length} committee members approved; ${QUORUM} are needed, so a person reviews this claim.`;
}

export function decide(i: {
  photo: PhotoCheck;
  rain: RainCheck;
  ndvi: NdviCheck;
  land: LandCheck;
  exif: ExifCheck;
  lot: LotCheck;
  batchClaims: number;
  minBatchClaims: number;
}): Decision & { members: MemberVote[] } {
  const members = [
    vote(0, [photoReason(i.photo), exifReason(i.exif)], i.photo.status === "failed"),
    vote(1, [ndviReason(i.ndvi), landReason(i.land), lotReason(i.lot)], i.ndvi.status === "not_green" || i.lot.status === "flagged"),
    vote(
      2,
      [rainReason(i.rain), claimsReason(i.batchClaims, i.minBatchClaims)],
      i.rain.status === "adequate" && i.batchClaims >= i.minBatchClaims,
    ),
  ];
  return {
    decision: isApproved(members) ? "approved" : "manual_review",
    reasons: [...members.flatMap((m) => m.reasons), outcome(members)],
    members,
  };
}
