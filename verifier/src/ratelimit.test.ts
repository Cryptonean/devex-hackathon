import { describe, expect, it } from "vitest";

import { ipNetwork, RateLimit } from "./ratelimit.js";

describe("ipNetwork", () => {
  it("keys IPv6 by its /64 and IPv4 by its address", () => {
    expect(ipNetwork("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(ipNetwork("2001:db8:1:2:bbbb:cccc:dddd:eeee")).toBe("2001:db8:1:2::/64");
    expect(ipNetwork("2001:DB8:0001:0002::")).toBe("2001:db8:1:2::/64");
    expect(ipNetwork("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipNetwork("2001:db8:1:3::1")).toBe("2001:db8:1:3::/64");
    expect(ipNetwork("::1")).toBe("0:0:0:0::/64");
    expect(ipNetwork("1.2.3.4")).toBe("1.2.3.4");
    expect(ipNetwork("::ffff:1.2.3.4")).toBe("1.2.3.4");
    expect(ipNetwork("unknown")).toBe("unknown");
  });
});

describe("per-visitor rate limit", () => {
  it("allows up to the limit in the window, then refuses, then allows again", () => {
    const limit = new RateLimit({ max: 2, windowMs: 1_000 });
    expect(limit.allow("a", 0)).toBe(true);
    expect(limit.allow("a", 10)).toBe(true);
    expect(limit.allow("a", 20)).toBe(false);
    expect(limit.allow("b", 20)).toBe(true); // another visitor
    expect(limit.allow("a", 1_011)).toBe(true); // the first hit left the window
  });

  it("keeps memory bounded", () => {
    const limit = new RateLimit({ max: 1, windowMs: 1_000, maxKeys: 3 });
    for (const k of ["a", "b", "c", "d"]) limit.allow(k, 0);
    expect(limit.allow("a", 1)).toBe(true); // "a" was dropped as the oldest key
  });
});
