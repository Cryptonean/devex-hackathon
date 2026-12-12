import { type ReactNode, useCallback, useRef, useState } from "react";

import { fmtCountdown, fmtTime, shortHash, txLink } from "../lib/format";
import type { Gate } from "../lib/steps";

// One numbered step of a journey, and the button that runs its action: shows
// what is happening while it runs, the result, or a plain error with Retry.

export type ActionState =
  | { status: "idle" }
  | { status: "running"; note: string; txHash?: string }
  | { status: "done"; txHash?: string; note?: string }
  | { status: "error"; message: string };

export type Action = {
  state: ActionState;
  /** Runs `fn`; `fn` reports progress through `stage`. */
  run: (fn: (stage: (note: string, txHash?: string) => void) => Promise<string | void>, doneNote?: string) => Promise<void>;
  reset: () => void;
};

export function useAction(): Action {
  const [state, setState] = useState<ActionState>({ status: "idle" });
  const busy = useRef(false);
  const run: Action["run"] = useCallback(async (fn, doneNote) => {
    if (busy.current) return;
    busy.current = true;
    setState({ status: "running", note: "Starting…" });
    try {
      const txHash = await fn((note, txHash) => setState({ status: "running", note, txHash }));
      setState({ status: "done", txHash: txHash || undefined, note: doneNote });
    } catch (e) {
      setState({ status: "error", message: e instanceof Error ? e.message : String(e) });
    } finally {
      busy.current = false;
    }
  }, []);
  const reset = useCallback(() => setState({ status: "idle" }), []);
  return { state, run, reset };
}

type StepProps = { n: number | string; title: string; done?: boolean; children: ReactNode; id?: string };

export function Step({ n, title, done, children, id }: StepProps) {
  return (
    <section className={`step${done ? " step--done" : ""}`} aria-labelledby={id ?? `step-${n}`}>
      <span className="step__n" aria-hidden="true">
        {n}
      </span>
      <div className="step__body">
        <h2 id={id ?? `step-${n}`} className="step__title">
          {title}
          {done && <span className="stamp stamp--ok">Done</span>}
        </h2>
        {children}
      </div>
    </section>
  );
}

type ActionButtonProps = {
  label: string;
  action: Action;
  onRun: () => void;
  gate?: Gate;
  now?: number;
  /** A reason the step cannot run, shown instead of the button being live. */
  blocked?: string;
  kind?: "primary" | "quiet";
  small?: boolean;
};

export function ActionButton({ label, action, onRun, gate, now = Date.now(), blocked, kind = "primary", small }: ActionButtonProps) {
  const { state } = action;
  const running = state.status === "running";
  const early = gate?.state === "early";
  const closed = gate?.state === "closed";
  const disabled = running || early || closed || blocked !== undefined;
  return (
    <div className="action">
      <div className="action__row">
        <button
          type="button"
          className={`btn btn--${kind}${small ? " btn--sm" : ""}`}
          disabled={disabled}
          onClick={onRun}
          aria-busy={running}
        >
          {running ? "Working…" : label}
        </button>
        {early && gate?.at !== undefined && (
          <span className="action__gate">
            Opens at {fmtTime(gate.at)} <span className="muted">(in {fmtCountdown(gate.at - now)})</span>
          </span>
        )}
        {closed && <span className="action__gate">Closed at {fmtTime(gate!.at!)}</span>}
        {!early && !closed && blocked && <span className="action__gate">{blocked}</span>}
      </div>
      <ActionStatus state={state} onRetry={onRun} />
    </div>
  );
}

export function ActionStatus({ state, onRetry }: { state: ActionState; onRetry: () => void }) {
  if (state.status === "running") {
    return (
      <p className="status status--running" role="status" aria-live="polite">
        <span className="spinner" aria-hidden="true" /> {state.note}
        {state.txHash && <TxRef hash={state.txHash} />}
      </p>
    );
  }
  if (state.status === "error") {
    return (
      <div className="status status--error" role="alert">
        <p>{state.message}</p>
        <button type="button" className="btn btn--quiet" onClick={onRetry}>
          Retry
        </button>
      </div>
    );
  }
  if (state.status === "done" && (state.txHash || state.note)) {
    return (
      <p className="status status--done" role="status">
        {state.note ?? "Confirmed on chain."}
        {state.txHash && <TxRef hash={state.txHash} />}
      </p>
    );
  }
  return null;
}

/** A transaction as a short link; the Try screen draws it as a chip (try.css). */
export function TxRef({ hash }: { hash: string }) {
  return (
    <>
      {" "}
      <a
        className="mono txref"
        href={txLink(hash)}
        target="_blank"
        rel="noreferrer"
        aria-label={`Transaction ${shortHash(hash)}, opens in a new tab`}
      >
        {shortHash(hash)}
      </a>
    </>
  );
}
