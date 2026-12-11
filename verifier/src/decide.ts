// The verifier's decision rule: six checks, each explained in one plain
// sentence, so the judge always sees why a claim was approved or held back.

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

export function decide(i: {
  photo: PhotoCheck;
  rain: RainCheck;
  ndvi: NdviCheck;
  land: LandCheck;
  exif: ExifCheck;
  batchClaims: number;
  minBatchClaims: number;
}): Decision {
  const checks = [photoReason(i.photo), rainReason(i.rain), ndviReason(i.ndvi), landReason(i.land), exifReason(i.exif)];
  const enough = i.batchClaims >= i.minBatchClaims;
  const claims = enough
    ? `This batch has ${i.batchClaims} claim(s), at least the ${i.minBatchClaims} needed.`
    : `This batch has ${i.batchClaims} claim(s); ${i.minBatchClaims} are needed before one is approved automatically.`;
  return {
    decision: checks.every((c) => c.ok) && enough ? "approved" : "manual_review",
    reasons: [...checks.map((c) => c.reason), claims],
  };
}
