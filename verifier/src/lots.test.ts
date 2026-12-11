import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { serializeData } from "@meshsdk/core";
import { asciiHex, coverDatumData, coverName, memberSeed, publicKeyOf, verifySignature } from "devex-hackathon-off-chain";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { NdviCheck } from "./decide.js";
import {
  type AnchorValue,
  chainPlantings,
  createLotIndex,
  fieldResult,
  gradeLot,
  type FieldResult,
  type Lot,
  type LotDeps,
  lotMessage,
  type Planting,
} from "./lots.js";

const SEED = "07".repeat(32);
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-11T00:00:00Z");
const PLANTED = Date.parse("2026-09-01T00:00:00Z");
const BATCH = "aa".repeat(4);

const result = (status: FieldResult["status"], i = 0): FieldResult => ({
  lat: 0.3 + i * 0.001,
  lon: 32.7,
  greenUp: status === "inconclusive" ? null : status === "green" ? 0.3 : 0.01,
  before: 0.1,
  after: status === "green" ? 0.4 : 0.11,
  status,
  plantedAt: PLANTED,
});
const many = (spec: [FieldResult["status"], number][]): FieldResult[] =>
  spec.flatMap(([status, n]) => Array.from({ length: n }, (_, i) => result(status, i)));

describe("Seed-Lot Index grading", () => {
  it("one field: NDVI rise, before and after", () => {
    const n: NdviCheck = { status: "not_green", before: 0.102, after: 0.082, scenes: [], note: "" };
    expect(fieldResult({ lat: 0.34496, lon: 32.71154, plantedAt: PLANTED }, n)).toEqual({
      lat: 0.34496,
      lon: 32.71154,
      greenUp: -0.02,
      before: 0.102,
      after: 0.082,
      status: "not_green",
      plantedAt: PLANTED,
    });
    expect(fieldResult({ lat: 1, lon: 2, plantedAt: PLANTED }, { ...n, before: null }).greenUp).toBeNull();
  });

  it("flags a lot that stayed bare while its controls greened", () => {
    expect(gradeLot(many([["not_green", 4], ["green", 1]]), many([["green", 4], ["not_green", 1]]))).toEqual({ status: "flagged", score: 25 });
    expect(gradeLot(many([["not_green", 3]]), many([["green", 3], ["not_green", 2]]))).toEqual({ status: "flagged", score: 0 });
  });

  it("healthy when most lot fields greened; the score is capped at 100", () => {
    expect(gradeLot(many([["green", 3], ["not_green", 1]]), many([["green", 1], ["not_green", 1]]))).toEqual({ status: "healthy", score: 100 });
    expect(gradeLot(many([["green", 2], ["not_green", 1]]), many([["green", 4]]))).toEqual({ status: "healthy", score: 67 });
  });

  it("not enough fields below 3 with a result; unclear when the whole area stayed bare", () => {
    expect(gradeLot(many([["not_green", 2], ["inconclusive", 5]]), many([["green", 9]]))).toEqual({ status: "not_enough_fields", score: null });
    expect(gradeLot(many([["not_green", 4]]), many([["not_green", 4], ["green", 1]]))).toEqual({ status: "unclear", score: 0 });
    // Too few controls to compare against: no flag.
    expect(gradeLot(many([["not_green", 4]]), many([["green", 2]])).status).toBe("unclear");
    expect(gradeLot(many([["not_green", 4]]), []).score).toBeNull();
  });
});

describe("Seed-Lot Index anchor", () => {
  it("member 1 signs the tag ‖ lot ‖ status ‖ score ‖ field count", async () => {
    expect(lotMessage(BATCH, "flagged", 25, 4)).toBe(asciiHex("seedproof/lot/v1") + BATCH + asciiHex("flagged") + "19" + "0004");
    expect(lotMessage(BATCH, "healthy", 100, 300)).toMatch(/64012c$/);
    expect(() => lotMessage(BATCH, "flagged", 101, 4)).toThrow();
    expect(() => lotMessage(BATCH, "flagged", 25, 70_000)).toThrow();
  });
});

// ---- the index over fakes

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const pin = (i: number, plantedAt = PLANTED): Planting => ({ lat: 0.34 + i * 0.001, lon: 32.71, plantedAt });
const ndviOf = (green: (at: { lat: number; lon: number }) => boolean) =>
  vi.fn(async (at: { lat: number; lon: number }): Promise<NdviCheck> =>
    green(at)
      ? { status: "green", before: 0.1, after: 0.5, scenes: [], note: "" }
      : { status: "not_green", before: 0.1, after: 0.12, scenes: [], note: "" },
  );
/** Six cropland points due east of the centre, 1 to 3.5 km out. */
const cropland = vi.fn(async (c: { lat: number; lon: number }, count: number) =>
  Array.from({ length: 6 }, (_, i) => ({ lat: c.lat, lon: c.lon + 0.009 * (1 + i / 2) })).slice(0, count),
);

