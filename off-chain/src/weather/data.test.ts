import { serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { publicKeyOf, signWith, verifySignature } from "../furrow/codes.js";
import * as d from "./data.js";
import { areaOf, weatherMessage } from "./message.js";

// These bytes are also checked on-chain (on-chain/lib/weather/vectors.test.ak),
// and the signatures are the fixtures of on-chain/lib/weather/testkit.ak.
// Change both sides together.

const cbor = (data: unknown) => serializeData(data as never);
// The test committee: members 0 and 1 are the seeds 0x05.. and 0x06...
const VERIFIER_SEED = "05".repeat(32);
const MEMBER_1_SEED = "06".repeat(32);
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
// Member 1's own figures: 9.5 mm (dry) and 48.0 mm (wet).
const DRY_SIGNATURE_1 =
  "94097bd00f301f5ee973e66127fbaf059d95e6dbe48820e4bba2745924394b83d5984694e570c33d96053e086d176c1879ab79b40b0da266735367e86050120e";
const WET_SIGNATURE_1 =
  "061a3d51b015232c9ee666a792a3546c58cc939b9390021cb943aea231c16a9aff21e8b57491556fbc03b1fbc960be3e2c2a40222d9891100c55e7f0e8689f03";
const DRY: d.Reading[] = [
  { member: 0, rainfall: 120, signature: DRY_SIGNATURE },
  { member: 1, rainfall: 95, signature: DRY_SIGNATURE_1 },
];
const WET: d.Reading[] = [
  { member: 0, rainfall: 450, signature: WET_SIGNATURE },
  { member: 1, rainfall: 480, signature: WET_SIGNATURE_1 },
];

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
    expect(cbor(d.payoutRedeemer(DRY))).toBe(
      `d8799f9fd8799f0018785840${DRY_SIGNATURE}ffd8799f01185f5840${DRY_SIGNATURE_1}ffffff`,
    );
    expect(cbor(d.refundRedeemer(WET))).toBe(
      `d87a9f9fd8799f001901c25840${WET_SIGNATURE}ffd8799f011901e05840${WET_SIGNATURE_1}ffffff`,
    );
    expect(cbor(d.refundAfterTimeoutRedeemer())).toBe("d87b80");
  });

  it("refuses data that is not a valid policy", () => {
    expect(() => d.decodeWeatherPolicy("d87980")).toThrow(/Not a weather policy/);
    expect(() => d.weatherPolicyData({ ...POLICY, area: "s8p6" })).toThrow(/geohash/);
    expect(() => d.weatherPolicyData({ ...POLICY, farmer: "bb" })).toThrow(/farmer/);
    expect(() => d.weatherPolicyData({ ...POLICY, windowEnd: POLICY.windowStart })).toThrow(/window/);
    expect(() => d.weatherPolicyData({ ...POLICY, payoutAmount: 0n })).toThrow(/payout/);
    expect(() => d.payoutRedeemer([{ member: 0, rainfall: -1, signature: DRY_SIGNATURE }])).toThrow(/Rainfall/);
    expect(() => d.payoutRedeemer([{ member: -1, rainfall: 1, signature: DRY_SIGNATURE }])).toThrow(/member/);
  });
});

describe("weather reading message", () => {
  it("is built exactly as on-chain", () => {
    expect(weatherMessage(SCRIPT, "s8p61", 1_000_000, 2_000_000, 120)).toBe(
      "7365656470726f6f662d776561746865722d7631888888888888888888888888888888888888888888888888888888887a0120f9afef8fc2ca17567a6e7a87f42bc04115741da41d6f3d6f27042683ae00000000000f424000000000001e84800000000000000078",
    );
  });

  it("signs the on-chain fixtures with the test committee", async () => {
    const message = weatherMessage(SCRIPT, "s8p61", 1_000_000, 2_000_000, 120);
    expect(await signWith(VERIFIER_SEED, message)).toBe(DRY_SIGNATURE);
    expect(await signWith(MEMBER_1_SEED, weatherMessage(SCRIPT, "s8p61", 1_000_000, 2_000_000, 95))).toBe(
      DRY_SIGNATURE_1,
    );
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
