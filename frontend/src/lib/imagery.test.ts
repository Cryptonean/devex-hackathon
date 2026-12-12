import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_CREDIT,
  decodeBase64,
  fetchImagery,
  fmtCloudFree,
  imageryTarget,
  ndviColour,
  ndviToRgba,
  parseImagery,
  pinNdvi,
  rgbToRgba,
} from "./imagery";
import { DEMO_FIELD, DEMO_PLANTED_AT } from "./location";

const b64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes.map((b) => b & 0xff)));

/** A 2×2 scene: rgb is 12 bytes, ndvi 4 Int8 values. */
const scene = (over: Record<string, unknown> = {}) => ({
  date: "2026-08-16",
  sceneId: "S2B_36NVF_20260816_0_L2A",
  cloudFree: 0.97,
  width: 2,
  height: 2,
  metresPerPixel: 10,
  pin: { x: 1, y: 0 },
  rgb: b64([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120]),
  ndvi: b64([12, -128, 40, -5]),
  ...over,
});

describe("decoding the satellite images", () => {
  it("decodes base64 to bytes", () => {
    expect([...decodeBase64(b64([0, 1, 254, 255]))]).toEqual([0, 1, 254, 255]);
  });

  it("reads a scene, its bytes and the NDVI as signed values", () => {
    const img = parseImagery({ before: scene(), after: null, credit: "Contains modified Copernicus Sentinel data 2026" });
    expect(img.after).toBeNull();
    expect(img.credit).toBe("Contains modified Copernicus Sentinel data 2026");
    const s = img.before!;
    expect(s.width).toBe(2);
    expect(s.pin).toEqual({ x: 1, y: 0 });
    expect(s.rgb.length).toBe(12);
    expect([...s.ndvi]).toEqual([12, -128, 40, -5]);
  });

  it("uses the Copernicus credit when the answer has none", () => {
    expect(parseImagery({ before: null, after: null }).credit).toBe(DEFAULT_CREDIT);
  });

  it("refuses scenes whose bytes do not match their size", () => {
    expect(() => parseImagery({ before: scene({ rgb: b64([1, 2, 3]) }), after: null })).toThrow("cannot read");
    expect(() => parseImagery({ before: scene({ ndvi: b64([1, 2]) }), after: null })).toThrow("cannot read");
    expect(() => parseImagery({ before: scene({ pin: { x: 2, y: 0 } }), after: null })).toThrow("cannot read");
    expect(() => parseImagery({ before: scene({ width: 0 }), after: null })).toThrow("cannot read");
    expect(() => parseImagery("nope")).toThrow("cannot read");
  });

  it("reads a fractional pin, as the verifier sends it", () => {
    const s = parseImagery({ before: scene({ pin: { x: 0.7, y: 1.2 } }), after: null }).before!;
    expect(s.pin).toEqual({ x: 0.7, y: 1.2 });
    // The pin falls in pixel (0, 1), whose NDVI is 40.
    expect(pinNdvi(s, 0)).toBeCloseTo(0.4, 5);
    for (const pin of [{ x: 2, y: 0 }, { x: 1.99, y: 2 }, { x: -0.01, y: 0 }, { x: Number.NaN, y: 0 }, { x: Infinity, y: 0 }, { x: "1", y: 0 }]) {
      expect(() => parseImagery({ before: scene({ pin }), after: null })).toThrow("cannot read");
    }
  });

  it("reads every sample scene the verifier ships", () => {
    const dir = new URL("../../../verifier/samples/imagery/", import.meta.url);
    const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
    expect(files).toContain("0.34496_32.71154.json");
    for (const f of files) {
      const img = parseImagery(JSON.parse(readFileSync(new URL(f, dir), "utf8")));
      // A field can lack a clear "after" scene; the view then says so. Every field has a "before".
      expect(img.before, f).not.toBeNull();
      for (const s of [img.before, img.after].filter((x) => x !== null)) {
        expect(Number.isFinite(pinNdvi(s)), f).toBe(true);
      }
      if (f === "0.34496_32.71154.json") expect(img.after, f).not.toBeNull();
    }
  });

  it("turns rgb into opaque rgba", () => {
    expect([...rgbToRgba(new Uint8Array([1, 2, 3, 4, 5, 6]))]).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
  });
});

