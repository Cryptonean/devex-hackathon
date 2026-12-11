import { describe, expect, it } from "vitest";

import { fetchLots, fieldOutcome, greenUpPosition, type Lot, lotSentence, parseLot, pickDemoLot } from "./lots";

const field = (greenUp: number | null, status: string) => ({ lat: 0.34, lon: 32.71, greenUp, before: 0.1, after: 0.1, status });
const lot = (over: Record<string, unknown> = {}) => ({
  batchName: "demo-lot-a",
  status: "flagged",
  score: 25,
  fields: [field(0.01, "not_green"), field(-0.02, "not_green"), field(0.3, "green")],
  controls: [field(0.32, "green"), field(0.28, "green"), field(0.02, "not_green")],
  method: "Sentinel-2 NDVI green-up, 3 to 8 weeks after planting",
  demo: true,
  anchorTx: null,
  ...over,
});

describe("reading a seed lot", () => {
  it("keeps every part the screen shows", () => {
    const l = parseLot(lot({ anchorTx: "ab".repeat(32) }));
    expect(l.status).toBe("flagged");
    expect(l.score).toBe(25);
    expect(l.fields).toHaveLength(3);
    expect(l.controls[0]).toEqual(field(0.32, "green"));
    expect(l.anchorTx).toBe("ab".repeat(32));
  });

  it("refuses an unknown status or a broken field", () => {
    expect(() => parseLot(lot({ status: "great" }))).toThrow("cannot read");
    expect(() => parseLot(lot({ fields: [{ lat: "x" }] }))).toThrow("cannot read");
    expect(() => parseLot(lot({ anchorTx: "not a hash" }))).toThrow("cannot read");
  });

  it("keeps a field's planting time when the server sends one", () => {
    const l = parseLot(lot({ fields: [{ ...field(0, "not_green"), plantedAt: 1_788_220_800_000 }] }));
    expect(l.fields[0]!.plantedAt).toBe(1_788_220_800_000);
  });
});

describe("fetchLots", () => {
  it("reads a full list", async () => {
    const fakeFetch = (async () => new Response(JSON.stringify({ lots: [lot()] }))) as typeof fetch;
    const lots = await fetchLots({ fetch: fakeFetch, baseUrl: "http://v" });
    expect(lots.map((l) => l.batchName)).toEqual(["demo-lot-a"]);
  });

  it("fetches each lot the list only names", async () => {
    const urls: string[] = [];
    const fakeFetch = (async (u: string) => {
      urls.push(u);
      if (u.endsWith("/api/lots")) return new Response(JSON.stringify([{ batchName: "lot b", status: "healthy", score: 90 }]));
      return new Response(JSON.stringify(lot({ batchName: "lot b", status: "healthy" })));
    }) as typeof fetch;
    const lots = await fetchLots({ fetch: fakeFetch, baseUrl: "http://v" });
    expect(urls).toEqual(["http://v/api/lots", "http://v/api/lots/lot%20b"]);
    expect(lots[0]!.status).toBe("healthy");
  });
});

describe("showing a lot", () => {
  it("sorts each field into greened, bare or no result", () => {
    expect(fieldOutcome(field(0.3, "green"))).toBe("greened");
    expect(fieldOutcome(field(0.01, "not_green"))).toBe("bare");
    expect(fieldOutcome(field(null, "inconclusive"))).toBe("unknown");
  });

  it("places green-up on the chart, clamped to its ends", () => {
    expect(greenUpPosition(-0.2)).toBe(0);
    expect(greenUpPosition(0.6)).toBe(1);
    expect(greenUpPosition(0.2)).toBeCloseTo(0.5);
    expect(greenUpPosition(5)).toBe(1);
    expect(greenUpPosition(-1)).toBe(0);
  });

  it("explains each status in one sentence", () => {
    expect(lotSentence("flagged")).toBe("Fields sown from this lot stayed bare while nearby fields greened after the same rain.");
    expect(lotSentence("healthy")).toMatch(/greened/);
    expect(lotSentence("too_early")).toMatch(/3 weeks/);
    expect(lotSentence("not_enough_fields")).toMatch(/3 fields/);
    expect(lotSentence("unclear")).toMatch(/single out/);
  });

  it("reads a lot the verifier could not call either way", () => {
    expect(parseLot(lot({ status: "unclear", score: 60 })).status).toBe("unclear");
  });

  it("picks the flagged demo lot for the one-click demo", () => {
    const lots = [parseLot(lot({ batchName: "a", status: "healthy" })), parseLot(lot({ batchName: "b" })), parseLot(lot({ batchName: "c", demo: false }))];
    expect(pickDemoLot(lots)?.batchName).toBe("b");
    expect(pickDemoLot(lots.slice(0, 1))?.batchName).toBe("a");
    expect(pickDemoLot([] as Lot[])).toBeUndefined();
  });
});
