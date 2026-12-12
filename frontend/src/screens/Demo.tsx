import { type ReactNode, useEffect, useRef, useState } from "react";

import type { RoleWallets, ScreenProps } from "../App";
import { fmtClock, loadRecordedRun, parseRecordedRun, type RecordedRun, recordRun } from "../lib/replay";
import { useNow } from "../lib/useNow";
import type { ChapterNo } from "./demo/chapters/beats";
import { Player } from "./demo/chapters/Player";
import { waitLine } from "./demo/chapters/playerLogic";
import { startLiveRun, useLiveRun } from "./demo/liveRun";
import "./demo/demo.css";

// The demo tells one real preprod run in 5 chapters, with captions and a
// voice. By default it replays a recorded run in about 1½ minutes; at
// #demo/live it follows a fresh run with real test transactions (about 6½ min).

/** "replay" plays the recorded real run; "live" offers a fresh run on preprod. */
export type DemoMode = "replay" | "live";

export type DemoProps = ScreenProps & {
  mode?: DemoMode;
  /** The live run makes fresh demo wallets: hand them to the app. */
  onWallets: (w: RoleWallets) => void;
  /** The section is on screen: the demo plays only then. */
  inView?: boolean;
};

export function Demo({ mode, inView = true, ...props }: DemoProps) {
  return (
    <section className="demo" aria-labelledby="demo-title">
      {mode === "live" ? <LiveDemo {...props} inView={inView} /> : <ReplayDemo inView={inView} />}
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

/** Dev only: a sample run to try the player before a real one is recorded. Never in the build. */
const loadSample = import.meta.env.DEV
  ? async (): Promise<RecordedRun> => parseRecordedRun((await import("./demo/chapters/fixture.json")).default)
  : undefined;

const fmtDay = (ms: number) => new Date(ms).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

function ReplayDemo({ inView }: { inView: boolean }) {
  const loaded = useRecordedRun();
  const [sample, setSample] = useState<RecordedRun>();
  const [sampleError, setSampleError] = useState<string>();
  const live = useLiveRun();
  const liveNote = live.run.status === "running" && (
    <p className="small">
      A live run is going in this browser. <a href="#demo/live">Watch it</a>
    </p>
  );
  const run = loaded.status === "ready" ? loaded.run : sample;
  if (run) return <ReplayPlayer run={run} liveNote={liveNote} inView={inView} />;

  const preview = () => loadSample?.().then(setSample, (e: unknown) => setSampleError(e instanceof Error ? e.message : String(e)));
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
        <div className="demo-bar__acts">
          <a className="btn" href="#demo/live">
            Run it live <small>about 6½ min</small>
          </a>
          {loadSample && loaded.status === "missing" && (
            <button type="button" className="btn btn--quiet" onClick={() => void preview()}>
              Preview with the sample run (dev only)
            </button>
          )}
        </div>
      )}
      {sampleError && (
        <p className="status status--error" role="alert">
          {sampleError}
        </p>
      )}
      {liveNote}
    </header>
  );
}

function ReplayPlayer({ run, liveNote, inView }: { run: RecordedRun; liveNote: ReactNode; inView: boolean }) {
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [restart, setRestart] = useState(0);
  // Play when the section arrives; pause when it scrolls away. A pause the
  // viewer pressed stays paused.
  const pausedByScroll = useRef(true);
  useEffect(() => {
    if (inView && pausedByScroll.current) {
      pausedByScroll.current = false;
      setPlaying(true);
    } else if (!inView && playing) {
      pausedByScroll.current = true;
      setPlaying(false);
    }
    // Only the section coming and going decides this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inView]);
  const again = () => {
    setEnded(false);
    setRestart((r) => r + 1);
    setPlaying(true);
  };
  return (
    <>
      <header className="demo-bar">
        <h1 id="demo-title">Replay of a real run from {fmtDay(run.recordedAt)}</h1>
        <div className="demo-bar__acts">
          <button type="button" className="btn btn--sm" onClick={ended ? again : () => setPlaying((p) => !p)}>
            {ended ? "Play again" : playing ? "Pause" : "Play"}
          </button>
          <button type="button" className="btn btn--quiet btn--sm" onClick={again}>
            Restart
          </button>
          <a className="link" href="#demo/live">
            Run it live instead
          </a>
        </div>
        <p className="demo-bar__note small">
          The live run took {fmtClock(run.durationMs)}; this tells it in about 1½ minutes. Every chip opens its real transaction.
        </p>
        {liveNote}
      </header>
      <Player
        source={{ replay: true, run }}
        paused={!playing}
        restart={restart}
        onEnd={() => setEnded(true)}
        onPick={() => {
          setEnded(false);
          setPlaying(true);
        }}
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

function LiveDemo({ update, addActivity, changed, onWallets, inView = true }: Omit<DemoProps, "mode">) {
  const { run, steps, facts } = useLiveRun();
  const now = useNow();
  // A chapter the viewer picked; undefined follows the run.
  const [hold, setHold] = useState<ChapterNo>();
  const start = () => {
    setHold(undefined);
    void startLiveRun({ update, addActivity, changed, onWallets });
  };
  const took = fmtClock((run.endedAt ?? now) - (run.startedAt ?? now));
  const waiting = run.status === "running" ? waitLine(steps, now) : undefined;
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
          {hold !== undefined && (
            <button type="button" className="btn btn--quiet btn--sm" onClick={() => setHold(undefined)}>
              Follow the run
            </button>
          )}
          <a className="link" href="#demo/replay">
            Watch the replay instead
          </a>
        </div>
        {waiting && <p className="demo-bar__note demo-bar__wait mono small">{waiting}</p>}
        {recording && <p className="demo-bar__note small">Dev build: the file goes in frontend/public/replay/run.json.</p>}
        {run.error && (
          <p className="status status--error" role="alert">
            {run.error}
          </p>
        )}
        {run.status === "done" && <p className="demo-bar__note small">The batch and its labels are on Try it yourself, with every transaction.</p>}
      </header>
      <Player source={{ replay: false, steps, facts }} paused={!inView} hold={hold} onPick={setHold} restart={run.startedAt} />
    </>
  );
}
