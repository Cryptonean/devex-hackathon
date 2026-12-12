import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { MithrilProof } from "../../../components/MithrilProof";
import type { StepId } from "../../../lib/autoplay";
import { shortHash, txLink } from "../../../lib/format";
import { fetchImagery, imageryTarget } from "../../../lib/imagery";
import type { RecordedRun, RunFacts, Steps } from "../../../lib/replay";
import { CHIP, STEP_COPY } from "../copy";
import { type Beat, BEATS, CHAPTERS, type ChapterNo, firstBeat, latestCue, planNext, skippedHere, voiceUrl } from "./beats";
import { CHAPTER_MODULES } from "./index";
import { CANCEL, isCancel, refsOf, Tk } from "./kit";
import { Icon } from "./parts";
import { chipsOf, liveData, railOf, replayData, sendsNothing } from "./playerLogic";
import type { ChapterData } from "./types";
import { useVoice } from "./useVoice";

// Plays the run as 20 beats in 5 chapters. A replay plays each beat as the
// one before ends; a live run plays a beat once its cue has happened on chain
// (see planNext). Each beat runs its chapter's animation and, unless the run
// has moved past it, holds its caption and spoken line for their length.

export type PlayerSource = { replay: true; run: RecordedRun } | { replay: false; steps: Steps; facts: Partial<RunFacts> };

export type PlayerProps = {
  source: PlayerSource;
  /** Hold everything where it is: the viewer paused, or the section is off screen. */
  paused: boolean;
  /** Live: the chapter the viewer picked. The screen stays in it until this is undefined again. */
  hold?: ChapterNo;
  /** A chapter picked on the rail. A replay jumps there by itself; a live run should hold it. */
  onPick: (n: ChapterNo) => void;
  /** Change it to start again from the first beat (a replay's Restart, a new live run). */
  restart?: number;
  /** Replay: the last beat has played. */
  onEnd?: () => void;
};

type Visit = { chapter: ChapterNo; key: number; data: ChapterData };
/** A chapter visit's clocks: `tk` for the beats (fast when stale), `clock` for the spoken lines (never fast). */
type Clocks = { chapter: ChapterNo; tk: Tk; clock: Tk };
type Line = { id: string; caption: string; speaking: boolean };

const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;
const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
const PAYOUTS: ReadonlySet<StepId> = new Set(["pay", "weatherPaid"]);
/** Pauses that make the replay about 1½ minutes: a chapter's title lands, its end picture stays. */
const CHAPTER_IN_MS = 1_000;
const CHAPTER_OUT_MS = 2_500;
const BEAT_GAP_MS = 250;

const dataAt = (source: PlayerSource, index: number): ChapterData =>
  source.replay ? replayData(source.run, index) : liveData(source.steps, source.facts);

/** One pass of the beat loop. A restart or a jump kills it and starts another. */
class Loop {
  dead = false;
  private wakers = new Set<() => void>();

  check(): void {
    if (this.dead) throw CANCEL;
  }

  /** Wait for the next change (live steps, hold, pause, a new stage); throws CANCEL once killed. */
  async nap(): Promise<void> {
    this.check();
    await new Promise<void>((r) => this.wakers.add(r));
    this.check();
  }

  wake(): void {
    const all = [...this.wakers];
    this.wakers.clear();
    all.forEach((w) => w());
  }

  kill(): void {
    this.dead = true;
    this.wake();
  }
}

