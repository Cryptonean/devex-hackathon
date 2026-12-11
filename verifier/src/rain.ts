import type { RainCheck } from "./decide.js";
import { fetchWithin, messageOf, TimeoutError } from "./http.js";
import type { LatLon } from "./location.js";

// Rainfall at a place over whole UTC days, from two free archives (no keys):
// Open-Meteo and NASA POWER (PRECTOTCORR). The claim check calls the rain
// adequate only if both agree; one source down means the other decides; both
// down means "unknown", which does not block a claim. The weather oracle sums
// the same daily values (see weather.ts).

const OPEN_METEO_URL = "https://archive-api.open-meteo.com/v1/archive";
const POWER_URL = "https://power.larc.nasa.gov/api/temporal/daily/point";
export const RAIN_TIMEOUT_MS = 8_000;
const DAY_MS = 86_400_000;

export type DateWindow = { from: string; to: string };
/** Rain per day in mm, null where the source has no value. */
export type Daily = (number | null)[];
export type SourceName = "Open-Meteo" | "NASA POWER";
export type SourceDaily = { source: SourceName; days: Daily | null; note: string };
export type SourceTotal = { source: SourceName; mm: number | null; note: string };

/** The 14 whole days before the claim's day (UTC). */
export function windowBefore(now: number): DateWindow {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: day(now - 14 * DAY_MS), to: day(now - DAY_MS) };
}

/** Number of days from `from` to `to`, both included. */
export const dayCount = (w: DateWindow): number => (Date.parse(w.to) - Date.parse(w.from)) / DAY_MS + 1;

type Opts = { fetch?: typeof fetch; timeoutMs?: number };

async function getJson(url: string, opts: Opts): Promise<unknown> {
  const res = await fetchWithin(opts.fetch ?? fetch, url, {}, opts.timeoutMs ?? RAIN_TIMEOUT_MS);
  if (!res.ok) throw new Error(`answered with an error (${res.status})`);
  return res.json();
}

async function openMeteo(at: LatLon, w: DateWindow, opts: Opts): Promise<Daily> {
  const query = new URLSearchParams({
    latitude: String(at.lat),
    longitude: String(at.lon),
    start_date: w.from,
    end_date: w.to,
    daily: "precipitation_sum",
    timezone: "UTC",
  });
  const body = (await getJson(`${OPEN_METEO_URL}?${query}`, opts)) as { daily?: { precipitation_sum?: unknown } };
  const days = body?.daily?.precipitation_sum;
  if (!Array.isArray(days)) throw new Error("gave no daily rainfall");
  return days.map((d) => (typeof d === "number" && d >= 0 ? d : null));
}

async function power(at: LatLon, w: DateWindow, opts: Opts): Promise<Daily> {
  const compact = (d: string) => d.replaceAll("-", "");
  const query = new URLSearchParams({
    parameters: "PRECTOTCORR",
    community: "AG",
    longitude: String(at.lon),
    latitude: String(at.lat),
    start: compact(w.from),
    end: compact(w.to),
    format: "JSON",
    "time-standard": "UTC",
  });
  const body = (await getJson(`${POWER_URL}?${query}`, opts)) as {
    properties?: { parameter?: { PRECTOTCORR?: Record<string, unknown> } };
  };
  const values = body?.properties?.parameter?.PRECTOTCORR;
  if (!values || typeof values !== "object") throw new Error("gave no daily rainfall");
  // -999 marks a missing day.
  return Object.values(values).map((d) => (typeof d === "number" && d >= 0 ? d : null));
}

const SOURCES: [SourceName, typeof openMeteo][] = [
  ["Open-Meteo", openMeteo],
  ["NASA POWER", power],
];

// ponytail: unbounded in-memory cache; fine for a demo, add expiry if it grows.
const cache = new Map<string, Daily>();

/** Daily rain from both sources, fetched in parallel; complete answers are cached. */
export function dailyRain(at: LatLon, w: DateWindow, opts: Opts = {}): Promise<SourceDaily[]> {
  return Promise.all(
    SOURCES.map(async ([source, get]): Promise<SourceDaily> => {
      const key = `${source},${at.lat.toFixed(5)},${at.lon.toFixed(5)},${w.from},${w.to}`;
      const cached = cache.get(key);
      if (cached) return { source, days: cached, note: "" };
      try {
        const days = await get(at, w, opts);
        if (days.length === dayCount(w) && days.every((d) => d !== null)) cache.set(key, days);
        return { source, days, note: "" };
      } catch (e) {
        const why = e instanceof TimeoutError ? `took too long to answer (${messageOf(e)})` : messageOf(e);
        return { source, days: null, note: `${source} ${why}` };
      }
    }),
  );
}

const round1 = (mm: number): number => Math.round(mm * 10) / 10;

/** A source's total over the days it has (the claim check's reading). */
export function totalOf(d: SourceDaily): SourceTotal {
  const values = (d.days ?? []).filter((v): v is number => v !== null);
  if (d.days === null) return { source: d.source, mm: null, note: d.note };
  if (values.length === 0) return { source: d.source, mm: null, note: `${d.source} has no rainfall for these dates` };
  return { source: d.source, mm: round1(values.reduce((a, b) => a + b, 0)), note: "" };
}

/** Adequate only when every source that answered says so; the lowest total is shown. */
export function combine(totals: SourceTotal[], minMm: number, w: DateWindow): RainCheck {
  const known = totals.filter((t): t is SourceTotal & { mm: number } => t.mm !== null);
  const missing = totals.filter((t) => t.mm === null).map((t) => t.note);
  if (known.length === 0) return { status: "unknown", mm: null, note: missing.join("; ") };
  const mm = Math.min(...known.map((t) => t.mm));
  const parts = [`${known.map((t) => `${t.source} ${t.mm} mm`).join(", ")}, ${w.from} to ${w.to}`, ...missing];
  return { status: mm >= minMm ? "adequate" : "low", mm, note: parts.join("; ") };
}

export async function checkRain(
  at: LatLon,
  window: DateWindow,
  opts: { minMm: number } & Opts,
): Promise<RainCheck> {
  return combine((await dailyRain(at, window, opts)).map(totalOf), opts.minMm, window);
}
