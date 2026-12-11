import { memberSeed, publicKeyOf } from "devex-hackathon-off-chain";
import { describe, expect, it } from "vitest";

import { committeeInfo, MEMBERS, QUORUM } from "./committee.js";

const SEED = "07".repeat(32);

describe("committee", () => {
  it("has three members, quorum 2", () => {
    expect(MEMBERS.map((m) => [m.member, m.name])).toEqual([
      [0, "Photo AI"],
      [1, "Satellite"],
      [2, "Weather and records"],
    ]);
    expect(QUORUM).toBe(2);
  });

  it("gives each member its own key from the one seed", async () => {
    const info = await committeeInfo(SEED);
    expect(info.quorum).toBe(2);
    expect(info.members).toHaveLength(3);
    for (const m of info.members) {
      expect(m.publicKey).toBe(await publicKeyOf(memberSeed(SEED, m.member)));
      expect(m.evidence.length).toBeGreaterThan(0);
    }
    expect(new Set(info.members.map((m) => m.publicKey)).size).toBe(3);
    expect(info.members.map((m) => m.publicKey)).not.toContain(await publicKeyOf(SEED));
  });
});