function lotDeps(over: Partial<LotDeps> = {}): LotDeps {
  const dir = mkdtempSync(join(tmpdir(), "lots-"));
  dirs.push(dir);
  return {
    demo: [],
    // Lot: 4 fields at 0.340-0.343 that stay bare; other lots greened.
    plantings: async (b) => (b === BATCH ? { lot: [0, 1, 2, 3].map((i) => pin(i)), others: [10, 11, 12].map((i) => pin(i)) } : null),
    // Only the lot's own pins (lon 32.71, lat 0.340-0.343) stay bare.
    checkNdvi: ndviOf((at) => !(Math.abs(at.lon - 32.71) < 1e-9 && at.lat > 0.3395 && at.lat < 0.3435)),
    croplandNear: cropland,
    seed: SEED,
    anchor: null,
    anchorsPath: join(dir, "lot-anchors.json"),
    now: () => NOW,
    ...over,
  };
}

describe("Seed-Lot Index", () => {
  it("grades a live lot against other lots and nearby cropland", async () => {
    const d = lotDeps();
    const lot = (await createLotIndex(d).get(BATCH)) as Lot;
    expect(lot).toMatchObject({ batchName: BATCH, status: "flagged", score: 0, demo: false, anchorTx: null });
    expect(lot.fields).toHaveLength(4);
    expect(lot.fields[0]).toMatchObject({ lat: 0.34, lon: 32.71, plantedAt: PLANTED });
    expect(lot.controls.length).toBeGreaterThan(3);
    expect(lot.controls.every((c) => c.status === "green")).toBe(true);
    expect(lot.method).toMatch(/Sentinel-2/);
    expect(d.checkNdvi).toHaveBeenCalledWith({ lat: 0.34, lon: 32.71 }, PLANTED);
    expect(await createLotIndex(d).get("bb")).toBeNull();
  });

  it("is too early before 3 weeks after activation, without satellite calls", async () => {
    const d = lotDeps({ plantings: async () => ({ lot: [pin(0, NOW - 5 * DAY), pin(1, NOW - 2 * DAY)], others: [] }) });
    const lot = await createLotIndex(d).get(BATCH);
    expect(lot).toMatchObject({ status: "too_early", score: null });
    expect(d.checkNdvi).not.toHaveBeenCalled();
  });

  it("serves demo lots as stored, lists them, and gives claims a lot check", async () => {
    const demo: Lot = { batchName: "dd", status: "flagged", score: 10, fields: [], controls: [], method: "Demo", demo: true, anchorTx: null };
    const index = createLotIndex(lotDeps({ demo: [demo] }));
    expect(await index.get("dd")).toEqual(demo);
    expect(await index.check("dd", 1000)).toMatchObject({ status: "flagged", score: 10 });
    expect(await index.check("ee", 1000)).toMatchObject({ status: "none" });
    await index.get(BATCH);
    expect((await index.list()).map((l) => l.batchName)).toEqual(["dd", BATCH]);
    const slow = createLotIndex(lotDeps({ plantings: () => new Promise(() => {}) }));
    expect(await slow.check(BATCH, 20)).toMatchObject({ status: "none", note: expect.stringMatching(/not ready/) });
  });

  it("anchors a flagged or healthy lot once, signed by member 1, at most once a day", async () => {
    let now = NOW;
    const anchor = vi.fn(async (_v: AnchorValue) => "ab".repeat(32));
    const d = lotDeps({ anchor, now: () => now });
    const index = createLotIndex(d);
    expect((await index.get(BATCH))?.anchorTx).toBeNull(); // posted in the background
    await vi.waitFor(async () => expect((await index.get(BATCH))?.anchorTx).toBe("ab".repeat(32)));
    expect(anchor).toHaveBeenCalledTimes(1);
    const { seedproof } = anchor.mock.calls[0][0];
    expect(seedproof).toMatchObject({ lot: BATCH, status: "flagged", score: 0, fields: 4 });
    const key = await publicKeyOf(memberSeed(SEED, 1));
    expect(seedproof.signer).toBe(key);
    const sig = Buffer.from(seedproof.signature).toString("hex");
    expect(await verifySignature(key, lotMessage(BATCH, "flagged", 0, 4), sig)).toBe(true);
    // Not over the old message without the tag and the field count.
    expect(await verifySignature(key, BATCH + asciiHex("flagged") + "00", sig)).toBe(false);
    // Kept across restarts.
    expect(JSON.parse(readFileSync(d.anchorsPath, "utf8"))[BATCH]).toMatchObject({ status: "flagged", txHash: "ab".repeat(32) });
    await createLotIndex(d).get(BATCH);
    now += 2 * DAY;
    await createLotIndex(d).get(BATCH); // same status a day later: nothing new to say
    await new Promise((r) => setTimeout(r, 20));
    expect(anchor).toHaveBeenCalledTimes(1);
  });

  it("counts at most one field per farmer key in the lot and in the controls", async () => {
    const own = (i: number, farmer: string): Planting => ({ ...pin(i), farmer });
    const d = lotDeps({
      plantings: async () => ({
        // Farmer A pins four fields into the lot; B and C one each.
        lot: [own(0, "a"), own(1, "b"), own(2, "c"), own(3, "a"), own(4, "a"), own(5, "a")],
        // Farmer D pins three controls.
        others: [own(10, "d"), own(11, "d"), own(12, "d")],
      }),
    });
    const lot = (await createLotIndex(d).get(BATCH)) as Lot;
    expect(lot.fields.map((f) => f.lat)).toEqual([0.34, 0.341, 0.342]);
    // One control from farmer D, plus the 6 sample cropland points (no farmer).
    expect(lot.controls).toHaveLength(7);
    expect(lot.controls[0].lat).toBeCloseTo(0.35);
  });

  it("does not anchor without a wallet, or a status that says nothing about the seed", async () => {
    const anchor = vi.fn(async () => "tx");
    const d = lotDeps({ anchor, plantings: async () => ({ lot: [pin(0)], others: [] }) });
    expect((await createLotIndex(d).get(BATCH))?.status).toBe("not_enough_fields");
    await new Promise((r) => setTimeout(r, 20));
    expect(anchor).not.toHaveBeenCalled();
    expect(existsSync(d.anchorsPath)).toBe(false);
  });
});

