import type { StepId, StepState } from "../../../lib/autoplay";
import type { Steps } from "../../../lib/replay";

// The demo told in 5 chapters. The runner's 13 steps stay as they are; the
// screen groups them, and each chapter plays as a list of beats. A beat is
// one caption with its spoken line and one animation. In a live run a beat
// plays only once its cue has really happened on chain.

export type ChapterNo = 1 | 2 | 3 | 4 | 5;

export type BeatId =
  | "1.1" | "1.2" | "1.3"
  | "2.1" | "2.2" | "2.3" | "2.4"
  | "3.1" | "3.2" | "3.3"
  | "4.1" | "4.2" | "4.3" | "4.4" | "4.5" | "4.6"
  | "5.1" | "5.2" | "5.3" | "5.4";

/**
 * When a beat may play in a live run:
 * - start: its step has started (or was skipped or failed);
 * - sent: its step's transaction was sent (or the step is over);
 * - done: its step is over (a claim: the committee's answer is in);
 * - after: the beat before it may play (it tells the rest of that moment).
 */
export type Cue = "start" | "sent" | "done" | "after";

export type Beat = {
  id: BeatId;
  chapter: ChapterNo;
  /** The runner step this beat shows. */
  step: StepId;
  cue: Cue;
  /** Never skipped when the run is ahead: it shows a result the viewer must see. */
  keep?: boolean;
  /** The caption on screen; the voice says the same (public/voice/<id>.mp3). */
  caption: string;
  /** How long the spoken line lasts, in seconds. */
  seconds: number;
};

export const BEATS: readonly Beat[] = [
  { id: "1.1", chapter: 1, step: "fund", cue: "sent", caption: "Test money arrives in both wallets.", seconds: 2.32 },
  { id: "1.2", chapter: 1, step: "register", cue: "start", caption: "The company locks 160 tUSD: 20 for every bag.", seconds: 3.53 },
  { id: "1.3", chapter: 1, step: "register", cue: "sent", caption: "Eight bag tags print, one secret code each.", seconds: 2.51 },
  { id: "2.1", chapter: 2, step: "activate1", cue: "start", caption: "The farmer types the code from inside the bag.", seconds: 2.51 },
  { id: "2.2", chapter: 2, step: "activate1", cue: "sent", caption: "The cover, a CIP-113 token, is tied to the farmer.", seconds: 4.09 },
  { id: "2.3", chapter: 2, step: "activate2", cue: "sent", caption: "A second bag is covered too.", seconds: 1.86 },
  { id: "2.4", chapter: 2, step: "weather", cue: "sent", caption: "Rain cover is added. A dry spell pays by itself.", seconds: 3.34 },
  { id: "3.1", chapter: 3, step: "transfer", cue: "start", caption: "A buyer tries to take the cover.", seconds: 1.9 },
  { id: "3.2", chapter: 3, step: "transfer", cue: "after", keep: true, caption: "CIP-113 asks the Seedproof script first.", seconds: 3.48 },
  { id: "3.3", chapter: 3, step: "transfer", cue: "done", keep: true, caption: "Refused. The cover never leaves the farmer.", seconds: 2.74 },
  { id: "4.1", chapter: 4, step: "claim", cue: "start", caption: "The seed did not sprout. The farmer reports it.", seconds: 3.3 },
  { id: "4.2", chapter: 4, step: "claim", cue: "done", keep: true, caption: "The satellite image shows the field is still bare.", seconds: 3.07 },
  { id: "4.3", chapter: 4, step: "claim", cue: "after", keep: true, caption: "Rain data shows there was enough rain.", seconds: 2.37 },
  { id: "4.4", chapter: 4, step: "claim", cue: "after", keep: true, caption: "The farmer's photo shows bare rows.", seconds: 2.41 },
  { id: "4.5", chapter: 4, step: "pay", cue: "sent", caption: "Verifiers signed. Paid: 12 now, 8 later.", seconds: 4.37 },
  { id: "4.6", chapter: 4, step: "lot", cue: "done", caption: "The whole seed lot is flagged as bad seed.", seconds: 2.55 },
  { id: "5.1", chapter: 5, step: "weatherPaid", cue: "done", caption: "In a dry spell, rain cover pays by itself.", seconds: 3.2 },
  { id: "5.2", chapter: 5, step: "collect", cue: "sent", caption: "The vested 8 tUSD is released.", seconds: 2.37 },
  { id: "5.3", chapter: 5, step: "expire", cue: "sent", caption: "Bag 2 was never claimed. Its cover expires.", seconds: 3.02 },
  { id: "5.4", chapter: 5, step: "close", cue: "sent", caption: "The company takes back the unused 140.", seconds: 2.74 },
];

export type ChapterInfo = {
  n: ChapterNo;
  /** The rail's short name. */
  name: string;
  /** The big title on the left. */
  title: string;
  /** The chapter's steps, in run order: the rail's dots and the "On chain" chips. */
  steps: readonly StepId[];
};

