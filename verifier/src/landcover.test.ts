import { describe, expect, it, vi } from "vitest";

import { metresBetween } from "./exif.js";
import { checkLand, croplandNear, majority, type OpenImage, worldCoverTile } from "./landcover.js";

const RES = 1 / 12_000; // WorldCover: 0.0000833 degrees

/** A fake N00E030 tile whose 3×3 window holds `values`. */
function tile(values: number[]): { open: OpenImage; windows: number[][]; urls: string[] } {
  const windows: number[][] = [];
  const urls: string[] = [];
  const open: OpenImage = async (url) => {
    urls.push(url);
    return {
      getOrigin: () => [30, 3],
      getResolution: () => [RES, -RES],
      readRasters: async ({ window }) => {
        windows.push(window);
        return [Uint8Array.from(values)];
      },
    };
  };
  return { open, windows, urls };
}

let n = 0;
const at = () => ({ lat: 0.3 + (n += 1) * 0.001, lon: 32.71154 });

describe("landcover", () => {
  it("names tiles by their lower-left corner", () => {
    expect(worldCoverTile({ lat: 0.34, lon: 32.7 })).toBe("N00E030");
    expect(worldCoverTile({ lat: -1.2, lon: 36.8 })).toBe("S03E036");
    expect(worldCoverTile({ lat: 14.5, lon: -16.9 })).toBe("N12W018");
  });

  it("takes the most common class, ties to the centre", () => {
    expect(majority([40, 40, 50, 50, 40, 10, 40, 20, 30])).toBe(40);
    expect(majority([10, 20, 30, 50, 40, 60, 70, 80, 90])).toBe(40);
  });

  it("cropland, other, cached", async () => {
    const crop = tile([40, 40, 40, 40, 40, 40, 40, 40, 40]);
    const where = at();
    expect(await checkLand(where, { open: crop.open })).toMatchObject({ status: "cropland", worldCoverClass: 40 });
    await checkLand(where, { open: crop.open });
    expect(crop.urls).toEqual([
      "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N00E030_Map.tif",
    ]);
    const x = Math.floor((where.lon - 30) / RES);
    const y = Math.floor((3 - where.lat) / RES);
    expect(crop.windows[0]).toEqual([x - 1, y - 1, x + 2, y + 2]);

    const town = tile([50, 50, 50, 50, 40, 50, 50, 50, 50]);
    expect(await checkLand(at(), { open: town.open })).toMatchObject({ status: "other", worldCoverClass: 50 });
  });

  it("unknown when the map cannot be read in time", async () => {
    const down: OpenImage = async () => Promise.reject(new Error("403"));
    expect((await checkLand(at(), { open: down })).status).toBe("unknown");
    const hangs: OpenImage = vi.fn(() => new Promise<never>(() => {}));
    expect(await checkLand(at(), { open: hangs, timeoutMs: 20 })).toMatchObject({ status: "unknown" });
  });
});

describe("cropland near a point", () => {
  it("samples cropland on a grid within the radius, nearest first, from one window read", async () => {
    const centre = { lat: 0.34496, lon: 32.71154 };
    const windows: number[][] = [];
    // Cropland only east of the centre.
    const open: OpenImage = async () => ({
      getOrigin: () => [30, 3],
      getResolution: () => [RES, -RES],
      readRasters: async ({ window }) => {
        windows.push(window);
        const w = window[2] - window[0];
        const h = window[3] - window[1];
        return [Uint8Array.from({ length: w * h }, (_, k) => (30 + (window[0] + (k % w) + 0.5) * RES > centre.lon ? 40 : 50))];
      },
    });
    const points = await croplandNear(centre, 30, { open });
    expect(windows).toHaveLength(1);
    expect(points).toHaveLength(30);
    const metres = points.map((p) => metresBetween(p, centre));
    expect(metres).toEqual([...metres].sort((a, b) => a - b));
    for (const p of points) expect(p.lon).toBeGreaterThan(centre.lon);
    expect(Math.max(...metres)).toBeLessThanOrEqual(5000);
    expect(Math.min(...metres)).toBeGreaterThan(150);
    expect((await croplandNear(centre, 1000, { open })).length).toBeLessThan(400);
  });
});
