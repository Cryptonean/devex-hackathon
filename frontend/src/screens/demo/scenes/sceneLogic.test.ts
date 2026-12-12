import { describe, expect, it } from "vitest";

import type { Committee } from "../../../lib/committee";
import { bagOf, barSegments, paySplit, punchesFor, revealedCount, revealOrder, shortHexes, timeAfter } from "./sceneLogic";

const committee: Committee = {
  quorum: 2,
  members: [
    { member: 0, name: "Photo AI", vote: "approve", reasons: ["Seed did not sprout."] },
    { member: 1, name: "Satellite", vote: "approve", reasons: ["No green-up."] },
    { member: 2, name: "Weather and records", vote: "abstain", reasons: ["Enough rain fell."] },
  ],
};
const votes = [
  { member: 0, signature: "aa" },
  { member: 1, signature: "bb" },
];

describe("the pixel reveal", () => {
  it("visits every pixel once, scattered, the same way each time", () => {
    const order = revealOrder(4096);
    expect([...order].sort((a, b) => a - b)).toEqual(Array.from({ length: 4096 }, (_, i) => i));
    expect(order.slice(0, 10)).not.toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(revealOrder(4096)).toEqual(order);
  });

  it("reveals in proportion to the time gone, never past the ends", () => {
    expect(revealedCount(-5, 2500, 4096)).toBe(0);
    expect(revealedCount(1250, 2500, 4096)).toBe(2048);
    expect(revealedCount(9000, 2500, 4096)).toBe(4096);
  });
});

describe("the timeline", () => {
  it("says how long after planting the scene was taken", () => {
    const planted = Date.UTC(2026, 8, 1);
    expect(timeAfter(planted, "2026-10-27")).toBe("8 weeks later");
    expect(timeAfter(planted, "2026-09-11")).toBe("10 days later");
    expect(timeAfter(planted, "2026-08-20")).toBeUndefined();
    expect(timeAfter(planted, "not a date")).toBeUndefined();
  });
});

describe("the tag's punches", () => {
  it("punches each shown member that signed", () => {
    expect(punchesFor(committee, votes, 3, false)).toEqual(["on", "on", "off"]);
  });

  it("waits for members not shown yet, and for all while the claim runs", () => {
    expect(punchesFor(committee, votes, 1, false)).toEqual(["on", "wait", "wait"]);
    expect(punchesFor(undefined, [], 0, true)).toEqual(["wait", "wait", "wait"]);
    expect(punchesFor(undefined, [], 0, false)).toEqual(["off", "off", "off"]);
  });
});

describe("the payout split", () => {
  const t = (n: number) => BigInt(n) * 1_000_000n;

  it("splits into now and vesting, and keeps the rest locked for the other bags", () => {
    expect(paySplit(t(20), t(12), t(160))).toEqual({ now: t(12), vesting: t(8), locked: t(140), otherBags: 7n });
  });

  it("never pays more now than the payout, and leaves the bag count out when it can't be told", () => {
    expect(paySplit(t(20), t(30), t(50))).toEqual({ now: t(20), vesting: 0n, locked: t(30), otherBags: undefined });
    expect(paySplit(t(20), t(12), t(20)).otherBags).toBeUndefined();
  });
});

describe("the deposit bar", () => {
  it("splits in proportion, keeps a small part visible, and fills the bar", () => {
    const segs = barSegments([12n, 8n, 140n], 160, 10);
    expect(segs[0]![0]).toBe(0);
    expect(segs[1]![1]).toBeGreaterThan(9);
    const [lastAt, lastLen] = segs[2]!;
    expect(lastAt + lastLen).toBeCloseTo(160);
    expect(segs[2]![1]).toBeGreaterThan(segs[0]![1]);
  });
});

describe("display lines", () => {
  it("shortens a script hash inside a sentence", () => {
    const hash = "f762c8320a1b2c3d4e5f60718293a4b5c6d7e8f9012345678948b5aa";
    expect(shortHexes(`Refused by script ${hash}: covers can't be moved`)).toBe(
      "Refused by script f762c8…48b5aa: covers can't be moved",
    );
  });

  it("finds the bag in the tag's rows", () => {
    expect(bagOf([["Lot", "GreenSeed 26-A"], ["Bag", "1 of 8"]])).toBe("1 of 8");
    expect(bagOf([["Lot", "GreenSeed 26-A"]])).toBeUndefined();
  });
});
