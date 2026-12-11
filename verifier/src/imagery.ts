import { readFileSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import proj4 from "proj4";

import type { NdviCheck } from "./decide.js";
import { openCog, type OpenImage, type RasterImage } from "./landcover.js";
import type { LatLon } from "./location.js";
import { CLEAR_SCL, ndviWindows, search, type StacItem, utmOf } from "./ndvi.js";

// What the satellite member saw: a 64×64 crop (640 m) around the field pin
// from the same Sentinel-2 L2A scenes the NDVI check used (the last clear one
// before planting, the greenest one 3-8 weeks after), as true colour (the TCI
// image) and as NDVI per 10 m pixel, clouds masked by the scene
// classification. Demo fields are precomputed in samples/imagery/; a live
// answer for a finished season is kept under data/imagery/, which is capped.

export const CREDIT = "Contains modified Copernicus Sentinel data 2026, processed by Seedproof";
const SIZE = 64;
const HALF = SIZE / 2;
export const IMAGERY_TIMEOUT_MS = 20_000;
const DAY_MS = 86_400_000;
/** NDVI byte for a masked pixel. */
const MASKED = -128;

export type Scene = {
  date: string;
  sceneId: string;
  /** Share of the crop's pixels that are clear (0 to 1). */
  cloudFree: number;
  width: 64;
  height: 64;
  metresPerPixel: 10;
  /** The field pin in pixels from the crop's top-left corner. */
  pin: { x: number; y: number };
  /** width × height × 3 bytes, row by row, R G B: base64. */
  rgb: string;
  /** width × height Int8, NDVI × 100, -128 masked: base64. */
  ndvi: string;
};

export type Imagery = { before: Scene | null; after: Scene | null; credit: string };

const bandsOf = async (image: RasterImage, window: number[], signal: AbortSignal): Promise<ArrayLike<number>[]> =>
  (await image.readRasters({ window, signal })) as ArrayLike<number>[];
const round2 = (v: number): number => Math.round(v * 100) / 100;

/** One scene's crop around `at`. */
export async function cropScene(item: StacItem, at: LatLon, open: OpenImage, signal: AbortSignal): Promise<Scene> {
  if (!item.visual) throw new Error("This scene has no true-colour image");
  const visual = item.visual;
  const [x, y] = proj4(utmOf(item.epsg)).forward([at.lon, at.lat]);
  const [red, scl] = await Promise.all([open(item.red, signal), open(item.scl, signal)]);
  const [ox, oy] = red.getOrigin();
  const [rx, ry] = red.getResolution();
  const fx = (x - ox) / rx;
  const fy = (y - oy) / ry;
  const col = Math.floor(fx) - HALF;
  const row = Math.floor(fy) - HALF;
  const window = [col, row, col + SIZE, row + SIZE];

  // The 20 m class under each 10 m pixel's centre.
  const [sox, soy] = scl.getOrigin();
  const [srx, sry] = scl.getResolution();
  const sclCol = (i: number) => Math.floor((ox + (col + i + 0.5) * rx - sox) / srx);
  const sclRow = (j: number) => Math.floor((oy + (row + j + 0.5) * ry - soy) / sry);
  const sw = [sclCol(0), sclRow(0), sclCol(SIZE - 1) + 1, sclRow(SIZE - 1) + 1];
  const sWidth = sw[2] - sw[0];

  const [[classes], [r], [n], tci] = await Promise.all([
    bandsOf(scl, sw, signal),
    bandsOf(red, window, signal),
    open(item.nir, signal).then((image) => bandsOf(image, window, signal)),
    open(visual, signal).then((image) => bandsOf(image, window, signal)),
  ]);

  const rgb = new Uint8Array(SIZE * SIZE * 3);
  const ndvi = new Int8Array(SIZE * SIZE).fill(MASKED);
  let clear = 0;
  for (let j = 0; j < SIZE; j++) {
    for (let i = 0; i < SIZE; i++) {
      const k = j * SIZE + i;
      for (let b = 0; b < 3; b++) rgb[k * 3 + b] = tci[b]?.[k] ?? 0;
      if (!CLEAR_SCL.has(classes[(sclRow(j) - sw[1]) * sWidth + (sclCol(i) - sw[0])])) continue;
      clear += 1;
      if (!(r[k] > 0 && n[k] > 0)) continue;
      const rr = r[k] * 1e-4 - item.offset;
      const nn = n[k] * 1e-4 - item.offset;
      if (rr + nn > 0) ndvi[k] = Math.max(-100, Math.min(100, Math.round((100 * (nn - rr)) / (nn + rr))));
    }
  }
  return {
    date: item.date,
    sceneId: item.id,
    cloudFree: round2(clear / (SIZE * SIZE)),
    width: SIZE,
    height: SIZE,
    metresPerPixel: 10,
    pin: { x: round2(fx - col), y: round2(fy - row) },
    rgb: Buffer.from(rgb).toString("base64"),
    ndvi: Buffer.from(ndvi.buffer).toString("base64"),
  };
}

/** The NDVI check's own scenes: the last clear one before planting and the greenest after. */
export function pickDates(n: NdviCheck): { before: string | null; after: string | null } {
  const before = n.scenes.filter((s) => s.when === "before").at(-1)?.date ?? null;
  const after = n.scenes.filter((s) => s.when === "after").sort((a, b) => b.ndvi - a.ndvi)[0]?.date ?? null;
  return { before, after };
}

/** `complete` is false when a scene the NDVI check found could not be read (do not keep the answer). */
export async function imageryFor(
  at: LatLon,
  plantedAt: number,
  o: { ndvi: (at: LatLon, plantedAt: number) => Promise<NdviCheck>; fetch?: typeof fetch; open?: OpenImage; timeoutMs?: number },
): Promise<{ imagery: Imagery; complete: boolean }> {
  const n = await o.ndvi(at, plantedAt);
  const dates = pickDates(n);
  let complete = !n.note.includes("stopped after");
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), o.timeoutMs ?? IMAGERY_TIMEOUT_MS);
  const sceneOn = async (date: string | null): Promise<Scene | null> => {
    if (!date) return null;
    try {
      const from = Date.parse(`${date}T00:00:00Z`);
      const items = await search(at, { from, to: from + DAY_MS - 1 }, true, o.fetch ?? fetch, limit.signal);
      const item = items.find((i) => i.visual);
      if (!item) throw new Error(`No true-colour image on ${date}`);
      return await cropScene(item, at, o.open ?? openCog, limit.signal);
    } catch {
      complete = false;
      return null;
    }
  };
  try {
    const [before, after] = await Promise.all([sceneOn(dates.before), sceneOn(dates.after)]);
    return { imagery: { before, after, credit: CREDIT }, complete };
  } finally {
    clearTimeout(timer);
  }
}

