import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pubKeyAddress, serializeAddressObj } from "@meshsdk/core";
import { coverName, publicKeyOf, verdictMessage, verifySignature } from "devex-hackathon-off-chain";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type AppDeps, createApp } from "./app.js";
import type { CoverReader } from "./claims.js";
import type { DemoFarm } from "./field.js";
import { ClaimStore, type ClaimRecord } from "./store.js";
import { TapBusyError, TapLimiter } from "./tap.js";
import { evidenceHash, VERDICT_TTL_MS } from "./verdict.js";
import { ReadingError } from "./weather.js";

const SEED = "07".repeat(32);
const NOW = 1_800_000_000_000;
const PLANTED = NOW - 30 * 86_400_000;
const ACTIVATION = "cd".repeat(32);
const BATCH = "aa".repeat(32);
const TOKEN = "secret-token";
const CHAIN = "https://chain.example/api/v0";
const keyHash = (n: number): string => n.toString(16).padStart(56, "0");
const addr = (n: number): string => serializeAddressObj(pubKeyAddress(keyHash(n)), 0);
const PHOTO = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

const contract: CoverReader = {
  policyId: "41b722d3bbc581ddd5ea2462cc8cabcb5eb2664c1b6788f36ce231b6",
  findBatch: async () => ({ utxo: {}, datum: { claimFromMs: 0 } }) as never,
  findCover: async () =>
    ({ utxo: { input: { txHash: ACTIVATION, outputIndex: 0 } }, datum: { activatedAt: PLANTED, claimUntil: NOW + 3_600_000 } }) as never,
};

const DEMO: DemoFarm = {
  lat: 0.34496,
  lon: 32.71154,
  plantedAt: Date.parse("2026-09-01T00:00:00Z"),
  rainWindow: { from: "2026-09-08", to: "2026-09-21" },
  rainTotals: [
    { source: "Open-Meteo", mm: 60, note: "" },
    { source: "NASA POWER", mm: 55, note: "" },
  ],
  ndvi: { status: "not_green", before: 0.09, after: 0.08, scenes: [], note: "Sentinel-2" },
  land: { status: "cropland", worldCoverClass: 40, note: "" },
  weather: { from: "2026-07-01", to: "2026-07-14", rainfall: 12, sources: [] },
};

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function deps(over: Partial<AppDeps> = {}): AppDeps {
  const dir = mkdtempSync(join(tmpdir(), "verifier-"));
  dirs.push(dir);
  return {
    contract,
    store: new ClaimStore(join(dir, "claims.json")),
    limiter: new TapLimiter({ perIpPerHour: 5, perDay: 300 }),
    tap: async () => ({ txHash: "ab".repeat(32), cbor: "84a4" }),
    checkPhoto: async () => ({ status: "failed", confidence: 0.9, note: "Bare rows" }),
    checkRain: async () => ({ status: "adequate", mm: 72.4, note: "" }),
    checkNdvi: async () => ({ status: "not_green", before: 0.1, after: 0.12, scenes: [], note: "" }),
    checkLand: async () => ({ status: "cropland", worldCoverClass: 40, note: "" }),
    fieldOf: async () => null,
    demoFarm: DEMO,
    minRainMm: 20,
    weather: async () => {
      throw new ReadingError("The weather cover is not set up on this server", 503);
    },
    seed: SEED,
    minBatchClaims: 1,
    adminToken: TOKEN,
    chainUrl: CHAIN,
    fetch: vi.fn(async () => new Response("{}")) as unknown as typeof fetch,
    now: () => NOW,
    ...over,
  };
}

const peer = (remoteAddress: string) => ({ incoming: { socket: { remoteAddress } } }) as never;

function tapRequest(company: string, farmer: string, headers: Record<string, string> = {}): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ company, farmer }),
  };
}

