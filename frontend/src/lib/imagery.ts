import { askVerifier, UNREADABLE, type VerifierOptions } from "./claim";
import { DEMO_FIELD, DEMO_PLANTED_AT, isDemoField } from "./location";

// Sentinel-2 crops of a field from the verifier: a small true-colour image
// and its NDVI before and after planting. Decoding and colouring are kept
// here, away from the canvas, so they can be tested.

export type Scene = {
  date: string;
  sceneId: string;
  cloudFree: number;
  width: number;
  height: number;
  metresPerPixel: number;
  /** The field pin, in pixels from the top left; fractional, so pixel (i, j) spans [i, i+1) × [j, j+1). */
  pin: { x: number; y: number };
  /** width × height × 3 bytes, true colour. */
  rgb: Uint8Array;
  /** width × height values of NDVI × 100; MASKED where the pixel is cloud or no data. */
  ndvi: Int8Array;
};
export type Imagery = { before: Scene | null; after: Scene | null; credit: string };

export const MASKED = -128;
export const DEFAULT_CREDIT = "Contains modified Copernicus Sentinel data 2026, processed by Seedproof";
const MAX_SIDE = 512;
const IMAGERY_TIMEOUT_MS = 30_000;

export function decodeBase64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const isSide = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) <= MAX_SIDE;
const isCoord = (n: unknown, side: number): n is number => Number.isFinite(n) && (n as number) >= 0 && (n as number) < side;

function parseScene(s: unknown): Scene | null {
  if (s === null || s === undefined) return null;
  const v = s as Record<string, unknown>;
  const pin = v.pin as { x?: unknown; y?: unknown } | undefined;
  if (!isSide(v.width) || !isSide(v.height) || typeof v.rgb !== "string" || typeof v.ndvi !== "string") throw new Error(UNREADABLE);
  const { width, height } = v;
  const x = pin?.x;
  const y = pin?.y;
  if (!isCoord(x, width) || !isCoord(y, height)) throw new Error(UNREADABLE);
  let rgb: Uint8Array;
  let ndviBytes: Uint8Array;
  try {
    rgb = decodeBase64(v.rgb);
    ndviBytes = decodeBase64(v.ndvi);
  } catch {
    throw new Error(UNREADABLE);
  }
  if (rgb.length !== width * height * 3 || ndviBytes.length !== width * height) throw new Error(UNREADABLE);
  return {
    date: String(v.date ?? ""),
    sceneId: String(v.sceneId ?? ""),
    cloudFree: typeof v.cloudFree === "number" ? v.cloudFree : 0,
    width,
    height,
    metresPerPixel: typeof v.metresPerPixel === "number" ? v.metresPerPixel : 10,
    pin: { x, y },
    rgb,
    ndvi: new Int8Array(ndviBytes.buffer, ndviBytes.byteOffset, ndviBytes.length),
  };
}

export function parseImagery(body: unknown): Imagery {
  if (typeof body !== "object" || body === null) throw new Error(UNREADABLE);
  const b = body as Record<string, unknown>;
  return {
    before: parseScene(b.before),
    after: parseScene(b.after),
    credit: typeof b.credit === "string" && b.credit ? b.credit : DEFAULT_CREDIT,
  };
}

export function rgbToRgba(rgb: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray((rgb.length / 3) * 4);
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    out[j] = rgb[i]!;
    out[j + 1] = rgb[i + 1]!;
    out[j + 2] = rgb[i + 2]!;
    out[j + 3] = 255;
  }
  return out;
}

/** NDVI × 100 → colour: bare soil brown through straw to deep leaf green. */
const RAMP: [number, [number, number, number]][] = [
  [-20, [74, 50, 28]],
  [10, [140, 106, 67]],
  [30, [201, 181, 106]],
  [50, [122, 160, 74]],
  [80, [31, 93, 43]],
];

export function ndviColour(v: number): [number, number, number, number] {
  if (v === MASKED) return [0, 0, 0, 0];
  const first = RAMP[0]!;
  const last = RAMP[RAMP.length - 1]!;
  if (v <= first[0]) return [...first[1], 255];
  if (v >= last[0]) return [...last[1], 255];
  const i = RAMP.findIndex(([at]) => at >= v);
  const [a, ca] = RAMP[i - 1]!;
  const [b, cb] = RAMP[i]!;
  const t = (v - a) / (b - a);
  const mix = (k: number) => Math.round(ca[k]! + (cb[k]! - ca[k]!) * t);
  return [mix(0), mix(1), mix(2), 255];
}

export function ndviToRgba(ndvi: Int8Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(ndvi.length * 4);
  ndvi.forEach((v, i) => out.set(ndviColour(v), i * 4));
  return out;
}

/** The mean NDVI of the clear pixels within `radius` pixels of the pin, or null. */
export function pinNdvi(scene: Scene, radius = 1): number | null {
  const values: number[] = [];
  const px = Math.floor(scene.pin.x);
  const py = Math.floor(scene.pin.y);
  for (let y = py - radius; y <= py + radius; y++) {
    for (let x = px - radius; x <= px + radius; x++) {
      if (x < 0 || y < 0 || x >= scene.width || y >= scene.height) continue;
      const v = scene.ndvi[y * scene.width + x]!;
      if (v !== MASKED) values.push(v);
    }
  }
  return values.length ? values.reduce((a, v) => a + v, 0) / values.length / 100 : null;
}

/** Cloud-free as sent (a share or a percent) → "97% cloud-free". */
export const fmtCloudFree = (v: number): string => `${Math.round(v <= 1 ? v * 100 : v)}% cloud-free`;

/** "2026-08-16" → "16 Aug 2026". */
export const fmtSceneDate = (date: string): string => {
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? date : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

export type ImageryTarget = { lat: number; lon: number; plantedAt: number; demo: boolean };

/**
 * The field and planting the images are about. The verifier checks a pin at
 * the demo farm (or a cover with no pin) against the demo farm's past
 * planting, so its images are of that season too.
 */
export function imageryTarget(field: { lat: number; lon: number; source?: string } | undefined, activatedAt: number): ImageryTarget {
  if (!field || field.source === "demo" || isDemoField(field)) return { ...DEMO_FIELD, plantedAt: DEMO_PLANTED_AT, demo: true };
  return { lat: field.lat, lon: field.lon, plantedAt: activatedAt, demo: false };
}

// The same field's pictures never change: ask the verifier once per page
// load (it allows few image requests), and again only after a failure.
const asked = new Map<string, Promise<Imagery>>();

export function fetchImagery(q: { lat: number; lon: number; plantedAt: number }, opts: VerifierOptions = {}): Promise<Imagery> {
  const query = new URLSearchParams({ lat: String(q.lat), lon: String(q.lon), plantedAt: String(q.plantedAt) });
  const load = async () => parseImagery(await askVerifier<unknown>(`/api/imagery?${query}`, {}, opts, IMAGERY_TIMEOUT_MS));
  if (opts.fetch || opts.baseUrl) return load(); // a test's own verifier: no cache
  const key = query.toString();
  let reply = asked.get(key);
  if (!reply) {
    reply = load();
    asked.set(key, reply);
    reply.catch(() => asked.delete(key));
  }
  return reply;
}
