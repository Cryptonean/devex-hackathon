import { describe, expect, it } from "vitest";

import { gate, plainError, quickDemoTerms } from "./steps";

describe("steps", () => {
  it("gates steps by chain time", () => {
    expect(gate(99, 100, 200)).toEqual({ state: "early", at: 100 });
    expect(gate(100, 100, 200)).toEqual({ state: "open", at: 200 });
    expect(gate(199, 100, 200)).toEqual({ state: "open", at: 200 });
    expect(gate(200, 100, 200)).toEqual({ state: "closed", at: 200 });
    expect(gate(5)).toEqual({ state: "open" });
    expect(gate(5, undefined, 10)).toEqual({ state: "open", at: 10 });
    expect(gate(5, 10)).toEqual({ state: "early", at: 10 });
  });

  it("quickDemoTerms matches the preset", () => {
    const now = 1_765_000_000_000;
    expect(quickDemoTerms(now)).toEqual({
      payoutPerBag: 20_000_000n,
      upfrontPerBag: 12_000_000n,
      vestMs: 300_000,
      claimFromMs: 60_000,
      claimUntilMs: 600_000,
      sellBy: now + 600_000,
    });
  });

  it("maps a wallet shortfall to a plain sentence", () => {
    const shortfall = Object.assign(new Error("INSUFFICIENT_FUNDS: lovelace"), {
      code: "INSUFFICIENT_FUNDS",
      details: { unit: "lovelace", missing: 5n },
    });
    expect(plainError(shortfall)).toBe("This wallet needs more test ADA");
    const tusd = Object.assign(new Error("x"), { code: "INSUFFICIENT_FUNDS", details: { unit: "ab".repeat(30) } });
    expect(plainError(tusd)).toBe("This wallet needs more tUSD");
    expect(plainError(new Error("This code was already used: the bag may be fake"))).toBe(
      "This code was already used: the bag may be fake",
    );
    expect(plainError(new Error("socket hang up"))).toBe("Something went wrong: socket hang up");
    expect(plainError("boom")).toBe("Something went wrong: boom");
  });
});
