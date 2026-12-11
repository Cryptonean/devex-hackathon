import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { publicKeyOf, signWith, verifySignature } from "../furrow/codes.js";
import * as d from "./data.js";
import { areaOf, weatherMessage } from "./message.js";

// These bytes are also checked on-chain (on-chain/lib/weather/vectors.test.ak),
// and the signatures are the fixtures of on-chain/lib/weather/testkit.ak.
// Change both sides together.

const cbor = (data: unknown) => serializeData(data as never);
const VERIFIER_SEED = "05".repeat(32);
const SCRIPT = "88".repeat(28);
const POLICY: d.WeatherPolicy = {
  area: "s8p61",
  windowStart: 1_000_000,
  windowEnd: 2_000_000,
  threshold: 300,
  payoutPolicy: "33".repeat(28),
  payoutName: "55534454",
  payoutAmount: 10_000_000n,
  farmer: "bb".repeat(28),
  company: "cc".repeat(28),
};
const DRY_SIGNATURE =
  "01e36b728399b3195ed657baaa6b08375c9b3455102743d9713c566424faae281b09c64ea404a46a785ed41f02a1a9aefac3f5328f179b8da9fb9e7d9287160f";
const WET_SIGNATURE =
  "dc490aaaba574b328900d5ee51e45a6582c70153eaa98fb1ebc8e793a496dec7aecb192d5041e04e88bacdf10573cbe35d1c72588825543ee608307354b95605";

describe("weather data matches the on-chain vectors", () => {
  it("encodes and decodes a policy", () => {
    const bytes = cbor(d.weatherPolicyData(POLICY));
    expect(bytes).toBe(
      "d8799f4573387036311a000f42401a001e848019012c581c3333333333333333333333333333333333333333333333333333333344555344541a00989680581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb581cccccccccccccccccccccccccccccccccccccccccccccccccccccccccff",
    );
    expect(d.decodeWeatherPolicy(bytes)).toEqual(POLICY);
  });

  it("encodes the output reference tag and the redeemers", () => {
    expect(cbor(d.outputReferenceData({ txHash: "00".repeat(32), outputIndex: 1 }))).toBe(
      "d8799f5820000000000000000000000000000000000000000000000000000000000000000001ff",
    );
    expect(cbor(d.payoutRedeemer({ rainfall: 120, signature: DRY_SIGNATURE }))).toBe(
      `d8799f18785840${DRY_SIGNATURE}ff`,
    );
    expect(cbor(d.refundRedeemer({ rainfall: 450, signature: WET_SIGNATURE }))).toBe(
      `d87a9f1901c25840${WET_SIGNATURE}ff`,
    );
    expect(cbor(d.refundAfterTimeoutRedeemer())).toBe("d87b80");
  });

  it("refuses data that is not a valid policy", () => {
    expect(() => d.decodeWeatherPolicy("d87980")).toThrow(/Not a weather policy/);
    expect(() => d.weatherPolicyData({ ...POLICY, area: "s8p6" })).toThrow(/geohash/);
    expect(() => d.weatherPolicyData({ ...POLICY, farmer: "bb" })).toThrow(/farmer/);
    expect(() => d.weatherPolicyData({ ...POLICY, windowEnd: POLICY.windowStart })).toThrow(/window/);
    expect(() => d.weatherPolicyData({ ...POLICY, payoutAmount: 0n })).toThrow(/payout/);
    expect(() => d.payoutRedeemer({ rainfall: -1, signature: DRY_SIGNATURE })).toThrow(/Rainfall/);
  });
});

describe("weather reading message", () => {
  it("is built exactly as on-chain", () => {
    expect(weatherMessage(SCRIPT, "s8p61", 1_000_000, 2_000_000, 120)).toBe(
      "7365656470726f6f662d776561746865722d7631888888888888888888888888888888888888888888888888888888887a0120f9afef8fc2ca17567a6e7a87f42bc04115741da41d6f3d6f27042683ae00000000000f424000000000001e84800000000000000078",
    );
  });

  it("signs the on-chain fixtures with the test verifier", async () => {
    const message = weatherMessage(SCRIPT, "s8p61", 1_000_000, 2_000_000, 120);
    expect(await signWith(VERIFIER_SEED, message)).toBe(DRY_SIGNATURE);
    const key = await publicKeyOf(VERIFIER_SEED);
    expect(await verifySignature(key, message, DRY_SIGNATURE)).toBe(true);
    const other = weatherMessage("99".repeat(28), "s8p61", 1_000_000, 2_000_000, 120);
    expect(await verifySignature(key, other, DRY_SIGNATURE)).toBe(false);
  });

  it("refuses bad input", () => {
    expect(() => weatherMessage(SCRIPT, "S8P61", 0, 1, 0)).toThrow(/geohash/);
    expect(() => weatherMessage(SCRIPT, "s8p61", 0, 1, 1.5)).toThrow(/Rainfall/);
    expect(() => weatherMessage("88", "s8p61", 0, 1, 0)).toThrow(/script hash/);
  });
});

describe("areaOf", () => {
  it("gives the precision-5 geohash", () => {
    expect(areaOf(57.64911, 10.40744)).toBe("u4pru");
    expect(areaOf(0.354, 32.755)).toBe("s8p61");
    expect(areaOf(-33.8688, 151.2093)).toBe("r3gx2");
  });

  it("refuses points off the globe", () => {
    expect(() => areaOf(91, 0)).toThrow(/Latitude/);
    expect(() => areaOf(0, Number.NaN)).toThrow(/Longitude/);
  });
});
