import { describe, expect, it } from "vitest";

// The library's own encoders, from the off-chain package's dependencies: the
// frontend's copies must match them exactly.
import * as lib from "../../../off-chain/node_modules/@contracts-library/meshjs/dist/cip113/index.js";
import {
  baseSpendRedeemer,
  explainFailure,
  farmerKeyHashFrom,
  lenderSentence,
  plgIndex,
  transferAct,
  transferRedeemer,
} from "./cip113Proof";

// Real preprod values: the CIP-113 programmable logic base, a cover holder's
// CIP-113 wallet (PLB staked to the farmer's key), and the deployer's address.
const PLB = "21eae4e98a24bb6eb826e3f33830c37a7d090bca38610bf6b8fe774d";
const FARMER = "15e3865b7ec201167088178f89989ae0adcde7c1ebe0d60bf8a3e6d2";
const FARMER_CIP113 =
  "addr_test1zqs74e8f3gjtkm4cym3lxwpscda86zgteguxzzlkhrl8wng4uwr9klkzqyt8pzqh37ye3xhq4hx70s0turtqh79rumfqf3lxvj";
const DEPLOYER = "a6bab59d275a7e585b5e83a67fccad756182bdfe5f6d2bfe6e64b3c0";
const DEPLOYER_ADDR =
  "addr_test1qznt4dvayad8ukzmt6p6vl7v446krq4ale0k62l7dejt8syza3t2lk22ykxpfxyugkp4lztwpp2xjua9tuue2gfvwqdst0ys88";

describe("CIP-113 transfer redeemers", () => {
  it("match @contracts-library/meshjs", () => {
    expect(baseSpendRedeemer(3, 1)).toEqual(lib.baseSpendRedeemer(3, 1));
    expect(transferAct()).toEqual(lib.transferAct());
    expect(transferRedeemer([2])).toEqual(lib.transferRedeemer([{ nodeIdx: 2 }]));
  });

  it("finds the dispatcher's place in ledger order", () => {
    const hashes = ["cc".repeat(28), "0a".repeat(28), "41".repeat(28)];
    for (const target of hashes) {
      const expected = lib.withdrawalIndexOf(
        hashes.map((hash) => ({ hash, isScript: true })),
        { hash: target, isScript: true },
      );
      expect(plgIndex(hashes, target)).toBe(expected);
    }
    expect(() => plgIndex(hashes, "ff".repeat(28))).toThrow(/not among/);
  });
});

describe("farmerKeyHashFrom", () => {
  it("reads a key hash, a CIP-113 wallet and a plain address", () => {
    expect(farmerKeyHashFrom(` ${FARMER.toUpperCase()} `, PLB)).toBe(FARMER);
    expect(farmerKeyHashFrom(FARMER_CIP113, PLB)).toBe(FARMER);
    expect(farmerKeyHashFrom(DEPLOYER_ADDR, PLB)).toBe(DEPLOYER);
  });

  it("refuses anything else in plain words", () => {
    expect(() => farmerKeyHashFrom("hello", PLB)).toThrow(/Paste a preprod address/);
    expect(() => farmerKeyHashFrom("addr_test1qqqq", PLB)).toThrow(/not a valid address/);
    // Another script's address, staked to the farmer: not a CIP-113 wallet.
    expect(() => farmerKeyHashFrom(FARMER_CIP113, "00".repeat(28))).toThrow(/belongs to a script/);
  });
});

describe("explainFailure", () => {
  it("reads a script refusal like the one preprod gives", () => {
    const cause = new Error(
      "Reward[1] failed: Error evaluated\nscript: 41b722d3bbc581ddd5ea2462cc8cabcb5eb2664c1b6788f36ce231b6\nspent budget: { mem: 51245, steps: 16155574 }",
    );
    const error = Object.assign(new Error(`withdrawal: script evaluation failed: ${cause.message}`, { cause }), {
      code: "EVALUATION_FAILED",
    });
    const out = explainFailure(error);
    expect(out).toMatchObject({
      kind: "refused",
      line: "withdrawal: script evaluation failed: Reward[1] failed: Error evaluated",
      script: "41b722d3bbc581ddd5ea2462cc8cabcb5eb2664c1b6788f36ce231b6",
    });
    if (out.kind === "refused") expect(out.detail.split("\n").filter((l) => l.startsWith("script:"))).toHaveLength(1);
  });

  it("keeps other failures apart", () => {
    const error = Object.assign(new Error("The available UTxOs cannot pay for the transaction"), { code: "INSUFFICIENT_FUNDS" });
    expect(explainFailure(error)).toEqual({ kind: "failed", message: "The available UTxOs cannot pay for the transaction" });
  });
});

describe("lenderSentence", () => {
  const short = (b: string) => b.slice(0, 4);
  it("says what the farmer holds", () => {
    expect(lenderSentence([], short)).toBe("This farmer holds no active Seedproof cover.");
    expect(lenderSentence([{ batch: "abcdef", bag: 2, claimUntil: 0 }], short)).toBe(
      "This farmer holds 1 active Seedproof cover: bag 3 of batch abcd.",
    );
    expect(
      lenderSentence(
        [
          { batch: "abcdef", bag: 0, claimUntil: 0 },
          { batch: "123456", bag: 4, claimUntil: 0 },
        ],
        short,
      ),
    ).toBe("This farmer holds 2 active Seedproof covers: bag 1 of batch abcd; bag 5 of batch 1234.");
  });
});
