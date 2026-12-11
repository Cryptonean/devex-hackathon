import proj4 from "proj4";

import type { NdviCheck } from "./decide.js";
import { messageOf } from "./http.js";
import { openCog, type OpenImage, type RasterImage } from "./landcover.js";
import type { LatLon } from "./location.js";

// Did the field turn green after planting? Sentinel-2 L2A from Element84's
// Earth Search (no key), read as COGs with small windows: the scene
// classification (SCL, 20 m) masks clouds per pixel (classes 4-7 are clear),
// then red and near-infrared (10 m) give NDVI over the clear pixels of a 5×5
// block (50 m) at the field pin. Baseline: clear images in the 60 days before
// planting (their mean). After: the highest of the clear images 3-8 weeks
// after planting. A rise of 0.15 or more, or 0.35 or more after, is "green"
// and contradicts a failed-seed claim. No clear image after: "inconclusive".

const STAC_URL = "https://earth-search.aws.element84.com/v1/search";
const COG_HOST = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/";
export const NDVI_TIMEOUT_MS = 15_000;
export const GREEN_RISE = 0.15;
export const GREEN_LEVEL = 0.35;
const DAY_MS = 86_400_000;
const BEFORE_DAYS = 60;
const AFTER_FROM_DAYS = 21;
const AFTER_TO_DAYS = 56;
const MAX_TILE_CLOUD = 60;
const CANDIDATES = 12;
const WANT_CLEAR = 4;
const BLOCK = 5;
/** At least half the block's pixels must be clear. */
const MIN_CLEAR_PIXELS = 13;
export const CLEAR_SCL = new Set([4, 5, 6, 7]);

type Scene = NdviCheck["scenes"][number];
export type StacItem = {
  id: string;
  date: string;
  epsg: number;
  offset: number;
  red: string;
  nir: string;
  scl: string;
  /** The true-colour image (TCI), when the item has one. */
  visual: string | null;
};
export type Window = { from: number; to: number };

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export function ndviWindows(plantedAt: number, now: number): { before: Window; after: Window | null } {
  const before = { from: plantedAt - BEFORE_DAYS * DAY_MS, to: plantedAt };
  const afterFrom = plantedAt + AFTER_FROM_DAYS * DAY_MS;
  const after = now <= afterFrom ? null : { from: afterFrom, to: Math.min(plantedAt + AFTER_TO_DAYS * DAY_MS, now) };
  return { before, after };
}

const isCog = (href: unknown): href is string => typeof href === "string" && href.startsWith(COG_HOST) && href.endsWith(".tif");

/** STAC features as items we can read; anything off the Sentinel COG bucket is dropped. One per date. */
export function parseItems(body: unknown): StacItem[] {
  const features = (body as { features?: unknown })?.features;
  if (!Array.isArray(features)) return [];
  const byDate = new Map<string, StacItem>();
  for (const f of features as {
    id?: unknown;
    properties?: Record<string, unknown>;
    assets?: Record<string, { href?: unknown } | undefined>;
  }[]) {
    const p = f?.properties ?? {};
    const code = typeof p["proj:code"] === "string" ? Number((p["proj:code"] as string).replace(/^EPSG:/, "")) : NaN;
    const epsg = typeof p["proj:epsg"] === "number" ? p["proj:epsg"] : code;
    const date = typeof p.datetime === "string" ? p.datetime.slice(0, 10) : "";
    const red = f?.assets?.red?.href;
    const nir = f?.assets?.nir?.href;
    const scl = f?.assets?.scl?.href;
    const visual = f?.assets?.visual?.href;
    const utm = (epsg >= 32601 && epsg <= 32660) || (epsg >= 32701 && epsg <= 32760);
    if (!utm || !/^\d{4}-\d\d-\d\d$/.test(date) || !isCog(red) || !isCog(nir) || !isCog(scl) || byDate.has(date)) continue;
    // Since processing baseline 04.00 the bands carry a -0.1 offset unless Earth Search removed it.
    const applied = p["earthsearch:boa_offset_applied"] ?? p["earth_search:boa_offset_applied"];
    const offset = applied === true ? 0 : 0.1;
    const id = typeof f?.id === "string" ? f.id : "";
    byDate.set(date, { id, date, epsg, offset, red, nir, scl, visual: isCog(visual) ? visual : null });
  }
  return [...byDate.values()];
}