describe("the NDVI heat map", () => {
  it("leaves masked pixels transparent", () => {
    expect(ndviColour(-128)).toEqual([0, 0, 0, 0]);
  });

  it("runs from bare soil brown to deep green", () => {
    const bare = ndviColour(10);
    const green = ndviColour(80);
    expect(bare[3]).toBe(255);
    expect(green[1]).toBeGreaterThan(green[0]);
    expect(bare[0]).toBeGreaterThan(bare[2]);
    // Clamped past both ends.
    expect(ndviColour(100)).toEqual(green);
    expect(ndviColour(-100)).toEqual(ndviColour(-20));
  });

  it("blends between two stops", () => {
    const [a, b, mid] = [ndviColour(10), ndviColour(30), ndviColour(20)];
    for (let i = 0; i < 3; i++) expect(mid[i]).toBe(Math.round((a[i]! + b[i]!) / 2));
  });

  it("colours a whole scene, pixel by pixel", () => {
    const rgba = ndviToRgba(new Int8Array([10, -128]));
    expect(rgba.length).toBe(8);
    expect([...rgba.slice(0, 4)]).toEqual(ndviColour(10));
    expect([...rgba.slice(4)]).toEqual([0, 0, 0, 0]);
  });

  it("reads the NDVI around the pin, skipping masked pixels", () => {
    const s = parseImagery({ before: scene({ pin: { x: 0, y: 0 } }), after: null }).before!;
    // Pixels 12, -128 (masked), 40, -5 are all within one pixel of (0, 0).
    expect(pinNdvi(s)).toBeCloseTo((12 + 40 - 5) / 3 / 100, 5);
    const masked = parseImagery({ before: scene({ ndvi: b64([-128, -128, -128, -128]) }), after: null }).before!;
    expect(pinNdvi(masked)).toBeNull();
  });

  it("shows cloud-free as a percentage, whether sent as a share or a percent", () => {
    expect(fmtCloudFree(0.97)).toBe("97% cloud-free");
    expect(fmtCloudFree(88)).toBe("88% cloud-free");
  });
});

describe("which field and planting the images are about", () => {
  it("uses the demo farm's past planting when the field is the demo farm", () => {
    expect(imageryTarget(undefined, 5)).toEqual({ ...DEMO_FIELD, plantedAt: DEMO_PLANTED_AT, demo: true });
    expect(imageryTarget({ ...DEMO_FIELD, source: "pin" }, 5)).toEqual({ ...DEMO_FIELD, plantedAt: DEMO_PLANTED_AT, demo: true });
    expect(imageryTarget({ lat: 1, lon: 2, source: "demo" }, 5).plantedAt).toBe(DEMO_PLANTED_AT);
  });

  it("uses the activation time for any other pin", () => {
    expect(imageryTarget({ lat: -1.2, lon: 36.8, source: "pin" }, 1_790_000_000_000)).toEqual({
      lat: -1.2,
      lon: 36.8,
      plantedAt: 1_790_000_000_000,
      demo: false,
    });
  });
});

describe("fetchImagery", () => {
  it("asks the verifier for the field and planting", async () => {
    let url = "";
    const fakeFetch = (async (u: string) => {
      url = u;
      return new Response(JSON.stringify({ before: scene(), after: scene({ date: "2026-09-25" }), credit: DEFAULT_CREDIT }));
    }) as typeof fetch;
    const img = await fetchImagery({ lat: 0.34496, lon: 32.71154, plantedAt: 1_788_220_800_000 }, { fetch: fakeFetch, baseUrl: "http://v" });
    expect(url).toBe("http://v/api/imagery?lat=0.34496&lon=32.71154&plantedAt=1788220800000");
    expect(img.after?.date).toBe("2026-09-25");
  });

  it("asks once per field, and again after a failure", async () => {
    let calls = 0;
    let fail = true;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      if (fail) return new Response("{}", { status: 503 });
      return new Response(JSON.stringify({ before: scene(), after: scene(), credit: DEFAULT_CREDIT }));
    });
    try {
      const q = { lat: 1.5, lon: 2.5, plantedAt: 1 };
      await expect(fetchImagery(q)).rejects.toThrow();
      fail = false;
      await fetchImagery(q); // the failure was forgotten: asks again
      await fetchImagery(q); // the answer is kept: no new request
      expect(calls).toBe(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
