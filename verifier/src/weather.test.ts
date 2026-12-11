import { memberSeed, publicKeyOf, type Reading, verifySignature } from "devex-hackathon-off-chain";
import { describe, expect, it, vi } from "vitest";

import type { SourceDaily } from "./rain.js";
import {
  geohashCentre,
  geohashEncode,
  ReadingError,
  type ReadingDeps,
  weatherMessage,
  weatherReading,
  windowDays,
} from "./weather.js";

const SEED = "07".repeat(32);
const SCRIPT = "ab".repeat(28);
const NOW = Date.parse("2026-12-11T00:00:00Z");
const DEMO = {
  from: "2026-07-01",
  to: "2026-07-14",
  rainfall: 37,
  sources: ["Open-Meteo 3.6 mm", "NASA POWER 3.8 mm"],
  bySource: [
    { source: "Open-Meteo" as const, tenths: 36 },
    { source: "NASA POWER" as const, tenths: 38 },
  ],
};

// The cross-component test vector: off-chain/src/weather/message.ts and the
// weather validator must produce these same bytes.
const VECTOR = {
  scriptHash: SCRIPT,
  area: "s8p3b",
  windowStart: 1_800_000_000_000,
  windowEnd: 1_800_000_120_000,
  rainfall: 37,
  message:
    "7365656470726f6f662d776561746865722d7631abababababababababababababababababababababababababababab99c09fb385952a8b065e3b6c2fcd486fb151db2225ee09a462cb70aa4dec59aa000001a3185c5000000001a3185e24c00000000000000025",
};

const daily = (om: (number | null)[] | null, power: (number | null)[] | null) =>
  vi.fn(async (): Promise<SourceDaily[]> => [
    { source: "Open-Meteo", days: om, note: om ? "" : "down" },
    { source: "NASA POWER", days: power, note: power ? "" : "down" },
  ]);

function deps(over: Partial<ReadingDeps> = {}): ReadingDeps {
  return { seed: SEED, scriptHash: SCRIPT, demoArea: "s8p3b", demo: DEMO, daily: daily([1, 2], [3, 4]), now: () => NOW, ...over };
}

const q = (area: string, start: number, end: number) => ({ area, windowStart: String(start), windowEnd: String(end) });

describe("weather message", () => {
  it("matches the test vector", () => {
    const v = VECTOR;
    expect(weatherMessage(v.scriptHash, v.area, v.windowStart, v.windowEnd, v.rainfall)).toBe(v.message);
    expect(v.message.startsWith(Buffer.from("seedproof-weather-v1").toString("hex") + SCRIPT)).toBe(true);
    expect(v.message.slice(-48)).toBe(
      (1_800_000_000_000).toString(16).padStart(16, "0") + (1_800_000_120_000).toString(16).padStart(16, "0") + "0000000000000025",
    );
  });

  it("refuses a bad script hash or negative numbers", () => {
    expect(() => weatherMessage("AB".repeat(28), "s8p3b", 0, 1, 0)).toThrow();
    expect(() => weatherMessage(SCRIPT, "s8p3b", 0, 1, -1)).toThrow();
  });

  it("geohash round trip", () => {
    expect(geohashEncode({ lat: 57.64911, lon: 10.40744 }, 11)).toBe("u4pruydqqvj");
    expect(geohashEncode({ lat: 0.34496, lon: 32.71154 })).toBe("s8p3b");
    const c = geohashCentre("s8p3b");
    expect(geohashEncode(c)).toBe("s8p3b");
  });

  it("covers the UTC days of a window", () => {
    expect(windowDays(Date.parse("2026-11-01T22:00:00Z"), Date.parse("2026-11-03T00:00:00Z"))).toEqual({ from: "2026-11-01", to: "2026-11-02" });
  });
});

/** Every reading is its own member's signature over its own rainfall. */
async function signedByMembers(readings: Reading[], area: string, start: number, end: number): Promise<boolean> {
  for (const r of readings) {
    const key = await publicKeyOf(memberSeed(SEED, r.member));
    if (!(await verifySignature(key, weatherMessage(SCRIPT, area, start, end, r.rainfall), r.signature))) return false;
  }
  return true;
}

