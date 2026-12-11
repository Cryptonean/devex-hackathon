import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pubKeyAddress, serializeAddressObj } from "@meshsdk/core";
import { coverName, memberSeed, publicKeyOf, verdictMessage, verifySignature, type Vote } from "devex-hackathon-off-chain";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type AppDeps, createApp, judgeClaim } from "./app.js";
import type { CoverReader } from "./claims.js";
import type { MemberVote } from "./committee.js";
import type { LotCheck } from "./decide.js";
import type { DemoFarm } from "./field.js";
import { CREDIT, ImageryError } from "./imagery.js";
import type { Lot } from "./lots.js";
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
  weather: { from: "2026-07-01", to: "2026-07-14", rainfall: 12, sources: [], bySource: [] },
};

const LOT: Lot = { batchName: BATCH, status: "flagged", score: 0, fields: [], controls: [], method: "Demo", demo: true, anchorTx: null };
const noLot: LotCheck = { status: "none", score: null, note: "" };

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
    lots: {
      get: async (b) => (b === BATCH ? LOT : null),
      list: async () => [LOT],
      check: async () => noLot,
    },
    imagery: async () => ({ before: null, after: null, credit: CREDIT }),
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

type ClaimBody = {
  id: string;
  decision: string;
  reasons: string[];
  evidence: string;
  validUntil?: number;
  committee: { quorum: number; members: MemberVote[] };
  votes: Vote[];
  field: { lat: number; lon: number; source: string } | null;
};

/** Each vote is its member's own key over the tagged verdict. */
async function votesValid(body: ClaimBody): Promise<boolean> {
  const message = verdictMessage(contract.policyId, coverName(BATCH, 3), body.evidence, body.validUntil as number);
  for (const v of body.votes) {
    if (!(await verifySignature(await publicKeyOf(memberSeed(SEED, v.member)), message, v.signature))) return false;
  }
  return true;
}

