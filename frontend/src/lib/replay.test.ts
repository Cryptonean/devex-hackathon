import { describe, expect, it } from "vitest";

import type { StepState } from "./autoplay";
import {
  fmtClock,
  loadRecordedRun,
  moneyOf,
  parseRecordedRun,
  type RecordedRun,
  recordRun,
  REPLAY_SECONDS,
  REPLAY_TOTAL_MS,
  replayAt,
  replayStartMs,
  STEP_IDS,
  type Steps,
  stepsUpTo,
} from "./replay";

const hash = (c: string) => c.repeat(64);
const allDone = (): Steps => Object.fromEntries(STEP_IDS.map((id, i) => [id, { status: "done", note: "In a block", txHash: hash(i.toString(16)) }]));
const facts = {
  batchName: "ab".repeat(28),
  farmerAddress: "addr_test1qpfarmer",
  terms: { payoutPerBag: "20000000", upfrontPerBag: "12000000", vestMs: 60_000, sellBy: 1_000_000, claimFromMs: 0, claimUntilMs: 120_000 },
  activatedAt: 500_000,
  claimUntil: 620_000,
};
const claim = {
  id: "c1",
  decision: "approved",
  reasons: [],
  evidence: "ee",
  validUntil: 900_000,
  committee: { quorum: 2, members: [{ member: 0, name: "Photo AI", vote: "approve", reasons: ["Did not sprout"] }] },
  votes: [{ member: 0, signature: "aa" }],
};

function recorded(): RecordedRun {
  const steps = { ...allDone(), weather: { status: "skipped", note: "Not available" }, claim: { status: "done", claim } } as Steps;
  const run = recordRun({ steps, facts, startedAt: 1_000, endedAt: 391_000 });
  if (!run) throw new Error("expected a recording");
  return run;
}

describe("replay schedule", () => {
  it("lasts about a minute, with the three stories longer", () => {
    expect(REPLAY_TOTAL_MS).toBeGreaterThanOrEqual(55_000);
    expect(REPLAY_TOTAL_MS).toBeLessThanOrEqual(65_000);
    expect(REPLAY_SECONDS.transfer).toBeGreaterThanOrEqual(10);
    expect(REPLAY_SECONDS.claim).toBeGreaterThanOrEqual(8);
    expect(REPLAY_SECONDS.pay).toBeGreaterThanOrEqual(6);
  });

  it("maps elapsed time to the step on screen and how far through it", () => {
    expect(replayAt(0)).toEqual({ index: 0, progress: 0, done: false });
    expect(replayAt(-50)).toEqual({ index: 0, progress: 0, done: false });
    expect(replayAt(1_500)).toEqual({ index: 0, progress: 0.5, done: false });
    const transfer = STEP_IDS.indexOf("transfer");
    expect(replayAt(replayStartMs(transfer) + 5_000)).toEqual({ index: transfer, progress: 0.5, done: false });
    expect(replayAt(REPLAY_TOTAL_MS)).toEqual({ index: STEP_IDS.length - 1, progress: 1, done: true });
  });

  it("starts every step where a tick jumps to", () => {
    STEP_IDS.forEach((_, i) => expect(replayAt(replayStartMs(i)).index).toBe(i));
    expect(replayStartMs(STEP_IDS.length)).toBe(REPLAY_TOTAL_MS);
  });

  it("shows the time as m:ss", () => {
    expect(fmtClock(14_900)).toBe("0:14");
    expect(fmtClock(60_000)).toBe("1:00");
    expect(fmtClock(-1)).toBe("0:00");
  });

  it("hides steps that have not happened yet", () => {
    expect(Object.keys(stepsUpTo(allDone(), 1))).toEqual(["fund", "register"]);
  });
});

describe("recording a run", () => {
  it("round-trips through JSON", () => {
    const run = recorded();
    expect(run.durationMs).toBe(390_000);
    expect(parseRecordedRun(JSON.parse(JSON.stringify(run)))).toEqual(run);
  });

  it("records only a run where every step is done or skipped", () => {
    const steps = { ...allDone(), weather: { status: "failed", note: "Skipped: no" } } as Steps;
    expect(recordRun({ steps, facts, startedAt: 0, endedAt: 1 })).toBeUndefined();
    expect(recordRun({ steps: allDone(), facts: { ...facts, activatedAt: undefined }, startedAt: 0, endedAt: 1 })).toBeUndefined();
  });

  it("refuses a file that is not a complete run, with a plain message", () => {
    const run = JSON.parse(JSON.stringify(recorded()));
    expect(() => parseRecordedRun("<!doctype html>")).toThrow(/can't be read/);
    expect(() => parseRecordedRun({ ...run, version: 2 })).toThrow(/another version/);
    expect(() => parseRecordedRun({ ...run, steps: { ...run.steps, close: undefined } })).toThrow(/step "close" is missing/);
    expect(() => parseRecordedRun({ ...run, steps: { ...run.steps, pay: { status: "done", txHash: "not-a-hash" } } })).toThrow(/step "pay"/);
    expect(() => parseRecordedRun({ ...run, steps: { ...run.steps, claim: { status: "done", claim: { id: "c" } } } })).toThrow(/claim/);
    expect(() => parseRecordedRun({ ...run, terms: { ...run.terms, payoutPerBag: 20 } })).toThrow(/amounts/);
  });
});

describe("loading the recorded run", () => {
  const reply = (body: string, type: string, status = 200) => async () => new Response(body, { status, headers: { "content-type": type } });

  it("treats the dev server's index.html or a 404 as no recording yet", async () => {
    expect(await loadRecordedRun(reply("<!doctype html>", "text/html"), "/")).toBeUndefined();
    expect(await loadRecordedRun(reply("", "application/json", 404), "/")).toBeUndefined();
  });

  it("reads the file from the site's base path", async () => {
    const run = recorded();
    let asked = "";
    const fetchFn = (async (url: string) => {
      asked = url;
      return new Response(JSON.stringify(run), { headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    expect(await loadRecordedRun(fetchFn, "/app/")).toEqual(run);
    expect(asked).toBe("/app/replay/run.json");
  });

  it("throws on a file that is not JSON", async () => {
    await expect(loadRecordedRun(reply("{", "application/json"), "/")).rejects.toThrow(/not JSON/);
  });
});

describe("the batch's money", () => {
  const terms = { payoutPerBag: 20_000_000n, upfrontPerBag: 12_000_000n };
  const sent: StepState = { status: "sent" };
  const tUSD = (n: number) => BigInt(n) * 1_000_000n;

  it("follows the deposit from lock to close", () => {
    expect(moneyOf({}, terms)).toEqual({ locked: 0n, vesting: 0n, paid: 0n, back: 0n });
    expect(moneyOf({ register: sent }, terms)).toEqual({ locked: tUSD(160), vesting: 0n, paid: 0n, back: 0n });
    expect(moneyOf({ register: sent, pay: sent }, terms)).toEqual({ locked: tUSD(140), vesting: tUSD(8), paid: tUSD(12), back: 0n });
    const collected = { register: sent, pay: sent, collect: { status: "done" } } as Steps;
    expect(moneyOf(collected, terms)).toEqual({ locked: tUSD(140), vesting: 0n, paid: tUSD(20), back: 0n });
    expect(moneyOf({ ...collected, close: { status: "done" } }, terms)).toEqual({ locked: 0n, vesting: 0n, paid: tUSD(20), back: tUSD(140) });
  });

  it("counts nothing for a step that is still running", () => {
    expect(moneyOf({ register: sent, pay: { status: "running" } }, terms).paid).toBe(0n);
  });
});
