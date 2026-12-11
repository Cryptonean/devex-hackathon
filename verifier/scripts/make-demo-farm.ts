// Precompute the demo farm's checks into samples/demo-farm.json, so a claim
// without a field pin answers at once and the same way every time (like
// samples.json for the sample photos). Live calls, no keys:
//   npx tsx scripts/make-demo-farm.ts
//
// - land cover: ESA WorldCover 2021 at DEMO_FARM (must be cropland);
// - a fixed past planting (1 Sep 2026, the start of the Sep-Nov rains): the
//   Sentinel-2 NDVI check for it, and the rain over days 7-20 after it (both
//   sources must call it adequate);
// - the weather oracle's demo reading: the driest 14 days of Jan-Nov 2026 at
//   the demo farm, each source's total and their mean in tenths of a
//   millimetre (committee members 0 and 1 sign a source each, member 2 the mean).

import { writeFileSync } from "node:fs";

import type { DemoFarm } from "../src/field.js";
import { checkLand } from "../src/landcover.js";
import { DEMO_FARM } from "../src/location.js";
import { checkNdvi } from "../src/ndvi.js";
import { combine, dailyRain, totalOf } from "../src/rain.js";

const OUT = "samples/demo-farm.json";
const PLANTED = Date.parse("2026-09-01T00:00:00Z");
const RAIN_WINDOW = { from: "2026-09-08", to: "2026-09-21" };
const MIN_RAIN_MM = 20;
const SPELL_DAYS = 14;
const YEAR = { from: "2026-01-01", to: "2026-11-30" };
const DAY_MS = 86_400_000;

const at = { lat: DEMO_FARM.lat, lon: DEMO_FARM.lon };
const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
function fail(text: string): never {
  process.stderr.write(`${text}\n`);
  process.exit(1);
}

const land = await checkLand(at);
say(`land: ${land.status} (class ${land.worldCoverClass})`);
if (land.status !== "cropland") fail("DEMO_FARM is not cropland on WorldCover: pick another point");

const ndvi = await checkNdvi(at, PLANTED, { now: Date.now(), timeoutMs: 120_000 });
say(`ndvi: ${ndvi.status}, before ${ndvi.before}, after ${ndvi.after}, ${ndvi.scenes.length} clear scenes`);
if (ndvi.note.includes("stopped after")) fail("The NDVI check timed out: run again");

const rainTotals = (await dailyRain(at, RAIN_WINDOW, { timeoutMs: 30_000 })).map(totalOf);
const rain = combine(rainTotals, MIN_RAIN_MM, RAIN_WINDOW);
say(`rain ${RAIN_WINDOW.from} to ${RAIN_WINDOW.to}: ${rain.status}, ${rainTotals.map((t) => `${t.source} ${t.mm} mm`).join(", ")}`);
if (rain.status !== "adequate" || rainTotals.some((t) => t.mm === null)) fail("Both sources must call the demo rain adequate");

// The driest 14-day spell of the year, by the mean of both sources.
const year = await dailyRain(at, YEAR, { timeoutMs: 30_000 });
if (year.some((s) => s.days === null || s.days.some((d) => d === null))) fail("Incomplete daily rain for the year: run again");
const series = year.map((s) => s.days as number[]);
let best = { start: 0, tenths: [Infinity, Infinity] };
for (let i = 0; i + SPELL_DAYS <= series[0].length; i++) {
  const tenths = series.map((days) => Math.round(days.slice(i, i + SPELL_DAYS).reduce((a, v) => a + v, 0) * 10));
  if (tenths[0] + tenths[1] < best.tenths[0] + best.tenths[1]) best = { start: i, tenths };
}
const day = (offset: number): string => new Date(Date.parse(YEAR.from) + offset * DAY_MS).toISOString().slice(0, 10);
const spell = { from: day(best.start), to: day(best.start + SPELL_DAYS - 1) };
const weather = {
  ...spell,
  rainfall: Math.round((best.tenths[0] + best.tenths[1]) / 2),
  sources: year.map((s, i) => `${s.source} ${(best.tenths[i] / 10).toFixed(1)} mm, ${spell.from} to ${spell.to}`),
  bySource: year.map((s, i) => ({ source: s.source, tenths: best.tenths[i] })),
};
say(`dry spell ${spell.from} to ${spell.to}: ${weather.rainfall / 10} mm (${weather.sources.join("; ")})`);

const demo: DemoFarm = { lat: at.lat, lon: at.lon, plantedAt: PLANTED, rainWindow: RAIN_WINDOW, rainTotals, ndvi, land, weather };
writeFileSync(OUT, `${JSON.stringify(demo, null, 2)}\n`);
say(`Wrote ${OUT}`);
