import { blake2b256, memberSeed, type Reading, signWith } from "devex-hackathon-off-chain";

import type { Member } from "./committee.js";
import type { LatLon } from "./location.js";
import { type DateWindow, dayCount, type SourceDaily, type SourceName } from "./rain.js";

// The weather oracle: signed rainfall readings for a geohash-5 area and a
// window, which the `weather` validator checks against the Settings committee
// keys. Each member signs its own figure: member 0 the Open-Meteo total,
// member 1 the NASA POWER total (each summed over the window's UTC days, and
// only when the source has every day), member 2 the mean of the sources that
// do, when at least two do. A demo window (the demo farm's area, at most 10 minutes long) gets the
// real rainfall of a fixed past dry spell at the demo farm, and says so.

const DAY_MS = 86_400_000;
export const DEMO_WINDOW_MAX_MS = 10 * 60_000;
const MAX_WINDOW_MS = 366 * DAY_MS;
const GEOHASH = "0123456789bcdefghjkmnpqrstuvwxyz";
const PREFIX = Buffer.from("seedproof-weather-v1", "ascii").toString("hex");

export type WeatherReadings = {
  area: string;
  windowStart: number;
  windowEnd: number;
  /** One per member that could read, in member order; rainfall in tenths of a millimetre. */
  readings: (Reading & { source: string })[];
  sources: string[];
  note?: string;
};

/**
 * The demo farm's precomputed dry spell (samples/demo-farm.json): the mean
 * (`rainfall`) and each source's total, in tenths of a millimetre.
 */
export type DemoWeather = {
  from: string;
  to: string;
  rainfall: number;
  sources: string[];
  bySource: { source: SourceName; tenths: number }[];
};

/** Which member reads which source; member 2 takes their mean. */
const SOURCE_MEMBER: Record<SourceName, Member> = { "Open-Meteo": 0, "NASA POWER": 1 };
const MEAN_MEMBER: Member = 2;
export const MEAN_SOURCE = "Mean of sources";
/** Member 2 signs the mean only of at least this many complete sources. */
const MIN_MEAN_SOURCES = 2;

export class ReadingError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409 | 503,
  ) {
    super(message);
    this.name = "ReadingError";
  }
}

export function geohashEncode(at: LatLon, precision = 5): string {
  const lat = [-90, 90];
  const lon = [-180, 180];
  let hash = "";
  let bits = 0;
  let ch = 0;
  let even = true;
  while (hash.length < precision) {
    const range = even ? lon : lat;
    const value = even ? at.lon : at.lat;
    const mid = (range[0] + range[1]) / 2;
    ch = (ch << 1) | (value >= mid ? 1 : 0);
    if (value >= mid) range[0] = mid;
    else range[1] = mid;
    even = !even;
    if (++bits === 5) {
      hash += GEOHASH[ch];
      bits = 0;
      ch = 0;
    }
  }
  return hash;
}

/** The centre of a geohash cell. */
export function geohashCentre(hash: string): LatLon {
  const lat = [-90, 90];
  const lon = [-180, 180];
  let even = true;
  for (const c of hash) {
    const n = GEOHASH.indexOf(c);
    for (let bit = 4; bit >= 0; bit--) {
      const range = even ? lon : lat;
      range[((n >> bit) & 1) === 1 ? 0 : 1] = (range[0] + range[1]) / 2;
      even = !even;
    }
  }
  return { lat: (lat[0] + lat[1]) / 2, lon: (lon[0] + lon[1]) / 2 };
}

export const isArea = (area: unknown): area is string => typeof area === "string" && /^[0-9b-hjkmnp-z]{5}$/.test(area);

/** Whether this window is read from the demo farm's stored past dry spell (see weatherReading). */
export const usesDemoSpell = (w: { area: string; windowStart: number; windowEnd: number }, demoArea: string): boolean =>
  w.area === demoArea && w.windowEnd - w.windowStart <= DEMO_WINDOW_MAX_MS;

const u64 = (n: number): string => {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("A weather message number must be a non-negative whole number");
  return n.toString(16).padStart(16, "0");
};

/**
 * hex("seedproof-weather-v1") ‖ weather_script_hash ‖ blake2b_256(area) ‖
 * window_start ‖ window_end ‖ rainfall, the numbers as 8 bytes big-endian.
 */
