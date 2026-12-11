import type { ExifCheck, LandCheck, NdviCheck, RainCheck } from "./decide.js";
import { checkExif } from "./exif.js";
import { DEMO_FARM, type LatLon } from "./location.js";
import { combine, type DateWindow, type SourceTotal, windowBefore } from "./rain.js";
import type { DemoWeather } from "./weather.js";

// The field checks of a claim: rainfall, satellite green-up, land cover and
// the photo's GPS tag, all at the field pin from the activation tx. With no
// pin, the demo farm's precomputed season (samples/demo-farm.json) answers,
// so the demo path never waits on outside services.

/** samples/demo-farm.json, written by scripts/make-demo-farm.ts. */
export type DemoFarm = {
  lat: number;
  lon: number;
  /** The fixed past planting the demo farm's checks are about. */
  plantedAt: number;
  rainWindow: DateWindow;
  rainTotals: SourceTotal[];
  ndvi: NdviCheck;
  land: LandCheck;
  weather: DemoWeather;
};

export type FieldChecks = {
  field: LatLon & { source: "pin" | "demo" };
  rain: RainCheck;
  ndvi: NdviCheck;
  land: LandCheck;
  exif: ExifCheck;
};

export type FieldDeps = {
  fieldOf: (activationTx: string) => Promise<LatLon | null>;
  checkRain: (at: LatLon, window: DateWindow) => Promise<RainCheck>;
  checkNdvi: (at: LatLon, plantedAt: number) => Promise<NdviCheck>;
  checkLand: (at: LatLon) => Promise<LandCheck>;
  demoFarm: DemoFarm;
  minRainMm: number;
};

const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const withNote = <T extends { note: string }>(check: T, prefix: string): T => ({
  ...check,
  note: check.note ? `${prefix}. ${check.note}` : prefix,
});

/** The demo farm's own pin (5 decimals, as activations write it): its stored season answers. */
export function isDemoFarm(pin: LatLon, demo: Pick<DemoFarm, "lat" | "lon">): boolean {
  return Math.abs(pin.lat - demo.lat) < 1e-5 && Math.abs(pin.lon - demo.lon) < 1e-5;
}

/** Throws when the activation's metadata cannot be read. */
export async function fieldChecks(
  d: FieldDeps,
  cover: { activationTx: string; activatedAt: number },
  photo: Uint8Array,
  now: number,
): Promise<FieldChecks> {
  const pin = await d.fieldOf(cover.activationTx);
  if (!pin || isDemoFarm(pin, d.demoFarm)) {
    const demo = d.demoFarm;
    const at = { lat: demo.lat, lon: demo.lon };
    const why = pin ? "the field pin is the demo farm" : "the activation has no field pin";
    const season = `${DEMO_FARM.name}, used because ${why}; its checks are for a past planting on ${day(demo.plantedAt)}`;
    return {
      field: { ...at, source: "demo" },
      rain: combine(demo.rainTotals, d.minRainMm, demo.rainWindow),
      ndvi: demo.ndvi,
      land: withNote(demo.land, season),
      exif: await checkExif(photo, at),
    };
  }
  const [rain, ndvi, land, exif] = await Promise.all([
    d.checkRain(pin, windowBefore(now)),
    d.checkNdvi(pin, cover.activatedAt),
    d.checkLand(pin),
    checkExif(photo, pin),
  ]);
  const where = `Field pin from the activation: ${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`;
  return { field: { ...pin, source: "pin" }, rain, ndvi, land: withNote(land, where), exif };
}
