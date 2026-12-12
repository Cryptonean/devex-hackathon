import type { ComponentType } from "react";

import type { RunFacts, Steps } from "../../../lib/replay";
import type { BeatId } from "./beats";
import type { Tk } from "./kit";

// The agreed interface between the chapter player (which owns the run, the
// voice and the timing) and the five chapters (which draw and animate).
// Change it only through the lead.

export type ChapterData = {
  /** Each step's state as far as the screen has got (a replay never shows a step before its beat). */
  steps: Steps;
  facts: Partial<RunFacts>;
  /** Amounts in tUSD units (6 decimals): from the run's batch, or the demo's own terms before it exists. */
  terms: { payoutPerBag: bigint; upfrontPerBag: bigint };
  /** Playing a recorded run (true) or a live one (false). */
  replay: boolean;
};

export type BeatContext = {
  tk: Tk;
  /** The stage's elements with a data-r attribute, by name. */
  r: Record<string, HTMLElement>;
  /** The run as it stands now: a live run's data can arrive while a beat plays. */
  data: () => ChapterData;
  /** This beat's step did not run here (skipped or failed): show that quietly, without the story. */
  skipped: boolean;
};

/** One beat's animation. It ends in the beat's final state; with `tk.fast` it gets there at once. */
export type BeatFn = (ctx: BeatContext) => Promise<void>;

export type StageProps = {
  /** The run when the chapter came on screen. The stage renders once; beats change it after that. */
  data: ChapterData;
};

export type ChapterModule = {
  /** The chapter's drawing in its first state. Rendered once per visit: never re-rendered while it plays. */
  Stage: ComponentType<StageProps>;
  /** Every beat of the chapter (see BEATS). */
  beats: Partial<Record<BeatId, BeatFn>>;
};
