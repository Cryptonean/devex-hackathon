import type { CSSProperties } from "react";

import type { StepStatus } from "../../lib/autoplay";
import { fmtUnits } from "../../lib/format";
import { type Money, STEP_IDS, type Steps } from "../../lib/replay";
import { STEP_COPY } from "./copy";

// The bottom rail: 13 ticks, one per step (each jumps to its step), and
// where the batch's money is at the step on screen.

const SAID: Record<StepStatus, string> = {
  waiting: "waiting",
  running: "working",
  sent: "sent",
  done: "done",
  skipped: "skipped",
  failed: "failed",
};

/** Under the ticks, roughly where each part of the story happens (decorative). */
const PARTS = ["Lock", "Activate", "Try to move", "Claim", "Pay", "Rain cover", "Close"];

type RailProps = {
  index: number;
  steps: Steps;
  /** How far through the step on screen (replay); undefined lets a running step fill by itself. */
  progress?: number;
  onPick: (index: number) => void;
  money: Money;
};

export function DemoRail({ index, steps, progress, onPick, money }: RailProps) {
  const total = STEP_IDS.length;
  const parts: [string, bigint, string][] = [
    ["locked", money.locked, "demo-m-locked"],
    ["vesting", money.vesting, "demo-m-vest"],
    ["paid to farmer", money.paid, "demo-m-paid"],
    ...(money.back > 0n ? [["back to the company", money.back, "demo-m-back"] as [string, bigint, string]] : []),
  ];
  return (
    <div className="demo-rail">
      <nav aria-label="Steps of the run">
        <ol className="demo-ticks">
          {STEP_IDS.map((id, i) => {
            const status = steps[id]?.status;
            const here = i === index;
            const fill = here && progress !== undefined ? progress : status === "done" || status === "skipped" || status === "sent" || status === "failed" ? 1 : 0;
            return (
              <li key={id}>
                <button
                  type="button"
                  className={`demo-tick demo-tick--${status ?? "idle"}${here ? " demo-tick--here" : ""}`}
                  aria-current={here ? "step" : undefined}
                  aria-label={`Step ${i + 1} of ${total}: ${STEP_COPY[id].title.replace(":", ",")}, ${status ? SAID[status] : "not yet"}`}
                  onClick={() => onPick(i)}
                >
                  <span className="demo-tick__bar" aria-hidden="true">
                    <span className="demo-tick__fill" style={{ "--p": fill } as CSSProperties} />
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <p className="demo-ticks__parts" aria-hidden="true">
          {PARTS.map((p) => (
            <span key={p}>{p}</span>
          ))}
        </p>
      </nav>
      <section className="demo-money" aria-label="The batch's money, in tUSD">
        <div className="demo-money__bar" aria-hidden="true">
          {parts.map(([label, units, cls]) => (
            <i key={label} className={cls} style={{ flexGrow: Number(units) }} />
          ))}
        </div>
        <ul className="demo-money__key">
          {parts.map(([label, units, cls]) => (
            <li key={label}>
              <i className={`demo-swatch ${cls}`} aria-hidden="true" />
              <b>{fmtUnits(units)}</b> {label}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