export function weatherMessage(scriptHash: string, area: string, windowStart: number, windowEnd: number, rainfall: number): string {
  if (!/^[0-9a-f]{56}$/.test(scriptHash)) throw new Error("The weather script hash must be 28 bytes of lower-case hex");
  const areaHash = blake2b256(Buffer.from(area, "ascii").toString("hex"));
  return PREFIX + scriptHash + areaHash + u64(windowStart) + u64(windowEnd) + u64(rainfall);
}

/** The UTC days a window touches: from its start's day to the day holding its last millisecond. */
export function windowDays(windowStart: number, windowEnd: number): DateWindow {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: day(windowStart), to: day(windowEnd - 1) };
}

export type ReadingDeps = {
  seed: string;
  /** Blank: the weather cover is not set up here. */
  scriptHash: string;
  demoArea: string;
  demo: DemoWeather;
  daily: (at: LatLon, w: DateWindow) => Promise<SourceDaily[]>;
  now: () => number;
};

export async function weatherReading(
  q: { area: unknown; windowStart: unknown; windowEnd: unknown },
  d: ReadingDeps,
): Promise<WeatherReadings> {
  if (!d.scriptHash) throw new ReadingError("The weather cover is not set up on this server", 503);
  const whole = (v: unknown): number | null => (typeof v === "string" && /^\d{1,16}$/.test(v) ? Number(v) : null);
  const windowStart = whole(q.windowStart);
  const windowEnd = whole(q.windowEnd);
  if (!isArea(q.area)) throw new ReadingError("The area must be a 5-character geohash", 400);
  if (windowStart === null || windowEnd === null || !Number.isSafeInteger(windowEnd) || windowEnd <= windowStart) {
    throw new ReadingError("windowStart and windowEnd must be POSIX milliseconds, start before end", 400);
  }
  if (windowEnd - windowStart > MAX_WINDOW_MS) throw new ReadingError("A window can be at most a year long", 400);
  if (windowEnd > d.now()) throw new ReadingError("This window has not ended yet", 409);
  const area = q.area;

  let known: { source: SourceName; tenths: number }[];
  let mean: number;
  let sources: string[];
  let note: string | undefined;
  if (usesDemoSpell({ area, windowStart, windowEnd }, d.demoArea)) {
    ({ bySource: known, rainfall: mean, sources } = d.demo);
    note = `Demo reading: the real rainfall at the demo farm in a past dry spell (${d.demo.from} to ${d.demo.to}), not in this window`;
  } else {
    const days = windowDays(windowStart, windowEnd);
    const daily = await d.daily(geohashCentre(area), days);
    // A source counts only with every day of the window.
    const totalOf = (s: SourceDaily): number | null =>
      s.days !== null && s.days.length === dayCount(days) && s.days.every((v) => v !== null)
        ? Math.round((s.days as number[]).reduce((a, v) => a + v, 0) * 10)
        : null;
    const totals = daily.map((s) => ({ source: s.source, tenths: totalOf(s) }));
    known = totals.filter((t): t is { source: SourceName; tenths: number } => t.tenths !== null);
    if (known.length === 0) throw new ReadingError("The rain data for this window is not complete yet: try again later", 409);
    mean = Math.round(known.reduce((a, t) => a + t.tenths, 0) / known.length);
    sources = known.map((t) => `${t.source} ${(t.tenths / 10).toFixed(1)} mm, ${days.from} to ${days.to}`);
    const missing = totals.filter((t) => t.tenths === null).map((t) => t.source);
    if (missing.length) note = `No complete data from ${missing.join(" or ")} for this window, so its member did not sign`;
  }
  // Member 2 signs the mean only of two or more sources: over one source it
  // would sign the same figure as that source's member, and 2 of 3 would rest
  // on a single feed.
  const meanSigns = known.length >= MIN_MEAN_SOURCES;
  if (!meanSigns) {
    const why = "member 2 (the mean) signs only with two complete sources";
    note = note ? `${note}; ${why}` : `Only one complete rain source, so ${why}`;
  }
  const figures = [
    ...known.map((t) => ({ member: SOURCE_MEMBER[t.source], rainfall: t.tenths, source: t.source as string })),
    ...(meanSigns ? [{ member: MEAN_MEMBER, rainfall: mean, source: MEAN_SOURCE }] : []),
  ].sort((a, b) => a.member - b.member);
  const readings = await Promise.all(
    figures.map(async (f) => ({
      ...f,
      signature: await signWith(memberSeed(d.seed, f.member), weatherMessage(d.scriptHash, area, windowStart, windowEnd, f.rainfall)),
    })),
  );
  return { area, windowStart, windowEnd, readings, sources, ...(note ? { note } : {}) };
}
