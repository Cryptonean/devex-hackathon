import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { asciiHex, coverName, decodeCoverDatum, memberSeed, publicKeyOf, signWith } from "devex-hackathon-off-chain";

import type { LotCheck, LotStatus, NdviCheck } from "./decide.js";
import { metresBetween } from "./exif.js";
import { fetchWithin, messageOf, within } from "./http.js";
import type { LatLon } from "./location.js";

// The Seed-Lot Index: did this lot's fields fail to green up while nearby
// fields planted in the same season did? Lot fields are the field pins in the
// activation metadata (label 1863) of the lot's covers. Controls are other
// lots' pins within 5 km planted within 45 days, plus ESA WorldCover cropland
// points within 5 km. Each field gets the claim check's Sentinel-2 green-up
// (ndvi.ts). A flagged or healthy result is posted once on chain as metadata
// label 1864, signed by committee member 1 (the satellite member): a public
// seed-quality register.
//
// Pins are self-declared: the farmer types the field pin into the activation
// and nothing proves the field is theirs, or is where the bag was sown. So a
// lot and its controls count at most one field per farmer key, which stops one
// wallet from stuffing either side with pins. Someone with many keys can still
// skew a lot (each lot field still needs a real bag code; each control a
// cover in another lot), so a flag is evidence for member 1, not proof.

export type FieldResult = {
  lat: number;
  lon: number;
  /** NDVI after minus before, when both exist. */
  greenUp: number | null;
  before: number | null;
  after: number | null;
  status: NdviCheck["status"];
  /** The planting the green-up is measured from: the cover's activation (POSIX ms). */
  plantedAt: number;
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

/** `farmer`: the cover's farmer key hash; absent for sample cropland points. */
export type Planting = LatLon & { plantedAt: number; farmer?: string };

export const LOT_LABEL = 1864;
const DAY_MS = 86_400_000;
export const TOO_EARLY_MS = 21 * DAY_MS;
const MIN_FIELDS = 3;
const SHARE = 0.6;
export const CONTROL_RADIUS_M = 5_000;
const SEASON_MS = 45 * DAY_MS;
const MAX_FIELDS = 30;
const MAX_OTHER_CONTROLS = 12;
const SAMPLE_CONTROLS = 6;
const PARALLEL = 4;
/** A live lot is worked out again after this long. */
const LIVE_TTL_MS = 10 * 60_000;
const ANCHOR_EVERY_MS = DAY_MS;
const ANCHOR_RETRY_MS = 10 * 60_000;

export const GREEN_UP_METHOD =
  "Each field's Sentinel-2 green-up, as in the claim check: NDVI 3 to 8 weeks after planting against the 60 days before.";
export const LOT_RULE =
  "Flagged when at least 60% of the lot's fields show no green-up and at least 60% of the controls did; healthy when most " +
  "of the lot's fields greened. Score: 100 × the lot's green share ÷ the controls' green share, capped at 100.";
export const LIVE_METHOD =
  `${GREEN_UP_METHOD} Lot fields are the field pins of the lot's activations, planted at activation; controls are other ` +
  `lots' pins within 5 km planted within 45 days, and ESA WorldCover cropland points within 5 km. Pins are self-declared, ` +
  `so each side counts one field per farmer. ${LOT_RULE}`;

const round3 = (v: number): number => Math.round(v * 1000) / 1000;

export function fieldResult(p: Planting, n: NdviCheck): FieldResult {
  const greenUp = n.before === null || n.after === null ? null : round3(n.after - n.before);
  return { lat: p.lat, lon: p.lon, greenUp, before: n.before, after: n.after, status: n.status, plantedAt: p.plantedAt };
}

/** The status and score from fields with a result; too_early is decided before. */
export function gradeLot(fields: FieldResult[], controls: FieldResult[]): { status: Exclude<LotStatus, "too_early">; score: number | null } {
  const judged = (rs: FieldResult[]) => rs.filter((r) => r.status !== "inconclusive");
  const greenShare = (rs: FieldResult[]) => rs.filter((r) => r.status === "green").length / rs.length;
  const lot = judged(fields);
  const ctl = judged(controls);
  if (lot.length < MIN_FIELDS) return { status: "not_enough_fields", score: null };
  const mine = greenShare(lot);
  const theirs = ctl.length ? greenShare(ctl) : 0;
  const score = theirs > 0 ? Math.min(100, Math.round((100 * mine) / theirs)) : null;
  if (mine > 0.5) return { status: "healthy", score };
  if (1 - mine >= SHARE && ctl.length >= MIN_FIELDS && theirs >= SHARE) return { status: "flagged", score };
  return { status: "unclear", score };
}

const LOT_TAG = asciiHex("seedproof/lot/v1");

/**
 * What member 1 signs: "seedproof/lot/v1" (ASCII) ‖ lot (batch name, hex) ‖
 * status (ASCII) ‖ score (1 byte) ‖ field count (2 bytes, big-endian). The
 * message is not stored, only its 64-byte signature, so its length is free.
 */
export function lotMessage(batchName: string, status: LotStatus, score: number, fields: number): string {
  if (!Number.isInteger(score) || score < 0 || score > 100) throw new Error("A lot score is a whole number from 0 to 100");
  if (!Number.isInteger(fields) || fields < 0 || fields > 0xffff) throw new Error("A lot's field count is a whole number from 0 to 65535");
  return LOT_TAG + batchName + asciiHex(status) + score.toString(16).padStart(2, "0") + fields.toString(16).padStart(4, "0");
}

/** The label 1864 metadata. The signature is 64 bytes, too long for a metadata string, so it goes as bytes. */
export type AnchorValue = {
  seedproof: { lot: string; status: LotStatus; score: number; fields: number; signer: string; signature: Uint8Array };
};

export async function anchorValue(seed: string, lot: Lot & { score: number }): Promise<AnchorValue> {
  const key = memberSeed(seed, 1);
  const signature = await signWith(key, lotMessage(lot.batchName, lot.status, lot.score, lot.fields.length));
  return {
    seedproof: {
      lot: lot.batchName,
      status: lot.status,
      score: lot.score,
      fields: lot.fields.length,
      signer: await publicKeyOf(key),
      signature: Uint8Array.from(Buffer.from(signature, "hex")),
    },
  };
}

/** Run `fn` over `items`, `limit` at a time, keeping order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export type LotDeps = {
  /** samples/demo-lots.json: served as stored. */
  demo: Lot[];
  /** The lot's plantings and other lots'; null when there is no such batch. */
  plantings: (batchName: string) => Promise<{ lot: Planting[]; others: Planting[] } | null>;
  checkNdvi: (at: LatLon, plantedAt: number) => Promise<NdviCheck>;
  /** Up to `count` ESA WorldCover cropland points within 5 km of `centre`, nearest first. */
  croplandNear: (centre: LatLon, count: number) => Promise<LatLon[]>;
  seed: string;
  /** Posts a metadata-only tx with label 1864 and resolves to its hash; null turns anchoring off. */
  anchor: ((value: AnchorValue) => Promise<string>) | null;
  /** Where anchors are kept (under data/), so a restart does not post again. */
  anchorsPath: string;
  now: () => number;
  log?: (message: string) => void;
};