function claimForm(fields: Record<string, string> = {}, photo: Blob = new Blob([PHOTO], { type: "image/jpeg" })): RequestInit {
  const form = new FormData();
  const all = { batchName: BATCH, index: "3", farmerAddress: addr(1), ...fields };
  for (const [k, v] of Object.entries(all)) form.set(k, v);
  form.set("photo", photo, "field.jpg");
  return { method: "POST", body: form };
}

describe("POST /api/tap", () => {
  it("tap returns the tx hash and signed CBOR", async () => {
    const tap = vi.fn(async () => ({ txHash: "ab".repeat(32), cbor: "84a4" }));
    const res = await createApp(deps({ tap })).request("/api/tap", tapRequest(addr(1), addr(2)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ txHash: "ab".repeat(32), cbor: "84a4" });
    expect(tap).toHaveBeenCalledWith({ company: addr(1), farmer: addr(2) });
  });

  it("tap refuses bad addresses", async () => {
    const app = createApp(deps());
    const mainnet = serializeAddressObj(pubKeyAddress(keyHash(1)), 1);
    for (const [company, farmer] of [
      [mainnet, addr(2)],
      [addr(1), "addr_test1notreal"],
      [addr(1), addr(1)],
      [addr(1), ""],
    ]) {
      const res = await app.request("/api/tap", tapRequest(company, farmer));
      expect(res.status).toBe(400);
      expect((await res.json()) as { error: string }).toMatchObject({ error: expect.stringMatching(/^[A-Z].*/) });
    }
    expect((await app.request("/api/tap", { method: "POST", body: "nope" })).status).toBe(400);
  });

  it("limits two forwarded client IPs separately", async () => {
    const app = createApp(deps({ limiter: new TapLimiter({ perIpPerHour: 1, perDay: 300 }) }));
    const local = peer("127.0.0.1");
    const xff = (ip: string) => ({ "X-Forwarded-For": ip });
    expect((await app.request("/api/tap", tapRequest(addr(1), addr(2), xff("1.1.1.1")), local)).status).toBe(200);
    expect((await app.request("/api/tap", tapRequest(addr(3), addr(4), xff("2.2.2.2")), local)).status).toBe(200);
    const again = await app.request("/api/tap", tapRequest(addr(5), addr(6), xff("1.1.1.1, 10.0.0.1")), local);
    expect(again.status).toBe(429);
    expect(await again.json()).toEqual({ error: "Too many taps from your network: try again in an hour" });
    // From any other peer the header is not trusted.
    const outside = peer("8.8.8.8");
    expect((await app.request("/api/tap", tapRequest(addr(7), addr(8), xff("3.3.3.3")), outside)).status).toBe(200);
    expect((await app.request("/api/tap", tapRequest(addr(9), addr(10), xff("4.4.4.4")), outside)).status).toBe(429);
  });

  it("gives the addresses back when the tap fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const tap = vi
      .fn()
      .mockRejectedValueOnce(new Error("node down"))
      .mockRejectedValueOnce(new TapBusyError("no kit"))
      .mockResolvedValue({ txHash: "cd".repeat(32), cbor: "84a4" });
    const app = createApp(deps({ tap }));
    const first = await app.request("/api/tap", tapRequest(addr(1), addr(2)));
    expect(first.status).toBe(502);
    expect(JSON.stringify(await first.json())).not.toContain("node down");
    const busy = await app.request("/api/tap", tapRequest(addr(1), addr(2)));
    expect(busy.status).toBe(503);
    expect(await busy.json()).toEqual({ error: "The tap is refilling: try again in a minute" });
    expect((await app.request("/api/tap", tapRequest(addr(1), addr(2)))).status).toBe(200);
  });
});