export class ImageryError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 503,
  ) {
    super(message);
    this.name = "ImageryError";
  }
}

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const fileOf = (at: LatLon): string => `${at.lat.toFixed(5)}_${at.lon.toFixed(5)}`;
/** The 10 m grid point of a pin: 4 decimals, about 11 m. */
const gridOf = (at: LatLon): LatLon => ({ lat: Number(at.lat.toFixed(4)), lon: Number(at.lon.toFixed(4)) });
const gridName = (at: LatLon): string => `${at.lat.toFixed(4)}_${at.lon.toFixed(4)}`;

/** Kept answers on disk, at most (about 44 kB each): the oldest written go first. */
export const MAX_KEPT_FILES = 2_000;
export const MAX_KEPT_BYTES = 100 * 1024 * 1024;

/** A JSON file, or null when there is none. */
function readJson(path: string): Imagery | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Imagery;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

/** Delete the oldest kept answers (by write time) past `maxFiles` files or `maxBytes` bytes. */
async function trimKept(dir: string, maxFiles: number, maxBytes: number): Promise<void> {
  const names = (await readdir(dir)).filter((n) => n.endsWith(".json"));
  // A file another trim just deleted has no stat: it is gone already.
  const stats = await Promise.all(names.map((name) => stat(join(dir, name)).then((s) => ({ name, size: s.size, at: s.mtimeMs }), () => null)));
  const newest = stats.filter((f) => f !== null).sort((a, b) => b.at - a.at);
  let bytes = 0;
  const drop: string[] = [];
  for (const [i, f] of newest.entries()) {
    bytes += f.size;
    if (i >= maxFiles || bytes > maxBytes) drop.push(f.name);
  }
  await Promise.all(drop.map((name) => rm(join(dir, name), { force: true })));
}

/**
 * Imagery for a field: a demo field's stored images (whatever the planting,
 * as the claim check does for the demo farm), else a kept answer, else a live
 * read, at most `maxLive` at a time. Live answers are worked out for the
 * pin's 10 m grid point and kept by it and the planting day, so every pin in
 * one grid cell gets the same answer; the disk keeps at most
 * MAX_KEPT_FILES answers or MAX_KEPT_BYTES.
 */
export function createImagery(d: {
  samplesDir: string;
  cacheDir: string;
  compute: (at: LatLon, plantedAt: number) => Promise<{ imagery: Imagery; complete: boolean }>;
  now: () => number;
  maxLive?: number;
  maxKeptFiles?: number;
  maxKeptBytes?: number;
  log?: (message: string) => void;
}): (at: LatLon, plantedAt: number | null) => Promise<Imagery> {
  // ponytail: in-memory answers for unfinished seasons, dropped wholesale past 500 entries.
  const memory = new Map<string, Promise<Imagery>>();
  let live = 0;
  const trim = (): void =>
    void trimKept(d.cacheDir, d.maxKeptFiles ?? MAX_KEPT_FILES, d.maxKeptBytes ?? MAX_KEPT_BYTES).catch((e: unknown) =>
      d.log?.(`Imagery cache trim failed: ${e instanceof Error ? e.message : String(e)}`),
    );

  return async (at, plantedAt) => {
    const sample = readJson(join(d.samplesDir, `${fileOf(at)}.json`));
    if (sample) return sample;
    if (plantedAt === null) throw new ImageryError("Give plantedAt (POSIX milliseconds) for a field that is not a demo field", 400);
    const now = d.now();
    const after = ndviWindows(plantedAt, now).after;
    const final = after !== null && after.to < now;
    const point = gridOf(at);
    const path = join(d.cacheDir, `${gridName(point)}_${day(plantedAt)}.json`);
    const kept = final ? readJson(path) : null;
    if (kept) return kept;

    const key = `${gridName(point)}_${day(plantedAt)}_${final ? "final" : day(now)}`;
    const known = memory.get(key);
    if (known) return known;
    if (live >= (d.maxLive ?? 3)) throw new ImageryError("Satellite images are busy right now: try again in a minute", 503);
    live += 1;
    const read = d
      .compute(point, plantedAt)
      .then(async ({ imagery, complete }) => {
        if (!complete) memory.delete(key);
        else if (final) {
          await mkdir(d.cacheDir, { recursive: true });
          await writeFile(`${path}.tmp`, JSON.stringify(imagery));
          await rename(`${path}.tmp`, path);
          trim();
        }
        return imagery;
      })
      .finally(() => {
        live -= 1;
      });
    if (memory.size > 500) memory.clear();
    memory.set(key, read);
    read.catch(() => memory.delete(key));
    return read;
  };
}
