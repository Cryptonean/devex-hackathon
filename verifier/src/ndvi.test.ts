import { describe, expect, it, vi } from "vitest";

import type { OpenImage } from "./landcover.js";
import { checkNdvi, grade, ndviWindows, parseItems } from "./ndvi.js";

const DAY = 86_400_000;
const PLANTED = Date.parse("2026-09-01T00:00:00Z");
const NOW = Date.parse("2026-12-01T00:00:00Z");
const COG = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/36/N/VF/";

const feature = (id: string, date: string, extra: Record<string, unknown> = {}) => ({
  id,
  properties: { datetime: `${date}T08:00:00Z`, "proj:epsg": 32636, "earthsearch:boa_offset_applied": true, ...extra },
  assets: { red: { href: `${COG}${id}/B04.tif` }, nir: { href: `${COG}${id}/B08.tif` }, scl: { href: `${COG}${id}/SCL.tif` } },
});

/**
 * Fake scenes by id: SCL class for all pixels, and red/nir DN. NDVI =
 * (nir - red) / (nir + red) with the offset already applied.
 */
function world(scenes: Record<string, { date: string; scl: number; red: number; nir: number; when: "before" | "after" }>) {
  const opened: string[] = [];
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const { datetime } = JSON.parse(String(init.body)) as { datetime: string };
    const [from, to] = datetime.split("/").map(Date.parse);
    const features = Object.entries(scenes)
      .filter(([, s]) => Date.parse(s.date) >= from && Date.parse(s.date) <= to)
      .map(([id, s]) => feature(id, s.date));
    return new Response(JSON.stringify({ features }));
  }) as unknown as typeof globalThis.fetch;
  const open: OpenImage = async (url) => {
    opened.push(url);
    const [id, file] = url.slice(COG.length).split("/");
    const s = scenes[id];
    const sclImage = file === "SCL.tif";
    const value = sclImage ? s.scl : file === "B04.tif" ? s.red : s.nir;
    return {
      getOrigin: () => [400_000, 100_000],
      getResolution: () => (sclImage ? [20, -20] : [10, -10]),
      readRasters: async () => [new Uint16Array(25).fill(value)],
    };
  };
  return { fetch, open, opened };
}

let n = 0;
const at = () => ({ lat: 0.3 + (n += 1) * 0.001, lon: 32.71154 });

describe("ndvi", () => {
  it("looks 60 days back and 3-8 weeks ahead, not before the images exist", () => {
    const w = ndviWindows(PLANTED, NOW);
    expect(w.before).toEqual({ from: PLANTED - 60 * DAY, to: PLANTED });
    expect(w.after).toEqual({ from: PLANTED + 21 * DAY, to: PLANTED + 56 * DAY });
    expect(ndviWindows(PLANTED, PLANTED + 30 * DAY).after?.to).toBe(PLANTED + 30 * DAY);
    expect(ndviWindows(PLANTED, PLANTED + 10 * DAY).after).toBeNull();
  });

  it("parses STAC items: one per date, Sentinel COGs only, offset by flag", () => {
    const items = parseItems({
      features: [
        feature("a", "2026-09-25"),
        feature("a1", "2026-09-25"),
        feature("b", "2026-09-30", { "proj:epsg": undefined, "proj:code": "EPSG:32736", "earthsearch:boa_offset_applied": false }),
        { ...feature("c", "2026-10-05"), assets: { red: { href: "https://evil.example/B04.tif" }, nir: { href: "x" }, scl: { href: "y" } } },
      ],
    });
    expect(items.map((i) => [i.date, i.epsg, i.offset])).toEqual([
      ["2026-09-25", 32636, 0],
      ["2026-09-30", 32736, 0.1],
    ]);
    expect(parseItems({ nope: 1 })).toEqual([]);
  });

  it("grades green by level or by rise, else not green, and inconclusive with nothing after", () => {
    const s = (ndvi: number, when: "before" | "after") => ({ date: "2026-01-01", ndvi, when });
    expect(grade([s(0.1, "before")], [s(0.4, "after")], "").status).toBe("green");
    expect(grade([s(0.1, "before")], [s(0.26, "after")], "").status).toBe("green");
    expect(grade([s(0.15, "before")], [s(0.25, "after")], "")).toMatchObject({ status: "not_green", before: 0.15, after: 0.25 });
    expect(grade([], [s(0.3, "after")], "").status).toBe("not_green");
    expect(grade([s(0.1, "before")], [], "").status).toBe("inconclusive");
  });

  it("masks clouds per pixel and reads NDVI from clear scenes", async () => {
    const w = world({
      b1: { date: "2026-08-20", scl: 4, red: 1000, nir: 1500, when: "before" }, // 0.2
      b2: { date: "2026-08-25", scl: 9, red: 1000, nir: 9000, when: "before" }, // cloud
      a1: { date: "2026-09-30", scl: 5, red: 1000, nir: 1857, when: "after" }, // 0.3
      a2: { date: "2026-10-10", scl: 8, red: 100, nir: 9000, when: "after" }, // cloud
    });
    const r = await checkNdvi(at(), PLANTED, { now: NOW, fetch: w.fetch, open: w.open });
    expect(r).toMatchObject({ status: "not_green", before: 0.2, after: 0.3 });
    expect(r.scenes.map((s) => s.date)).toEqual(["2026-08-20", "2026-09-30"]);
    // Cloudy scenes never fetch their red and near-infrared bands.
    expect(w.opened.filter((u) => u.includes("/b2/") || u.includes("/a2/"))).toEqual([`${COG}b2/SCL.tif`, `${COG}a2/SCL.tif`]);
  });

  it("stops after 4 clear scenes and caches", async () => {
    const scenes = Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [`a${i}`, { date: `2026-10-0${i + 1}`, scl: 4, red: 1000, nir: 3000, when: "after" as const }]),
    );
    const w = world(scenes);
    const where = at();
    const r = await checkNdvi(where, PLANTED, { now: NOW, fetch: w.fetch, open: w.open });
    expect(r.status).toBe("green");
    expect(r.scenes).toHaveLength(4);
    await checkNdvi(where, PLANTED, { now: NOW, fetch: w.fetch, open: w.open });
    expect(w.fetch).toHaveBeenCalledTimes(2); // one search per window, once
  });

  it("is inconclusive when too early or when the images do not come in time", async () => {
    const early = await checkNdvi(at(), PLANTED, { now: PLANTED + 5 * DAY });
    expect(early).toMatchObject({ status: "inconclusive", note: expect.stringMatching(/too early/) });

    const w = world({ a1: { date: "2026-09-30", scl: 4, red: 1000, nir: 3000, when: "after" } });
    const hangs: OpenImage = () => new Promise<never>(() => {});
    const r = await checkNdvi(at(), PLANTED, { now: NOW, fetch: w.fetch, open: hangs, timeoutMs: 30 });
    expect(r).toMatchObject({ status: "inconclusive", note: expect.stringMatching(/stopped after/) });
  });
});
