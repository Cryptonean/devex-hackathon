import { fetchWithin } from "./http.js";

// Where the claimed field is: the pin the farmer put in the activation tx as
// metadata label 1863, {"seedproof":{"field":["<lat>","<lon>"]}} with 5
// decimals. It is on chain before any claim, so it cannot be moved to suit
// one. No pin (or a malformed one) means the demo farm.

export type LatLon = { lat: number; lon: number };

export const FIELD_LABEL = "1863";
export const LOCATION_TIMEOUT_MS = 4_000;

/**
 * The demo farm: a cropland block (ESA WorldCover 2021 class 40 over 130 m
 * around the point) west of Mukono, Uganda. The old point (0.35, 32.75) is
 * built-up (Mukono town). Its checks are precomputed in samples/demo-farm.json
 * (scripts/make-demo-farm.ts).
 */
export const DEMO_FARM = { name: "Demo farm near Mukono, Uganda", lat: 0.34496, lon: 32.71154 } as const;

const COORDINATE = /^-?\d{1,3}\.\d{5}$/;

/** The field pin in a Blockfrost `txs/{hash}/metadata` answer, or null. */
export function parseFieldPin(body: unknown): LatLon | null {
  if (!Array.isArray(body)) return null;
  const entry = body.find((m) => (m as { label?: unknown })?.label === FIELD_LABEL) as
    | { json_metadata?: { seedproof?: { field?: unknown } } }
    | undefined;
  const field = entry?.json_metadata?.seedproof?.field;
  if (!Array.isArray(field) || field.length !== 2) return null;
  const [lat, lon] = field;
  if (typeof lat !== "string" || typeof lon !== "string" || !COORDINATE.test(lat) || !COORDINATE.test(lon)) return null;
  const at = { lat: Number(lat), lon: Number(lon) };
  return Math.abs(at.lat) <= 90 && Math.abs(at.lon) <= 180 ? at : null;
}

/**
 * The field pin of activation tx `txHash`, or null when it has none. Throws
 * when the chain cannot be read, so a claim never silently falls back to the
 * demo farm because of an outage.
 */
export async function fieldOf(
  txHash: string,
  opts: { chainUrl: string; fetch?: typeof fetch; timeoutMs?: number },
): Promise<LatLon | null> {
  if (!/^[0-9a-f]{64}$/.test(txHash)) throw new Error("Not a transaction hash");
  const res = await fetchWithin(
    opts.fetch ?? fetch,
    `${opts.chainUrl}/txs/${txHash}/metadata`,
    {},
    opts.timeoutMs ?? LOCATION_TIMEOUT_MS,
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The chain answered ${res.status} for the activation's metadata`);
  return parseFieldPin(await res.json());
}
