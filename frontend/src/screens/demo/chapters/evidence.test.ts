import { describe, expect, it } from "vitest";

import type { ClaimResult } from "../../../lib/claim";
import { DEMO_FIELD } from "../../../lib/location";
import { parseLot } from "../../../lib/lots";
import {
  greenedCount,
  memberView,
  parsePhoto,
  parseRain,
  parseSatellite,
  photoText,
  plotLot,
  quorumOf,
  rainFraction,
  rainText,
  rainWindowText,
  satText,
} from "./evidence";
import sample from "./fixture.json";

// The real answer of the 11 Dec run, and the other sentences decide.ts writes.
const claim = sample.steps.claim.claim as ClaimResult;
const reasonsOf = (member: number) => claim.committee!.members.find((m) => m.member === member)!.reasons;

describe("satellite", () => {
  it("reads the real answer: bare, NDVI 0.10 then 0.08", () => {
    const e = parseSatellite(reasonsOf(1));
    expect(e).toEqual({ status: "not_green", before: 0.1, after: 0.08 });
    expect(satText(e)).toEqual({ title: "The field is still bare", sub: "NDVI 0.10, then 0.08: no green-up" });
  });

  it("reads a field that turned green, and missing values", () => {
    expect(parseSatellite(["Satellite images show the field turning green after planting (NDVI 0.12 before planting, 0.45 after)."])).toEqual({
      status: "green",
      before: 0.12,
      after: 0.45,
    });
    const e = parseSatellite(["Satellite images show no green-up after planting (NDVI none before planting, -0.03 after)."]);
    expect(e).toEqual({ status: "not_green", before: null, after: -0.03 });
    expect(satText(e).sub).toBe("NDVI not seen, then -0.03: no green-up");
  });

  it("reads an inconclusive check, and says so when there is none", () => {
    expect(parseSatellite(["Satellite images could not settle whether the field turned green. Too cloudy."])?.status).toBe("inconclusive");
    expect(parseSatellite(["Something else."])).toBeUndefined();
    expect(satText(undefined).title).toBe("No satellite reading");
  });
});

describe("rain", () => {
  it("reads the real answer: both sources and the dates", () => {
    const e = parseRain(reasonsOf(2));
    expect(e).toEqual({
      status: "adequate",
      mm: 70.7,
      days: 14,
      sources: { "Open-Meteo": 70.7, "NASA POWER": 176.2 },
      window: { from: "2026-09-08", to: "2026-09-21" },
    });
    expect(rainText(e).title).toBe("Enough rain fell");
    expect(rainWindowText(e)).toBe("Rain over 14 days, 8 Sep to 21 Sep 2026.");
  });

  it("reads low rain, a missing source and an unchecked rain", () => {
    const low = parseRain([
      "There was too little rain for seed to sprout (12 mm in 14 days). Open-Meteo 12 mm, 2026-09-08 to 2026-09-21; NASA POWER answered with an error (500).",
    ]);
    expect(low).toMatchObject({ status: "low", mm: 12, sources: { "Open-Meteo": 12 } });
    expect(low?.sources["NASA POWER"]).toBeUndefined();
    expect(rainText(low).title).toBe("Too little rain");
    const unknown = parseRain(["Rainfall could not be checked. Open-Meteo took too long to answer; NASA POWER gave no daily rainfall."]);
    expect(unknown).toMatchObject({ status: "unknown", mm: null, sources: {} });
    expect(rainWindowText(unknown)).toBeUndefined();
  });

  it("puts the bars on the 180 mm axis, stopping at the end", () => {
    expect(rainFraction(70.7)).toBeCloseTo(0.393, 3);
    expect(rainFraction(20)).toBeCloseTo(0.111, 3);
    expect(rainFraction(400)).toBe(1);
  });
});

describe("photo", () => {
  it("reads the real answer: did not sprout, 95% sure", () => {
    const e = parsePhoto(reasonsOf(0));
    expect(e).toEqual({ status: "failed", percent: 95 });
    expect(photoText(e)).toEqual({ title: "Seed did not sprout", sub: "Photo AI, 95% sure" });
  });

  it("reads sprouted, unsure, unclear and skipped", () => {
    expect(parsePhoto(["The photo looks like the seed sprouted (88% sure). Green shoots."])).toEqual({ status: "sprouted", percent: 88 });
    expect(parsePhoto(["The photo may show sprouted seed, but the check is unsure (40%)."])).toEqual({ status: "unsure", percent: 40 });
    expect(parsePhoto(["The photo check could not tell whether the seed sprouted."])).toEqual({ status: "unclear", percent: null });
    expect(parsePhoto(["The photo check was skipped. No photo was sent with this claim."])?.status).toBe("skipped");
    expect(photoText(undefined).title).toBe("No photo reading");
  });
});

describe("the committee", () => {
  it("each member of the real answer signed", () => {
    for (const m of [0, 1, 2] as const) expect(memberView(claim, m)).toMatchObject({ signed: true, status: "Signed", tone: "ok" });
    expect(quorumOf(claim)).toEqual({ need: 2, of: 3 });
  });

  it("a member that rejects or abstains does not sign", () => {
    const held: ClaimResult = {
      ...claim,
      decision: "manual_review",
      votes: [],
      committee: {
        quorum: 2,
        members: [
          { member: 0, name: "Photo AI", vote: "reject", reasons: ["The photo looks like the seed sprouted (88% sure)."] },
          { member: 1, name: "Satellite", vote: "abstain", reasons: ["Satellite images could not settle whether the field turned green."] },
          { member: 2, name: "Weather and records", vote: "approve", reasons: reasonsOf(2) },
        ],
      },
    };
    expect(memberView(held, 0)).toMatchObject({ signed: false, status: "Rejects", tone: "no" });
    expect(memberView(held, 1)).toMatchObject({ signed: false, status: "Abstains", tone: "soft" });
    expect(memberView(held, 2)).toMatchObject({ signed: false, status: "Approves", tone: "soft" });
  });

  it("an answer without a committee falls back to its own reasons and the deployed quorum", () => {
    const old: ClaimResult = { id: "x", decision: "approved", reasons: claim.reasons, evidence: "00" };
    expect(memberView(old, 1)).toMatchObject({ signed: false, status: "No vote" });
    expect(parseSatellite(memberView(old, 1).reasons)?.before).toBe(0.1);
    expect(quorumOf(undefined)).toEqual({ need: 2, of: 3 });
  });
});

describe("the seed lot", () => {
  const lot = parseLot(sample.steps.lot.lot);

  it("counts the real lot: 0 of 5 greened, 9 of 13 nearby", () => {
    expect([greenedCount(lot.fields), lot.fields.length]).toEqual([0, 5]);
    expect([greenedCount(lot.controls), lot.controls.length]).toEqual([9, 13]);
  });

  it("plots every field inside the map and marks the farmer's", () => {
    const dots = plotLot(lot, DEMO_FIELD);
    expect(dots).toHaveLength(18);
    for (const d of dots) {
      expect(d.x).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(d.x).toBeLessThanOrEqual(90 + 1e-9);
      expect(d.y).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(d.y).toBeLessThanOrEqual(90 + 1e-9);
    }
    expect(dots.filter((d) => d.me)).toEqual([expect.objectContaining({ lot: true, outcome: "bare" })]);
    expect(plotLot({ ...lot, fields: [], controls: [] }, DEMO_FIELD)).toEqual([]);
  });
});