describe("POST /api/claims", () => {
  it("claims returns the committee's votes when approved", async () => {
    const res = await createApp(deps()).request("/api/claims", claimForm());
    expect(res.status).toBe(200);
    const body = (await res.json()) as ClaimBody;
    expect(body.decision).toBe("approved");
    expect(body.committee.quorum).toBe(2);
    expect(body.committee.members.map((m) => [m.member, m.vote])).toEqual([
      [0, "approve"],
      [1, "approve"],
      [2, "approve"],
    ]);
    expect(body.votes.map((v) => v.member)).toEqual([0, 1, 2]);
    expect(body.reasons).toHaveLength(8);
    expect(body.evidence).toBe(evidenceHash(PHOTO, { batchName: BATCH, index: 3, farmer: keyHash(1) }));
    expect(body.validUntil).toBe(NOW + VERDICT_TTL_MS);
    expect(await votesValid(body)).toBe(true);
    expect(body).not.toHaveProperty("verdict");
    expect(body.field).toEqual({ lat: DEMO.lat, lon: DEMO.lon, source: "demo" });
  });

  it("signs nothing when the claim is not approved", async () => {
    const checkPhoto = async () => ({ status: "sprouted" as const, confidence: 0.9, note: "Green rows" });
    const app = createApp(deps({ minBatchClaims: 3, checkPhoto }));
    const res = await app.request("/api/claims", claimForm({ lat: "0.35", lon: "32.75" }));
    const body = (await res.json()) as ClaimBody;
    expect(body.decision).toBe("manual_review");
    expect(body.committee.members.map((m) => m.vote)).toEqual(["reject", "approve", "abstain"]);
    expect(body.votes).toEqual([]);
    expect(body.validUntil).toBeUndefined();
    const again = await app.request(`/api/claims/${body.id}`);
    expect(await again.json()).toMatchObject({ id: body.id, decision: "manual_review", votes: [] });
  });

  it("a reject vetoes: a failed photo and enough rain and claims do not pay a field that turned green", async () => {
    const green = { ...DEMO, ndvi: { ...DEMO.ndvi, status: "green" as const, after: 0.6 } };
    const app = createApp(deps({ minBatchClaims: 3, demoFarm: green }));
    for (const index of ["1", "2"]) await app.request("/api/claims", claimForm({ index }));
    const body = (await (await app.request("/api/claims", claimForm())).json()) as ClaimBody;
    expect(body.committee.members.map((m) => m.vote)).toEqual(["approve", "reject", "approve"]);
    expect(body.decision).toBe("manual_review");
    expect(body.votes.length).toBeLessThan(2);
    expect(body.votes).toEqual([]);

    // The review desk is the human override: it signs as member 2, next to member 0.
    const ok = await app.request(`/api/review/${body.id}/approve`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(ok.status).toBe(200);
    const reviewed = (await ok.json()) as ClaimBody;
    expect(reviewed.decision).toBe("approved");
    expect(reviewed.votes.map((v) => v.member)).toEqual([0, 2]);
    expect(reviewed.validUntil).toBe(NOW + VERDICT_TTL_MS);
    expect(await votesValid(reviewed)).toBe(true);
    expect(reviewed.reasons.at(-1)).toMatch(/reviewer/);
  });

  it("a flagged seed lot counts for the satellite member", async () => {
    const check = vi.fn(async () => ({ status: "flagged" as const, score: 0, note: "" }));
    const checkPhoto = async () => ({ status: "skipped" as const, confidence: 0, note: "" });
    const ndvi = { ...DEMO, ndvi: { ...DEMO.ndvi, status: "inconclusive" as const } };
    const d = deps({ checkPhoto, demoFarm: ndvi, lots: { ...deps().lots, check } });
    const body = (await (await createApp(d).request("/api/claims", claimForm())).json()) as ClaimBody;
    expect(check).toHaveBeenCalledWith(BATCH, expect.any(Number));
    expect(body.committee.members.map((m) => m.vote)).toEqual(["abstain", "approve", "approve"]);
    expect(body.decision).toBe("approved");
    expect(body.reasons.join(" ")).toMatch(/Seed-Lot Index flags this seed lot/);
  });

  it("judges a claim without a photo (a phone claim) on the satellite and the records", async () => {
    const checkPhoto = vi.fn();
    const d = deps({ checkPhoto });
    const record = await judgeClaim(d, { batchName: BATCH, index: 3, farmer: keyHash(1) }, null);
    expect(checkPhoto).not.toHaveBeenCalled();
    expect(record.committee?.members.map((m) => m.vote)).toEqual(["abstain", "approve", "approve"]);
    expect(record.decision.decision).toBe("approved");
    expect(record.evidence).toBe(evidenceHash(new Uint8Array(), { batchName: BATCH, index: 3, farmer: keyHash(1) }));
    expect(d.store.get(record.id)).toBeDefined();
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
    const body = (await res.json()) as ClaimBody;
    expect(fieldOf).toHaveBeenCalledWith(ACTIVATION);
    expect(checkNdvi).toHaveBeenCalledWith(pin, PLANTED);
    expect(checkLand).toHaveBeenCalledWith(pin);
    expect(checkRain).toHaveBeenCalledWith(pin, { from: "2027-01-01", to: "2027-01-14" });
    expect(body.committee.members[1].vote).toBe("reject"); // the field turned green
    expect(body.decision).toBe("manual_review"); // a reject vetoes, though photo and records agree
    expect(body.votes).toEqual([]);
    expect(body.reasons[2]).toMatch(/turning green/);
    expect(body.reasons[3]).toMatch(/Field pin from the activation: 1.50000, 33.25000/);
    expect(body.field).toEqual({ ...pin, source: "pin" });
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
    expect(body.reasons[5]).toMatch(/55 mm/);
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
    const reading = {
      area: "s8p3b",
      windowStart: 1,
      windowEnd: 2,
      readings: [0, 1, 2].map((member) => ({ member, rainfall: 12, signature: "00" })),
      sources: [],
      note: "Demo reading",
    };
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
  it("relays a tx the provider took, and nothing it refused", async () => {
    const hash = "9f".repeat(32);
    const relay = vi.fn(async () => undefined);
    const ok = vi.fn(async () => new Response(JSON.stringify(hash), { headers: { "Content-Type": "application/json" } }));
    const submit = { method: "POST", headers: { "Content-Type": "application/cbor" }, body: new Uint8Array([0x84, 1]) };
    const res = await createApp(deps({ fetch: ok as unknown as typeof fetch, relay })).request("/api/chain/tx/submit", submit);
    expect(res.status).toBe(200);
    expect(await res.json()).toBe(hash);
    expect(relay).toHaveBeenCalledWith({ txHash: hash, signedTx: "8401" });

    const refused = vi.fn(async () => new Response('{"error":"bad"}', { status: 400 }));
    const relay2 = vi.fn(async () => undefined);
    const res2 = await createApp(deps({ fetch: refused as unknown as typeof fetch, relay: relay2 })).request("/api/chain/tx/submit", submit);
    expect(res2.status).toBe(400);
    expect(relay2).not.toHaveBeenCalled();
  });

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
  const approve = (app: ReturnType<typeof createApp>, id: string, auth?: string) =>
    app.request(`/api/review/${id}/approve`, { method: "POST", headers: auth ? { Authorization: auth } : {} });

  it("review approval needs the token, and signs as member 2 next to the members that approved", async () => {
    const checkPhoto = async () => ({ status: "skipped" as const, confidence: 0, note: "" });
    const app = createApp(deps({ minBatchClaims: 3, checkPhoto }));
    const { id } = (await (await app.request("/api/claims", claimForm())).json()) as ClaimBody;
    expect((await approve(app, id)).status).toBe(401);
    expect((await approve(app, id, "Bearer wrong")).status).toBe(401);
    expect((await app.request("/api/review", { headers: { Authorization: "Bearer wrong" } })).status).toBe(401);

    const ok = await approve(app, id, `Bearer ${TOKEN}`);
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as ClaimBody;
    expect(body.decision).toBe("approved");
    expect(body.votes.map((v) => v.member)).toEqual([1, 2]);
    expect(body.committee.members[2]).toMatchObject({ vote: "approve", reasons: expect.arrayContaining(["A reviewer approved this claim by hand."]) });
    expect(body.validUntil).toBe(NOW + VERDICT_TTL_MS);
    expect(await votesValid(body)).toBe(true);

    const list = await app.request("/api/review", { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(((await list.json()) as { claims: unknown[] }).claims).toHaveLength(1);
    expect((await app.request("/review")).headers.get("Content-Type")).toMatch(/text\/html/);
  });

  it("review cannot approve alone: another member must have approved", async () => {
    const checkPhoto = async () => ({ status: "skipped" as const, confidence: 0, note: "" });
    const ndvi = { ...DEMO, ndvi: { ...DEMO.ndvi, status: "inconclusive" as const } };
    const app = createApp(deps({ minBatchClaims: 3, checkPhoto, demoFarm: ndvi }));
    const { id, votes } = (await (await app.request("/api/claims", claimForm())).json()) as ClaimBody;
    expect(votes).toEqual([]);
    const res = await approve(app, id, `Bearer ${TOKEN}`);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/second committee member/);
  });

  it("review is off without a token", async () => {
    const app = createApp(deps({ adminToken: "" }));
    expect((await app.request("/api/review", { headers: { Authorization: "Bearer " } })).status).toBe(401);
  });
});

describe("GET /api/committee", () => {
  it("lists the members, their keys and evidence, and the quorum", async () => {
    const body = (await (await createApp(deps()).request("/api/committee")).json()) as {
      quorum: number;
      members: { member: number; name: string; publicKey: string; evidence: string[] }[];
    };
    expect(body.quorum).toBe(2);
    expect(body.members.map((m) => m.name)).toEqual(["Photo AI", "Satellite", "Weather and records"]);
    expect(body.members[1].publicKey).toBe(await publicKeyOf(memberSeed(SEED, 1)));
  });

  it("does not keep a failed lookup: the next request tries again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const d = deps({ seed: "not hex" });
    const app = createApp(d);
    expect((await app.request("/api/committee")).status).toBe(500);
    d.seed = SEED;
    expect((await app.request("/api/committee")).status).toBe(200);
  });
});

describe("Seed-Lot Index API", () => {
  it("lists lots and gets one by batch name", async () => {
    const app = createApp(deps());
    expect(await (await app.request("/api/lots")).json()).toEqual({ lots: [LOT] });
    expect(await (await app.request(`/api/lots/${BATCH}`)).json()).toEqual(LOT);
    expect((await app.request("/api/lots/bb")).status).toBe(404);
    expect((await app.request("/api/lots/not-hex")).status).toBe(400);
  });

  it("answers 502 when the chain cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const lots = { ...deps().lots, get: async () => Promise.reject(new Error("chain down")) };
    expect((await createApp(deps({ lots })).request(`/api/lots/${BATCH}`)).status).toBe(502);
  });
});

describe("GET /api/imagery", () => {
  it("checks the point and planting, then passes them on", async () => {
    const imagery = vi.fn(async () => ({ before: null, after: null, credit: CREDIT }));
    const app = createApp(deps({ imagery }));
    const planted = String(NOW - 40 * 86_400_000);
    expect(await (await app.request(`/api/imagery?lat=0.34496&lon=32.71154&plantedAt=${planted}`)).json()).toEqual({
      before: null,
      after: null,
      credit: CREDIT,
    });
    expect(imagery).toHaveBeenCalledWith({ lat: 0.34496, lon: 32.71154 }, Number(planted));
    await app.request("/api/imagery?lat=0.34496&lon=32.71154");
    expect(imagery).toHaveBeenLastCalledWith({ lat: 0.34496, lon: 32.71154 }, null);
    for (const q of ["lat=0.3", "lat=91&lon=0", "lat=0&lon=0&plantedAt=1e9", `lat=0&lon=0&plantedAt=${NOW + 86_400_000}`, "lat=0&lon=0&plantedAt=1000"]) {
      expect((await app.request(`/api/imagery?${q}`)).status).toBe(400);
    }
    expect(imagery).toHaveBeenCalledTimes(2);
  });

  it("maps refusals to their status", async () => {
    const imagery = vi.fn(async () => Promise.reject(new ImageryError("Satellite images are busy", 503)));
    const res = await createApp(deps({ imagery })).request("/api/imagery?lat=1&lon=2&plantedAt=1788220800000");
    expect(res.status).toBe(503);
  });
});
