import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { NdviCheck } from "./decide.js";
import { CREDIT, createImagery, cropScene, type Imagery, ImageryError, imageryFor, pickDates } from "./imagery.js";
import type { OpenImage } from "./landcover.js";
import type { StacItem } from "./ndvi.js";

const DAY = 86_400_000;
const AT = { lat: 0.34496, lon: 32.71154 };
const PLANTED = Date.parse("2026-09-01T00:00:00Z");
const NOW = Date.parse("2026-12-11T00:00:00Z");
const COG = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/36/N/VF/";

/** A clear tile whose origin puts the pin well inside, with flat red and near-infrared. */
function tile(o: { red: number; nir: number }) {
  const opened: string[] = [];
  const open: OpenImage = async (url) => {
    opened.push(url);
    const file = url.split("/").pop();
    const res = file === "SCL.tif" ? 20 : 10;
    return {
      getOrigin: () => [400_000, 100_000],
      getResolution: () => [res, -res],
      readRasters: async ({ window }) => {
        const w = window[2] - window[0];
        const h = window[3] - window[1];
        const band = (f: () => number) => Uint16Array.from({ length: w * h }, f);
        if (file === "SCL.tif") return [band(() => 4)];
        if (file === "TCI.tif") return [band(() => 120), band(() => 130), band(() => 90)];
        return [band(() => (file === "B04.tif" ? o.red : o.nir))];
      },
    };
  };
  return { open, opened };
}

const item = (id: string, date: string): StacItem => ({
  id,
  date,
  epsg: 32636,
  offset: 0,
  red: `${COG}${id}/B04.tif`,
  nir: `${COG}${id}/B08.tif`,
  scl: `${COG}${id}/SCL.tif`,
  visual: `${COG}${id}/TCI.tif`,
});

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "imagery-"));
  dirs.push(d);
  return d;
};

describe("imagery crop", () => {
  it("reads a 64×64 true-colour and NDVI crop around the pin, cloud-masked", async () => {
    const t = tile({ red: 1000, nir: 3000 });
    const scene = await cropScene(item("S2B_36NVF_20260925_0_L2A", "2026-09-25"), AT, t.open, new AbortController().signal);
    expect(scene).toMatchObject({ date: "2026-09-25", sceneId: "S2B_36NVF_20260925_0_L2A", width: 64, height: 64, metresPerPixel: 10, cloudFree: 1 });
    expect(scene.pin.x).toBeGreaterThanOrEqual(32);
    expect(scene.pin.x).toBeLessThan(33);
    expect(scene.pin.y).toBeGreaterThanOrEqual(32);
    expect(scene.pin.y).toBeLessThan(33);
    const rgb = Buffer.from(scene.rgb, "base64");
    expect(rgb).toHaveLength(64 * 64 * 3);
    expect([...rgb.subarray(0, 6)]).toEqual([120, 130, 90, 120, 130, 90]);
    const ndvi = new Int8Array(Buffer.from(scene.ndvi, "base64"));
    expect(ndvi).toHaveLength(64 * 64);
    expect(new Set(ndvi)).toEqual(new Set([50]));
  });

  it("masks cloudy pixels as -128 and counts the clear share", async () => {
    const open: OpenImage = async (url) => {
      const file = url.split("/").pop();
      const res = file === "SCL.tif" ? 20 : 10;
      return {
        getOrigin: () => [400_000, 100_000],
        getResolution: () => [res, -res],
        readRasters: async ({ window }) => {
          const w = window[2] - window[0];
          const h = window[3] - window[1];
          // SCL: the top half of the 20 m window is cloud.
          if (file === "SCL.tif") return [Uint8Array.from({ length: w * h }, (_, k) => (Math.floor(k / w) < h / 2 ? 9 : 4))];
          if (file === "TCI.tif") return [0, 1, 2].map(() => new Uint8Array(w * h));
          return [new Uint16Array(w * h).fill(file === "B04.tif" ? 1000 : 1500)];
        },
      };
    };
    const scene = await cropScene(item("x", "2026-09-25"), AT, open, new AbortController().signal);
    const ndvi = new Int8Array(Buffer.from(scene.ndvi, "base64"));
    expect(new Set(ndvi)).toEqual(new Set([-128, 20]));
    expect(ndvi[0]).toBe(-128);
    expect(ndvi[64 * 64 - 1]).toBe(20);
    expect(scene.cloudFree).toBeGreaterThan(0.4);
    expect(scene.cloudFree).toBeLessThan(0.6);
  });
});

