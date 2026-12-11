import type { VestingDatum } from "@contracts-library/meshjs";

import { assertHex, type Vote } from "./codes.js";
import {
  type Data,
  deserializeDatum,
  mConStr0,
  mConStr1,
  mConStr2,
} from "@meshsdk/core";

// Plutus data for the `furrow` validator, field for field as in
// on-chain/lib/furrow/state.ak. Byte strings are hex, integers bigint or number.
// Shared test vectors in ./data.test.ts are also decoded on-chain
// (on-chain/lib/furrow/vectors.test.ak), so both sides agree on the encoding.

const bool = (value: boolean): Data => (value ? mConStr1([]) : mConStr0([]));
const some = (value: Data): Data => mConStr0([value]);
const NONE: Data = mConStr1([]);

/** A Cardano address as Plutus data: payment key or script, optional stake key or script. */
export type PlutusAddress = {
  payment: { kind: "key" | "script"; hash: string };
  stake?: { kind: "key" | "script"; hash: string };
};

const credential = (c: { kind: "key" | "script"; hash: string }): Data =>
  c.kind === "key" ? mConStr0([c.hash]) : mConStr1([c.hash]);

export function addressData(address: PlutusAddress): Data {
  assertHex("An address payment hash", address.payment.hash, 28);
  if (address.stake) assertHex("An address stake hash", address.stake.hash, 28);
  return mConStr0([
    credential(address.payment),
    address.stake ? some(mConStr0([credential(address.stake)])) : NONE,
  ]);
}

/** The protocol settings held in the contracts-library Settings UTxO. */
export type FurrowParams = {
  paused: boolean;
  /** Fee per bag, in the smallest unit of the stablecoin. */
  feePerBag: bigint;
  feeAddress: PlutusAddress;
  stablePolicy: string;
  /** Hex asset name. */
  stableName: string;
  /** Ed25519 public keys of the verifier committee; a vote's `member` indexes this list. */
  verifiers: string[];
  /** How many members must sign a claim verdict or a weather reading. */
  quorum: number;
};

/** `FurrowSettings { params: Params }`: Settings only accepts a one-field record. */
export function furrowSettingsData(p: FurrowParams): Data {
  if (p.feePerBag < 0n) throw new Error("The fee per bag cannot be negative");
  assertHex("The stablecoin policy id", p.stablePolicy, 28);
  if (!/^([0-9a-fA-F]{2}){1,32}$/.test(p.stableName)) {
    throw new Error("The stablecoin name must be 1 to 32 bytes of hex");
  }
  if (p.verifiers.length === 0) throw new Error("The committee needs at least one verifier key");
  p.verifiers.forEach((key, i) => assertHex(`Verifier key ${i}`, key, 32));
  // One key listed twice would let one signer count twice.
  if (new Set(p.verifiers.map((k) => k.toLowerCase())).size !== p.verifiers.length) {
    throw new Error("Each verifier key may appear only once");
  }
  if (!Number.isInteger(p.quorum) || p.quorum < 1 || p.quorum > p.verifiers.length) {
    throw new Error(`The quorum must be 1 to ${p.verifiers.length}`);
  }
  return mConStr0([
    mConStr0([
      bool(p.paused),
      p.feePerBag,
      addressData(p.feeAddress),
      p.stablePolicy,
      p.stableName,
      p.verifiers,
      p.quorum,
    ]),
  ]);
}

export type BatchDatum = {
  company: string;
  codesRoot: string;
  bagCount: number;
  used: string;
  stablePolicy: string;
  stableName: string;
  payoutPerBag: bigint;
  upfrontPerBag: bigint;
  vestMs: number;
  sellBy: number;
  claimFromMs: number;
  claimUntilMs: number;
};

export type CoverDatum = {
  batch: string;
  index: number;
  farmer: string;
  activatedAt: number;
  claimUntil: number;
};

export function batchDatumData(b: BatchDatum): Data {
  return mConStr0([
    mConStr0([
      b.company,
      b.codesRoot,
      b.bagCount,
      b.used,
      b.stablePolicy,
      b.stableName,
      b.payoutPerBag,
      b.upfrontPerBag,
      b.vestMs,
      b.sellBy,
      b.claimFromMs,
      b.claimUntilMs,
    ]),
  ]);
}

/** The cover's datum. Covers are CIP-113 tokens in the farmer's wallet, so
 * this is a plain record, not a variant of the script's `Datum`. */
export function coverDatumData(c: CoverDatum): Data {
  return mConStr0([c.batch, c.index, c.farmer, c.activatedAt, c.claimUntil]);
}

// ---- redeemers

export const registerBatchRedeemer = (seed: { txHash: string; outputIndex: number }): Data =>
  mConStr0([mConStr0([seed.txHash, seed.outputIndex])]);

export const useTokenRedeemer = (name: string): Data => mConStr1([name]);

export function activateRedeemer(a: {
  index: number;
  bagKey: string;
  proof: string[];
  farmer: string;
  signature: string;
}): Data {
  return mConStr0([a.index, a.bagKey, a.proof, a.farmer, a.signature]);
}

/** A committee vote: `Vote { member, signature }`. */
export const voteData = (v: Vote): Data => mConStr0([v.member, v.signature]);

export function payRedeemer(p: {
  index: number;
  evidence: string;
  validUntil: number;
  votes: Vote[];
}): Data {
  return mConStr1([p.index, p.evidence, p.validUntil, p.votes.map(voteData)]);
}

export const closeBatchRedeemer = (): Data => mConStr2([]);

