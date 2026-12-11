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
  memberSeed,
  nodeHash,
  publicKeyOf,
  quorumSigned,
  signWith,
  verdictMessage,
  verifyProof,
  verifySignature,
  type Vote,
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
// The test committee: members 0, 1 and 2 are the seeds 0x05.., 0x06.., 0x07...
const MEMBER_SEEDS = ["05", "06", "07"].map((b) => b.repeat(32));
const COMMITTEE = [
  "6e7a1cdd29b0b78fd13af4c5598feff4ef2a97166e3ca6f2e4fbfccd80505bf1",
  "8a875fff1eb38451577acd5afee405456568dd7c89e090863a0557bc7af49f17",
  "ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c",
];
// testkit.claim_0_by_0 and claim_0_by_1: the tagged claim for bag 0.
const CLAIM_0_BY_0 =
  "dce99671687661d3d32570d296728f1e5b822b565a810a28ac46a06b563ef92e58f2ecf4a4c5bbba3ee54423779c33968266b0777d81588f7eb2bb1e6d90690c";
const CLAIM_0_BY_1 =
  "cafd6e2135d37b5078ae05624eae436963d538060ecfd04568fc1d76b2b115c9cff617c5c3fb2cff490c599bfe2711b30604cc2f3f4b0d58f64ecd0446a8aa09";
// testkit.untagged_0_by_0: the same claim signed without the tag.
const UNTAGGED_0_BY_0 =
  "624d018ddc64f13a6e6ed26c273e7f37ac58fbb3348675a8a35b04ff4dcbae37ae3dad375fd7d570a01dd98f31ab54f7ba7f78072bb0f78690f1f8a229d05303";
const COVER_0 = "1ffd861eb47b262cd839ec3269fec050a906bd91c66ea25a7eb07a6303a212be";

describe("bag codes and signatures match the contract's test values", () => {
  it("derives the bag key from its seed", async () => {
    expect(await publicKeyOf(SEED_0)).toBe(BAG_KEY_0);
  });

  it("signs an activation exactly as the contract expects", async () => {
    expect(await signWith(SEED_0, activationMessage(POLICY, BATCH, FARMER))).toBe(SIGNATURE_0);
  });

  it("builds and signs a claim verdict exactly as the contract expects", async () => {
    expect(await Promise.all(MEMBER_SEEDS.map(publicKeyOf))).toEqual(COMMITTEE);
    const message = verdictMessage(POLICY, COVER_0, "ee".repeat(32), 1_300_000);
    // lib/furrow/vectors.test.ak claim_message_matches_off_chain
    expect(message).toBe(
      "7365656470726f6f662f636c61696d2f7631222222222222222222222222222222222222222222222222222222221ffd861eb47b262cd839ec3269fec050a906bd91c66ea25a7eb07a6303a212beeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee000000000013d620",
    );
    expect(await signWith(MEMBER_SEEDS[0], message)).toBe(CLAIM_0_BY_0);
    expect(await signWith(MEMBER_SEEDS[1], message)).toBe(CLAIM_0_BY_1);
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

describe("verifier committee", () => {
  const message = verdictMessage(POLICY, COVER_0, "ee".repeat(32), 1_300_000);
  const vote = (member: number, signature: string): Vote => ({ member, signature });
  const check = (votes: Vote[], quorum = 2) => quorumSigned(COMMITTEE, quorum, votes, () => message);
  const v0 = vote(0, CLAIM_0_BY_0);
  const v1 = vote(1, CLAIM_0_BY_1);

  it("derives each member's seed as blake2b-256(seed ‖ member byte)", () => {
    // Checked against Python's hashlib.blake2b(digest_size=32).
    expect(memberSeed("05".repeat(32), 0)).toBe("6e4973f7de1b0cd170e20bec90de7d4ffda251083a63ba08f6b793bfad211430");
    expect(memberSeed("05".repeat(32), 2)).toBe("a5d0c72328fc06570732c5ebbfba738e9de13cb16f6fc711040ee49f9a40b517");
    expect(() => memberSeed("05", 0)).toThrow(/seed/);
    expect(() => memberSeed("05".repeat(32), 256)).toThrow(/member/);
    expect(() => memberSeed("05".repeat(32), -1)).toThrow(/member/);
  });

  it("accepts a quorum of valid votes in ascending order", async () => {
    expect(await check([v0, v1])).toBe(true);
    expect(await check([v1], 1)).toBe(true);
  });

  it.each([
    ["one vote", [v0]],
    ["a member voting twice", [v0, v0]],
    ["members out of order", [v1, v0]],
    ["a member past the committee", [v0, v1, vote(3, CLAIM_0_BY_1)]],
    ["a negative member", [vote(-1, CLAIM_0_BY_0), v1]],
    ["a signature under another member's index", [v0, vote(2, CLAIM_0_BY_1)]],
    ["a signature over the untagged message", [vote(0, UNTAGGED_0_BY_0), v1]],
  ])("refuses %s", async (_, votes) => {
    expect(await check(votes as Vote[])).toBe(false);
  });

  it("refuses a quorum below 1", async () => {
    expect(await check([], 0)).toBe(false);
  });
});