describe("imagery scenes", () => {
  const ndvi: NdviCheck = {
    status: "not_green",
    before: 0.1,
    after: 0.12,
    scenes: [
      { date: "2026-07-17", ndvi: 0.068, when: "before" },
      { date: "2026-08-16", ndvi: 0.095, when: "before" },
      { date: "2026-09-25", ndvi: 0.12, when: "after" },
      { date: "2026-10-07", ndvi: 0.065, when: "after" },
    ],
    note: "",
  };

  it("picks the last clear image before planting and the greenest after, as the NDVI check does", () => {
    expect(pickDates(ndvi)).toEqual({ before: "2026-08-16", after: "2026-09-25" });
    expect(pickDates({ ...ndvi, scenes: [] })).toEqual({ before: null, after: null });
  });

  it("finds those days' scenes and crops them, with the Copernicus credit", async () => {
    const t = tile({ red: 1000, nir: 3000 });
    const searched: string[] = [];
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const { datetime } = JSON.parse(String(init.body)) as { datetime: string };
      const day = datetime.slice(0, 10);
      searched.push(day);
      const id = `S2_${day}`;
      return new Response(
        JSON.stringify({
          features: [
            {
              id,
              properties: { datetime: `${day}T08:00:00Z`, "proj:epsg": 32636, "earthsearch:boa_offset_applied": true },
              assets: Object.fromEntries(
                [["red", "B04"], ["nir", "B08"], ["scl", "SCL"], ["visual", "TCI"]].map(([k, f]) => [k, { href: `${COG}${id}/${f}.tif` }]),
              ),
            },
          ],
        }),
      );
    }) as unknown as typeof globalThis.fetch;
    const r = await imageryFor(AT, PLANTED, { ndvi: async () => ndvi, fetch, open: t.open });
    expect(r.complete).toBe(true);
    expect(r.imagery.credit).toBe(CREDIT);
    expect(r.imagery.before?.sceneId).toBe("S2_2026-08-16");
    expect(r.imagery.after?.sceneId).toBe("S2_2026-09-25");
    expect(searched.sort()).toEqual(["2026-08-16", "2026-09-25"]);
  });

  it("gives what it has when a scene cannot be read, and says it is incomplete", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 500 })) as unknown as typeof globalThis.fetch;
    const r = await imageryFor(AT, PLANTED, { ndvi: async () => ndvi, fetch, open: tile({ red: 1, nir: 2 }).open });
    expect(r).toEqual({ imagery: { before: null, after: null, credit: CREDIT }, complete: false });
    const early = await imageryFor(AT, PLANTED, { ndvi: async () => ({ ...ndvi, scenes: [] }), fetch });
    expect(early.complete).toBe(true);
  });
});

