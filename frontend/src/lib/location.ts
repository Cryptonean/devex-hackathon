// The browser's location, rounded to about 10 m, or nothing when it is not
// shared in time. Used once, at activation, as the field pin.

import type { FieldPin } from "devex-hackathon-off-chain";

/** The demo farm: cropland west of Mukono, Uganda (ESA WorldCover class 40). The verifier knows it too. */
export const DEMO_FIELD: FieldPin = { lat: 0.34496, lon: 32.71154 };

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
