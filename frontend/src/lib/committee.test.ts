import { describe, expect, it } from "vitest";

import type { ClaimResult } from "./claim";
import { canPay, fetchReadings, quorumLine, readingLines, voteLabel } from "./committee";

const committee = {
  quorum: 2,
  members: [
    { member: 0 as const, name: "Photo AI", vote: "approve" as const, reasons: ["The photo shows seed that did not sprout."] },
    { member: 1 as const, name: "Satellite", vote: "approve" as const, reasons: ["No green-up after planting."] },
    { member: 2 as const, name: "Weather and records", vote: "abstain" as const, reasons: ["Only 1 claim in this batch."] },
  ],
};
const votes = [
  { member: 0, signature: "aa".repeat(64) },
  { member: 1, signature: "bb".repeat(64) },
];
const claim: ClaimResult = {
  id: "c1",
  decision: "approved",
  reasons: [],
  evidence: "ee".repeat(32),
  validUntil: 2_000,
  committee,
  votes,
};

describe("the committee's votes", () => {
  it("says how many signed and what follows", () => {
    expect(quorumLine(committee, votes)).toBe("2 of 3 signed → payout");
    expect(quorumLine(committee, votes.slice(0, 1))).toBe("1 of 3 signed: 2 needed → manual review");
    expect(quorumLine(committee, [])).toBe("0 of 3 signed: 2 needed → manual review");
  });

  it("says when one reject vetoes the claim", () => {
    const vetoed = {
      ...committee,
      members: committee.members.map((m) => (m.member === 1 ? { ...m, vote: "reject" as const } : m)),
    };
    expect(quorumLine(vetoed, [])).toBe("Satellite rejects: one reject vetoes the claim, so no one signs → manual review");
  });

  it("names each vote plainly", () => {
    expect(voteLabel("approve")).toBe("Approves");
    expect(voteLabel("reject")).toBe("Rejects");
    expect(voteLabel("abstain")).toBe("Abstains");
  });

  it("pays only with a quorum of votes that has not expired", () => {
    expect(canPay(claim, 1_000)).toBe(true);
    expect(canPay(claim, 2_000)).toBe(false);
    expect(canPay({ ...claim, votes: votes.slice(0, 1) }, 1_000)).toBe(false);
    expect(canPay({ ...claim, decision: "manual_review" }, 1_000)).toBe(false);
    // A claim answered before the committee existed has no votes.
    expect(canPay({ ...claim, committee: undefined, votes: undefined, verdict: "aa" }, 1_000)).toBe(false);
  });
});

describe("weather readings, one per member", () => {
  it("shows each member's rainfall against the threshold, and the count", () => {
    const lines = readingLines(
      [
        { member: 0, rainfall: 169, signature: "aa" },
        { member: 1, rainfall: 34, signature: "bb" },
        { member: 2, rainfall: 250, signature: "cc" },
      ],
      200,
    );
    expect(lines).toEqual([
      "Photo AI (Open-Meteo): 16.9 mm, under 20 mm",
      "Satellite (NASA POWER): 3.4 mm, under 20 mm",
      "Weather and records (mean of the sources): 25 mm, not under 20 mm",
      "2 of 3 readings under 20 mm: 2 needed → payout",
    ]);
  });

  it("says when too few readings are dry", () => {
    const lines = readingLines([{ member: 0, rainfall: 10, signature: "aa" }], 200);
    expect(lines.at(-1)).toBe("1 of 1 reading under 20 mm: 2 needed → no payout");
  });

  it("fetches the readings for an area and window", async () => {
    let url = "";
    const fakeFetch = (async (u: string) => {
      url = u;
      return new Response(JSON.stringify({ area: "kzf0q", readings: [{ member: 1, rainfall: 34, signature: "bb" }], note: "Demo reading" }));
    }) as typeof fetch;
    const r = await fetchReadings({ area: "kzf0q", windowStart: 1, windowEnd: 2 }, { fetch: fakeFetch, baseUrl: "http://v" });
    expect(url).toBe("http://v/api/weather/reading?area=kzf0q&windowStart=1&windowEnd=2");
    expect(r).toEqual({ readings: [{ member: 1, rainfall: 34, signature: "bb" }], note: "Demo reading" });
  });

  it("refuses an answer without readings", async () => {
    const fakeFetch = (async () => new Response(JSON.stringify({ rainfall: 10 }))) as typeof fetch;
    await expect(fetchReadings({ area: "kzf0q", windowStart: 1, windowEnd: 2 }, { fetch: fakeFetch, baseUrl: "http://v" })).rejects.toThrow(
      "cannot read",
    );
  });
});