export const CHAPTERS: readonly ChapterInfo[] = [
  { n: 1, name: "Lock", title: "Lock the money.", steps: ["fund", "register"] },
  { n: 2, name: "Tie", title: "Tie the cover.", steps: ["activate1", "activate2", "weather"] },
  { n: 3, name: "Take it?", title: "Try to take it.", steps: ["transfer"] },
  { n: 4, name: "Paid", title: "Seed fails. Farmer paid.", steps: ["claim", "pay", "lot"] },
  { n: 5, name: "Season ends", title: "Season ends.", steps: ["weatherPaid", "collect", "expire", "close"] },
];

/** The chip name of each step's transaction; steps without one send nothing. */
export const TX_CHIP: Partial<Record<StepId, string>> = {
  fund: "Tap",
  register: "Lock",
  activate1: "Activation 1",
  activate2: "Activation 2",
  weather: "Rain cover",
  pay: "Payout",
  weatherPaid: "Rain payout",
  collect: "Collect",
  expire: "Expiry",
  close: "Close",
};

/** The index in BEATS of a chapter's first beat. */
export const firstBeat = (chapter: ChapterNo): number => BEATS.findIndex((b) => b.chapter === chapter);

/** The voice file of a beat, under the site's base URL. */
export const voiceUrl = (id: BeatId, base: string = import.meta.env.BASE_URL): string => `${base}voice/${id}.mp3`;

// ---------- when a beat may play ----------

const OVER = new Set<StepState["status"]>(["done", "skipped", "failed"]);

const started = (s?: StepState): boolean => s !== undefined && s.status !== "waiting";
const sent = (s?: StepState): boolean => s !== undefined && (s.txHash !== undefined || s.status === "sent" || OVER.has(s.status));
const over = (s?: StepState): boolean => s !== undefined && (s.claim !== undefined || OVER.has(s.status));

/** Has beat `index`'s cue happened in this run? */
export function cueMet(index: number, steps: Steps): boolean {
  const beat = BEATS[index];
  if (!beat) return false;
  const s = steps[beat.step];
  switch (beat.cue) {
    case "start":
      return started(s);
    case "sent":
      return sent(s);
    case "done":
      return over(s);
    case "after":
      return index > 0 && cueMet(index - 1, steps);
  }
}

/** The last beat whose cue has happened, or -1 before the run starts. Cues happen in order. */
export function latestCue(steps: Steps): number {
  let last = -1;
  for (let i = 0; i < BEATS.length && cueMet(i, steps); i++) last = i;
  return last;
}

/** A step that did not run here (no weather keeper, no seed lot): its beats play without a voice. */
export const skippedHere = (index: number, steps: Steps): boolean => {
  const s = steps[BEATS[index]?.step ?? "fund"];
  // A claim sent to manual review "fails" the run, but its answer is real and is told.
  if (s?.claim) return false;
  return s?.status === "skipped" || s?.status === "failed";
};

/** The cue a beat really waits for: an "after" beat waits for the beat before it. */
export function cueOf(index: number): Exclude<Cue, "after"> {
  for (let i = index; i >= 0; i--) {
    const cue = BEATS[i]?.cue;
    if (cue && cue !== "after") return cue;
  }
  return "start";
}

/**
 * A step as it stood when its beat's cue happened, so a replay never shows a
 * result early: at "start" it is only running; at "sent" its transaction is
 * out but not yet in a block. A step that was skipped or failed stays so.
 */
export function stepAtCue(s: StepState | undefined, cue: Exclude<Cue, "after">): StepState | undefined {
  if (!s || s.status === "skipped" || s.status === "failed" || cue === "done") return s;
  if (cue === "start") return { status: "running" };
  return s.status === "done" ? { ...s, status: "sent" } : s;
}

export type Plan = {
  /** The beat to play. */
  index: number;
  /** Behind the run: play it at once, with no caption hold and no voice. */
  stale: boolean;
};

/**
 * What to play after beat `pos` (-1 before the first). Undefined: wait, the
 * next beat's cue has not happened yet, or the run is over.
 *
 * The rule for the voice: a line that is playing finishes; then, if the run
 * has moved on, the lines it moved past are skipped and the screen catches up
 * silently, except `keep` beats, which always play. `latest` is the last beat
 * whose cue happened. A replay passes `pos + 1`: there, each beat comes as
 * the one before it ends, so nothing is ever stale.
 * Inside `hold` (a chapter the viewer picked) nothing is stale.
 */
export function planNext(pos: number, latest: number, hold?: ChapterNo): Plan | undefined {
  const index = pos + 1;
  const beat = BEATS[index];
  if (!beat || index > latest) return undefined;
  if (hold !== undefined && beat.chapter !== hold) return undefined;
  const stale = hold === undefined && index < latest && !beat.keep;
  return { index, stale };
}
