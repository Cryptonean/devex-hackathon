import { askVerifier, UNREADABLE, type VerifierOptions } from "./claim";

// The Seed-Lot Index from the verifier: did a seed lot's fields fail to green
// up while nearby fields planted in the same season did?

export type LotStatus = "flagged" | "healthy" | "too_early" | "not_enough_fields" | "unclear";
export type FieldResult = {
  lat: number;
  lon: number;
  /** NDVI after planting minus before. */
  greenUp: number | null;
  before: number | null;
  after: number | null;
  status: string;
  /** When the field was planted, if the server sends it (needed for its satellite images). */
  plantedAt?: number;
};
export type Lot = {
  batchName: string;
  status: LotStatus;
  score: number | null;
  fields: FieldResult[];
  controls: FieldResult[];
  method: string;
  demo: boolean;
  anchorTx: string | null;
};

const STATUSES: readonly string[] = ["flagged", "healthy", "too_early", "not_enough_fields", "unclear"];
const LOTS_TIMEOUT_MS = 30_000;

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const numOrNull = (v: unknown): v is number | null => v === null || num(v);

function parseField(v: unknown): FieldResult {
  const f = v as Record<string, unknown>;
  if (!num(f?.lat) || !num(f.lon) || !numOrNull(f.greenUp) || !numOrNull(f.before) || !numOrNull(f.after) || typeof f.status !== "string") {
    throw new Error(UNREADABLE);
  }
  return {
    lat: f.lat,
    lon: f.lon,
    greenUp: f.greenUp,
    before: f.before,
    after: f.after,
    status: f.status,
    ...(num(f.plantedAt) ? { plantedAt: f.plantedAt } : {}),
  };
}

export function parseLot(v: unknown): Lot {
  const l = v as Record<string, unknown>;
  const anchor = l?.anchorTx ?? null;
  if (
    typeof l?.batchName !== "string" ||
    !STATUSES.includes(l.status as string) ||
    !numOrNull(l.score) ||
    !Array.isArray(l.fields) ||
    !Array.isArray(l.controls) ||
    (anchor !== null && !/^[0-9a-f]{64}$/i.test(String(anchor)))
  ) {
    throw new Error(UNREADABLE);
  }
  return {
    batchName: l.batchName,
    status: l.status as LotStatus,
    score: l.score,
    fields: l.fields.map(parseField),
    controls: l.controls.map(parseField),
    method: typeof l.method === "string" ? l.method : "",
    demo: l.demo === true,
    anchorTx: anchor as string | null,
  };
}

/** Every lot, in full: a list entry without its fields is fetched on its own. */
export async function fetchLots(opts: VerifierOptions = {}): Promise<Lot[]> {
  const body = await askVerifier<unknown>("/api/lots", {}, opts, LOTS_TIMEOUT_MS);
  const list = Array.isArray(body) ? body : (body as { lots?: unknown })?.lots;
  if (!Array.isArray(list)) throw new Error(UNREADABLE);
  return Promise.all(
    list.map(async (entry: unknown) => {
      if (Array.isArray((entry as { fields?: unknown })?.fields)) return parseLot(entry);
      const name = (entry as { batchName?: unknown })?.batchName;
      if (typeof name !== "string") throw new Error(UNREADABLE);
      return parseLot(await askVerifier<unknown>(`/api/lots/${encodeURIComponent(name)}`, {}, opts, LOTS_TIMEOUT_MS));
    }),
  );
}

export type Outcome = "greened" | "bare" | "unknown";

/** The status names are the NDVI check's: green, not_green, inconclusive. */
export const fieldOutcome = (f: FieldResult): Outcome =>
  f.status === "green" ? "greened" : f.status === "not_green" ? "bare" : "unknown";

/** The chart's green-up axis. */
export const GREEN_UP_MIN = -0.2;
export const GREEN_UP_MAX = 0.6;
/** The NDVI rise the verifier counts as green-up. */
export const GREEN_RISE = 0.15;

/** Where a green-up value sits on the chart, 0 to 1. */
export const greenUpPosition = (v: number): number =>
  Math.min(1, Math.max(0, (v - GREEN_UP_MIN) / (GREEN_UP_MAX - GREEN_UP_MIN)));

const SENTENCES: Record<LotStatus, string> = {
  flagged: "Fields sown from this lot stayed bare while nearby fields greened after the same rain.",
  healthy: "Most fields sown from this lot greened, like the fields around them.",
  too_early: "Less than 3 weeks since these fields were planted: too early to tell.",
  not_enough_fields: "Fewer than 3 fields from this lot have a satellite result yet.",
  unclear: "The satellite results do not single out this lot's seed either way.",
};
export const lotSentence = (s: LotStatus): string => SENTENCES[s];

export const STATUS_LABEL: Record<LotStatus, string> = {
  flagged: "Flagged",
  healthy: "Healthy",
  too_early: "Too early",
  not_enough_fields: "Not enough fields",
  unclear: "Unclear",
};

/** The lot the one-click demo shows: a flagged demo lot, else any demo lot, else the first. */
export const pickDemoLot = (lots: Lot[]): Lot | undefined =>
  lots.find((l) => l.demo && l.status === "flagged") ?? lots.find((l) => l.demo) ?? lots[0];