describe("plantings from chain", () => {
  it("reads the lot's covers and other lots' covers: their mint tx's pin, time and farmer", async () => {
    const POLICY = "cc".repeat(28);
    const mine = POLICY + coverName(BATCH, 1);
    const other = POLICY + "ef".repeat(32);
    const unpinned = POLICY + coverName(BATCH, 0);
    const unreadable = POLICY + coverName(BATCH, 2);
    const tx = (unit: string) => unit.slice(-64);
    // The activation's outputs: the cover, with the farmer in its inline datum, next to another output.
    const outputs = (unit: string, farmer: string) => ({
      outputs: [
        { amount: [{ unit: "lovelace", quantity: "2000000" }], inline_datum: null },
        {
          amount: [{ unit: "lovelace", quantity: "2000000" }, { unit, quantity: "1" }],
          inline_datum: serializeData(coverDatumData({ batch: BATCH, index: 1, farmer, activatedAt: 1, claimUntil: 2 })),
        },
      ],
    });
    const bodies: Record<string, unknown> = {
      [`assets/policy/${POLICY}?page=1`]: [{ asset: mine }, { asset: other }, { asset: unpinned }, { asset: unreadable }],
      [`assets/policy/${POLICY}?page=2`]: [],
      [`assets/${mine}`]: { initial_mint_tx_hash: tx(mine) },
      [`assets/${other}`]: { initial_mint_tx_hash: tx(other) },
      [`assets/${unpinned}`]: { initial_mint_tx_hash: tx(unpinned) },
      [`assets/${unreadable}`]: { initial_mint_tx_hash: tx(unreadable) },
      [`txs/${tx(mine)}`]: { block_time: 1_788_000_000 },
      [`txs/${tx(other)}`]: { block_time: 1_788_100_000 },
      [`txs/${tx(unreadable)}`]: { block_time: 1_788_200_000 },
      [`txs/${tx(mine)}/utxos`]: outputs(mine, "0a".repeat(28)),
      [`txs/${tx(other)}/utxos`]: outputs(other, "0b".repeat(28)),
      [`txs/${tx(unreadable)}/utxos`]: { outputs: [{ amount: [{ unit: unreadable, quantity: "1" }], inline_datum: "d87980" }] },
    };
    const fetch = vi.fn(async (url: string) => {
      const body = bodies[url.slice("https://chain/".length)];
      return body ? new Response(JSON.stringify(body)) : new Response("{}", { status: 404 });
    }) as unknown as typeof globalThis.fetch;
    const fieldOf = async (h: string) => (h === tx(unpinned) ? null : { lat: h === tx(mine) ? 0.1 : 0.2, lon: 32 });
    const read = chainPlantings({ chainUrl: "https://chain", fetch, coverPolicy: POLICY, bagCount: async (b) => (b === BATCH ? 4 : null), fieldOf });
    // A cover whose farmer cannot be read is left out, like one without a pin.
    expect(await read(BATCH)).toEqual({
      lot: [{ lat: 0.1, lon: 32, plantedAt: 1_788_000_000_000, farmer: "0a".repeat(28) }],
      others: [{ lat: 0.2, lon: 32, plantedAt: 1_788_100_000_000, farmer: "0b".repeat(28) }],
    });
    expect(await read("bb")).toBeNull();
  });
});
