import { fromUrl } from "geotiff";

import type { LandCheck } from "./decide.js";
import { metresBetween } from "./exif.js";
import { messageOf, within } from "./http.js";
import type { LatLon } from "./location.js";

// Is the field cropland? ESA WorldCover 2021 (10 m, public COGs in EPSG:4326,
// 3°×3° tiles named by their lower-left corner). We read the 3×3 pixels
// around the pin and take the most common class, so a pin on a field's edge
// does not land on the hedge. Anything but class 40 holds the claim for review.

export const CROPLAND = 40;
export const LAND_TIMEOUT_MS = 8_000;
const TILE_URL = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_";

/** The parts of a geotiff.js image we use; tests give a fake. */
export type RasterImage = {
  getOrigin(): number[];
  getResolution(): number[];
  readRasters(o: { window: number[]; signal?: AbortSignal }): Promise<unknown>;
};
export type OpenImage = (url: string, signal: AbortSignal) => Promise<RasterImage>;

export const openCog: OpenImage = async (url, signal) => (await fromUrl(url, {}, signal)).getImage();

const tileUrl = (at: LatLon): string => `${TILE_URL}${worldCoverTile(at)}_Map.tif`;

/** The WorldCover tile holding a point, e.g. N00E030. */
export function worldCoverTile(at: LatLon): string {
  const lat = Math.floor(at.lat / 3) * 3;
  const lon = Math.floor(at.lon / 3) * 3;
  const ns = `${lat < 0 ? "S" : "N"}${String(Math.abs(lat)).padStart(2, "0")}`;
  const ew = `${lon < 0 ? "W" : "E"}${String(Math.abs(lon)).padStart(3, "0")}`;
  return ns + ew;
}

/** The most common value, ties to the centre (index 4 of a 3×3 block). */
export function majority(values: ArrayLike<number>): number {
  const counts = new Map<number, number>();
  for (const v of Array.from(values)) counts.set(v, (counts.get(v) ?? 0) + 1);
  const centre = values[Math.floor(values.length / 2)];
  let best = centre;
  for (const [v, n] of counts) if (n > (counts.get(best) ?? 0)) best = v;
  return best;
}

// ponytail: unbounded in-memory cache; fine for a demo, add expiry if it grows.
const cache = new Map<string, LandCheck>();

export async function checkLand(
  at: LatLon,
  opts: { open?: OpenImage; timeoutMs?: number } = {},
): Promise<LandCheck> {
  const key = `${at.lat.toFixed(5)},${at.lon.toFixed(5)}`;
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const worldCoverClass = await within(opts.timeoutMs ?? LAND_TIMEOUT_MS, async (signal) => {
      const image = await (opts.open ?? openCog)(tileUrl(at), signal);
      const [ox, oy] = image.getOrigin();
      const [rx, ry] = image.getResolution();
      const x = Math.floor((at.lon - ox) / rx);
      const y = Math.floor((at.lat - oy) / ry);
      const bands = (await image.readRasters({ window: [x - 1, y - 1, x + 2, y + 2], signal })) as ArrayLike<number>[];
      return majority(bands[0]);
    });
    const result: LandCheck =
      worldCoverClass === CROPLAND
        ? { status: "cropland", worldCoverClass, note: "" }
        : { status: "other", worldCoverClass, note: "" };
    cache.set(key, result);
    return result;
  } catch (e) {
    return { status: "unknown", worldCoverClass: null, note: `The ESA WorldCover map could not be read: ${messageOf(e)}` };
  }
}

/** Sample spacing for cropland points: 40 pixels, about 370 m. */
const STEP_PX = 40;
const NEAR_TIMEOUT_MS = 20_000;

/**
 * Up to `count` cropland points (3×3 majority class 40, on a grid about 370 m
 * apart) within `radiusM` of `centre`, nearest first, leaving out the centre's
 * own spot. One window read of the WorldCover tile holding `centre`.
 */
export async function croplandNear(
  centre: LatLon,
  count: number,
  opts: { radiusM?: number; open?: OpenImage; timeoutMs?: number } = {},
): Promise<LatLon[]> {
  const radius = opts.radiusM ?? 5_000;
  return within(opts.timeoutMs ?? NEAR_TIMEOUT_MS, async (signal) => {
    const image = await (opts.open ?? openCog)(tileUrl(centre), signal);
    const [ox, oy] = image.getOrigin();
    const [rx, ry] = image.getResolution();
    const dLat = radius / 111_320;
    const dLon = radius / (111_320 * Math.cos((centre.lat * Math.PI) / 180));
    const x0 = Math.floor((centre.lon - dLon - ox) / rx);
    const y0 = Math.floor((centre.lat + dLat - oy) / ry);
    const w = Math.ceil((2 * dLon) / rx) + 1;
    const h = Math.ceil((2 * dLat) / -ry) + 1;
    const [band] = (await image.readRasters({ window: [x0, y0, x0 + w, y0 + h], signal })) as ArrayLike<number>[];
    const found: (LatLon & { metres: number })[] = [];
    for (let j = 1; j < h - 1; j += STEP_PX) {
      for (let i = 1; i < w - 1; i += STEP_PX) {
        const block = [-1, 0, 1].flatMap((dj) => [-1, 0, 1].map((di) => band[(j + dj) * w + i + di]));
        if (majority(block) !== CROPLAND) continue;
        const at = { lat: Number((oy + (y0 + j + 0.5) * ry).toFixed(5)), lon: Number((ox + (x0 + i + 0.5) * rx).toFixed(5)) };
        const metres = metresBetween(at, centre);
        if (metres <= radius && metres >= STEP_PX * 5) found.push({ ...at, metres });
      }
    }
    return found
      .sort((a, b) => a.metres - b.metres)
      .slice(0, count)
      .map(({ lat, lon }) => ({ lat, lon }));
  });
}
