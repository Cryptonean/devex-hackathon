import { describe, expect, it } from "vitest";

import {
  decide,
  type ExifCheck,
  type LandCheck,
  type LotCheck,
  type NdviCheck,
  type PhotoCheck,
  type RainCheck,
} from "./decide.js";

const failed: PhotoCheck = { status: "failed", confidence: 0.9, note: "Bare soil in rows" };
const skipped: PhotoCheck = { status: "skipped", confidence: 0, note: "No photo" };
const wet: RainCheck = { status: "adequate", mm: 72.4, note: "" };
const bare: NdviCheck = { status: "not_green", before: 0.2, after: 0.25, scenes: [], note: "" };
const cloudy: NdviCheck = { status: "inconclusive", before: null, after: null, scenes: [], note: "No clear image" };
const crop: LandCheck = { status: "cropland", worldCoverClass: 40, note: "" };
const noGps: ExifCheck = { status: "none", metres: null, note: "" };
const noLot: LotCheck = { status: "none", score: null, note: "" };
const flagged: LotCheck = { status: "flagged", score: 12, note: "" };
const base = { photo: failed, rain: wet, ndvi: bare, land: crop, exif: noGps, lot: noLot, batchClaims: 3, minBatchClaims: 3 };

const votes = (i: Parameters<typeof decide>[0]) => decide(i).members.map((m) => m.vote);

describe("decide: three members", () => {
  it("all three approve a failed field with rain and enough claims", () => {
    const d = decide(base);
    expect(d.decision).toBe("approved");
    expect(d.members.map((m) => [m.member, m.name, m.vote])).toEqual([
      [0, "Photo AI", "approve"],
      [1, "Satellite", "approve"],
      [2, "Weather and records", "approve"],
    ]);
  });

  it("a member rejects when any of its own checks fails, and only its own", () => {
    const sprouted: PhotoCheck = { status: "sprouted", confidence: 0.8, note: "" };
    expect(votes({ ...base, photo: sprouted })).toEqual(["reject", "approve", "approve"]);
    expect(votes({ ...base, photo: { ...sprouted, confidence: 0.5 } })).toEqual(["abstain", "approve", "approve"]);
    expect(votes({ ...base, exif: { status: "far", metres: 3400, note: "" } })).toEqual(["reject", "approve", "approve"]);
    expect(votes({ ...base, ndvi: { ...bare, status: "green", after: 0.6 } })).toEqual(["approve", "reject", "approve"]);
    expect(votes({ ...base, land: { status: "other", worldCoverClass: 50, note: "" } })).toEqual(["approve", "reject", "approve"]);
    expect(votes({ ...base, rain: { status: "low", mm: 4, note: "" } })).toEqual(["approve", "approve", "reject"]);
  });

  it("a member abstains without positive evidence", () => {
    expect(votes({ ...base, photo: skipped })).toEqual(["abstain", "approve", "approve"]);
    expect(votes({ ...base, ndvi: cloudy })).toEqual(["approve", "abstain", "approve"]);
    // Records need both adequate rain and enough claims.
    expect(votes({ ...base, batchClaims: 2 })).toEqual(["approve", "approve", "abstain"]);
    expect(votes({ ...base, rain: { status: "unknown", mm: null, note: "Down" } })).toEqual(["approve", "approve", "abstain"]);
  });

  it("a flagged seed lot is positive evidence for the satellite member", () => {
    expect(votes({ ...base, ndvi: cloudy, lot: flagged })).toEqual(["approve", "approve", "approve"]);
    // A flagged lot does not outweigh this field turning green.
    expect(votes({ ...base, ndvi: { ...bare, status: "green" }, lot: flagged })).toEqual(["approve", "reject", "approve"]);
    // No photo at all: the satellite and the records still reach 2 of 3.
    expect(decide({ ...base, photo: skipped, ndvi: cloudy, lot: flagged }).decision).toBe("approved");
  });

  it("a reject vetoes the claim, even with 2 approvals", () => {
    // A fake photo and the records approve, but the satellite sees the field green.
    const green: NdviCheck = { ...bare, status: "green", after: 0.6 };
    const d = decide({ ...base, ndvi: green });
    expect(d.members.map((m) => m.vote)).toEqual(["approve", "reject", "approve"]);
    expect(d.decision).toBe("manual_review");
    expect(d.reasons.at(-1)).toMatch(/Satellite.*rejected/);
    expect(decide({ ...base, exif: { status: "far", metres: 3400, note: "" } }).decision).toBe("manual_review");
  });

  it("approves with 2 of 3, holds with fewer", () => {
    expect(decide({ ...base, photo: skipped }).decision).toBe("approved");
    expect(decide({ ...base, photo: skipped, batchClaims: 0 }).decision).toBe("manual_review");
    expect(decide({ ...base, ndvi: { ...bare, status: "green" }, rain: { status: "low", mm: 1, note: "" } }).decision).toBe("manual_review");
  });

  it("explains every member in plain sentences, with an outcome last", () => {
    const cases = [
      base,
      { ...base, batchClaims: 0 },
      { ...base, rain: { status: "low", mm: 1, note: "" } as RainCheck },
      { ...base, photo: skipped, lot: { status: "too_early", score: null, note: "" } as LotCheck },
      { ...base, ndvi: { ...bare, status: "green" } as NdviCheck, land: { status: "other", worldCoverClass: 50, note: "" } as LandCheck },
      { ...base, exif: { status: "far", metres: 250, note: "" } as ExifCheck, lot: { status: "healthy", score: 95, note: "" } as LotCheck },
      { ...base, lot: { status: "not_enough_fields", score: null, note: "" } as LotCheck },
      { ...base, lot: { status: "unclear", score: 40, note: "" } as LotCheck },
    ];
    for (const c of cases) {
      const d = decide(c);
      expect(d.members.map((m) => m.reasons.length)).toEqual([2, 3, 2]);
      expect(d.reasons).toHaveLength(8);
      for (const r of d.reasons) expect(r).toMatch(/^[A-Z].*\.$/);
      expect(d.reasons[7]).toMatch(/committee/);
    }
  });
});
