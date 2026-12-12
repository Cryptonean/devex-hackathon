import { describe, expect, it } from "vitest";

import type { StepId, StepState } from "../../../lib/autoplay";
import type { Steps } from "../../../lib/replay";
import { BEATS, CHAPTERS, cueMet, firstBeat, latestCue, planNext, skippedHere } from "./beats";

const at = (id: string) => BEATS.findIndex((b) => b.id === id);
const s = (status: StepState["status"], extra: Partial<StepState> = {}): StepState => ({ status, ...extra });
const HASH = "ab".repeat(32);

describe("the beats", () => {
  it("cover every step of every chapter, in run order", () => {
    const chapterSteps = CHAPTERS.flatMap((c) => c.steps);
    const beatSteps = [...new Set(BEATS.map((b) => b.step))];
    expect(beatSteps).toEqual(chapterSteps);
    expect(BEATS.map((b) => b.chapter)).toEqual([...BEATS.map((b) => b.chapter)].sort());
  });

  it("keep every caption to 10 words or fewer", () => {
    for (const b of BEATS) expect(b.caption.split(/\s+/).length, b.id).toBeLessThanOrEqual(10);
  });

  it("finds each chapter's first beat", () => {
    expect(BEATS[firstBeat(1)].id).toBe("1.1");
    expect(BEATS[firstBeat(4)].id).toBe("4.1");
  });
});

describe("cues", () => {
  it("waits for a step to really start, not to wait for its window", () => {
    expect(cueMet(at("4.1"), { claim: s("waiting", { opensAt: 1 }) })).toBe(false);
    expect(cueMet(at("4.1"), { claim: s("running") })).toBe(true);
  });

  it("plays a 'sent' beat once the transaction is out", () => {
    expect(cueMet(at("1.3"), { register: s("running") })).toBe(false);
    expect(cueMet(at("1.3"), { register: s("sent", { txHash: HASH }) })).toBe(true);
  });

  it("plays the evidence once the committee has answered", () => {
    expect(cueMet(at("4.2"), { claim: s("running") })).toBe(false);
    const answered: Steps = { claim: s("done", { claim: { id: "c", decision: "approved", reasons: [], evidence: "e" } }) };
    expect(cueMet(at("4.2"), answered)).toBe(true);
    expect(cueMet(at("4.4"), answered)).toBe(true); // "after" beats follow their moment
  });

  it("lets a skipped step through, so a run without a weather keeper does not stall", () => {
    expect(cueMet(at("5.1"), { weatherPaid: s("skipped") })).toBe(true);
    expect(cueMet(at("5.1"), { weatherPaid: s("waiting") })).toBe(false);
  });

  it("tells a claim sent to manual review: its answer is real", () => {
    const review = { id: "c", decision: "manual_review" as const, reasons: [], evidence: "e" };
    expect(skippedHere(at("4.2"), { claim: s("failed", { claim: review }) })).toBe(false);
    expect(skippedHere(at("4.6"), { lot: s("failed") })).toBe(true);
  });

  it("waits for the seed lot's answer, not just its start", () => {
    expect(cueMet(at("4.6"), { lot: s("running") })).toBe(false);
    expect(cueMet(at("4.6"), { lot: s("done") })).toBe(true);
  });

  it("counts the last cue in order", () => {
    expect(latestCue({})).toBe(-1);
    const steps: Partial<Record<StepId, StepState>> = { fund: s("done", { txHash: HASH }), register: s("running") };
    expect(BEATS[latestCue(steps)].id).toBe("1.2");
  });
});

describe("planNext: what plays after a beat", () => {
  const last = BEATS.length - 1;

  it("plays every beat in order, with its line, in a replay (which passes pos + 1)", () => {
    for (let pos = -1; pos < last; pos++) expect(planNext(pos, pos + 1)).toEqual({ index: pos + 1, stale: false });
  });

  it("waits when the next beat's cue has not happened", () => {
    expect(planNext(at("1.2"), at("1.2"))).toBeUndefined();
  });

  it("skips the lines a live run moved past, and plays the current one", () => {
    // The run is at 2.4 while the screen just finished 2.1.
    expect(planNext(at("2.1"), at("2.4"))).toEqual({ index: at("2.2"), stale: true });
    expect(planNext(at("2.3"), at("2.4"))).toEqual({ index: at("2.4"), stale: false });
  });

  it("never skips a kept beat: the refusal and the evidence always play", () => {
    expect(planNext(at("3.2"), at("4.1"))).toEqual({ index: at("3.3"), stale: false });
    expect(planNext(at("4.1"), at("4.5"))).toEqual({ index: at("4.2"), stale: false });
  });

  it("stays inside a chapter the viewer picked, and skips nothing there", () => {
    expect(planNext(at("2.1"), last, 2)).toEqual({ index: at("2.2"), stale: false });
    expect(planNext(at("2.4"), last, 2)).toBeUndefined();
  });

  it("ends after the last beat", () => {
    expect(planNext(last, last)).toBeUndefined();
  });
});
