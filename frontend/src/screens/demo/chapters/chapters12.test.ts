import { describe, expect, it } from "vitest";

import { protocolFee } from "./chapter1";
import { maskedLabel } from "./chapter2";

describe("protocolFee", () => {
  it("reads the fee the register step reports", () => {
    expect(protocolFee(["160 tUSD locked for 8 bags", "Protocol fee: 0.4 tUSD"])).toBe(400_000n);
    expect(protocolFee(["Protocol fee: 12 tUSD"])).toBe(12_000_000n);
  });

  it("is undefined when the run has not reported one", () => {
    expect(protocolFee(undefined)).toBeUndefined();
    expect(protocolFee(["160 tUSD locked for 8 bags"])).toBeUndefined();
    expect(protocolFee(["Protocol fee: lots tUSD"])).toBeUndefined();
  });
});

describe("maskedLabel", () => {
  it("keeps the label's shape and hides the secret code", () => {
    expect(maskedLabel("e68eeed637f2", 0)).toBe("SP1-e68e…-0-••••");
    expect(maskedLabel(undefined, 1)).toBe("SP1-••••-1-••••");
  });
});
