import { describe, expect, it } from "vitest";

import { checkExif, metresBetween, photoGps } from "./exif.js";

/** A tiny JPEG whose only content is an EXIF GPS position (north/east). */
function jpegWithGps(lat: number, lon: number): Uint8Array {
  const tiff = Buffer.alloc(128);
  tiff.write("II", 0, "latin1");
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  // IFD0: one entry pointing at the GPS IFD (offset 26).
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x8825, 10);
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt32LE(0, 22);
  // GPS IFD: refs inline, degrees/minutes/seconds as rationals at 80 and 104.
  const entries: [number, number, number, (b: Buffer, at: number) => void][] = [
    [1, 2, 2, (b, at) => b.write("N\0", at, "latin1")],
    [2, 5, 3, (b, at) => b.writeUInt32LE(80, at)],
    [3, 2, 2, (b, at) => b.write("E\0", at, "latin1")],
    [4, 5, 3, (b, at) => b.writeUInt32LE(104, at)],
  ];
  tiff.writeUInt16LE(entries.length, 26);
  entries.forEach(([tag, type, count, value], i) => {
    const at = 28 + i * 12;
    tiff.writeUInt16LE(tag, at);
    tiff.writeUInt16LE(type, at + 2);
    tiff.writeUInt32LE(count, at + 4);
    value(tiff, at + 8);
  });
  const dms = (deg: number, at: number) => {
    const d = Math.floor(deg);
    const m = Math.floor((deg - d) * 60);
    const s = Math.round(((deg - d) * 60 - m) * 60 * 1000);
    [d, 1, m, 1, s, 1000].forEach((v, i) => tiff.writeUInt32LE(v, at + i * 4));
  };
  dms(lat, 80);
  dms(lon, 104);
  const app1 = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(app1.length + 2);
  return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), length, app1, Buffer.from([0xff, 0xd9])]));
}

const FIELD = { lat: 0.34496, lon: 32.71154 };

describe("exif", () => {
  it("reads the GPS tag", async () => {
    const at = await photoGps(jpegWithGps(0.34496, 32.71154));
    expect(at!.lat).toBeCloseTo(0.34496, 4);
    expect(at!.lon).toBeCloseTo(32.71154, 4);
  });

  it("near within 200 m, far beyond, none without a tag", async () => {
    expect(await checkExif(jpegWithGps(0.345, 32.7116), FIELD)).toMatchObject({ status: "near" });
    const far = await checkExif(jpegWithGps(0.36, 32.71154), FIELD);
    expect(far.status).toBe("far");
    expect(far.metres).toBeGreaterThan(1600);
    expect(await checkExif(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), FIELD)).toEqual({ status: "none", metres: null, note: "" });
    expect(await checkExif(new Uint8Array([1, 2, 3]), FIELD)).toMatchObject({ status: "none" });
  });

  it("measures distance", () => {
    // One degree of latitude is about 111.2 km.
    expect(metresBetween({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(111_195, -2);
  });
});
