import { blake2b256, memberSeed, signWith, verdictMessage, type Vote } from "devex-hackathon-off-chain";

/** How long a signed verdict stays valid: 30 minutes. */
export const VERDICT_TTL_MS = 1_800_000;

const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

/**
 * What the verdict binds: blake2b-256 of (blake2b-256(photo) ‖ batch name ‖
 * bag index as 4 bytes big-endian ‖ farmer key hash). Batch name and farmer
 * are hex, as on chain.
 */
export function evidenceHash(
  photo: Uint8Array,
  claim: { batchName: string; index: number; farmer: string },
): string {
  const index = claim.index.toString(16).padStart(8, "0");
  return blake2b256(photoHash(photo) + claim.batchName + index + claim.farmer);
}

/**
 * One vote per approving member: its own key's Ed25519 signature over the
 * verdict message Furrow checks. Votes come back in ascending member order,
 * as the contract wants them.
 */
export function signVotes(
  seed: string,
  members: readonly number[],
  policyId: string,
  coverName: string,
  evidence: string,
  validUntil: number,
): Promise<Vote[]> {
  const message = verdictMessage(policyId, coverName, evidence, validUntil);
  return Promise.all(
    [...new Set(members)]
      .sort((a, b) => a - b)
      .map(async (member) => ({ member, signature: await signWith(memberSeed(seed, member), message) })),
  );
}

/** blake2b-256 of the photo bytes: the key of a stored sample result. */
export const photoHash = (photo: Uint8Array): string => blake2b256(hexOf(photo));
