import { describe, expect, it } from "vitest";

import {
  activationMessage,
  bagSeed,
  buildCodeTree,
  coverName,
  emptyBitmap,
  isUsed,
  leafHash,
  markUsed,
  nodeHash,
  publicKeyOf,
  signWith,
  verdictMessage,
  verifyProof,
  verifySignature,
} from "./codes.js";

// The same values the on-chain tests use (on-chain/lib/furrow/testkit.ak).
const POLICY = "22".repeat(28);
const BATCH = "aa".repeat(32);
const FARMER = "bb".repeat(28);
const SEED_0 = "01".repeat(32);
const BAG_KEY_0 = "8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c";
const BAG_KEY_1 = "8139770ea87d175f56a35466c34c7ecccb8d8a91b4ee37a25df60f5b8fc9b394";
const SIGNATURE_0 =
  "49f2a6a6afa311718265547c0d96d88eb8582e681a2735dbca3d2c77276cab7a2f9d364be0a6f4101055ea57bc4ad376f9c106544c6395e8c379e5059e6e3206";
const VERIFIER_SEED = "05".repeat(32);
const VERIFIER = "6e7a1cdd29b0b78fd13af4c5598feff4ef2a97166e3ca6f2e4fbfccd80505bf1";
const VERDICT_0 =
  "624d018ddc64f13a6e6ed26c273e7f37ac58fbb3348675a8a35b04ff4dcbae37ae3dad375fd7d570a01dd98f31ab54f7ba7f78072bb0f78690f1f8a229d05303";
const COVER_0 = "1ffd861eb47b262cd839ec3269fec050a906bd91c66ea25a7eb07a6303a212be";

describe("bag codes and signatures match the contract's test values", () => {
  it("derives the bag key from its seed", async () => {
    expect(await publicKeyOf(SEED_0)).toBe(BAG_KEY_0);
  });

  it("signs an activation exactly as the contract expects", async () => {
    expect(await signWith(SEED_0, activationMessage(POLICY, BATCH, FARMER))).toBe(SIGNATURE_0);
  });

  it("signs a verdict exactly as the contract expects", async () => {
    expect(await publicKeyOf(VERIFIER_SEED)).toBe(VERIFIER);
    const message = verdictMessage(POLICY, COVER_0, "ee".repeat(32), 1_300_000);
    expect(await signWith(VERIFIER_SEED, message)).toBe(VERDICT_0);
  });

  it("names covers as the contract does", () => {
    expect(coverName(BATCH, 0)).toBe(COVER_0);
    expect(() => coverName(BATCH, -1)).toThrow();
    expect(() => coverName(BATCH, 2 ** 32)).toThrow();
  });

  it("refuses a farmer key hash that is not 28 bytes", () => {
    expect(() => activationMessage(POLICY, BATCH, FARMER.slice(2))).toThrow();
  });

  it("turns a printed code into a seed, ignoring case and separators", () => {
    const code = "0123456789abcdef0123456789abcdef";
    expect(bagSeed("0123-4567-89AB-CDEF-0123-4567-89ab-cdef")).toBe(bagSeed(code));
    expect(bagSeed("0123 4567 89ab cdef 0123 4567 89ab cdef")).toBe(bagSeed(code));
    expect(() => bagSeed("0123")).toThrow();
    // A typo such as the letter O for zero is refused, not silently dropped.
    expect(() => bagSeed("O123456789abcdef0123456789abcdef")).toThrow();
  });

  it("verifies signatures the way the contract does", async () => {
    const message = activationMessage(POLICY, BATCH, FARMER);
    expect(await verifySignature(BAG_KEY_0, message, SIGNATURE_0)).toBe(true);
    expect(await verifySignature(BAG_KEY_1, message, SIGNATURE_0)).toBe(false);
    expect(await verifySignature(BAG_KEY_0, message.replace(/b/g, "c"), SIGNATURE_0)).toBe(false);
    expect(await verifySignature(BAG_KEY_0, message, "00")).toBe(false);
  });

  it("refuses evidence that is not 32 bytes", () => {
    expect(() => verdictMessage(POLICY, COVER_0, "ee", 1)).toThrow();
  });
});

describe("code tree", () => {
  it("builds the two-bag root the contract tests use", () => {
    const tree = buildCodeTree([BAG_KEY_0, BAG_KEY_1]);
    expect(tree.root).toBe(nodeHash(leafHash(BAG_KEY_0), leafHash(BAG_KEY_1)));
    expect(tree.proof(0)).toEqual([leafHash(BAG_KEY_1)]);
    expect(tree.proof(1)).toEqual([leafHash(BAG_KEY_0)]);
  });

  it("uses the bag key as the root of a one-bag batch", () => {
    const tree = buildCodeTree([BAG_KEY_0]);
    expect(tree.root).toBe(leafHash(BAG_KEY_0));
    expect(tree.proof(0)).toEqual([]);
  });

  it("pads to a power of two and gives every bag a full-depth proof that climbs to the root", () => {
    const keys = Array.from({ length: 9 }, (_, i) => i.toString(16).padStart(64, "0"));
    const tree = buildCodeTree(keys);
    keys.forEach((key, index) => {
      const proof = tree.proof(index);
      expect(proof).toHaveLength(4);
      const top = proof.reduce(
        (node, sibling, depth) =>
          (index >> depth) % 2 === 0 ? nodeHash(node, sibling) : nodeHash(sibling, node),
        leafHash(key),
      );
      expect(top).toBe(tree.root);
    });
    expect(() => tree.proof(9)).toThrow();
    expect(tree.size).toBe(9);
  });

  it("checks a proof exactly like the contract's in_tree", () => {
    const keys = Array.from({ length: 5 }, (_, i) => (i + 1).toString(16).padStart(64, "0"));
    const tree = buildCodeTree(keys);
    keys.forEach((key, index) => {
      expect(verifyProof(tree.root, key, index, tree.proof(index))).toBe(true);
      // The right key at the wrong index, or with an aliased index, fails.
      expect(verifyProof(tree.root, key, (index + 1) % 5, tree.proof(index))).toBe(false);
      expect(verifyProof(tree.root, key, index + 8, tree.proof(index))).toBe(false);
      expect(verifyProof(tree.root, key, -1, tree.proof(index))).toBe(false);
    });
    expect(verifyProof(tree.root, keys[0], 0, tree.proof(0).slice(1))).toBe(false);
  });

  it("refuses empty or oversized batches and bad keys", () => {
    expect(() => buildCodeTree([])).toThrow();
    expect(() => buildCodeTree(["00"])).toThrow();
    expect(() => emptyBitmap(0)).toThrow();
    expect(() => emptyBitmap(4097)).toThrow();
  });
});

describe("used-bag bitmap", () => {
  it("follows the Plutus bit layout pinned by the contract's bitmap_layout test", () => {
    expect(emptyBitmap(9)).toBe("0000");
    expect(markUsed("0000", 0)).toBe("0001");
    expect(markUsed("0000", 7)).toBe("0080");
    expect(markUsed("0000", 8)).toBe("0100");
    expect(isUsed("0100", 8)).toBe(true);
    expect(isUsed("0100", 0)).toBe(false);
    expect(() => markUsed("00", 8)).toThrow();
  });
});
