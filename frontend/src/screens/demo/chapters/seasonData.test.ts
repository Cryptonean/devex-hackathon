import { describe, expect, it } from "vitest";

import { coverRows, drySpell, farmerHolds, rainReadings, refusingScript, seasonMoney } from "./seasonData";

// The lines the runner really writes (lib/committee readingLines, the
// verifier's demo note, liveRun's transfer answer).
const RAIN = [
  "Photo AI (Open-Meteo): 16.9 mm, under 20 mm",
  "Satellite (NASA POWER): 3.4 mm, under 20 mm",
  "Weather and records (mean of the sources): 10.2 mm, under 20 mm",
  "3 of 3 readings under 20 mm: 2 needed → payout",
  "Demo reading: the real rainfall at the demo farm in a past dry spell (2026-06-16 to 2026-06-29), not in this window",
];
const TERMS = { payoutPerBag: 20_000_000n, upfrontPerBag: 12_000_000n };

describe("chapter 3 and 5 data", () => {
  it("reads the refusing script, shortened, and nothing when the answer names none", () => {
    const hash = "f762c832a1b07d1e2c5e4c0cbd4b55e0b6a0f1c9d8e7a6b5c4d348b5";
    expect(refusingScript([`Refused by script ${hash}: covers can't be moved`])).toBe("f762c832…48b5");
    expect(refusingScript(["Refused by script Seedproof: covers can't be moved"])).toBeUndefined();
    expect(refusingScript(undefined)).toBeUndefined();
  });

  it("reads each source's rain and leaves out a source that did not read", () => {
    expect(rainReadings(RAIN)).toEqual([
      { source: "Open-Meteo", mm: 16.9 },
      { source: "NASA POWER", mm: 3.4 },
    ]);
    expect(rainReadings(["Photo AI (Open-Meteo): 20 mm, not under 20 mm"])).toEqual([{ source: "Open-Meteo", mm: 20 }, { source: "NASA POWER" }]);
  });

  it("names the past dry spell only when the verifier's note gives one", () => {
    expect(drySpell(RAIN)).toBe("16 to 29 June 2026");
    expect(drySpell(["… in a past dry spell (2026-06-30 to 2026-07-13), not in this window"])).toBe("30 June to 13 July 2026");
    expect(drySpell(RAIN.slice(0, 4))).toBeUndefined();
  });

  it("pays the rain cover once per policy and gives back every unpaid bag", () => {
    const m = seasonMoney(TERMS, 5_000_000n);
    expect(m).toEqual({ upfront: 12_000_000n, vested: 8_000_000n, rain: 10_000_000n, deposit: 160_000_000n, back: 140_000_000n });
    expect(farmerHolds(m, false, false)).toEqual({ total: 12_000_000n, sub: "12 from the seed claim" });
    expect(farmerHolds(m, true, false)).toEqual({ total: 22_000_000n, sub: "12 claim + 10 rain cover" });
    expect(farmerHolds(m, true, true)).toEqual({ total: 30_000_000n, sub: "12 + 8 claim, 10 rain cover" });
    expect(farmerHolds(m, false, true)).toEqual({ total: 20_000_000n, sub: "12 + 8 claim" });
  });

  it("builds tag rows from known facts only", () => {
    expect(coverRows({}, 20_000_000n, 2)).toEqual([
      ["Bag", "2 of 8"],
      ["Pays", "20 tUSD"],
    ]);
  });
});
