import { memberSeed, publicKeyOf, verdictMessage, verifySignature } from "devex-hackathon-off-chain";
import { describe, expect, it } from "vitest";

import { evidenceHash, signVotes, VERDICT_TTL_MS } from "./verdict.js";

const SEED = "07".repeat(32);
const POLICY = "41b722d3bbc581ddd5ea2462cc8cabcb5eb2664c1b6788f36ce231b6";
const COVER = "ab".repeat(32);
const FARMER = "11".repeat(28);

describe("verdict", () => {
  it("each approving member signs the tagged verdict with its own key, in member order", async () => {
    const evidence = "cd".repeat(32);
    const validUntil = 1_800_000_000_000 + VERDICT_TTL_MS;
    const votes = await signVotes(SEED, [2, 0], POLICY, COVER, evidence, validUntil);
    expect(votes.map((v) => v.member)).toEqual([0, 2]);
    const message = verdictMessage(POLICY, COVER, evidence, validUntil);
    for (const v of votes) {
      expect(await verifySignature(await publicKeyOf(memberSeed(SEED, v.member)), message, v.signature)).toBe(true);
      expect(await verifySignature(await publicKeyOf(SEED), message, v.signature)).toBe(false);
    }
    const later = verdictMessage(POLICY, COVER, evidence, validUntil + 1);
    expect(await verifySignature(await publicKeyOf(memberSeed(SEED, 0)), later, votes[0].signature)).toBe(false);
    expect(await signVotes(SEED, [], POLICY, COVER, evidence, validUntil)).toEqual([]);
  });

  it("evidence changes with any claim field", () => {
    const photo = new Uint8Array([1, 2, 3]);
    const claim = { batchName: "aa".repeat(32), index: 0, farmer: FARMER };
    const e = evidenceHash(photo, claim);
    expect(e).toMatch(/^[0-9a-f]{64}$/);
    expect(evidenceHash(photo, claim)).toBe(e);
    expect(evidenceHash(new Uint8Array([1, 2, 4]), claim)).not.toBe(e);
    expect(evidenceHash(photo, { ...claim, batchName: "bb".repeat(32) })).not.toBe(e);
    expect(evidenceHash(photo, { ...claim, index: 1 })).not.toBe(e);
    expect(evidenceHash(photo, { ...claim, farmer: "22".repeat(28) })).not.toBe(e);
  });
});