export function Player({ source, paused, hold, onPick, restart, onEnd }: PlayerProps) {
  const voice = useVoice(voiceUrl);
  const [visit, setVisit] = useState<Visit>();
  /** The beat on screen (-1 before the first). */
  const [at, setAt] = useState(-1);
  const [line, setLine] = useState<Line>();
  const [jump, setJump] = useState({ gen: 0, pos: -1, catchUpTo: -1 });
  const [devErrors, setDevErrors] = useState<string[]>([]);

  // The loop reads these while it runs, so it always sees the latest.
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const pausedRef = useRef(paused);
  const holdRef = useRef(hold);
  const loopRef = useRef<Loop>();
  const clocksRef = useRef<Clocks>();
  const stageRef = useRef<HTMLElement>();
  const chapterRef = useRef<ChapterNo>(1);
  const keys = useRef(0);
  /** The furthest beat played in full: following a live run again does not tell it twice. */
  const seen = useRef(-1);

  const report = useCallback((message: string) => {
    if (import.meta.env.DEV) setDevErrors((e) => (e.includes(message) ? e : [...e, message]));
  }, []);

  const jumpTo = useCallback((pos: number, catchUpTo = -1) => setJump((j) => ({ gen: j.gen + 1, pos, catchUpTo })), []);

  const setStage = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    stageRef.current = el;
    loopRef.current?.wake();
  }, []);

  // The loop: one per jump (start, restart, a chapter picked).
  useEffect(() => {
    const loop = new Loop();
    loopRef.current = loop;

    const stopClocks = () => {
      clocksRef.current?.tk.kill();
      clocksRef.current?.clock.kill();
      clocksRef.current = undefined;
    };

    /** Put a chapter on stage, fresh, and wait until it is there. */
    const enter = async (chapter: ChapterNo, data: ChapterData): Promise<Clocks> => {
      stopClocks();
      chapterRef.current = chapter;
      setLine(undefined);
      const key = ++keys.current;
      setVisit({ chapter, key, data });
      const mounted = () => (stageRef.current?.dataset.visit === String(key) ? stageRef.current : undefined);
      let el: HTMLElement | undefined;
      while (!(el = mounted())) await loop.nap();
      await nextFrame(); // the stage's own effects have run
      loop.check();
      const clocks = { chapter, tk: new Tk(el), clock: new Tk(el) };
      if (pausedRef.current) {
        clocks.tk.pause();
        clocks.clock.pause();
      }
      clocksRef.current = clocks;
      return clocks;
    };

    const speak = async (beat: Beat, clock: Tk, after?: Beat) => {
      setLine({ id: beat.id, caption: beat.caption, speaking: true });
      voiceRef.current.say(beat.id, after?.id);
      try {
        await clock.wait(beat.seconds * 1000 + 250);
      } finally {
        voiceRef.current.done();
        setLine((l) => (l?.id === beat.id ? { ...l, speaking: false } : l));
      }
    };

    /** One beat: its animation, and its spoken line unless the run moved past it or the step did not run. */
    const playBeat = async (index: number, stale: boolean) => {
      const beat = BEATS[index];
      const src = sourceRef.current;
      const fixed = src.replay ? replayData(src.run, index) : undefined;
      const data = (): ChapterData => fixed ?? dataAt(sourceRef.current, index);
      setAt(index);
      let clocks = clocksRef.current;
      const opens = !clocks || clocks.chapter !== beat.chapter || index === firstBeat(beat.chapter);
      if (opens) clocks = await enter(beat.chapter, data());
      const { tk, clock } = clocks!;
      // A new chapter: let its title land before anything moves.
      if (opens && !stale) await clock.wait(CHAPTER_IN_MS);
      tk.fast = stale || reducedMotion();
      const skipped = skippedHere(index, data().steps);
      const play = CHAPTER_MODULES[beat.chapter].beats[beat.id];
      if (!play) report(`Chapter ${beat.chapter} has no beat ${beat.id}: it plays without its animation.`);
      const animation = play?.({ tk, r: refsOf(tk.stage), data, skipped }).catch((e: unknown) => {
        if (isCancel(e)) throw e;
        report(`Beat ${beat.id} failed: ${e instanceof Error ? e.message : String(e)}`);
      });
      const spoken = stale || skipped ? undefined : speak(beat, clock, BEATS[index + 1]);
      await Promise.all([animation, spoken]);
      // The chapter's last beat: hold its finished picture before the next one.
      const closes = BEATS[index + 1]?.chapter !== beat.chapter;
      await clock.wait(stale ? 0 : closes ? CHAPTER_OUT_MS : BEAT_GAP_MS);
    };

    const run = async () => {
      let pos = jump.pos;
      let ended = false;
      setAt(pos);
      // Show where the jump lands at once: that chapter's first state.
      await enter(BEATS[pos + 1]?.chapter ?? chapterRef.current, dataAt(sourceRef.current, pos));
      for (;;) {
        const src = sourceRef.current;
        const latest = src.replay ? pos + 1 : latestCue(src.steps);
        const plan = pausedRef.current ? undefined : planNext(pos, latest, holdRef.current);
        if (!plan) {
          if (src.replay && pos === BEATS.length - 1 && !ended) {
            ended = true;
            onEndRef.current?.();
          }
          await loop.nap();
          continue;
        }
        await playBeat(plan.index, plan.stale || plan.index <= jump.catchUpTo);
        pos = plan.index;
        seen.current = Math.max(seen.current, pos);
      }
    };

    run().catch((e: unknown) => {
      if (!isCancel(e)) report(`The player stopped: ${e instanceof Error ? e.message : String(e)}`);
    });
    return () => {
      loop.kill();
      stopClocks();
      voiceRef.current.stop();
    };
  }, [jump, report]);

  useEffect(() => {
    pausedRef.current = paused;
    const c = clocksRef.current;
    if (paused) {
      c?.tk.pause();
      c?.clock.pause();
      voiceRef.current.pause();
    } else {
      c?.tk.resume();
      c?.clock.resume();
      voiceRef.current.resume();
    }
    loopRef.current?.wake();
  }, [paused]);

  // Chapter 4's satellite pictures take seconds to arrive: ask now (the answer
  // is cached), so the scan has them. The demo always uses the demo farm.
  useEffect(() => {
    fetchImagery(imageryTarget(undefined, 0)).catch(() => undefined);
  }, []);

  // A live run moved on: see whether a beat may play now.
  const runKey = source.replay ? source.run : source.steps;
  useEffect(() => loopRef.current?.wake(), [runKey]);

  const holdBefore = useRef(hold);
  useEffect(() => {
    holdRef.current = hold;
    if (holdBefore.current === hold) return;
    holdBefore.current = hold;
    const src = sourceRef.current;
    if (hold !== undefined) {
      jumpTo(firstBeat(hold) - 1);
    } else if (!src.replay) {
      // Follow the run again, from the chapter it is in; what was already seen there passes silently.
      const runChapter = BEATS[Math.max(0, latestCue(src.steps))].chapter;
      if (chapterRef.current === runChapter) loopRef.current?.wake();
      else jumpTo(firstBeat(runChapter) - 1, seen.current);
    }
  }, [hold, jumpTo]);

  const restartBefore = useRef(restart);
  useEffect(() => {
    if (restartBefore.current === restart) return;
    restartBefore.current = restart;
    seen.current = -1;
    jumpTo(-1);
  }, [restart, jumpTo]);

  // The stage renders once per visit: the player's own updates never reach it.
  const stage = useMemo(() => {
    if (!visit) return null;
    const { Stage } = CHAPTER_MODULES[visit.chapter];
    return (
      <div key={visit.key} ref={setStage} className="cx-stage" data-visit={visit.key}>
        <Stage data={visit.data} />
      </div>
    );
  }, [visit, setStage]);

  const pick = (n: ChapterNo) => {
    if (source.replay || n === hold) jumpTo(firstBeat(n) - 1);
    onPick(n);
  };

  const chapter = visit?.chapter ?? 1;
  const info = CHAPTERS[chapter - 1];
  const shown = source.replay ? replayData(source.run, at).steps : source.steps;
  const chips = chipsOf(chapter, shown);

  return (
    <div className="demo-player">
      <section className="demo-copy" aria-labelledby="demo-chapter-title">
        <p className="demo-copy__n mono">
          Chapter {chapter} of {CHAPTERS.length}
        </p>
        <h2 id="demo-chapter-title" className="demo-copy__title">
          {info.title}
        </h2>
        <div className="demo-cap">
          <span className={`demo-vbars${line?.speaking ? " is-on" : ""}${paused ? " is-paused" : ""}`} aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <p aria-live="polite" aria-atomic="true">
            {line && (
              <span key={line.id} className="demo-cap__in">
                {line.caption.split(/(CIP-113)/).map((part, i) =>
                  part === "CIP-113" ? (
                    <span key={i} className="cip">
                      {part}
                    </span>
                  ) : (
                    part
                  ),
                )}
              </span>
            )}
          </p>
        </div>
        {sendsNothing(chapter) ? (
          <p className="demo-chips">Nothing is sent: the chain refuses it.</p>
        ) : (
          <p className="demo-chips">
            On chain:
            {chips.length === 0 && <span className="demo-chips__none">not yet</span>}
            {chips.map((c) => (
              <a key={c.step} className="demo-txchip" href={txLink(c.txHash)} target="_blank" rel="noreferrer">
                {c.label}
                <span className="sr-only"> transaction on Cardanoscan (opens in a new tab)</span>
              </a>
            ))}
          </p>
        )}
      </section>

      <div className="demo-box" aria-hidden="true">
        {stage}
      </div>

      <div className="demo-side">
        <StepByStep chapter={chapter} steps={shown} />
        <div className="demo-sound">
          <button type="button" className={`demo-sound__btn${voice.on ? " is-on" : ""}`} aria-pressed={voice.on} onClick={voice.toggle}>
            <Icon name={voice.on ? "sound" : "mute"} />
            {voice.on ? "Voice on" : "Turn on the voice"}
          </button>
          <small>Voice by ElevenLabs</small>
        </div>
        {devErrors.length > 0 && (
          <p className="status status--error demo-dev" role="status">
            Dev only, {devErrors.length} problem{devErrors.length > 1 ? "s" : ""}. Last: {devErrors.at(-1)}
          </p>
        )}
      </div>

      <Rail chapter={chapter} steps={shown} onPick={pick} />
    </div>
  );
}

