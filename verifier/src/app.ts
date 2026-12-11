import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

import type { HttpBindings } from "@hono/node-server";
import { coverName, isAllowedChainPath } from "devex-hackathon-off-chain";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";

import { checkClaim, ClaimError, type CoverReader } from "./claims.js";
import { type CommitteeInfo, committeeInfo, type Member, type MemberVote, QUORUM } from "./committee.js";
import { decide, outcome, type PhotoCheck } from "./decide.js";
import { fieldChecks, type FieldDeps } from "./field.js";
import { type Imagery, ImageryError } from "./imagery.js";
import type { LatLon } from "./location.js";
import type { LotIndex } from "./lots.js";
import { RateLimit } from "./ratelimit.js";
import { reviewHtml } from "./review.html.js";
import type { ClaimRecord, ClaimStore } from "./store.js";
import type { SignedTx } from "./broadcast.js";
import { TapBusyError, type TapLimiter, type TapResult, type TapTargets } from "./tap.js";
import { bagIndex, batchName, location, preprodKeyHash } from "./validate.js";
import { evidenceHash, signVotes, VERDICT_TTL_MS } from "./verdict.js";
import { ReadingError, type WeatherReadings } from "./weather.js";

// The verifier's HTTP API. No listening here (see server.ts), so tests drive
// it with app.request. Every error is JSON { error: "<plain sentence>" }.

export type AppDeps = FieldDeps & {
  contract: CoverReader;
  store: ClaimStore;
  limiter: TapLimiter;
  /** Fund two demo wallets; resolves once the tx is submitted, with its signed CBOR to chain on. */
  tap: (to: TapTargets) => Promise<TapResult>;
  checkPhoto: (photo: Uint8Array, mime: string) => Promise<PhotoCheck>;
  /** The committee's signed rainfall readings for the weather cover (query parameters as given). */
  weather: (q: { area: unknown; windowStart: unknown; windowEnd: unknown }) => Promise<WeatherReadings>;
  /** The Seed-Lot Index. */
  lots: Pick<LotIndex, "get" | "list" | "check">;
  /** Satellite images of a field; plantedAt null only for demo fields. */
  imagery: (at: LatLon, plantedAt: number | null) => Promise<Imagery>;
  seed: string;
  minBatchClaims: number;
  /** Bearer token for the review API; blank turns review off. */
  adminToken: string;
  /** Blockfrost-compatible base URL, key included (never sent to clients). */
  chainUrl: string;
  fetch: typeof fetch;
  now: () => number;
  /** Sends a tx the provider took to a second relay too, in the background (broadcast.ts). */
  relay?: (tx: SignedTx) => Promise<void>;
};

type Env = { Bindings: Partial<HttpBindings> };

const MB = 1024 * 1024;
const PHOTO_MAX = 5 * MB;
const CHAIN_BODY_MAX = 64 * 1024;
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * The client's IP. Behind Caddy every request comes from loopback, so there
 * the first X-Forwarded-For entry is the client; from anywhere else the
 * header is not trusted.
 */
export function clientIp(peer: string | undefined, forwardedFor: string | undefined): string {
  if (peer && LOOPBACK.has(peer) && forwardedFor) {
    const first = forwardedFor.split(",")[0].trim();
    if (first) return first;
  }
  return peer ?? "unknown";
}

const sha256 = (text: string): Buffer => createHash("sha256").update(text).digest();

/** Constant-time check of the bearer token; always false when review is off. */
function isAdmin(header: string | undefined, token: string): boolean {
  if (!token || !header?.startsWith("Bearer ")) return false;
  return timingSafeEqual(sha256(header.slice(7)), sha256(token));
}

const fail = (c: Context, status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 502 | 503, error: string) =>
  c.json({ error }, status);

/** The tx hash a provider's tx/submit answers with (a JSON string), or null. */
function submittedHash(text: string): string | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "string" && /^[0-9a-f]{64}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** A relayed chain request gives up after this long rather than holding the client. */
const CHAIN_TIMEOUT_MS = 20_000;
/** A claim waits this long for its lot's Seed-Lot Index (the photo check can take 20 s anyway). */
const LOT_WAIT_MS = 15_000;
/** Sentinel-2 L2A images start in 2017. */
const FIRST_PLANTING = Date.parse("2017-01-01T00:00:00Z");
const REVIEWED = "A reviewer approved this claim by hand.";

