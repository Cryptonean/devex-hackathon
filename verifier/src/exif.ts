import exifr from "exifr";

import type { ExifCheck } from "./decide.js";
import type { LatLon } from "./location.js";

// Where the photo was taken, if its EXIF says so. More than 200 m from the
// field pin holds the claim for review; no GPS tag changes nothing (many
// phones and every messaging app strip it).

export const EXIF_MAX_METRES = 200;
const EARTH_RADIUS_M = 6_371_000;

/** Great-circle distance in metres (haversine). */
export function metresBetween(a: LatLon, b: LatLon): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** The photo's EXIF GPS position, or null when it has none (or is not a readable image). */
export async function photoGps(photo: Uint8Array): Promise<LatLon | null> {
  try {
    const gps = (await exifr.gps(Buffer.from(photo))) as { latitude?: unknown; longitude?: unknown } | undefined;
    const lat = gps?.latitude;
    const lon = gps?.longitude;
    if (typeof lat !== "number" || typeof lon !== "number" || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
  } catch {
    return null;
  }
}

export async function checkExif(photo: Uint8Array, field: LatLon): Promise<ExifCheck> {
  const at = await photoGps(photo);
  if (!at) return { status: "none", metres: null, note: "" };
  const metres = Math.round(metresBetween(at, field));
  return { status: metres > EXIF_MAX_METRES ? "far" : "near", metres, note: "" };
}
