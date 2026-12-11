import { core } from "@meshsdk/core";

// Bag codes, the code tree, cover names and the used-bag bitmap, exactly as
// the on-chain `furrow` validator computes them (on-chain/lib/furrow/codes.ak).
// Signing uses the Web Crypto API, so this module runs in Node 22+ and in
// browsers. No Node-only imports.

/** Hex string helpers. */
const toHex = (bytes: Uint8Array): string => core.bytesToHex(bytes);
const fromHex = (hex: string): Uint8Array => core.hexToBytes(hex);

/** Throws unless `value` is exactly `bytes` bytes of hex. */
export function assertHex(name: string, value: string, bytes: number): void {
  if (typeof value !== "string" || !new RegExp(`^[0-9a-fA-F]{${bytes * 2}}$`).test(value)) {
    throw new Error(`${name} must be ${bytes} bytes of hex`);
  }
}

/** The contract keeps at most 4096 bags per batch (a 512-byte bitmap). */
export const MAX_BAGS = 4096;

/** blake2b-256 of hex bytes, as hex. */
export function blake2b256(hex: string): string {
  return core.blake2b.hash(core.HexBlob(hex), 32);
}

/** A leaf of the code tree: blake2b_256(0x00 ‖ bag public key). */
export function leafHash(bagKey: string): string {
  return blake2b256(`00${bagKey}`);
}

/** An inner node: blake2b_256(0x01 ‖ left ‖ right). */
export function nodeHash(left: string, right: string): string {
  return blake2b256(`01${left}${right}`);
}

/** Leaf used to pad the tree to a power of two: not the hash of any key, so
 * it cannot be proven, and the contract refuses indexes past the bag count. */
const PADDING_LEAF = blake2b256(core.bytesToHex(new TextEncoder().encode("furrow:padding")));

export type CodeTree = {
  root: string;
  /** Number of bags (real keys), the batch's bag count. */
  size: number;
  /** Siblings from leaf `index` up to the root, as the Activate redeemer wants. */
  proof: (index: number) => string[];
};

/** The tree over the bags' public keys, padded to a power of two. */
export function buildCodeTree(bagKeys: string[]): CodeTree {
  if (bagKeys.length === 0 || bagKeys.length > MAX_BAGS) {
    throw new Error(`A batch has 1 to ${MAX_BAGS} bags`);
  }
  bagKeys.forEach((key, i) => assertHex(`Bag key ${i}`, key, 32));
  let size = 1;
  while (size < bagKeys.length) size *= 2;
  const levels: string[][] = [
    [...bagKeys.map(leafHash), ...Array(size - bagKeys.length).fill(PADDING_LEAF)],
  ];
  while (levels[levels.length - 1].length > 1) {
    const below = levels[levels.length - 1];
    const above: string[] = [];
    for (let i = 0; i < below.length; i += 2) above.push(nodeHash(below[i], below[i + 1]));
    levels.push(above);
  }
  return {
    root: levels[levels.length - 1][0],
    size: bagKeys.length,
    proof: (index) => {
      if (!Number.isInteger(index) || index < 0 || index >= bagKeys.length) {
        throw new Error(`No bag ${index} in a batch of ${bagKeys.length}`);
      }
      return levels.slice(0, -1).map((level, depth) => level[(index >> depth) ^ 1]);
    },
  };
}

/** True when `bagKey` is leaf `index` of the tree with `root`, exactly as
 * the contract's `in_tree` checks it. */
export function verifyProof(root: string, bagKey: string, index: number, proof: string[]): boolean {
  let node = leafHash(bagKey);
  let rest = index;
  for (const sibling of proof) {
    node = rest % 2 === 0 ? nodeHash(node, sibling) : nodeHash(sibling, node);
    rest = Math.floor(rest / 2);
  }
  return rest === 0 && node === root;
}

/** The cover token name of bag `index`: blake2b_256(batch name ‖ index as 4 bytes). */
export function coverName(batchName: string, index: number): string {
  if (!Number.isInteger(index) || index < 0 || index > 0xffffffff) {
    throw new Error(`Bag index ${index} does not fit in 4 bytes`);
  }
  return blake2b256(batchName + index.toString(16).padStart(8, "0"));
}

/** The used-bag bitmap of a new batch: all zero, one bit per bag. */
export function emptyBitmap(bagCount: number): string {
  if (!Number.isInteger(bagCount) || bagCount < 1 || bagCount > MAX_BAGS) {
    throw new Error(`A batch has 1 to ${MAX_BAGS} bags`);
  }
  return "00".repeat(Math.ceil(bagCount / 8));
}

/** Plutus bitwise layout: bag i is bit i % 8 of the byte counted from the right. */
function bitPosition(bitmap: string, index: number): { byte: number; mask: number } {
  const bytes = bitmap.length / 2;
  const byte = bytes - 1 - Math.floor(index / 8);
  if (!Number.isInteger(index) || index < 0 || byte < 0) {
    throw new Error(`Bag ${index} is outside the bitmap`);
  }
  return { byte, mask: 1 << index % 8 };
}

export function isUsed(bitmap: string, index: number): boolean {
  const { byte, mask } = bitPosition(bitmap, index);
  return (fromHex(bitmap)[byte] & mask) !== 0;
}

export function markUsed(bitmap: string, index: number): string {
  const { byte, mask } = bitPosition(bitmap, index);
  const bytes = fromHex(bitmap);
  bytes[byte] |= mask;
  return toHex(bytes);
}

