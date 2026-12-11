import { describe, expect, it } from "vitest";

import { checkClaim, ClaimError, type CoverReader } from "./claims.js";

const BATCH = "aa".repeat(32);
const FARMER = "11".repeat(28);
const ACTIVATED = 1_000_000;
const FROM = 60_000;
const UNTIL = ACTIVATED + 600_000;

function fakeReader(hasCover = true): CoverReader {
  return {
    policyId: "41".repeat(28),
    findBatch: async () => ({ utxo: {}, datum: { claimFromMs: FROM } }) as never,
    findCover: async () => {
      if (!hasCover) throw new Error("Bag 0 has no active cover for this farmer");
      return { utxo: { input: { txHash: "cd".repeat(32), outputIndex: 0 } }, datum: { activatedAt: ACTIVATED, claimUntil: UNTIL } } as never;
    },
  };
}

const claim = { batchName: BATCH, index: 0, farmer: FARMER };

describe("checkClaim", () => {
  it("accepts an open window", async () => {
    const r = await checkClaim(fakeReader(), claim, ACTIVATED + FROM);
    expect(r).toMatchObject({ opensAt: ACTIVATED + FROM, closesAt: UNTIL, activationTx: "cd".repeat(32), activatedAt: ACTIVATED });
    expect(r.coverName).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses before the window opens", async () => {
    const err = await checkClaim(fakeReader(), claim, ACTIVATED + FROM - 1).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaimError);
    expect(err).toMatchObject({ status: 409 });
    expect((err as Error).message).toBe(`Claims for this bag open at ${new Date(ACTIVATED + FROM).toISOString()}`);
  });

  it("refuses after it closes", async () => {
    const err = await checkClaim(fakeReader(), claim, UNTIL).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 409, message: "This bag's claim window has closed" });
  });

  it("refuses a missing cover", async () => {
    const err = await checkClaim(fakeReader(false), claim, ACTIVATED + FROM).catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 404, message: "No active cover for this bag and farmer" });
  });

  it("passes chain outages through as they are", async () => {
    const reader = { ...fakeReader(), findCover: async () => Promise.reject(new Error("fetch failed")) };
    const err = await checkClaim(reader, claim, 0).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(ClaimError);
  });
});
