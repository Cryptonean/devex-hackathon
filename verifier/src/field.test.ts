import { describe, expect, it } from "vitest";

import { isDemoFarm } from "./field.js";

describe("the demo farm's pin", () => {
  const demo = { lat: 0.34496, lon: 32.71154 };
  it("is recognised when an activation pins the demo farm", () => {
    expect(isDemoFarm({ lat: 0.34496, lon: 32.71154 }, demo)).toBe(true);
  });
  it("is not confused with a real field nearby", () => {
    expect(isDemoFarm({ lat: 0.34506, lon: 32.71154 }, demo)).toBe(false);
    expect(isDemoFarm({ lat: 1.2, lon: 36.8 }, demo)).toBe(false);
  });
});
