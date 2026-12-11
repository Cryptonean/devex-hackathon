// Precompute the demo Seed-Lot Index into samples/demo-lots.json, and the
// satellite crops of the demo farm and of the demo lots' fields into
// samples/imagery/, so the demo answers at once. Live calls, no keys:
//   npx tsx scripts/make-demo-lots.ts
//
// Real: the fields are ESA WorldCover cropland points within 5 km of the demo
// farm (plus the demo farm), each with the claim check's Sentinel-2 green-up
// for the demo farm's planting (1 Sep 2026). Simulated: which fields belong to
// which seed lot. Lot A takes the fields that did not green up, lot B fields
// that did; each lot's controls are all the other points. Statuses and scores
// then come from the same rule the live index uses (gradeLot), so a lot is
// flagged only if the real numbers say so.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { asciiHex } from "devex-hackathon-off-chain";

import type { NdviCheck } from "../src/decide.js";
import type { DemoFarm } from "../src/field.js";
import { imageryFor } from "../src/imagery.js";
import { croplandNear } from "../src/landcover.js";
import { DEMO_FARM, type LatLon } from "../src/location.js";
import { type FieldResult, fieldResult, gradeLot, GREEN_UP_METHOD, type Lot, LOT_RULE } from "../src/lots.js";
import { metresBetween } from "../src/exif.js";
import { checkNdvi } from "../src/ndvi.js";

const OUT = "samples/demo-lots.json";
const IMAGERY_DIR = "samples/imagery";
const POINTS = 40;
const LOT_SIZE = 5;
const PARALLEL = 4;
const TIMEOUT_MS = 120_000;

const say = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
function fail(text: string): never {
  process.stderr.write(`${text}\n`);
  process.exit(1);
}

const farm = JSON.parse(readFileSync("samples/demo-farm.json", "utf8")) as DemoFarm;
const PLANTED = farm.plantedAt;
const centre: LatLon = { lat: DEMO_FARM.lat, lon: DEMO_FARM.lon };
const day = new Date(PLANTED).toISOString().slice(0, 10);

/** The NDVI check, run again once if it ran out of time. */
async function ndvi(at: LatLon): Promise<NdviCheck> {
  const once = () => checkNdvi(at, PLANTED, { now: Date.now(), timeoutMs: TIMEOUT_MS });
  const first = await once();
  return first.note.includes("stopped after") ? once() : first;
}

async function mapLimit<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return out;
}

const points = await croplandNear(centre, POINTS, { timeoutMs: TIMEOUT_MS });
say(`${points.length} cropland points within 5 km of the demo farm`);
const checked = await mapLimit(points, async (at) => {
  const result = fieldResult({ ...at, plantedAt: PLANTED }, await ndvi(at));
  say(`  ${at.lat.toFixed(5)}, ${at.lon.toFixed(5)}: ${result.status}, NDVI ${result.before} -> ${result.after}`);
  return result;
});
// The demo farm's own stored check is for the same planting.
const all: FieldResult[] = [fieldResult({ ...centre, plantedAt: PLANTED }, farm.ndvi), ...checked];
const byDistance = (a: FieldResult, b: FieldResult) => metresBetween(a, centre) - metresBetween(b, centre);
const bare = all.filter((r) => r.status === "not_green").sort(byDistance);
const green = all.filter((r) => r.status === "green").sort(byDistance);
const unclear = all.filter((r) => r.status === "inconclusive").length;
say(`demo farm + points: ${green.length} green, ${bare.length} not green, ${unclear} inconclusive`);
if (bare.length + green.length < 6) fail("Too few points with a result to make two lots: run again");

// With fewer than 3 bare fields no lot can be flagged: then both lots are
// plain neighbour groups, nearest first, and graded as they come.
const split = bare.length >= 3 && green.length >= 3;
const judged = [...all.filter((r) => r.status !== "inconclusive")].sort(byDistance);
const lotA = split ? bare.slice(0, LOT_SIZE) : judged.slice(0, LOT_SIZE);
const lotB = split ? green.slice(0, LOT_SIZE) : judged.slice(LOT_SIZE, 2 * LOT_SIZE);
say(split ? "split: lot A = fields that stayed bare, lot B = fields that greened" : "no bare/green split in the real data: lots are neighbour groups");

const shown = (n: number) => n.toFixed(0);
function lot(name: string, fields: FieldResult[], how: string): Lot {
  const controls = all.filter((r) => !fields.includes(r));
  const { status, score } = gradeLot(fields, controls);
  const method =
    `Demo lot: real data, simulated lot. The fields are ESA WorldCover cropland points within 5 km of the demo farm near Mukono, Uganda, ` +
    `each judged on real Sentinel-2 images for a planting on ${day}. Which fields belong to this lot is simulated: ${how} ` +
    `Its ${shown(controls.length)} controls are all the other points. ${GREEN_UP_METHOD} ${LOT_RULE}`;
  say(`${name}: ${status}, score ${score}, ${fields.length} fields, ${controls.length} controls`);
  return { batchName: asciiHex(name), status, score, fields, controls, method, demo: true, anchorTx: null };
}
const lots = [
  lot("Demo lot A", lotA, split ? "the demo grouped fields that did not green up." : "the demo grouped the fields nearest the demo farm."),
  lot("Demo lot B", lotB, split ? "the demo grouped fields that greened." : "the demo grouped the next nearest fields."),
];
writeFileSync(OUT, `${JSON.stringify(lots, null, 2)}\n`);
say(`Wrote ${OUT}`);

// ---- Imagery: the demo farm (its stored check picks the scenes) and every
// point the Seed lots screen can open: lot fields and controls.
mkdirSync(IMAGERY_DIR, { recursive: true });
const pointKey = (p: LatLon): string => `${p.lat.toFixed(5)}_${p.lon.toFixed(5)}`;
const others = new Map(
  lots
    .flatMap((l) => [...l.fields, ...l.controls])
    .filter((f) => f.lat !== centre.lat || f.lon !== centre.lon)
    .map((f) => [pointKey(f), { lat: f.lat, lon: f.lon }] as const),
);
const targets: { at: LatLon; check: (at: LatLon) => Promise<NdviCheck> }[] = [
  { at: centre, check: async () => farm.ndvi },
  ...[...others.values()].map((at) => ({ at, check: ndvi })),
];
const missing: string[] = [];
await mapLimit(targets, async ({ at, check }) => {
  const name = `${at.lat.toFixed(5)}_${at.lon.toFixed(5)}`;
  const read = () => imageryFor(at, PLANTED, { ndvi: check, timeoutMs: TIMEOUT_MS });
  let r = await read();
  if (!r.complete) r = await read();
  if (!r.complete) missing.push(name);
  writeFileSync(`${IMAGERY_DIR}/${name}.json`, JSON.stringify(r.imagery));
  say(`  imagery ${name}: before ${r.imagery.before?.date ?? "none"}, after ${r.imagery.after?.date ?? "none"}${r.complete ? "" : " (incomplete)"}`);
});
if (missing.length) fail(`Imagery incomplete for ${missing.join(", ")}: run again`);
say(`Wrote ${targets.length} images to ${IMAGERY_DIR}/`);