// ---- Ed25519 through Web Crypto

/** PKCS#8 wrapping of a raw 32-byte Ed25519 seed. */
const PKCS8_PREFIX = "302e020100300506032b657004220420";

function subtle(): typeof crypto.subtle {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Signing needs Web Crypto: use a recent browser on https or localhost");
  }
  return globalThis.crypto.subtle;
}

async function importSeed(seed: string): ReturnType<typeof crypto.subtle.importKey> {
  assertHex("An Ed25519 seed", seed, 32);
  return subtle().importKey(
    "pkcs8",
    fromHex(PKCS8_PREFIX + seed),
    { name: "Ed25519" },
    true,
    ["sign"],
  );
}

/** The Ed25519 public key of a 32-byte seed, as hex. */
export async function publicKeyOf(seed: string): Promise<string> {
  const jwk = await subtle().exportKey("jwk", await importSeed(seed));
  if (!jwk.x) throw new Error("Could not read the public key");
  return toHex(base64UrlToBytes(jwk.x));
}

/** An Ed25519 signature of hex `message` with the key of `seed`. */
export async function signWith(seed: string, message: string): Promise<string> {
  const signature = await subtle().sign("Ed25519", await importSeed(seed), fromHex(message));
  return toHex(new Uint8Array(signature));
}

/** Whether `signature` is `publicKey`'s Ed25519 signature of hex `message`. */
export async function verifySignature(
  publicKey: string,
  message: string,
  signature: string,
): Promise<boolean> {
  assertHex("A public key", publicKey, 32);
  if (!/^[0-9a-fA-F]{128}$/.test(signature)) return false;
  const key = await subtle().importKey("raw", fromHex(publicKey), { name: "Ed25519" }, false, [
    "verify",
  ]);
  return subtle().verify("Ed25519", key, fromHex(signature), fromHex(message));
}

function base64UrlToBytes(text: string): Uint8Array {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

// ---- bag codes

/** A new random bag code: 16 bytes, printed in the bag as 32 hex characters. */
export function newBagCode(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(16)));
}

/** The bag's one-time signing seed: blake2b_256 of the printed code. */
export function bagSeed(code: string): string {
  if (!/^[0-9a-fA-F\s-]+$/.test(code)) throw new Error("A bag code has only 0-9, A-F, spaces and dashes");
  const clean = code.toLowerCase().replace(/[\s-]/g, "");
  if (clean.length !== 32) throw new Error("A bag code is 32 hex characters");
  return blake2b256(clean);
}

/** The bag's public key, committed to in the batch's code tree. */
export function bagKey(code: string): Promise<string> {
  return publicKeyOf(bagSeed(code));
}

/** What a bag key signs to activate cover: script hash ‖ batch name ‖ farmer. */
export function activationMessage(policyId: string, batchName: string, farmer: string): string {
  assertHex("A farmer key hash", farmer, 28);
  return policyId + batchName + farmer;
}

/** "seedproof/claim/v1" as hex: the tag every claim verdict starts with. */
export const CLAIM_DOMAIN_HEX = toHex(new TextEncoder().encode("seedproof/claim/v1"));

/** What each committee member signs to approve a claim:
 * "seedproof/claim/v1" ‖ script hash ‖ cover name ‖ evidence ‖ valid_until (8 bytes). */
export function verdictMessage(
  policyId: string,
  cover: string,
  evidence: string,
  validUntil: number,
): string {
  if (!Number.isSafeInteger(validUntil) || validUntil < 0) {
    throw new Error("valid_until must be a non-negative whole number of milliseconds");
  }
  assertHex("Evidence", evidence, 32);
  return CLAIM_DOMAIN_HEX + policyId + cover + evidence + validUntil.toString(16).padStart(16, "0");
}

// ---- verifier committee (on-chain/lib/furrow/committee.ak)

/** One committee member's signature. `member` indexes the Settings `verifiers`. */
export type Vote = { member: number; signature: string };

/** The signing seed of committee member `member`: blake2b-256(seed ‖ member as 1 byte), hex.
 * Deploy and the verifier derive the same keys from one secret seed. */
export function memberSeed(seed: string, member: number): string {
  assertHex("A verifier seed", seed, 32);
  if (!Number.isInteger(member) || member < 0 || member > 255) {
    throw new Error("A committee member is a whole number from 0 to 255");
  }
  return blake2b256(seed + member.toString(16).padStart(2, "0"));
}

/** The contract's committee rule: at least `quorum` (and at least 1) votes,
 * members strictly ascending, each a valid signature by `keys[member]` of
 * `message(vote)`. */
export async function quorumSigned<V extends Vote>(
  keys: readonly string[],
  quorum: number,
  votes: readonly V[],
  message: (vote: V) => string,
): Promise<boolean> {
  if (quorum < 1 || votes.length < quorum) return false;
  let previous = -1;
  for (const vote of votes) {
    const key = keys[vote.member];
    if (!Number.isInteger(vote.member) || vote.member <= previous || key === undefined) return false;
    if (!(await verifySignature(key, message(vote), vote.signature))) return false;
    previous = vote.member;
  }
  return true;
}

/** Votes in ascending member order, as the contract wants them. */
export const byMember = <V extends Vote>(votes: readonly V[]): V[] =>
  [...votes].sort((a, b) => a.member - b.member);