const SAID = { done: "done", current: "on screen", upcoming: "not yet" } as const;

function Rail({ chapter, steps, onPick }: { chapter: ChapterNo; steps: Steps; onPick: (n: ChapterNo) => void }) {
  return (
    <nav className="demo-rail" aria-label="Chapters">
      <ol className="demo-rail__list">
        {railOf(chapter, steps).map((c) => (
          <li key={c.n}>
            <button
              type="button"
              className={`demo-rail__ch is-${c.state}`}
              aria-current={c.state === "current" ? "step" : undefined}
              onClick={() => onPick(c.n)}
            >
              <b className="demo-rail__n" aria-hidden="true">
                {c.n}
              </b>
              <span className="sr-only">Chapter {c.n}, </span>
              <span className="demo-rail__name">{c.name}</span>
              <span className="sr-only">, {SAID[c.state]}</span>
              <span className="demo-rail__dots" aria-hidden="true">
                {c.dots.map((d) => (
                  <i key={d.step} className={d.status && `is-${d.status}`} />
                ))}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function StepByStep({ chapter, steps }: { chapter: ChapterNo; steps: Steps }) {
  return (
    <details className="demo-more">
      <summary>What happened, step by step</summary>
      <ol className="demo-more__steps">
        {CHAPTERS[chapter - 1].steps.map((id) => {
          const copy = STEP_COPY[id];
          const state = steps[id];
          return (
            <li key={id}>
              <p className="demo-more__head">
                <b>{copy.title}</b>
                <span className={`chip${state ? ` chip--${state.status}` : ""}`}>{state ? CHIP[state.status] : "Not yet"}</span>
              </p>
              <p>{copy.says}</p>
              {state?.note && <p className="demo-more__note">{state.note}</p>}
              {state?.txHash && (
                <a className="link" href={txLink(state.txHash)} target="_blank" rel="noreferrer">
                  {copy.tx ?? "Transaction"} on Cardanoscan <span className="mono">{shortHash(state.txHash)}</span>
                </a>
              )}
              {PAYOUTS.has(id) && state?.status === "done" && state.txHash && <MithrilProof key={state.txHash} txHash={state.txHash} />}
            </li>
          );
        })}
      </ol>
    </details>
  );
}