/** Sentinel-2 L2A items over `at` in `w`: newest first, or least cloudy first. */
export async function search(at: LatLon, w: Window, newestFirst: boolean, f: typeof fetch, signal: AbortSignal): Promise<StacItem[]> {
  const res = await f(STAC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      collections: ["sentinel-2-l2a"],
      intersects: { type: "Point", coordinates: [at.lon, at.lat] },
      datetime: `${new Date(w.from).toISOString()}/${new Date(w.to).toISOString()}`,
      query: { "eo:cloud_cover": { lt: MAX_TILE_CLOUD } },
      sortby: [newestFirst ? { field: "properties.datetime", direction: "desc" } : { field: "properties.eo:cloud_cover", direction: "asc" }],
      limit: 2 * CANDIDATES,
    }),
  });
  if (!res.ok) throw new Error(`Earth Search answered ${res.status}`);
  return parseItems(await res.json()).slice(0, CANDIDATES);
}

export const utmOf = (epsg: number): string =>
  `+proj=utm +zone=${epsg % 100}${epsg > 32700 ? " +south" : ""} +datum=WGS84 +units=m +no_defs`;

/** The BLOCK×BLOCK window around the pixel holding (x, y) on a grid. */
function blockAround(grid: { ox: number; oy: number; rx: number; ry: number }, x: number, y: number) {
  const col = Math.floor((x - grid.ox) / grid.rx) - 2;
  const row = Math.floor((y - grid.oy) / grid.ry) - 2;
  return { ...grid, col, row, window: [col, row, col + BLOCK, row + BLOCK] };
}

const band = async (image: RasterImage, window: number[], signal: AbortSignal): Promise<ArrayLike<number>> =>
  ((await image.readRasters({ window, signal })) as ArrayLike<number>[])[0];

/** The scene's NDVI at the field over clear pixels, or null when too cloudy. */
export async function readScene(item: StacItem, at: LatLon, open: OpenImage, signal: AbortSignal): Promise<number | null> {
  const [x, y] = proj4(utmOf(item.epsg)).forward([at.lon, at.lat]);
  const scl = await open(item.scl, signal);
  const [ox, oy] = scl.getOrigin();
  const [rx, ry] = scl.getResolution();
  const s = blockAround({ ox, oy, rx, ry }, x, y);
  const classes = await band(scl, s.window, signal);

  // The 10 m bands share the tile's corner: same origin, half the pixel size.
  const b = blockAround({ ox, oy, rx: rx / 2, ry: ry / 2 }, x, y);
  // Which 10 m pixels of the block are clear, by the 20 m class under their centre.
  const clear: number[] = [];
  for (let j = 0; j < BLOCK; j++) {
    for (let i = 0; i < BLOCK; i++) {
      const cx = b.ox + (b.col + i + 0.5) * b.rx;
      const cy = b.oy + (b.row + j + 0.5) * b.ry;
      const si = Math.floor((cx - s.ox) / s.rx) - s.col;
      const sj = Math.floor((cy - s.oy) / s.ry) - s.row;
      if (si >= 0 && si < BLOCK && sj >= 0 && sj < BLOCK && CLEAR_SCL.has(classes[sj * BLOCK + si])) clear.push(j * BLOCK + i);
    }
  }
  if (clear.length < MIN_CLEAR_PIXELS) return null;

  const [r, n] = await Promise.all(
    [item.red, item.nir].map(async (href) => band(await open(href, signal), b.window, signal)),
  );
  const values = clear
    .filter((k) => r[k] > 0 && n[k] > 0)
    .map((k) => [r[k] * 1e-4 - item.offset, n[k] * 1e-4 - item.offset])
    .filter(([rr, nn]) => rr + nn > 0)
    .map(([rr, nn]) => (nn - rr) / (nn + rr));
  if (values.length < MIN_CLEAR_PIXELS) return null;
  return Math.round((values.reduce((a, v) => a + v, 0) / values.length) * 1000) / 1000;
}

/**
 * Read `items` in parallel; stop once `want` are clear or `signal` fires, and
 * give back what is clear by then.
 */