describe("imagery service", () => {
  const empty: Imagery = { before: null, after: null, credit: CREDIT };

  it("serves a precomputed demo field whatever the planting, else needs plantedAt", async () => {
    const samples = tmp();
    const stored: Imagery = { ...empty, before: { date: "2026-08-16" } as never };
    writeFileSync(join(samples, "0.34496_32.71154.json"), JSON.stringify(stored));
    const compute = vi.fn(async () => ({ imagery: empty, complete: true }));
    const get = createImagery({ samplesDir: samples, cacheDir: join(tmp(), "imagery"), compute, now: () => NOW });
    expect(await get(AT, null)).toEqual(stored);
    expect(await get(AT, NOW - DAY)).toEqual(stored);
    expect(compute).not.toHaveBeenCalled();
    await expect(get({ lat: 1, lon: 2 }, null)).rejects.toMatchObject({ status: 400 });
  });

  it("caches a finished season on disk and an unfinished one in memory", async () => {
    const cacheDir = join(tmp(), "imagery");
    const compute = vi.fn(async () => ({ imagery: empty, complete: true }));
    const get = createImagery({ samplesDir: tmp(), cacheDir, compute, now: () => NOW });
    await get({ lat: 1, lon: 2 }, PLANTED);
    expect(existsSync(join(cacheDir, "1.0000_2.0000_2026-09-01.json"))).toBe(true);
    const again = createImagery({ samplesDir: tmp(), cacheDir, compute, now: () => NOW });
    await again({ lat: 1, lon: 2 }, PLANTED);
    expect(compute).toHaveBeenCalledTimes(1);
    await get({ lat: 1, lon: 2 }, NOW - 10 * DAY);
    await get({ lat: 1, lon: 2 }, NOW - 10 * DAY);
    expect(compute).toHaveBeenCalledTimes(2);
    expect(existsSync(join(cacheDir, `1.0000_2.0000_${new Date(NOW - 10 * DAY).toISOString().slice(0, 10)}.json`))).toBe(false);
  });

  it("keys the cache by the 10 m grid, so nearby pins share one answer", async () => {
    const cacheDir = join(tmp(), "imagery");
    const compute = vi.fn(async () => ({ imagery: empty, complete: true }));
    const get = createImagery({ samplesDir: tmp(), cacheDir, compute, now: () => NOW });
    await get({ lat: 1.00001, lon: 2.00002 }, PLANTED);
    await get({ lat: 1.00004, lon: 1.99996 }, PLANTED);
    expect(compute).toHaveBeenCalledTimes(1);
    expect(compute).toHaveBeenCalledWith({ lat: 1, lon: 2 }, PLANTED);
    await get({ lat: 1.0001, lon: 2 }, PLANTED);
    expect(compute).toHaveBeenCalledTimes(2);
  });

  it("drops the oldest kept answers past the file or byte cap", async () => {
    const cacheDir = join(tmp(), "imagery");
    const compute = vi.fn(async () => ({ imagery: empty, complete: true }));
    const file = (lat: number) => join(cacheDir, `${lat.toFixed(4)}_2.0000_2026-09-01.json`);
    const get = createImagery({ samplesDir: tmp(), cacheDir, compute, now: () => NOW, maxKeptFiles: 2 });
    await get({ lat: 1, lon: 2 }, PLANTED);
    const hourAgo = new Date(NOW - 3_600_000);
    utimesSync(file(1), hourAgo, hourAgo);
    await get({ lat: 3, lon: 2 }, PLANTED);
    await get({ lat: 4, lon: 2 }, PLANTED);
    await vi.waitFor(() => expect(existsSync(file(1))).toBe(false));
    expect([file(3), file(4)].every((f) => existsSync(f))).toBe(true);

    const small = createImagery({ samplesDir: tmp(), cacheDir, compute, now: () => NOW, maxKeptBytes: JSON.stringify(empty).length + 1 });
    utimesSync(file(3), hourAgo, hourAgo);
    utimesSync(file(4), hourAgo, hourAgo);
    await small({ lat: 5, lon: 2 }, PLANTED);
    await vi.waitFor(() => expect(existsSync(file(4))).toBe(false));
    expect(existsSync(file(3))).toBe(false);
    expect(existsSync(file(5))).toBe(true);
  });

  it("does not keep an incomplete answer, and refuses when too many are being read", async () => {
    let finish: () => void = () => undefined;
    const compute = vi
      .fn()
      .mockResolvedValueOnce({ imagery: empty, complete: false })
      .mockImplementation(() => new Promise((r) => (finish = () => r({ imagery: empty, complete: true }))));
    const get = createImagery({ samplesDir: tmp(), cacheDir: join(tmp(), "imagery"), compute, now: () => NOW, maxLive: 1 });
    await get({ lat: 1, lon: 2 }, PLANTED);
    const slow = get({ lat: 1, lon: 2 }, PLANTED);
    const busy = await get({ lat: 3, lon: 4 }, PLANTED).catch((e: ImageryError) => e.status);
    expect(busy).toBe(503);
    finish();
    await slow;
    expect(compute).toHaveBeenCalledTimes(2);
  });
});
