import { assertHex, blake2b256 } from "../furrow/codes.js";

// The weather reading each committee member (a Settings verifier key) signs, exactly as
// on-chain/lib/weather/types.ak `reading_message` builds it, and the geohash
// that names a covered area. No Node-only imports.

/** "seedproof-weather-v1" as hex: the domain tag every reading starts with. */
export const WEATHER_DOMAIN_HEX = asciiHex("seedproof-weather-v1");

/** Hex of an ASCII string. Throws on anything outside printable ASCII. */
export function asciiHex(text: string): string {
  if (!/^[\x20-\x7e]*$/.test(text)) throw new Error("Expected printable ASCII");
  return Array.from(text, (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
}

function u64(name: string, value: number): string {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative whole number`);
  }
  return value.toString(16).padStart(16, "0");
}

/** A geohash of precision 5 (about 4.9 km x 4.9 km). */
export function assertArea(area: string): void {
  if (!/^[0-9b-hjkmnp-z]{5}$/.test(area)) {
    throw new Error("An area is a 5-character geohash");
  }
}

/**
 * What the oracle signs: hex("seedproof-weather-v1") ‖ weather script hash ‖
 * blake2b_256(area) ‖ window_start ‖ window_end ‖ rainfall (tenths of mm),
 * numbers as 8 bytes big-endian. Returns hex.
 */
export function weatherMessage(
  scriptHash: string,
  area: string,
  windowStart: number,
  windowEnd: number,
  rainfallTenths: number,
): string {
  assertHex("The weather script hash", scriptHash, 28);
  assertArea(area);
  return (
    WEATHER_DOMAIN_HEX +
    scriptHash.toLowerCase() +
    blake2b256(asciiHex(area)) +
    u64("window_start", windowStart) +
    u64("window_end", windowEnd) +
    u64("Rainfall", rainfallTenths)
  );
}

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

/** The precision-5 geohash of a point: the area a policy covers. */
export function areaOf(lat: number, lon: number): string {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new Error("Latitude must be -90 to 90");
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) throw new Error("Longitude must be -180 to 180");
  const range = { lat: [-90, 90], lon: [-180, 180] };
  let hash = "";
  let bits = 0;
  let index = 0;
  let evenBit = true; // longitude first
  while (hash.length < 5) {
    const [r, v] = evenBit ? [range.lon, lon] : [range.lat, lat];
    const mid = (r[0] + r[1]) / 2;
    index = index * 2 + (v >= mid ? 1 : 0);
    if (v >= mid) r[0] = mid;
    else r[1] = mid;
    evenBit = !evenBit;
    if (++bits === 5) {
      hash += BASE32[index];
      bits = 0;
      index = 0;
    }
  }
  return hash;
}
