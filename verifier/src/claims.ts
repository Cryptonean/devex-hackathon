import { coverName, type FurrowContract } from "devex-hackathon-off-chain";

// Is there a cover to claim on, and is its claim window open? Read from chain.

export type CoverReader = Pick<FurrowContract, "findBatch" | "findCover" | "policyId">;

export class ClaimError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409,
  ) {
    super(message);
    this.name = "ClaimError";
  }
}

// FurrowContract's messages for a cover or batch that is not on chain.
const MISSING = /no active cover|not found/i;

export async function checkClaim(
  c: CoverReader,
  claim: { batchName: string; index: number; farmer: string },
  now: number,
): Promise<{ coverName: string; opensAt: number; closesAt: number; activationTx: string; activatedAt: number }> {
  let found;
  try {
    const cover = await c.findCover(claim.batchName, claim.index, claim.farmer);
    const batch = await c.findBatch(claim.batchName);
    // The cover UTxO stays where the activation put it until it is claimed or expired.
    found = { cover: cover.datum, batch: batch.datum, activationTx: cover.utxo.input.txHash };
  } catch (e) {
    if (e instanceof Error && MISSING.test(e.message)) {
      throw new ClaimError("No active cover for this bag and farmer", 404);
    }
    throw e;
  }
  const opensAt = found.cover.activatedAt + found.batch.claimFromMs;
  const closesAt = found.cover.claimUntil;
  if (now < opensAt) throw new ClaimError(`Claims for this bag open at ${new Date(opensAt).toISOString()}`, 409);
  if (now >= closesAt) throw new ClaimError("This bag's claim window has closed", 409);
  return {
    coverName: coverName(claim.batchName, claim.index),
    opensAt,
    closesAt,
    activationTx: found.activationTx,
    activatedAt: found.cover.activatedAt,
  };
}