type Anchor = { status: LotStatus; score: number; txHash: string; at: number };

const pinOf = (p: LatLon): LatLon => ({ lat: p.lat, lon: p.lon });
const blank = (p: Planting): FieldResult => ({ ...pinOf(p), greenUp: null, before: null, after: null, status: "inconclusive", plantedAt: p.plantedAt });
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** The first planting of each farmer key; plantings with no farmer (sample cropland points) all stay. */
function onePerFarmer(plantings: Planting[]): Planting[] {
  const seen = new Set<string>();
  return plantings.filter((p) => {
    if (p.farmer === undefined) return true;
    if (seen.has(p.farmer)) return false;
    seen.add(p.farmer);
    return true;
  });
}

export function createLotIndex(d: LotDeps) {
  let anchors: Record<string, Anchor> = existsSync(d.anchorsPath) ? JSON.parse(readFileSync(d.anchorsPath, "utf8")) : {};
  const live = new Map<string, { at: number; lot: Promise<Lot | null> }>();
  const done = new Map<string, Lot>();
  const posting = new Set<string>();
  const failed = new Map<string, number>();

  async function compute(batchName: string): Promise<Lot | null> {
    const found = await d.plantings(batchName);
    if (!found) return null;
    const lot = onePerFarmer(found.lot).slice(0, MAX_FIELDS);
    const base = { batchName, method: LIVE_METHOD, demo: false, anchorTx: null };
    if (lot.length === 0 || d.now() < Math.min(...lot.map((p) => p.plantedAt)) + TOO_EARLY_MS) {
      const status = lot.length === 0 ? "not_enough_fields" : "too_early";
      return { ...base, status, score: null, fields: lot.map(blank), controls: [] };
    }
    const centre = { lat: lot.reduce((a, p) => a + p.lat, 0) / lot.length, lon: lot.reduce((a, p) => a + p.lon, 0) / lot.length };
    const season = median(lot.map((p) => p.plantedAt));
    const nearby = found.others.filter((p) => metresBetween(p, centre) <= CONTROL_RADIUS_M && Math.abs(p.plantedAt - season) <= SEASON_MS);
    const others = onePerFarmer(nearby).slice(0, MAX_OTHER_CONTROLS);
    const samples = (await d.croplandNear(centre, SAMPLE_CONTROLS)).map((p) => ({ ...p, plantedAt: season }));
    const judge = (p: Planting) => d.checkNdvi(pinOf(p), p.plantedAt).then((n) => fieldResult(p, n));
    const fields = await mapLimit(lot, PARALLEL, judge);
    const controls = await mapLimit([...others, ...samples], PARALLEL, judge);
    return { ...base, ...gradeLot(fields, controls), fields, controls };
  }

  let saving: Promise<void> = Promise.resolve();
  /** Saves run one at a time, on disk first, so what the API shows is what a restart keeps. */
  function persist(batchName: string, anchor: Anchor): Promise<void> {
    const run = saving.then(async () => {
      const next = { ...anchors, [batchName]: anchor };
      await mkdir(dirname(d.anchorsPath), { recursive: true });
      await writeFile(`${d.anchorsPath}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 });
      await rename(`${d.anchorsPath}.tmp`, d.anchorsPath);
      anchors = next;
    });
    saving = run.catch(() => undefined);
    return run;
  }

  /** Post the lot's anchor in the background when it is new news: once a day at most. */
  function maybeAnchor(lot: Lot): void {
    const now = d.now();
    const prev = anchors[lot.batchName];
    const { score } = lot;
    if (!d.anchor || score === null || (lot.status !== "flagged" && lot.status !== "healthy")) return;
    if (prev && (prev.at + ANCHOR_EVERY_MS > now || (prev.status === lot.status && prev.score === score))) return;
    if (posting.has(lot.batchName) || (failed.get(lot.batchName) ?? -Infinity) + ANCHOR_RETRY_MS > now) return;
    const post = d.anchor;
    posting.add(lot.batchName);
    void (async () => {
      try {
        const txHash = await post(await anchorValue(d.seed, { ...lot, score }));
        await persist(lot.batchName, { status: lot.status, score, txHash, at: now });
        d.log?.(`Seed-Lot Index: lot ${lot.batchName} ${lot.status} anchored in ${txHash}`);
      } catch (e) {
        failed.set(lot.batchName, now);
        d.log?.(`Seed-Lot Index: anchor for lot ${lot.batchName} failed (${messageOf(e)})`);
      } finally {
        posting.delete(lot.batchName);
      }
    })();
  }

  const withAnchor = (lot: Lot): Lot => ({ ...lot, anchorTx: anchors[lot.batchName]?.txHash ?? lot.anchorTx });

  async function get(batchName: string): Promise<Lot | null> {
    let lot = d.demo.find((l) => l.batchName === batchName) ?? null;
    if (!lot) {
      const now = d.now();
      let entry = live.get(batchName);
      if (!entry || entry.at + LIVE_TTL_MS <= now) {
        // Anyone can ask for any batch name: past 500 entries, forget the stale ones.
        if (live.size > 500) for (const [k, v] of live) if (v.at + LIVE_TTL_MS <= now) live.delete(k);
        const fresh = compute(batchName);
        entry = { at: now, lot: fresh };
        live.set(batchName, entry);
        fresh.then((l) => (l ? done.set(batchName, l) : done.delete(batchName))).catch(() => live.delete(batchName));
      }
      lot = await entry.lot;
    }
    if (!lot) return null;
    maybeAnchor(lot);
    return withAnchor(lot);
  }

  return {
    get,
    /** Demo lots, then live lots worked out so far. */
    list: async (): Promise<Lot[]> => [...d.demo, ...done.values()].map(withAnchor),
    /** The claim check: the lot's status if it is known within `waitMs`. */
    async check(batchName: string, waitMs: number): Promise<LotCheck> {
      try {
        const lot = await within(waitMs, () => get(batchName));
        if (!lot) return { status: "none", score: null, note: "" };
        return { status: lot.status, score: lot.score, note: lot.demo ? "Demo lot: the split of fields into lots is simulated" : "" };
      } catch (e) {
        return { status: "none", score: null, note: `The index for this lot is not ready (${messageOf(e)})` };
      }
    },
  };
}

export type LotIndex = ReturnType<typeof createLotIndex>;

// ---- Plantings from chain (Blockfrost-compatible API)

const CHAIN_TIMEOUT_MS = 8_000;
const MAX_PAGES = 5;

async function chainJson(url: string, f: typeof fetch): Promise<unknown> {
  const res = await fetchWithin(f, url, {}, CHAIN_TIMEOUT_MS);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The chain answered ${res.status}`);
  return res.json();
}

/** The farmer key hash in the inline cover datum of the tx output holding `unit`, or null. */
function coverFarmer(body: unknown, unit: string): string | null {
  const outputs = (body as { outputs?: unknown } | null)?.outputs;
  if (!Array.isArray(outputs)) return null;
  const held = (outputs as { amount?: unknown; inline_datum?: unknown }[]).find(
    (o) => Array.isArray(o?.amount) && o.amount.some((a: { unit?: unknown }) => a?.unit === unit),
  );
  if (typeof held?.inline_datum !== "string") return null;
  try {
    return decodeCoverDatum(held.inline_datum).farmer;
  } catch {
    return null; // not a cover datum: the cover is left out
  }
}

/**
 * Every cover is a token under the cover policy, minted by its activation. A
 * cover's planting is that tx's field pin and time, and the farmer in the
 * cover's datum; covers without a pin or a readable farmer are left out.
 * Covers never move pins, so each is read once.
 */
export function chainPlantings(o: {
  chainUrl: string;
  fetch: typeof fetch;
  coverPolicy: string;
  /** The batch's bag count, or null when there is no such batch. */
  bagCount: (batchName: string) => Promise<number | null>;
  fieldOf: (txHash: string) => Promise<LatLon | null>;
}): (batchName: string) => Promise<{ lot: Planting[]; others: Planting[] } | null> {
  // ponytail: unbounded in-memory cache, one entry per cover ever minted; fine for a demo.
  const known = new Map<string, Promise<Planting | null>>();
  const plantingOf = (unit: string): Promise<Planting | null> => {
    const cached = known.get(unit);
    if (cached) return cached;
    const read = (async () => {
      const asset = (await chainJson(`${o.chainUrl}/assets/${unit}`, o.fetch)) as { initial_mint_tx_hash?: unknown } | null;
      const tx = asset?.initial_mint_tx_hash;
      if (typeof tx !== "string" || !/^[0-9a-f]{64}$/.test(tx)) return null;
      const pin = await o.fieldOf(tx);
      if (!pin) return null;
      const [info, utxos] = await Promise.all([
        chainJson(`${o.chainUrl}/txs/${tx}`, o.fetch) as Promise<{ block_time?: unknown } | null>,
        chainJson(`${o.chainUrl}/txs/${tx}/utxos`, o.fetch),
      ]);
      const farmer = coverFarmer(utxos, unit);
      return typeof info?.block_time === "number" && farmer !== null ? { ...pin, plantedAt: info.block_time * 1000, farmer } : null;
    })();
    known.set(unit, read);
    read.catch(() => known.delete(unit));
    return read;
  };
  return async (batchName) => {
    const bags = await o.bagCount(batchName);
    if (bags === null) return null;
    const units: string[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const list = await chainJson(`${o.chainUrl}/assets/policy/${o.coverPolicy}?page=${page}`, o.fetch);
      if (!Array.isArray(list) || list.length === 0) break;
      units.push(...list.map((a: { asset?: unknown }) => a?.asset).filter((a): a is string => typeof a === "string" && /^[0-9a-f]{56,120}$/.test(a)));
    }
    const mine = new Set(Array.from({ length: bags }, (_, i) => o.coverPolicy + coverName(batchName, i)));
    const plantings = await mapLimit(units, PARALLEL, async (u) => ({ mine: mine.has(u), p: await plantingOf(u) }));
    const pick = (m: boolean) => plantings.filter((x) => x.mine === m && x.p !== null).map((x) => x.p as Planting);
    return { lot: pick(true), others: pick(false) };
  };
}
