import { describe, expect, it } from "vitest";

import { submitClaim } from "./claim";

const input = {
  batchName: "ab".repeat(32),
  index: 3,
  farmerAddress: "addr_test1qfarmer",
  photo: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }),
  location: { lat: 0.35, lon: 32.75 },
};
const answer = {
  id: "c1",
  decision: "approved",
  reasons: ["The photo shows a field that did not sprout.", "Rain was adequate.", "Enough claims."],
  evidence: "ee".repeat(32),
  verdict: "aa".repeat(64),
  validUntil: 1_765_000_000_000,
};

describe("submitClaim", () => {
  it("submitClaim sends the fields the verifier expects", async () => {
    let seen: { url: string; init?: RequestInit } | undefined;
    const fakeFetch = (async (url: string, init?: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;

    const result = await submitClaim(input, { fetch: fakeFetch, baseUrl: "http://verifier.test" });

    expect(result).toEqual(answer);
    expect(seen!.url).toBe("http://verifier.test/api/claims");
    expect(seen!.init!.method).toBe("POST");
    const form = seen!.init!.body as FormData;
    expect(form.get("batchName")).toBe(input.batchName);
    expect(form.get("index")).toBe("3");
    expect(form.get("farmerAddress")).toBe(input.farmerAddress);
    expect(form.get("lat")).toBe("0.35");
    expect(form.get("lon")).toBe("32.75");
    const photo = form.get("photo") as File;
    expect(new Uint8Array(await photo.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("leaves the location out when there is none", async () => {
    let form: FormData | undefined;
    const fakeFetch = (async (_url: string, init?: RequestInit) => {
      form = init!.body as FormData;
      return new Response(JSON.stringify({ ...answer, decision: "manual_review", verdict: undefined }));
    }) as typeof fetch;
    const result = await submitClaim({ ...input, location: undefined }, { fetch: fakeFetch, baseUrl: "http://v" });
    expect(result.decision).toBe("manual_review");
    expect(form!.has("lat")).toBe(false);
  });

  it("keeps the committee's votes, and refuses votes it cannot use", async () => {
    const committee = { quorum: 2, members: [{ member: 0, name: "Photo AI", vote: "approve", reasons: ["Unsprouted seed."] }] };
    const votes = [{ member: 0, signature: "aa".repeat(64) }, { member: 1, signature: "bb".repeat(64) }];
    const answering = (body: unknown) => (async () => new Response(JSON.stringify(body))) as typeof fetch;
    const result = await submitClaim(input, { fetch: answering({ ...answer, committee, votes }), baseUrl: "http://v" });
    expect(result.votes).toEqual(votes);
    expect(result.committee?.members[0]?.name).toBe("Photo AI");
    await expect(
      submitClaim(input, { fetch: answering({ ...answer, votes: [{ member: "x", signature: "zz" }] }), baseUrl: "http://v" }),
    ).rejects.toThrow("cannot read");
  });

  it("submitClaim reports a verifier outage plainly", async () => {
    const down = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    await expect(submitClaim(input, { fetch: down, baseUrl: "http://v" })).rejects.toThrow(
      "The verifier could not be reached. Check your connection and try again.",
    );
    const refusing = (async () =>
      new Response(JSON.stringify({ error: "This bag's claim window has closed" }), { status: 409 })) as typeof fetch;
    await expect(submitClaim(input, { fetch: refusing, baseUrl: "http://v" })).rejects.toThrow(
      "This bag's claim window has closed",
    );
    const broken = (async () => new Response("<html>502</html>", { status: 502 })) as typeof fetch;
    await expect(submitClaim(input, { fetch: broken, baseUrl: "http://v" })).rejects.toThrow(
      "The verifier had a problem (error 502). Try again in a moment.",
    );
    const hanging = ((_u: string, init?: RequestInit) =>
      new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))) as typeof fetch;
    await expect(submitClaim(input, { fetch: hanging, baseUrl: "http://v", timeoutMs: 20 })).rejects.toThrow(
      "The verifier took too long to answer. Try again.",
    );
  });
});
