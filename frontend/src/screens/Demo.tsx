import { type ReactNode, useEffect, useRef, useState } from "react";

import type { RoleWallets, ScreenProps } from "../App";
import {
  fmtClock,
  loadRecordedRun,
  type RecordedRun,
  recordRun,
  REPLAY_TOTAL_MS,
  replayAt,
  replayStartMs,
  STEP_IDS,
  stepsUpTo,
} from "../lib/replay";
import { useNow } from "../lib/useNow";
import { DemoView } from "./demo/DemoView";
import { startLiveRun, useLiveRun } from "./demo/liveRun";
import "./demo/demo.css";

// The demo: by default a replay of one real preprod run in about a minute;
// at #demo/live, a fresh run with real test transactions (about 6½ minutes).

/** "replay" plays the recorded real run; "live" offers a fresh run on preprod. */
export type DemoMode = "replay" | "live";

export type DemoProps = ScreenProps & {
  mode?: DemoMode;
  /** The live run makes fresh demo wallets: hand them to the app. */
  onWallets: (w: RoleWallets) => void;
  /** The section is on screen: the replay plays only then. */
  inView?: boolean;
};

export function Demo({ mode, inView = true, ...props }: DemoProps) {
  return (
    <section className="demo" aria-labelledby="demo-title">
      {mode === "live" ? <LiveDemo {...props} /> : <ReplayDemo inView={inView} />}
    </section>
  );
}

// ---------- the replay ----------

type Loaded = { status: "loading" } | { status: "missing" } | { status: "error"; message: string } | { status: "ready"; run: RecordedRun };

// Fetched once per page load: coming back to the tab does not ask again.
let recorded: Promise<RecordedRun | undefined> | undefined;

function useRecordedRun(): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  useEffect(() => {
    let mounted = true;
    recorded ??= loadRecordedRun();
    recorded.then(
      (run) => {
        if (mounted) setLoaded(run ? { status: "ready", run } : { status: "missing" });
      },
      (e: unknown) => {
        recorded = undefined; // a later visit asks again
        if (mounted) setLoaded({ status: "error", message: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      mounted = false;
    };
  }, []);
  return loaded;
}

/** A clock for the replay: elapsed ms, stopped at the end. */
function useReplayClock(total: number) {
  // `since` is set while playing: elapsed = base + time since then.
  // Starts paused: the player presses play once its section is on screen.
  const [clock, setClock] = useState<{ base: number; since?: number }>(() => ({ base: 0 }));
  const [, tick] = useState(0);
  const playing = clock.since !== undefined;
  const read = (c: typeof clock) => Math.min(total, c.base + (c.since === undefined ? 0 : performance.now() - c.since));
  const elapsed = read(clock);
  const ended = elapsed >= total;

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => tick((t) => t + 1), 200);
    return () => clearInterval(id);
  }, [playing]);
  useEffect(() => {
    if (playing && ended) setClock({ base: total });
  }, [playing, ended, total]);

  return {
    elapsed,
    playing: playing && !ended,
    ended,
    play: () => setClock((c) => ({ base: c.base >= total ? 0 : c.base, since: performance.now() })),
    pause: () => setClock((c) => ({ base: read(c) })),
    restart: () => setClock({ base: 0, since: performance.now() }),
    seek: (ms: number) => setClock((c) => ({ base: ms, since: c.since === undefined ? undefined : performance.now() })),
  };
}

const fmtDay = (ms: number) => new Date(ms).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

function ReplayDemo({ inView }: { inView: boolean }) {
  const loaded = useRecordedRun();
  const live = useLiveRun();
  const liveNote = live.run.status === "running" && (
    <p className="small">
      A live run is going in this browser. <a href="#demo/live">Watch it</a>
    </p>
  );
  if (loaded.status !== "ready") {
    return (
      <header className="demo-bar demo-bar--empty">
        <h1 id="demo-title">{loaded.status === "loading" ? "Loading the replay" : "No recorded run yet"}</h1>
        {loaded.status === "loading" && <span className="spinner" aria-hidden="true" />}
        {loaded.status === "missing" && <p className="lede">The replay plays a real run on Cardano preprod. None has been recorded for this site yet, so run it live instead.</p>}
        {loaded.status === "error" && (
          <p className="status status--error" role="alert">
            {loaded.message}
          </p>
        )}
        {loaded.status !== "loading" && (
          <a className="btn" href="#demo/live">
            Run it live <small>about 6½ min</small>
          </a>
        )}
        {liveNote}
      </header>
    );
  }
  return <ReplayPlayer run={loaded.run} liveNote={liveNote} inView={inView} />;
}

