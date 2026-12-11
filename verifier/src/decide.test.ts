import { describe, expect, it } from "vitest";

import { decide, type ExifCheck, type LandCheck, type NdviCheck, type PhotoCheck, type RainCheck } from "./decide.js";

const failed: PhotoCheck = { status: "failed", confidence: 0.9, note: "Bare soil in rows" };
const wet: RainCheck = { status: "adequate", mm: 72.4, note: "" };
const bare: NdviCheck = { status: "not_green", before: 0.2, after: 0.25, scenes: [], note: "" };
const crop: LandCheck = { status: "cropland", worldCoverClass: 40, note: "" };
const noGps: ExifCheck = { status: "none", metres: null, note: "" };
const base = { photo: failed, rain: wet, ndvi: bare, land: crop, exif: noGps, batchClaims: 3, minBatchClaims: 3 };

describe("decide", () => {
  it("approves a failed field with rain and enough claims", () => {
    expect(decide(base).decision).toBe("approved");
  });

  it("sends a confident sprouted photo to manual review", () => {
    const photo: PhotoCheck = { status: "sprouted", confidence: 0.8, note: "" };
    expect(decide({ ...base, photo }).decision).toBe("manual_review");
    // Unsure "sprouted" does not block.
    expect(decide({ ...base, photo: { ...photo, confidence: 0.5 } }).decision).toBe("approved");
  });

  it("sends low rain to manual review", () => {
    const rain: RainCheck = { status: "low", mm: 4, note: "" };
    expect(decide({ ...base, rain }).decision).toBe("manual_review");
  });

  it("sends a batch below the claim minimum to manual review", () => {
    expect(decide({ ...base, batchClaims: 2 }).decision).toBe("manual_review");
  });

  it("approves when the photo check is skipped and rain is unknown", () => {
    const photo: PhotoCheck = { status: "skipped", confidence: 0, note: "No key" };
    const rain: RainCheck = { status: "unknown", mm: null, note: "Down" };
    expect(decide({ ...base, photo, rain }).decision).toBe("approved");
  });

  it("sends a green field, non-cropland or a far-away photo to manual review", () => {
    expect(decide({ ...base, ndvi: { ...bare, status: "green", after: 0.6 } }).decision).toBe("manual_review");
    expect(decide({ ...base, land: { status: "other", worldCoverClass: 50, note: "" } }).decision).toBe("manual_review");
    expect(decide({ ...base, exif: { status: "far", metres: 3400, note: "" } }).decision).toBe("manual_review");
  });

  it("does not block on inconclusive satellite, unknown land cover or a near photo", () => {
    const ndvi: NdviCheck = { status: "inconclusive", before: null, after: null, scenes: [], note: "No clear image" };
    const land: LandCheck = { status: "unknown", worldCoverClass: null, note: "Down" };
    const exif: ExifCheck = { status: "near", metres: 40, note: "" };
    expect(decide({ ...base, ndvi, land, exif }).decision).toBe("approved");
  });

  it("always gives six reasons", () => {
    const cases = [
      base,
      { ...base, batchClaims: 0 },
      { ...base, rain: { status: "low", mm: 1, note: "" } as RainCheck },
      { ...base, photo: { status: "skipped", confidence: 0, note: "x" } as PhotoCheck },
      { ...base, ndvi: { ...bare, status: "green" } as NdviCheck, land: { status: "other", worldCoverClass: 50, note: "" } as LandCheck },
      { ...base, exif: { status: "far", metres: 250, note: "" } as ExifCheck },
    ];
    for (const c of cases) {
      const { reasons } = decide(c);
      expect(reasons).toHaveLength(6);
      for (const r of reasons) expect(r).toMatch(/^[A-Z].*\.$/);
    }
  });
});
