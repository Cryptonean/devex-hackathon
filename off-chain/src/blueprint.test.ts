import { describe, expect, it } from "vitest";

import { type Blueprint, findValidator } from "./blueprint.js";

const BLUEPRINT: Blueprint = {
  validators: [
    { title: "furrow.furrow.mint", compiledCode: "aa" },
    { title: "furrow.furrow.spend", compiledCode: "bb" },
  ],
};

describe("findValidator", () => {
  it("finds a validator by its full title or its <validator>.<purpose> suffix", () => {
    expect(findValidator(BLUEPRINT, "furrow.furrow.mint")).toBe("aa");
    expect(findValidator(BLUEPRINT, "furrow.spend")).toBe("bb");
  });

  it("does not match a suffix that starts in the middle of a name", () => {
    expect(() => findValidator(BLUEPRINT, "row.spend")).toThrow(/not found/);
  });

  it("names the validators it knows when the one asked for is missing", () => {
    expect(() => findValidator(BLUEPRINT, "furrow.withdraw")).toThrow(
      'Validator "furrow.withdraw" not found in blueprint. Available: furrow.furrow.mint, furrow.furrow.spend',
    );
  });
});