// ---- decoding datums read from the chain

export type Json = {
  constructor?: number | bigint;
  fields?: Json[];
  list?: Json[];
  bytes?: string;
  int?: number | bigint;
};

const constr = (j: Json | undefined, index: number, size: number): Json[] => {
  if (Number(j?.constructor) !== index || j?.fields?.length !== size) {
    throw new Error("Unexpected datum shape");
  }
  return j.fields;
};
const bytes = (j: Json): string => {
  if (typeof j.bytes !== "string") throw new Error("Expected bytes in datum");
  return j.bytes;
};
const int = (j: Json): bigint => {
  if (j.int === undefined) throw new Error("Expected an integer in datum");
  return BigInt(j.int);
};

const labelled = <T>(what: string, decode: () => T): T => {
  try {
    return decode();
  } catch (error) {
    throw new Error(`Not a Furrow ${what}: ${error instanceof Error ? error.message : error}`);
  }
};

/** Decode a batch UTxO's inline datum (CBOR hex). */
export function decodeBatchDatum(cbor: string): BatchDatum {
  return labelled("batch", () => decodeBatch(cbor));
}

function decodeBatch(cbor: string): BatchDatum {
  const [record] = constr(deserializeDatum<Json>(cbor), 0, 1);
  const f = constr(record, 0, 12);
  return {
    company: bytes(f[0]),
    codesRoot: bytes(f[1]),
    bagCount: Number(int(f[2])),
    used: bytes(f[3]),
    stablePolicy: bytes(f[4]),
    stableName: bytes(f[5]),
    payoutPerBag: int(f[6]),
    upfrontPerBag: int(f[7]),
    vestMs: Number(int(f[8])),
    sellBy: Number(int(f[9])),
    claimFromMs: Number(int(f[10])),
    claimUntilMs: Number(int(f[11])),
  };
}

/** Decode a cover UTxO's inline datum (CBOR hex). */
export function decodeCoverDatum(cbor: string): CoverDatum {
  return labelled("cover", () => decodeCover(cbor));
}

function decodeCover(cbor: string): CoverDatum {
  const f = constr(deserializeDatum<Json>(cbor), 0, 5);
  return {
    batch: bytes(f[0]),
    index: Number(int(f[1])),
    farmer: bytes(f[2]),
    activatedAt: Number(int(f[3])),
    claimUntil: Number(int(f[4])),
  };
}

const decodeCredential = (j: Json): { kind: "key" | "script"; hash: string } => {
  const kind = Number(j.constructor);
  if (kind !== 0 && kind !== 1) throw new Error("Unexpected datum shape");
  return { kind: kind === 0 ? "key" : "script", hash: bytes(constr(j, kind, 1)[0]) };
};

/** Decode a contracts-library vesting datum (CBOR hex), as `lockParts` writes it. */
export function decodeVestingDatum(cbor: string): VestingDatum {
  return labelled("vesting", () => {
    const f = constr(deserializeDatum<Json>(cbor), 0, 6);
    if (!Array.isArray(f[2]!.list)) throw new Error("Expected a list of vested assets");
    return {
      beneficiary: decodeCredential(f[0]!),
      locker: decodeCredential(f[1]!),
      vesting: f[2]!.list.map((a) => {
        const [policyId, assetName, total] = constr(a, 0, 3);
        return { policyId: bytes(policyId!), assetName: bytes(assetName!), total: int(total!) };
      }),
      startTime: Number(int(f[3]!)),
      endTime: Number(int(f[4]!)),
      recoveryTime: Number(int(f[5]!)),
    };
  });
}

/** Decode a Plutus address (JSON). Pointer stake addresses are not supported. */
export function decodeAddress(j: Json): PlutusAddress {
  const [payment, stake] = constr(j, 0, 2);
  if (Number(stake.constructor) === 1) return { payment: decodeCredential(payment) };
  const [inline] = constr(stake, 0, 1);
  return {
    payment: decodeCredential(payment),
    stake: decodeCredential(constr(inline, 0, 1)[0]),
  };
}

/** Decode the `FurrowSettings` value (JSON), e.g. a Settings datum's `current`. */
export function decodeFurrowParams(value: Json): FurrowParams {
  const [params] = constr(value, 0, 1);
  const f = constr(params, 0, 7);
  const paused = Number(f[0].constructor);
  if (paused !== 0 && paused !== 1) throw new Error("Unexpected datum shape");
  if (!Array.isArray(f[5].list)) throw new Error("Expected a list of verifier keys");
  return {
    paused: paused === 1,
    feePerBag: int(f[1]),
    feeAddress: decodeAddress(f[2]),
    stablePolicy: bytes(f[3]),
    stableName: bytes(f[4]),
    verifiers: f[5].list.map(bytes),
    quorum: Number(int(f[6])),
  };
}

/** Decode a Settings UTxO's datum holding `FurrowSettings`. */
export function decodeFurrowSettingsDatum(cbor: string): {
  current: FurrowParams;
  pending: { params: FurrowParams; applyAfter: number } | null;
} {
  const [current, next, nextApply] = constr(deserializeDatum<Json>(cbor), 0, 3);
  const isSome = (j: Json) => Number(j.constructor) === 0;
  return {
    current: decodeFurrowParams(current),
    pending:
      isSome(next) && isSome(nextApply)
        ? {
            params: decodeFurrowParams(constr(next, 0, 1)[0]),
            applyAfter: Number(int(constr(nextApply, 0, 1)[0])),
          }
        : null,
  };
}