function clearScenes(
  items: StacItem[],
  read: (item: StacItem, signal: AbortSignal) => Promise<number | null>,
  signal: AbortSignal,
): Promise<{ date: string; ndvi: number }[]> {
  const found: { date: string; ndvi: number }[] = [];
  const stop = new AbortController();
  const done = (): void => stop.abort();
  signal.addEventListener("abort", done, { once: true });
  let pending = items.length;
  return new Promise((resolve) => {
    const finish = () => {
      signal.removeEventListener("abort", done);
      stop.abort();
      resolve([...found]);
    };
    stop.signal.addEventListener("abort", finish, { once: true });
    if (pending === 0) return finish();
    for (const item of items) {
      read(item, stop.signal)
        .then((ndvi) => {
          if (ndvi !== null && !stop.signal.aborted) found.push({ date: item.date, ndvi });
          if (found.length >= WANT_CLEAR) finish();
        })
        .catch(() => undefined) // an unreadable scene counts as not clear
        .finally(() => {
          pending -= 1;
          if (pending === 0) finish();
        });
    }
  });
}

/** The verdict from the clear scenes. */
export function grade(before: Scene[], after: Scene[], note: string): NdviCheck {
  const scenes = [...before, ...after].sort((a, b) => a.date.localeCompare(b.date));
  const mean = before.length ? before.reduce((a, s) => a + s.ndvi, 0) / before.length : null;
  const base = mean === null ? null : Math.round(mean * 1000) / 1000;
  if (after.length === 0) {
    return { status: "inconclusive", before: base, after: null, scenes, note: note || "No clear satellite image 3 to 8 weeks after planting" };
  }
  const top = Math.max(...after.map((s) => s.ndvi));
  const green = top >= GREEN_LEVEL || (base !== null && top - base >= GREEN_RISE);
  const parts = [`Sentinel-2, ${before.length} clear image(s) before planting and ${after.length} after`];
  if (base === null) parts.push("no clear image before planting, so only the level after counts");
  if (note) parts.push(note);
  return { status: green ? "green" : "not_green", before: base, after: top, scenes, note: parts.join("; ") };
}

// ponytail: unbounded in-memory cache; fine for a demo, add expiry if it grows.
const cache = new Map<string, NdviCheck>();

export async function checkNdvi(
  at: LatLon,
  plantedAt: number,
  opts: { now: number; fetch?: typeof fetch; open?: OpenImage; timeoutMs?: number },
): Promise<NdviCheck> {
  const w = ndviWindows(plantedAt, opts.now);
  if (!w.after) {
    const ready = day(plantedAt + AFTER_FROM_DAYS * DAY_MS);
    return { status: "inconclusive", before: null, after: null, scenes: [], note: `It is too early: satellite images 3 weeks after planting start on ${ready}` };
  }
  const key = `${at.lat.toFixed(5)},${at.lon.toFixed(5)},${day(w.before.to)},${day(w.after.to)}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const f = opts.fetch ?? fetch;
  const open = opts.open ?? openCog;
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), opts.timeoutMs ?? NDVI_TIMEOUT_MS);
  const errors: string[] = [];
  const scenesIn = async (win: Window, newestFirst: boolean, when: Scene["when"]): Promise<Scene[]> => {
    try {
      const items = await search(at, win, newestFirst, f, limit.signal);
      const found = await clearScenes(items, (item, signal) => readScene(item, at, open, signal), limit.signal);
      return found.map((s) => ({ ...s, when }));
    } catch (e) {
      if (!limit.signal.aborted) errors.push(messageOf(e));
      return [];
    }
  };
  try {
    const [before, after] = await Promise.all([scenesIn(w.before, true, "before"), scenesIn(w.after, false, "after")]);
    const timedOut = limit.signal.aborted;
    const note = [timedOut ? `stopped after ${(opts.timeoutMs ?? NDVI_TIMEOUT_MS) / 1000} s` : "", ...errors].filter(Boolean).join("; ");
    const result = grade(before, after, note);
    if (!timedOut && errors.length === 0) cache.set(key, result);
    return result;
  } finally {
    clearTimeout(timer);
  }
}
