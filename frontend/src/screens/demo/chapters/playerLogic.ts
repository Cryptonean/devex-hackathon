import { demoTerms, type StepId, type StepStatus } from "../../../lib/autoplay";
import { fmtCountdown } from "../../../lib/format";
import { type RecordedRun, type RunFacts, STEP_IDS, type Steps, stepsUpTo } from "../../../lib/replay";
import { fromStoredTerms } from "../../../lib/session";
import { BEATS, CHAPTERS, type ChapterNo, cueOf, stepAtCue, TX_CHIP } from "./beats";
import type { ChapterData } from "./types";

// What the player shows at a beat, as plain functions (tested in playerLogic.test.ts).

/** The batch's amounts: the run's own once its batch exists, the demo's constants before. */
export function termsOf(facts: Partial<RunFacts>): ChapterData["terms"] {
  const { payoutPerBag, upfrontPerBag } = facts.terms ? fromStoredTerms(facts.terms) : demoTerms(0);
  return { payoutPerBag, upfrontPerBag };
}

/** A replay as it stood at beat `index` (-1: before the first): no step shows before its beat. */
export function replayData(run: RecordedRun, index: number): ChapterData {
  const beat = BEATS[index];
  if (!beat) return { steps: {}, facts: run, terms: termsOf(run), replay: true };
  const steps: Steps = { ...stepsUpTo(run.steps, STEP_IDS.indexOf(beat.step)) };
  const own = stepAtCue(run.steps[beat.step], cueOf(index));
  if (own) steps[beat.step] = own;
  else delete steps[beat.step];
  return { steps, facts: run, terms: termsOf(run), replay: true };
}

export const liveData = (steps: Steps, facts: Partial<RunFacts>): ChapterData => ({ steps, facts, terms: termsOf(facts), replay: false });

export type TxChip = { step: StepId; label: string; txHash: string };

/** The chapter's "On chain" chips: each of its steps whose transaction is out. */
export function chipsOf(chapter: ChapterNo, steps: Steps): TxChip[] {
  return CHAPTERS[chapter - 1].steps.flatMap((step) => {
    const label = TX_CHIP[step];
    const txHash = steps[step]?.txHash;
    return label && txHash ? [{ step, label, txHash }] : [];
  });
}

/** Chapter 3 sends nothing: the chain refuses the transfer before anything is signed. */
export const sendsNothing = (chapter: ChapterNo): boolean => CHAPTERS[chapter - 1].steps.every((s) => !TX_CHIP[s]);

const OVER: ReadonlySet<StepStatus | undefined> = new Set(["sent", "done", "skipped", "failed"]);

export type RailChapter = {
  n: ChapterNo;
  name: string;
  title: string;
  state: "done" | "current" | "upcoming";
  /** One per step, with its status as far as the screen has got. */
  dots: { step: StepId; status?: StepStatus }[];
};

/** The bottom rail: the chapter on screen is current; one whose steps are all over is done. */
export function railOf(onScreen: ChapterNo, steps: Steps): RailChapter[] {
  return CHAPTERS.map(({ n, name, title, steps: ids }) => ({
    n,
    name,
    title,
    state: n === onScreen ? "current" : ids.every((id) => OVER.has(steps[id]?.status)) ? "done" : "upcoming",
    dots: ids.map((step) => ({ step, status: steps[step]?.status })),
  }));
}

const WAITS: Partial<Record<StepId, string>> = {
  claim: "Waiting for the claim window: opens in",
  collect: "Waiting for the vesting to end: in",
  expire: "Waiting for bag 2's claim window to end: in",
  close: "Waiting for every claim window to end: in",
};

/** What a live run is waiting for, with a countdown when the chain gave a time. */
export function waitLine(steps: Steps, now: number): string | undefined {
  const id = STEP_IDS.find((s) => steps[s]?.status === "waiting");
  if (!id) return undefined;
  const { opensAt, note } = steps[id]!;
  if (opensAt !== undefined && opensAt > now) return `${WAITS[id] ?? "Waiting: the next step starts in"} ${fmtCountdown(opensAt - now)}`;
  return note;
}