describe("POST /api/claims", () => {
  it("claims returns a signed verdict when approved", async () => {
    const res = await createApp(deps()).request("/api/claims", claimForm());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { decision: string; reasons: string[]; evidence: string; verdict: string; validUntil: number };
    expect(body.decision).toBe("approved");
    expect(body.reasons).toHaveLength(6);
    expect(body.evidence).toBe(evidenceHash(PHOTO, { batchName: BATCH, index: 3, farmer: keyHash(1) }));
    expect(body.validUntil).toBe(NOW + VERDICT_TTL_MS);
    const message = verdictMessage(contract.policyId, coverName(BATCH, 3), body.evidence, body.validUntil);
    expect(await verifySignature(await publicKeyOf(SEED), message, body.verdict)).toBe(true);
  });

  it("claims without a verdict when manual review", async () => {
    const app = createApp(deps({ minBatchClaims: 3 }));
    const res = await app.request("/api/claims", claimForm({ lat: "0.35", lon: "32.75" }));
    const body = (await res.json()) as { id: string; decision: string; verdict?: string };
    expect(body.decision).toBe("manual_review");
    expect(body.verdict).toBeUndefined();
    const again = await app.request(`/api/claims/${body.id}`);
    expect(await again.json()).toMatchObject({ id: body.id, decision: "manual_review" });
  });

  it("claims refuses a 6 MB photo", async () => {
    const big = new Blob([new Uint8Array(6 * 1024 * 1024)], { type: "image/jpeg" });
    const res = await createApp(deps()).request("/api/claims", claimForm({}, big));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "The photo is too large: the limit is 5 MB" });
  });

  it("claims refuses bad fields", async () => {
    const app = createApp(deps());
    for (const fields of [{ index: "-1" }, { index: "1.5" }, { batchName: "xyz" }, { farmerAddress: "addr1abc" }, { lat: "0.3" }]) {
      expect((await app.request("/api/claims", claimForm(fields))).status).toBe(400);
    }
    const text = new Blob(["hello"], { type: "text/plain" });
    expect((await app.request("/api/claims", claimForm({}, text))).status).toBe(400);
  });
});

describe("claim field checks", () => {
  it("uses the activation's field pin for the live checks", async () => {
    const pin = { lat: 1.5, lon: 33.25 };
    const fieldOf = vi.fn(async () => pin);
    const checkNdvi = vi.fn(async () => ({ status: "green" as const, before: 0.1, after: 0.6, scenes: [], note: "" }));
    const checkLand = vi.fn(async () => ({ status: "cropland" as const, worldCoverClass: 40, note: "" }));
    const checkRain = vi.fn(async () => ({ status: "adequate" as const, mm: 50, note: "" }));
    const d = deps({ fieldOf, checkNdvi, checkLand, checkRain });
    const res = await createApp(d).request("/api/claims", claimForm({ lat: "0.1", lon: "0.1" }));
    const body = (await res.json()) as { id: string; decision: string; reasons: string[]; verdict?: string };
    expect(fieldOf).toHaveBeenCalledWith(ACTIVATION);
    expect(checkNdvi).toHaveBeenCalledWith(pin, PLANTED);
    expect(checkLand).toHaveBeenCalledWith(pin);
    expect(checkRain).toHaveBeenCalledWith(pin, { from: "2027-01-01", to: "2027-01-14" });
    expect(body.decision).toBe("manual_review"); // the field turned green
    expect(body.verdict).toBeUndefined();
    expect(body.reasons[2]).toMatch(/turning green/);
    expect(body.reasons[3]).toMatch(/Field pin from the activation: 1.50000, 33.25000/);
    const stored = d.store.get(body.id) as ClaimRecord;
    expect(stored).toMatchObject({ field: { ...pin, source: "pin" }, ndviCheck: { status: "green" }, exifCheck: { status: "none" } });
  });

  it("uses the demo farm's stored season without a pin, with no live calls", async () => {
    const live = vi.fn(async () => {
      throw new Error("no live calls on the demo path");
    });
    const d = deps({ checkNdvi: live, checkLand: live, checkRain: live });
    const body = (await (await createApp(d).request("/api/claims", claimForm())).json()) as { id: string; decision: string; reasons: string[] };
    expect(body.decision).toBe("approved");
    expect(body.reasons[1]).toMatch(/55 mm/);
    expect(body.reasons[3]).toMatch(/no field pin/);
    expect(d.store.get(body.id)).toMatchObject({ field: { lat: DEMO.lat, lon: DEMO.lon, source: "demo" } });
  });

  it("refuses with 502 when the activation's metadata cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fieldOf = vi.fn(async () => Promise.reject(new Error("chain answered 500")));
    const res = await createApp(deps({ fieldOf })).request("/api/claims", claimForm());
    expect(res.status).toBe(502);
  });
});