const values = (readings: Reading[]) => readings.map((r) => [r.member, r.rainfall]);
const sourcesOf = (readings: { source: string }[]) => readings.map((r) => r.source);

describe("weatherReading", () => {
  it("signs the demo dry spell for a short demo-area window, each member its recorded value, and says so", async () => {
    const d = deps();
    const r = await weatherReading(q("s8p3b", NOW - 120_000, NOW - 1), d);
    expect(r).toMatchObject({ area: "s8p3b", sources: DEMO.sources, note: expect.stringMatching(/^Demo reading/) });
    expect(values(r.readings)).toEqual([
      [0, 36],
      [1, 38],
      [2, 37],
    ]);
    expect(d.daily).not.toHaveBeenCalled();
    expect(await signedByMembers(r.readings, "s8p3b", NOW - 120_000, NOW - 1)).toBe(true);
  });

  it("member 0 reads Open-Meteo, member 1 NASA POWER, member 2 their mean, in tenths of mm", async () => {
    const start = Date.parse("2026-11-01T00:00:00Z");
    const end = Date.parse("2026-11-03T00:00:00Z");
    const d = deps({ daily: daily([1.24, 2], [3, 4.01]) });
    const r = await weatherReading(q("s8p3b", start, end), d);
    expect(values(r.readings)).toEqual([
      [0, 32],
      [1, 70],
      [2, 51],
    ]);
    expect(sourcesOf(r.readings)).toEqual(["Open-Meteo", "NASA POWER", "Mean of sources"]);
    expect(r.note).toBeUndefined();
    expect(d.daily).toHaveBeenCalledWith(geohashCentre("s8p3b"), { from: "2026-11-01", to: "2026-11-02" });
    expect(await signedByMembers(r.readings, "s8p3b", start, end)).toBe(true);
    // A signature does not carry over to another member's key.
    const swapped = [{ ...r.readings[0], member: 1 }];
    expect(await signedByMembers(swapped, "s8p3b", start, end)).toBe(false);
  });

  it("a source with missing days leaves its member out, and member 2 too: 2 of 3 never rests on one feed", async () => {
    const start = Date.parse("2026-11-01T00:00:00Z");
    const end = Date.parse("2026-11-03T00:00:00Z");
    const r = await weatherReading(q("s8p3b", start, end), deps({ daily: daily([1, null], [3, 4]) }));
    expect(values(r.readings)).toEqual([[1, 70]]);
    expect(r.note).toMatch(/Open-Meteo/);
    expect(r.note).toMatch(/member 2/);
    const down = await weatherReading(q("s8p3b", start, end), deps({ daily: daily([1, 2], null) }));
    expect(values(down.readings)).toEqual([[0, 30]]);
    const demo = { ...DEMO, bySource: DEMO.bySource.slice(0, 1) };
    const oneSourceDemo = await weatherReading(q("s8p3b", NOW - 120_000, NOW - 1), deps({ demo }));
    expect(values(oneSourceDemo.readings)).toEqual([[0, 36]]);
  });

  it("refuses unfinished windows, no complete source, bad input and a server without the script", async () => {
    const start = Date.parse("2026-11-01T00:00:00Z");
    const end = Date.parse("2026-11-03T00:00:00Z");
    const status = async (p: Promise<unknown>) => p.then(() => 200, (e: ReadingError) => e.status);
    expect(await status(weatherReading(q("s8p3b", NOW - 60_000, NOW + 60_000), deps()))).toBe(409);
    expect(await status(weatherReading(q("s8p3b", start, end), deps({ daily: daily([1, null], null) })))).toBe(409);
    expect(await status(weatherReading(q("s8p3b", start, end), deps({ daily: daily([1], [3]) })))).toBe(409);
    expect(await status(weatherReading(q("SBR2V", start, end), deps()))).toBe(400);
    expect(await status(weatherReading(q("s8p3b", end, start), deps()))).toBe(400);
    expect(await status(weatherReading({ area: "s8p3b", windowStart: "1e3", windowEnd: "5" }, deps()))).toBe(400);
    expect(await status(weatherReading(q("s8p3b", 0, NOW), deps()))).toBe(400);
    expect(await status(weatherReading(q("s8p3b", start, end), deps({ scriptHash: "" })))).toBe(503);
  });
});