export function createApp(deps: AppDeps): Hono<Env> {
  const app = new Hono<Env>();
  app.use("/api/*", cors({ origin: "*" }));
  // Per-visitor limits on the public endpoints (the tap has its own).
  const limits: { matches: (method: string, path: string) => boolean; limit: RateLimit }[] = [
    { matches: (_m, p) => p.startsWith("/api/chain/"), limit: new RateLimit({ max: 1500, windowMs: 300_000 }) },
    { matches: (m, p) => m === "POST" && p === "/api/claims", limit: new RateLimit({ max: 30, windowMs: 3_600_000 }) },
    { matches: (_m, p) => p.startsWith("/api/weather/"), limit: new RateLimit({ max: 120, windowMs: 3_600_000 }) },
    { matches: (_m, p) => p === "/api/committee" || p === "/api/lots" || p.startsWith("/api/lots/"), limit: new RateLimit({ max: 600, windowMs: 3_600_000 }) },
    { matches: (_m, p) => p === "/api/imagery", limit: new RateLimit({ max: 60, windowMs: 3_600_000 }) },
  ];
  let committee: Promise<CommitteeInfo> | undefined;
  app.use("/api/*", async (c, next) => {
    const rule = limits.find((r) => r.matches(c.req.method, c.req.path));
    if (rule) {
      const ip = clientIp(c.env?.incoming?.socket?.remoteAddress, c.req.header("X-Forwarded-For"));
      if (!rule.limit.allow(ip, deps.now())) return fail(c, 429, "Too many requests from your network: wait a minute and try again");
    }
    await next();
  });

  app.onError((err, c) => {
    console.error(err);
    return fail(c, 500, "Something went wrong on the server: try again");
  });
  app.notFound((c) => fail(c, 404, "Not found"));

  app.post(
    "/api/tap",
    bodyLimit({ maxSize: 4096, onError: (c) => fail(c, 413, "The request is too large") }),
    async (c) => {
      const body = (await c.req.json().catch(() => null)) as { company?: unknown; farmer?: unknown } | null;
      const company = body?.company;
      const farmer = body?.farmer;
      if (!preprodKeyHash(company) || !preprodKeyHash(farmer) || company === farmer) {
        return fail(c, 400, "Send two different preprod wallet addresses (addr_test1...)");
      }
      const to = { company: company as string, farmer: farmer as string };
      const ip = clientIp(c.env?.incoming?.socket?.remoteAddress, c.req.header("X-Forwarded-For"));
      const addresses = [to.company, to.farmer];
      const now = deps.now();
      const refusal = deps.limiter.check(ip, addresses, now);
      if (refusal) return fail(c, 429, refusal);
      deps.limiter.record(ip, addresses, now);
      try {
        return c.json(await deps.tap(to));
      } catch (e) {
        deps.limiter.release(addresses, ip, now);
        if (e instanceof TapBusyError) return fail(c, 503, "The tap is refilling: try again in a minute");
        console.error("Tap failed:", e);
        return fail(c, 502, "The tap could not send test funds right now: try again in a minute");
      }
    },
  );

  app.post(
    "/api/claims",
    bodyLimit({ maxSize: PHOTO_MAX + 64 * 1024, onError: (c) => fail(c, 413, "The photo is too large: the limit is 5 MB") }),
    async (c) => {
      const form = await c.req.parseBody().catch(() => null);
      if (!form) return fail(c, 400, "Send the claim as a form with a photo");
      const batch = batchName(form.batchName);
      const index = bagIndex(form.index);
      const farmer = preprodKeyHash(form.farmerAddress);
      const where = location(form.lat, form.lon);
      const photo = form.photo;
      if (batch === null) return fail(c, 400, "The batch name is not valid");
      if (index === null) return fail(c, 400, "The bag number is not valid");
      if (farmer === null) return fail(c, 400, "The farmer address must be a preprod wallet address (addr_test1...)");
      if (where === null) return fail(c, 400, "Give both latitude and longitude as numbers, or neither");
      if (!(photo instanceof File) || !photo.type.startsWith("image/") || photo.size === 0) {
        return fail(c, 400, "Add a photo (an image file)");
      }
      if (photo.size > PHOTO_MAX) return fail(c, 413, "The photo is too large: the limit is 5 MB");

      // The field is the pin in the activation tx; the browser's lat/lon (still
      // accepted and checked above) is where the farmer stands, not the field.
      try {
        const bytes = new Uint8Array(await photo.arrayBuffer());
        return c.json(claimResult(await judgeClaim(deps, { batchName: batch, index, farmer }, { bytes, mime: photo.type })));
      } catch (e) {
        if (e instanceof ClaimError) return fail(c, e.status, e.message);
        console.error("Claim check failed:", e);
        return fail(c, 502, "The chain could not be read right now: try again in a minute");
      }
    },
  );

  app.get("/api/claims/:id", (c) => {
    const record = deps.store.get(c.req.param("id"));
    return record ? c.json(claimResult(record)) : fail(c, 404, "No claim with this id");
  });

  app.get("/api/committee", async (c) => {
    // Kept once it resolves; a failed lookup is forgotten so the next request tries again.
    committee ??= committeeInfo(deps.seed).catch((e: unknown) => {
      committee = undefined;
      throw e;
    });
    return c.json(await committee);
  });

  app.get("/api/lots", async (c) => c.json({ lots: await deps.lots.list() }));

  app.get("/api/lots/:batchName", async (c) => {
    const name = batchName(c.req.param("batchName"));
    if (name === null) return fail(c, 400, "The batch name is not valid");
    try {
      const lot = await deps.lots.get(name);
      return lot ? c.json(lot) : fail(c, 404, "No open batch with this name");
    } catch (e) {
      console.error("Seed-Lot Index failed:", e);
      return fail(c, 502, "The chain could not be read right now: try again in a minute");
    }
  });

  app.get("/api/imagery", async (c) => {
    const at = location(c.req.query("lat"), c.req.query("lon"));
    if (!at) return fail(c, 400, "Give lat and lon as numbers");
    const raw = c.req.query("plantedAt");
    const plantedAt = raw === undefined || raw === "" ? null : /^\d{1,16}$/.test(raw) ? Number(raw) : NaN;
    if (plantedAt !== null && !(plantedAt >= FIRST_PLANTING && plantedAt <= deps.now())) {
      return fail(c, 400, "plantedAt must be POSIX milliseconds between 2017 and now");
    }
    try {
      return c.json(await deps.imagery(at, plantedAt));
    } catch (e) {
      if (e instanceof ImageryError) return fail(c, e.status, e.message);
      throw e;
    }
  });

  app.get("/api/weather/reading", async (c) => {
    try {
      return c.json(
        await deps.weather({ area: c.req.query("area"), windowStart: c.req.query("windowStart"), windowEnd: c.req.query("windowEnd") }),
      );
    } catch (e) {
      if (e instanceof ReadingError) return fail(c, e.status, e.message);
      throw e;
    }
  });

  app.on(
    ["GET", "POST"],
    "/api/chain/*",
    bodyLimit({ maxSize: CHAIN_BODY_MAX, onError: (c) => fail(c, 413, "The request is too large") }),
    async (c) => {
      const path = c.req.path.slice("/api/chain/".length);
      if (!isAllowedChainPath(c.req.method, path)) return fail(c, 403, "This chain request is not allowed");
      const { search } = new URL(c.req.url);
      const contentType = c.req.header("Content-Type");
      try {
        const body = c.req.method === "POST" ? await c.req.arrayBuffer() : undefined;
        const upstream = await deps.fetch(`${deps.chainUrl}/${path}${search}`, {
          method: c.req.method,
          headers: contentType ? { "Content-Type": contentType } : {},
          body,
          signal: AbortSignal.timeout(CHAIN_TIMEOUT_MS),
        });
        const headers = { "Content-Type": upstream.headers.get("Content-Type") ?? "application/json" };
        // Demeter can take a tx and never put it in a block: a tx it took also goes to a second relay.
        if (path === "tx/submit" && body && upstream.ok && deps.relay) {
          const text = await upstream.text();
          const txHash = submittedHash(text);
          if (txHash) void deps.relay({ txHash, signedTx: Buffer.from(body).toString("hex") });
          return new Response(text, { status: upstream.status, headers });
        }
        return new Response(upstream.body, { status: upstream.status, headers });
      } catch (e) {
        console.error("Chain proxy failed:", e);
        return fail(c, 502, "The chain provider could not be reached: try again in a minute");
      }
    },
  );

  app.get("/review", (c) => {
    const nonce = randomBytes(16).toString("base64");
    c.header(
      "Content-Security-Policy",
      `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    );
    return c.html(reviewHtml(nonce));
  });

  app.get("/api/review", (c) => {
    if (!isAdmin(c.req.header("Authorization"), deps.adminToken)) return fail(c, 401, "The admin token is wrong");
    return c.json({ claims: deps.store.list() });
  });

  app.post("/api/review/:id/approve", async (c) => {
    if (!isAdmin(c.req.header("Authorization"), deps.adminToken)) return fail(c, 401, "The admin token is wrong");
    const id = c.req.param("id");
    const record = deps.store.get(id);
    if (!record) return fail(c, 404, "No claim with this id");
    // The review desk votes as member 2 only; the claim still needs another
    // member's approval. It overrides a reject: that is what the desk is for.
    // The votes are signed here, at approval, never before.
    const before = record.committee?.members ?? [];
    if (!approving(before).some((m) => m !== 2)) {
      return fail(c, 409, "A second committee member must approve first: the review desk votes as member 2 only");
    }
    const members: MemberVote[] = before.map((m) =>
      m.member === 2 ? { ...m, vote: "approve", reasons: [...m.reasons.filter((r) => r !== REVIEWED), REVIEWED] } : m,
    );
    const signed = await sign(deps, coverName(record.batchName, record.index), record.evidence, approving(members), deps.now());
    const decision = { decision: "approved" as const, reasons: [...members.flatMap((m) => m.reasons), outcome(members, true)] };
    const patch = { ...signed, decision, committee: { quorum: QUORUM, members } };
    await deps.store.update(id, patch);
    return c.json(claimResult({ ...record, ...patch }));
  });

  return app;
}

const NO_PHOTO: PhotoCheck = { status: "skipped", confidence: 0, note: "No photo was sent with this claim" };

/**
 * Judge a claim with the committee and store it. Only an approved claim gets
 * its approving members' signed votes: a claim held for review gets none, so
 * neither a client nor the chain can pay it until the review desk approves.
 * Without a photo (a phone claim) the photo member has no evidence
 * and the satellite and the records decide. Throws ClaimError when the cover
 * cannot be claimed, and other errors when the chain cannot be read.
 */
export async function judgeClaim(
  deps: AppDeps,
  claim: { batchName: string; index: number; farmer: string },
  photo: { bytes: Uint8Array; mime: string } | null,
): Promise<ClaimRecord> {
  const now = deps.now();
  const cover = await checkClaim(deps.contract, claim, now);
  const bytes = photo?.bytes ?? new Uint8Array();
  const evidence = evidenceHash(bytes, claim);
  const [photoCheck, field, lot] = await Promise.all([
    photo ? deps.checkPhoto(photo.bytes, photo.mime) : NO_PHOTO,
    fieldChecks(deps, cover, bytes, now),
    deps.lots.check(claim.batchName, LOT_WAIT_MS),
  ]);
  const { members, ...decision } = decide({
    photo: photoCheck,
    rain: field.rain,
    ndvi: field.ndvi,
    land: field.land,
    exif: field.exif,
    lot,
    batchClaims: deps.store.countBatch(claim.batchName, claim.index),
    minBatchClaims: deps.minBatchClaims,
  });
  const signers = decision.decision === "approved" ? approving(members) : [];
  const signed = await sign(deps, cover.coverName, evidence, signers, now);
  const record: ClaimRecord = {
    id: randomUUID(),
    ...claim,
    evidence,
    decision,
    committee: { quorum: QUORUM, members },
    ...signed,
    createdAt: now,
    photoCheck,
    rainCheck: field.rain,
    ndviCheck: field.ndvi,
    landCheck: field.land,
    exifCheck: field.exif,
    lotCheck: lot,
    field: field.field,
  };
  await deps.store.add(record);
  return record;
}

/** What a client sees of a claim. */
export const claimResult = (r: ClaimRecord) => ({
  id: r.id,
  decision: r.decision.decision,
  reasons: r.decision.reasons,
  evidence: r.evidence,
  validUntil: r.validUntil,
  committee: r.committee ?? { quorum: QUORUM, members: [] },
  votes: r.votes ?? [],
  /** The field the checks were about: the activation's pin, or the demo farm. */
  field: r.field ?? null,
});

const approving = (members: MemberVote[]): Member[] => members.filter((m) => m.vote === "approve").map((m) => m.member);

/** The approving members' votes over one fresh validity window; nothing when none approves. */
async function sign(
  deps: AppDeps,
  cover: string,
  evidence: string,
  members: Member[],
  now: number,
): Promise<Pick<ClaimRecord, "votes" | "validUntil">> {
  if (members.length === 0) return { votes: [] };
  const validUntil = now + VERDICT_TTL_MS;
  return { votes: await signVotes(deps.seed, members, deps.contract.policyId, cover, evidence, validUntil), validUntil };
}