describe("GET /api/weather/reading", () => {
  it("passes the query on and maps refusals to their status", async () => {
    const reading = { area: "s8p3b", windowStart: 1, windowEnd: 2, rainfall: 12, sources: [], signature: "00", note: "Demo reading" };
    const weather = vi.fn().mockResolvedValueOnce(reading).mockRejectedValueOnce(new ReadingError("This window has not ended yet", 409));
    const app = createApp(deps({ weather }));
    const ok = await app.request("/api/weather/reading?area=s8p3b&windowStart=1&windowEnd=2");
    expect(await ok.json()).toEqual(reading);
    expect(weather).toHaveBeenCalledWith({ area: "s8p3b", windowStart: "1", windowEnd: "2" });
    const early = await app.request("/api/weather/reading?area=s8p3b&windowStart=1&windowEnd=2");
    expect(early.status).toBe(409);
    expect(await early.json()).toEqual({ error: "This window has not ended yet" });
  });
});

describe("/api/chain proxy", () => {
  it("chain proxy forwards allowed paths and refuses others", async () => {
    const fetch = vi.fn(async () => new Response('{"slot":1}', { headers: { "Content-Type": "application/json" } }));
    const app = createApp(deps({ fetch: fetch as unknown as typeof globalThis.fetch }));
    const res = await app.request("/api/chain/blocks/latest");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ slot: 1 });
    expect(fetch.mock.calls[0][0]).toBe(`${CHAIN}/blocks/latest`);

    await app.request("/api/chain/tx/submit", {
      method: "POST",
      headers: { "Content-Type": "application/cbor" },
      body: new Uint8Array([0x84, 1]),
    });
    const [url, init] = fetch.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe(`${CHAIN}/tx/submit`);
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/cbor");

    for (const [method, path] of [
      ["GET", "/api/chain/accounts/stake_test1abc"],
      ["POST", "/api/chain/addresses/addr_test1abc/utxos"],
      ["GET", "/api/chain/txs/zz"],
    ]) {
      expect((await app.request(path, { method })).status).toBe(403);
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("review", () => {
  it("review approval needs the token", async () => {
    const app = createApp(deps({ minBatchClaims: 3 }));
    const { id } = (await (await app.request("/api/claims", claimForm())).json()) as { id: string };
    const approve = (auth?: string) =>
      app.request(`/api/review/${id}/approve`, { method: "POST", headers: auth ? { Authorization: auth } : {} });
    expect((await approve()).status).toBe(401);
    expect((await approve("Bearer wrong")).status).toBe(401);
    expect((await app.request("/api/review", { headers: { Authorization: "Bearer wrong" } })).status).toBe(401);

    const ok = await approve(`Bearer ${TOKEN}`);
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { decision: string; verdict: string; evidence: string; validUntil: number };
    expect(body.decision).toBe("approved");
    const message = verdictMessage(contract.policyId, coverName(BATCH, 3), body.evidence, body.validUntil);
    expect(await verifySignature(await publicKeyOf(SEED), message, body.verdict)).toBe(true);

    const list = await app.request("/api/review", { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(((await list.json()) as { claims: unknown[] }).claims).toHaveLength(1);
    expect((await app.request("/review")).headers.get("Content-Type")).toMatch(/text\/html/);
  });

  it("review is off without a token", async () => {
    const app = createApp(deps({ adminToken: "" }));
    expect((await app.request("/api/review", { headers: { Authorization: "Bearer " } })).status).toBe(401);
  });
});
