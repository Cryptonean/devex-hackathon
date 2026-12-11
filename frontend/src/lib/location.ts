// The browser's location, rounded to about 10 m, or nothing when it is not
// shared in time. Used once, at activation, as the field pin.

import type { FieldPin } from "devex-hackathon-off-chain";

/** The demo farm: cropland west of Mukono, Uganda (ESA WorldCover class 40). The verifier knows it too. */
export const DEMO_FIELD: FieldPin = { lat: 0.34496, lon: 32.71154 };
/** The demo farm's past planting (1 Sep 2026) that its checks are about (the verifier's samples/demo-farm.json). */
export const DEMO_PLANTED_AT = Date.UTC(2026, 8, 1);

/** A pin at the demo farm, to the 5 decimals an activation writes. */
export const isDemoField = (p: FieldPin): boolean =>
  Math.abs(p.lat - DEMO_FIELD.lat) < 1e-5 && Math.abs(p.lon - DEMO_FIELD.lon) < 1e-5;

const LOCATION_TIMEOUT_MS = 10_000;

export function currentLocation(): Promise<{ lat: number; lon: number } | undefined> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(undefined);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: Math.round(p.coords.latitude * 1e4) / 1e4, lon: Math.round(p.coords.longitude * 1e4) / 1e4 }),
      () => resolve(undefined),
      { timeout: LOCATION_TIMEOUT_MS, maximumAge: 600_000 },
    );
  });
}