function ReplayPlayer({ run, liveNote, inView }: { run: RecordedRun; liveNote: ReactNode; inView: boolean }) {
  const clock = useReplayClock(REPLAY_TOTAL_MS);
  // Play when the section arrives; pause when it scrolls away. A pause the
  // viewer pressed stays paused.
  const pausedByScroll = useRef(true);
  useEffect(() => {
    if (inView && pausedByScroll.current && !clock.ended) {
      pausedByScroll.current = false;
      clock.play();
    } else if (!inView && clock.playing) {
      pausedByScroll.current = true;
      clock.pause();
    }
    // Only the section coming and going decides this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inView]);
  const at = replayAt(clock.elapsed);
  return (
    <>
      <header className="demo-bar">
        <h1 id="demo-title">Replay of a real run from {fmtDay(run.recordedAt)}</h1>
        <p className="demo-bar__time mono">
          {fmtClock(clock.elapsed)} of {fmtClock(REPLAY_TOTAL_MS)}
        </p>
        <div className="demo-bar__acts">
          <button type="button" className="btn btn--sm" onClick={clock.playing ? clock.pause : clock.play}>
            {clock.playing ? "Pause" : clock.ended ? "Play again" : "Play"}
          </button>
          <button type="button" className="btn btn--quiet btn--sm" onClick={clock.restart}>
            Restart
          </button>
          <a className="link" href="#demo/live">
            Run it live instead
          </a>
        </div>
        <p className="demo-bar__note small">
          The live run took {fmtClock(run.durationMs)}; this plays it in {fmtClock(REPLAY_TOTAL_MS)}. Every link opens its real
          transaction.
        </p>
        {liveNote}
      </header>
      <DemoView
        index={at.index}
        steps={stepsUpTo(run.steps, at.index)}
        facts={run}
        replay
        progress={at.progress}
        fallbackActivatedAt={run.activatedAt}
        now={run.recordedAt}
        onPick={(i) => clock.seek(replayStartMs(i))}
      />
    </>
  );
}

// ---------- the live run ----------

function saveRecording(run: RecordedRun) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(run, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "run.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

function LiveDemo({ update, addActivity, changed, onWallets }: Omit<DemoProps, "mode">) {
  const { run, steps, facts, current } = useLiveRun();
  const now = useNow();
  // A tick the user picked; undefined follows the run.
  const [picked, setPicked] = useState<number>();
  const start = () => {
    setPicked(undefined);
    void startLiveRun({ update, addActivity, changed, onWallets });
  };
  const followed = STEP_IDS.indexOf(current);
  const index = picked ?? followed;
  const took = fmtClock((run.endedAt ?? now) - (run.startedAt ?? now));
  const recording =
    import.meta.env.DEV && run.status === "done" && run.startedAt && run.endedAt
      ? recordRun({ steps, facts, startedAt: run.startedAt, endedAt: run.endedAt })
      : undefined;

  return (
    <>
      <header className={`demo-bar${run.status === "idle" ? " demo-bar--start" : ""}`}>
        <h1 id="demo-title">{run.status === "idle" ? "Run it live on Cardano preprod" : "Live run on Cardano preprod"}</h1>
        {run.status === "idle" && (
          <p className="lede">
            Every step sends a real transaction with test funds from the tap: two fresh demo wallets, a batch of 8 bags, a claim and
            its payout. You only watch.
          </p>
        )}
        {run.status === "running" && <p className="demo-bar__time mono">Running live, {took}</p>}
        {run.status === "done" && <p className="demo-bar__time mono">Finished in {took}</p>}
        <div className="demo-bar__acts">
          {run.status === "idle" && (
            <button type="button" className="btn" onClick={start}>
              Start the live run <small>about 6½ min</small>
            </button>
          )}
          {(run.status === "done" || run.status === "failed") && (
            <button type="button" className={`btn btn--sm${run.status === "done" ? " btn--quiet" : ""}`} onClick={start}>
              {run.status === "done" ? "Run it again" : "Try again"}
            </button>
          )}
          {recording && (
            <button type="button" className="btn btn--sm" onClick={() => saveRecording(recording)}>
              Save as the replay
            </button>
          )}
          {run.status === "running" && picked !== undefined && (
            <button type="button" className="btn btn--quiet btn--sm" onClick={() => setPicked(undefined)}>
              Follow the run
            </button>
          )}
          <a className="link" href="#demo/replay">
            Watch the replay instead
          </a>
        </div>
        {recording && <p className="demo-bar__note small">Dev build: the file goes in frontend/public/replay/run.json.</p>}
        {run.error && (
          <p className="status status--error" role="alert">
            {run.error}
          </p>
        )}
        {run.status === "done" && <p className="demo-bar__note small">The batch and its labels are on Try it yourself, with every transaction.</p>}
      </header>
      <DemoView
        index={index}
        steps={steps}
        facts={facts}
        replay={false}
        fallbackActivatedAt={run.startedAt ?? now}
        now={now}
        onPick={(i) => setPicked(run.status === "running" && i === followed ? undefined : i)}
      />
    </>
  );
}
