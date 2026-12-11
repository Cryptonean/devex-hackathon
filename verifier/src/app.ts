import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

import type { HttpBindings } from "@hono/node-server";
import { coverName, isAllowedChainPath } from "devex-hackathon-off-chain";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";

import { checkClaim, ClaimError, type CoverReader } from "./claims.js";
import { decide, type PhotoCheck } from "./decide.js";
import { type FieldChecks, fieldChecks, type FieldDeps } from "./field.js";
import { reviewHtml } from "./review.html.js";
import type { ClaimRecord, ClaimStore } from "./store.js";
import { TapBusyError, type TapLimiter, type TapResult, type TapTargets } from "./tap.js";
import { bagIndex, batchName, location, preprodKeyHash } from "./validate.js";
import { evidenceHash, signVerdict, VERDICT_TTL_MS } from "./verdict.js";
import { ReadingError, type WeatherReading } from "./weather.js";
import { RateLimit } from "./ratelimit.js";

// The verifier's HTTP API. No listening here (see server.ts), so tests drive
// it with app.request. Every error is JSON { error: "<plain sentence>" }.

export type AppDeps = FieldDeps & {
  contract: CoverReader;
  store: ClaimStore;
  limiter: TapLimiter;
  /** Fund two demo wallets; resolves once the tx is submitted, with its signed CBOR to chain on. */
  tap: (to: TapTargets) => Promise<TapResult>;
  checkPhoto: (photo: Uint8Array, mime: string) => Promise<PhotoCheck>;
  /** A signed rainfall reading for the weather cover (query parameters as given). */
  weather: (q: { area: unknown; windowStart: unknown; windowEnd: unknown }) => Promise<WeatherReading>;
  seed: string;
  minBatchClaims: number;
  /** Bearer token for the review API; blank turns review off. */
  adminToken: string;
  /** Blockfrost-compatible base URL, key included (never sent to clients). */
  chainUrl: string;
  fetch: typeof fetch;
  now: () => number;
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

/** What a client sees of a claim. */
const result = (r: ClaimRecord) => ({
  id: r.id,
  decision: r.decision.decision,
  reasons: r.decision.reasons,
  evidence: r.evidence,
  verdict: r.verdict,
  validUntil: r.validUntil,
});

/** A relayed chain request gives up after this long rather than holding the client. */
const CHAIN_TIMEOUT_MS = 20_000;

export function createApp(deps: AppDeps): Hono<Env> {
  const app = new Hono<Env>();
  app.use("/api/*", cors({ origin: "*" }));
  // Per-visitor limits on the public endpoints (the tap has its own).
  const limits: { matches: (method: string, path: string) => boolean; limit: RateLimit }[] = [
    { matches: (_m, p) => p.startsWith("/api/chain/"), limit: new RateLimit({ max: 1500, windowMs: 300_000 }) },
    { matches: (m, p) => m === "POST" && p === "/api/claims", limit: new RateLimit({ max: 30, windowMs: 3_600_000 }) },
    { matches: (_m, p) => p.startsWith("/api/weather/"), limit: new RateLimit({ max: 120, windowMs: 3_600_000 }) },
  ];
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

      const now = deps.now();
      const claim = { batchName: batch, index, farmer };
      let cover;
      try {
        cover = await checkClaim(deps.contract, claim, now);
      } catch (e) {
        if (e instanceof ClaimError) return fail(c, e.status, e.message);
        console.error("Chain read failed:", e);
        return fail(c, 502, "The chain could not be read right now: try again in a minute");
      }

      // The field is the pin in the activation tx; the browser's lat/lon (still
      // accepted and checked above) is where the farmer stands, not the field.
      const bytes = new Uint8Array(await photo.arrayBuffer());
      const evidence = evidenceHash(bytes, claim);
      let photoCheck: PhotoCheck;
      let field: FieldChecks;
      try {
        [photoCheck, field] = await Promise.all([deps.checkPhoto(bytes, photo.type), fieldChecks(deps, cover, bytes, now)]);
      } catch (e) {
        console.error("Field lookup failed:", e);
        return fail(c, 502, "The chain could not be read right now: try again in a minute");
      }
      const decision = decide({
        photo: photoCheck,
        rain: field.rain,
        ndvi: field.ndvi,
        land: field.land,
        exif: field.exif,
        batchClaims: deps.store.countBatch(batch, index),
        minBatchClaims: deps.minBatchClaims,
      });
      const signed =
        decision.decision === "approved"
          ? await sign(deps, cover.coverName, evidence, now)
          : {};
      const record: ClaimRecord = {
        id: randomUUID(),
        ...claim,
        evidence,
        decision,
        ...signed,
        createdAt: now,
        photoCheck,
        rainCheck: field.rain,
        ndviCheck: field.ndvi,
        landCheck: field.land,
        exifCheck: field.exif,
        field: field.field,
      };
      await deps.store.add(record);
      return c.json(result(record));
    },
  );

  app.get("/api/claims/:id", (c) => {
    const record = deps.store.get(c.req.param("id"));
    return record ? c.json(result(record)) : fail(c, 404, "No claim with this id");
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
        const upstream = await deps.fetch(`${deps.chainUrl}/${path}${search}`, {
          method: c.req.method,
          headers: contentType ? { "Content-Type": contentType } : {},
          body: c.req.method === "POST" ? await c.req.arrayBuffer() : undefined,
          signal: AbortSignal.timeout(CHAIN_TIMEOUT_MS),
        });
        return new Response(upstream.body, {
          status: upstream.status,
          headers: { "Content-Type": upstream.headers.get("Content-Type") ?? "application/json" },
        });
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
    const signed = await sign(deps, coverName(record.batchName, record.index), record.evidence, deps.now());
    const decision = {
      decision: "approved" as const,
      reasons: [...record.decision.reasons, "A reviewer approved this claim by hand."],
    };
    await deps.store.update(id, { ...signed, decision });
    return c.json(result({ ...record, ...signed, decision }));
  });

  return app;
}

async function sign(
  deps: AppDeps,
  cover: string,
  evidence: string,
  now: number,
): Promise<{ verdict: string; validUntil: number }> {
  const validUntil = now + VERDICT_TTL_MS;
  return { verdict: await signVerdict(deps.seed, deps.contract.policyId, cover, evidence, validUntil), validUntil };
}
