import { describe, expect, it } from "vitest";

import { dialUssd, fetchDemoBag, newDemoPhone, splitLinks } from "./phone";

const BASE = "http://verifier.test";
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("dialUssd", () => {
  it("posts the session's text and returns the menu reply", async () => {
    let seen: { url: string; init?: RequestInit } | undefined;
    const fakeFetch = (async (url: string, init?: RequestInit) => {
      seen = { url, init };
      return reply({ reply: "CON Seedproof seed cover" });
    }) as typeof fetch;
    const answer = await dialUssd({ sessionId: "s1", phone: "+256700000001", text: "1*2" }, { fetch: fakeFetch, baseUrl: BASE });
    expect(answer).toBe("CON Seedproof seed cover");
    expect(seen?.url).toBe(`${BASE}/api/phone/ussd`);
    expect(seen?.init?.method).toBe("POST");
    expect(JSON.parse(String(seen?.init?.body))).toEqual({ sessionId: "s1", phone: "+256700000001", text: "1*2" });
  });

  it("turns the verifier's error into the message", async () => {
    const fakeFetch = (async () => reply({ error: "Too many requests from your network: wait a minute and try again" }, 429)) as typeof fetch;
    await expect(dialUssd({ sessionId: "s", phone: "+256700000001", text: "" }, { fetch: fakeFetch, baseUrl: BASE })).rejects.toThrow(
      "Too many requests",
    );
  });

  it("refuses an answer that is not a menu reply", async () => {
    const fakeFetch = (async () => reply({ reply: "<html>" })) as typeof fetch;
    await expect(dialUssd({ sessionId: "s", phone: "+256700000001", text: "" }, { fetch: fakeFetch, baseUrl: BASE })).rejects.toThrow(
      /cannot read/,
    );
  });

  it("says when the verifier cannot be reached", async () => {
    const fakeFetch = (async () => Promise.reject(new TypeError("Failed to fetch"))) as typeof fetch;
    await expect(dialUssd({ sessionId: "s", phone: "+256700000001", text: "" }, { fetch: fakeFetch, baseUrl: BASE })).rejects.toThrow(
      /could not be reached/,
    );
  });
});

describe("fetchDemoBag", () => {
  it("reads a demo seed bag", async () => {
    const fakeFetch = (async (url: string) => {
      expect(url).toBe(`${BASE}/api/phone/bag`);
      return reply({ code: "12345678", bag: 3, batch: "5f3a5f3a" });
    }) as typeof fetch;
    expect(await fetchDemoBag({ fetch: fakeFetch, baseUrl: BASE })).toEqual({ code: "12345678", bag: 3, batch: "5f3a5f3a" });
  });
});

describe("newDemoPhone", () => {
  it("makes a Ugandan-style test number", () => {
    expect(newDemoPhone()).toMatch(/^\+2567\d{8}$/);
  });
});

describe("splitLinks", () => {
  it("separates web links from the text, leaving closing punctuation out", () => {
    const hash = "ab".repeat(32);
    expect(splitLinks(`Paid 20 tUSD (tx https://preprod.cardanoscan.io/transaction/${hash}). Done`)).toEqual([
      { text: "Paid 20 tUSD (tx " },
      { href: `https://preprod.cardanoscan.io/transaction/${hash}`, text: `https://preprod.cardanoscan.io/transaction/${hash}` },
      { text: "). Done" },
    ]);
    expect(splitLinks("no link")).toEqual([{ text: "no link" }]);
  });
});
