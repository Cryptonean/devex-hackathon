import { describe, expect, it } from "vitest";

import { parseRecordedRun, type Steps } from "../../../lib/replay";
import { BEATS } from "./beats";
import sample from "./fixture.json";
import { chipsOf, liveData, railOf, replayData, sendsNothing, termsOf, waitLine } from "./playerLogic";

const run = parseRecordedRun(sample);
const at = (id: string) => BEATS.findIndex((b) => b.id === id);
const HASH = "ab".repeat(32);

describe("the data a beat plays with", () => {
  it("shows a replay's steps only up to the beat's own step", () => {
    expect(replayData(run, -1).steps).toEqual({});
    expect(Object.keys(replayData(run, at("1.2")).steps)).toEqual(["fund", "register"]);
    expect(Object.keys(replayData(run, at("2.4")).steps).at(-1)).toBe("weather");
    expect(replayData(run, at("5.4")).replay).toBe(true);
  });

  it("uses the run's terms, or the demo's own before the batch exists", () => {
    expect(termsOf(run)).toEqual({ payoutPerBag: 20_000_000n, upfrontPerBag: 12_000_000n });
    expect(termsOf({})).toEqual({ payoutPerBag: 20_000_000n, upfrontPerBag: 12_000_000n });
    expect(liveData({}, {}).replay).toBe(false);
  });
});

describe("the On chain chips", () => {
  it("lists each step of the chapter whose transaction is out, in order", () => {
    const steps: Steps = { activate1: { status: "sent", txHash: HASH }, activate2: { status: "running" }, weather: { status: "done", txHash: HASH } };
    expect(chipsOf(2, steps).map((c) => c.label)).toEqual(["Activation 1", "Rain cover"]);
    expect(chipsOf(2, {})).toEqual([]);
  });

  it("knows chapter 3 sends nothing", () => {
    expect(sendsNothing(3)).toBe(true);
    expect(sendsNothing(1)).toBe(false);
    expect(chipsOf(3, run.steps)).toEqual([]);
  });

  it("leaves out a skipped step (no transaction)", () => {
    expect(chipsOf(2, { weather: { status: "skipped" } })).toEqual([]);
  });
});

describe("the rail", () => {
  it("marks the chapter on screen current and the finished ones done", () => {
    const rail = railOf(2, replayData(run, at("2.2")).steps);
    expect(rail.map((c) => c.state)).toEqual(["done", "current", "upcoming", "upcoming", "upcoming"]);
    // 2.2 is activation 1's "sent" beat: its transaction is out, not yet in a block.
    expect(rail[1].dots.map((d) => d.status)).toEqual(["sent", undefined, undefined]);
  });

  it("never shows a step's result before its beat in a replay", () => {
    expect(replayData(run, at("1.2")).steps.register).toEqual({ status: "running" });
    expect(replayData(run, at("1.3")).steps.register?.txHash).toBe(run.steps.register.txHash);
    expect(replayData(run, at("4.1")).steps.claim?.claim).toBeUndefined();
    expect(replayData(run, at("4.2")).steps.claim?.claim).toBeDefined();
    expect(replayData(run, at("3.2")).steps.transfer).toEqual({ status: "running" }); // "after" 3.1, a start beat
    expect(chipsOf(2, replayData(run, at("2.1")).steps)).toEqual([]);
  });

  it("counts a sent transaction as over, a running step not", () => {
    expect(railOf(5, { fund: { status: "done" }, register: { status: "sent" } })[0].state).toBe("done");
    expect(railOf(5, { fund: { status: "done" }, register: { status: "running" } })[0].state).toBe("upcoming");
  });
});

describe("the live run's waiting line", () => {
  it("counts down to a window the chain will open", () => {
    expect(waitLine({ claim: { status: "waiting", opensAt: 42_000 } }, 0)).toBe("Waiting for the claim window: opens in 42 s");
  });

  it("falls back to the step's note, and says nothing when no step waits", () => {
    expect(waitLine({ weatherPaid: { status: "waiting", note: "Waiting for the rain window to end" } }, 0)).toBe("Waiting for the rain window to end");
    expect(waitLine({ claim: { status: "waiting", opensAt: 1_000, note: "Opening" } }, 5_000)).toBe("Opening");
    expect(waitLine({ fund: { status: "running" } }, 0)).toBeUndefined();
  });
});
