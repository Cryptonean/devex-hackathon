import { stringToHex } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { assertTerms, type BatchTerms, valueAfterPayout } from "./contract.js";
import { furrowSettingsData, type FurrowParams } from "./data.js";

const UNIT = "33".repeat(28) + stringToHex("tUSD");
const TERMS: BatchTerms = {
  payoutPerBag: 2_000n,
  upfrontPerBag: 1_200n,
  vestMs: 60_000,
  sellBy: 2_000_000,
  claimFromMs: 0,
  claimUntilMs: 500_000,
};

describe("paying a claim from a batch", () => {
  it("takes the payout from the deposit", () => {
    expect(valueAfterPayout({ lovelace: 2n, [UNIT]: 4_000n }, UNIT, 2_000n)).toEqual({
      lovelace: 2n,
      [UNIT]: 2_000n,
    });
  });

  it("drops the stablecoin entry when the last payout empties the deposit", () => {
    expect(valueAfterPayout({ lovelace: 2n, [UNIT]: 2_000n }, UNIT, 2_000n)).toEqual({
      lovelace: 2n,
    });
  });

  it("refuses a payout the deposit cannot cover", () => {
    expect(() => valueAfterPayout({ lovelace: 2n, [UNIT]: 1_999n }, UNIT, 2_000n)).toThrow();
  });
});

describe("batch terms", () => {
  const now = 1_000_000;
  it("accepts sensible terms, including all upfront or all vested", () => {
    expect(() => assertTerms(TERMS, now)).not.toThrow();
    expect(() => assertTerms({ ...TERMS, upfrontPerBag: 0n }, now)).not.toThrow();
    expect(() => assertTerms({ ...TERMS, upfrontPerBag: 2_000n }, now)).not.toThrow();
  });

  it.each([
    ["zero payout", { payoutPerBag: 0n, upfrontPerBag: 0n }],
    ["upfront above payout", { upfrontPerBag: 2_001n }],
    ["negative upfront", { upfrontPerBag: -1n }],
    ["no vesting time", { vestMs: 0 }],
    ["fractional vesting time", { vestMs: 1.5 }],
    ["claims closing before they open", { claimFromMs: 500_000 }],
    ["negative claim start", { claimFromMs: -1 }],
    ["sell-by in the past", { sellBy: now }],
  ])("refuses %s", (_, change) => {
    expect(() => assertTerms({ ...TERMS, ...change }, now)).toThrow();
  });
});

describe("settings", () => {
  const PARAMS: FurrowParams = {
    paused: false,
    feePerBag: 5n,
    feeAddress: { payment: { kind: "key", hash: "dd".repeat(28) } },
    stablePolicy: "33".repeat(28),
    stableName: stringToHex("tUSD"),
    verifiers: ["6e".repeat(32), "8a".repeat(32), "ea".repeat(32)],
    quorum: 2,
  };

  it("accepts a committee of one with quorum 1", () => {
    expect(() => furrowSettingsData({ ...PARAMS, verifiers: ["6e".repeat(32)], quorum: 1 })).not.toThrow();
  });

  it.each([
    ["a short verifier key", { verifiers: ["6e".repeat(31), "8a".repeat(32)] }],
    ["no verifier keys", { verifiers: [], quorum: 1 }],
    ["a key listed twice", { verifiers: ["6e".repeat(32), "6E".repeat(32), "ea".repeat(32)] }],
    ["a quorum of 0", { quorum: 0 }],
    ["a quorum larger than the committee", { quorum: 4 }],
    ["a fractional quorum", { quorum: 1.5 }],
    ["a short stablecoin policy", { stablePolicy: "33".repeat(27) }],
    ["ada as the stablecoin", { stablePolicy: "", stableName: "" }],
    ["a negative fee", { feePerBag: -1n }],
    ["a bad fee address", { feeAddress: { payment: { kind: "key" as const, hash: "dd" } } }],
  ])("refuses %s", (_, change) => {
    expect(() => furrowSettingsData({ ...PARAMS, ...change })).toThrow();
  });
});
