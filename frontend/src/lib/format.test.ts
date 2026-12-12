import { describe, expect, it } from "vitest";

import { readableName } from "./format";

describe("readableName", () => {
  it("reads hex that spells plain text as that text", () => {
    expect(readableName("44656d6f206c6f742041")).toBe("Demo lot A");
  });

  it("shortens hex that is not text, such as a batch hash", () => {
    const hash = "b11f9a" + "0".repeat(44) + "249970";
    expect(readableName(hash, 6)).toBe("b11f9a…249970");
  });
});
