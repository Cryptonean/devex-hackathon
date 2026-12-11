import { describe, expect, it, vi } from "vitest";

import { fieldOf, parseFieldPin } from "./location.js";

const TX = "cd".repeat(32);
const CHAIN = "https://chain.example/api/v0";
const meta = (field: unknown, label = "1863") => [{ label, json_metadata: { seedproof: { field } } }];

describe("field pin", () => {
  it("reads label 1863 with 5-decimal strings", () => {
    expect(parseFieldPin(meta(["0.34496", "32.71154"]))).toEqual({ lat: 0.34496, lon: 32.71154 });
    expect(parseFieldPin([{ label: "674", json_metadata: {} }, ...meta(["-1.28330", "-36.81670"])])).toEqual({ lat: -1.2833, lon: -36.8167 });
  });

  it("refuses anything else", () => {
    for (const field of [
      [0.34496, 32.71154],
      ["0.345", "32.71154"],
      ["91.00000", "32.71154"],
      ["0.34496", "181.00000"],
      ["0.34496"],
      ["0.34496", "32.71154", "1"],
      "0.34496,32.71154",
    ]) {
      expect(parseFieldPin(meta(field))).toBeNull();
    }
    expect(parseFieldPin(meta(["0.34496", "32.71154"], "674"))).toBeNull();
    expect(parseFieldPin({})).toBeNull();
    expect(parseFieldPin([null])).toBeNull();
  });

  it("asks the chain for the activation's metadata", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(meta(["0.34496", "32.71154"]))));
    expect(await fieldOf(TX, { chainUrl: CHAIN, fetch: fetch as unknown as typeof globalThis.fetch })).toEqual({ lat: 0.34496, lon: 32.71154 });
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe(`${CHAIN}/txs/${TX}/metadata`);
  });

  it("null without metadata, throws when the chain cannot be read", async () => {
    const answer = (body: string, status = 200) => vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;
    expect(await fieldOf(TX, { chainUrl: CHAIN, fetch: answer("[]") })).toBeNull();
    expect(await fieldOf(TX, { chainUrl: CHAIN, fetch: answer("{}", 404) })).toBeNull();
    await expect(fieldOf(TX, { chainUrl: CHAIN, fetch: answer("{}", 500) })).rejects.toThrow(/500/);
    await expect(fieldOf("../x", { chainUrl: CHAIN, fetch: answer("[]") })).rejects.toThrow();
  });
});
