import { describe, expect, it } from "vitest";

import { type BagLabel, decodeLabel, encodeLabel } from "./label";

const hash = (byte: string) => byte.repeat(32);
const batchName = "ab".repeat(32);
const code = "0123456789abcdef0123456789abcdef";
const label = (index: number): BagLabel => ({
  batchName,
  index,
  code,
  proof: [hash("01"), hash("fe"), hash("7c")],
});
const NOT_A_LABEL = "This is not a Seedproof bag label";

describe("bag labels", () => {
  it("round-trips a label", () => {
    for (const index of [0, 7]) {
      const text = encodeLabel(label(index));
      expect(text.startsWith(`SP1-${batchName}-${index}-${code}-`)).toBe(true);
      expect(decodeLabel(text)).toEqual(label(index));
    }
  });

  it("accepts surrounding spaces and upper case", () => {
    const text = encodeLabel(label(3));
    const [, name, index, bagCode, ...proof] = text.split("-");
    const shouted = ["sp1", name.toUpperCase(), index, bagCode.toUpperCase(), proof.join("-")].join("-");
    expect(decodeLabel(`  \n${shouted}\t `)).toEqual(label(3));
  });

  it("rejects tampered and malformed labels", () => {
    const good = encodeLabel(label(2));
    const proofPart = good.split("-").slice(4).join("-");
    const bad = [
      good.replace(/^SP1/, "SP2"),
      `SP1-${batchName}-2-${code.slice(1)}-${proofPart}`,
      `SP1-${batchName}-2-${code}-${proofPart}AAAA`,
      `SP1-${batchName}--1-${code}-${proofPart}`,
      `SP1-${batchName}-2-${code}`,
      "",
      "hello",
    ];
    for (const text of bad) expect(() => decodeLabel(text), text).toThrow(NOT_A_LABEL);
  });
});
