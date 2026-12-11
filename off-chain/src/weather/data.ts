import { type Data, deserializeDatum, mConStr0, mConStr1, mConStr2 } from "@meshsdk/core";

import { assertHex } from "../furrow/codes.js";
import { asciiHex, assertArea } from "./message.js";

// Plutus data for the `weather` validator, field for field as in
// on-chain/lib/weather/types.ak. Shared vectors in ./data.test.ts are also
// decoded on-chain (on-chain/lib/weather/vectors.test.ak). Change both sides
// together.

/** A weather policy. Times are POSIX ms; amounts in the payout token's smallest unit. */
export type WeatherPolicy = {
  /** Precision-5 geohash, e.g. "kzf0t" (see `areaOf`). */
  area: string;
  windowStart: number;
  windowEnd: number;
  /** Rainfall over the window below this (tenths of mm) pays the farmer. */
  threshold: number;
  payoutPolicy: string;
  /** Hex asset name. */
  payoutName: string;
  payoutAmount: bigint;
  /** 28-byte payment key hash that receives the payout. */
  farmer: string;
  /** 28-byte payment key hash of the issuer, who may take back a dry-free policy. */
  company: string;
};

/** One committee member's signed rainfall reading for an area and window. */
export type Reading = {
  /** Index of the signer in the Settings `verifiers`. */
  member: number;
  /** This member's rainfall over the window, tenths of mm. */
  rainfall: number;
  /** The member's Ed25519 signature over `weatherMessage(...)` with this rainfall, hex. */
  signature: string;
};

const whole = (name: string, n: number) => {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${name} must be a non-negative whole number`);
};

/** Throws a plain-English error for a policy the contract could never pay. */
export function assertWeatherPolicy(p: WeatherPolicy): void {
  assertArea(p.area);
  whole("window_start", p.windowStart);
  whole("window_end", p.windowEnd);
  if (p.windowEnd <= p.windowStart) throw new Error("The window must end after it starts");
  whole("The threshold", p.threshold);
  if (p.threshold === 0) throw new Error("The threshold must be more than 0");
  if (p.payoutPolicy !== "") assertHex("The payout policy", p.payoutPolicy, 28);
  if (!/^([0-9a-fA-F]{2}){0,32}$/.test(p.payoutName)) throw new Error("The payout name must be up to 32 bytes of hex");
  if (p.payoutAmount <= 0n) throw new Error("The payout must be more than 0");
  assertHex("The farmer's key hash", p.farmer, 28);
  assertHex("The company's key hash", p.company, 28);
}

export function weatherPolicyData(p: WeatherPolicy): Data {
  assertWeatherPolicy(p);
  return mConStr0([
    asciiHex(p.area),
    p.windowStart,
    p.windowEnd,
    p.threshold,
    p.payoutPolicy,
    p.payoutName,
    p.payoutAmount,
    p.farmer,
    p.company,
  ]);
}

/** `Reading { member, rainfall, signature }`. */
function readingData(r: Reading): Data {
  whole("A committee member", r.member);
  whole("Rainfall", r.rainfall);
  assertHex("The reading's signature", r.signature, 64);
  return mConStr0([r.member, r.rainfall, r.signature]);
}

export function payoutRedeemer(readings: Reading[]): Data {
  return mConStr0([readings.map(readingData)]);
}

export function refundRedeemer(readings: Reading[]): Data {
  return mConStr1([readings.map(readingData)]);
}

export const refundAfterTimeoutRedeemer = (): Data => mConStr2([]);

/** An OutputReference: the inline datum that ties a payout output to its policy. */
export function outputReferenceData(ref: { txHash: string; outputIndex: number }): Data {
  assertHex("A transaction hash", ref.txHash, 32);
  return mConStr0([ref.txHash, ref.outputIndex]);
}

type Json = { constructor?: number | bigint; fields?: Json[]; bytes?: string; int?: number | bigint };

/** Decode a policy UTxO's inline datum (CBOR hex). Throws if it is not a valid policy. */
export function decodeWeatherPolicy(cbor: string): WeatherPolicy {
  try {
    const j = deserializeDatum<Json>(cbor);
    if (Number(j.constructor) !== 0 || j.fields?.length !== 9) throw new Error("Unexpected datum shape");
    const f = j.fields;
    const bytes = (i: number) => {
      if (typeof f[i].bytes !== "string") throw new Error("Expected bytes");
      return f[i].bytes as string;
    };
    const int = (i: number) => {
      if (f[i].int === undefined) throw new Error("Expected an integer");
      return BigInt(f[i].int!);
    };
    const areaHex = bytes(0);
    const area = String.fromCharCode(...(areaHex.match(/../g) ?? []).map((h) => parseInt(h, 16)));
    const policy: WeatherPolicy = {
      area,
      windowStart: Number(int(1)),
      windowEnd: Number(int(2)),
      threshold: Number(int(3)),
      payoutPolicy: bytes(4),
      payoutName: bytes(5),
      payoutAmount: int(6),
      farmer: bytes(7),
      company: bytes(8),
    };
    assertWeatherPolicy(policy);
    return policy;
  } catch (error) {
    throw new Error(`Not a weather policy: ${error instanceof Error ? error.message : error}`);
  }
}
