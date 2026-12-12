import { Hanging, TagOutline } from "../../../components/tag/Tag";
import { fmtUnits } from "../../../lib/format";
import { bagOf, barSegments, paySplit, useReducedMotion } from "./sceneLogic";
import type { PaySceneProps } from "./types";
import "./scenes.css";

// Step 8: the cover is burned, and the deposit the company locked first
// splits three ways: paid now, vesting, and still locked for the other bags.

/** The drawing's height in viewBox units, the bar's span, and where each row sits. */
const H = 300;
const BAR_TOP = 10;
const BAR_SPAN = 280;
const ROW_Y = [45, 135, 240] as const;

export function PayScene({ state, active, tagRows, payout, upfront, deposit }: PaySceneProps) {
  const reduced = useReducedMotion();
  const { now, vesting, locked, otherBags } = paySplit(payout, upfront, deposit);
  const paid = state?.status === "sent" || state?.status === "done";
  const bag = bagOf(tagRows);
  const segs = barSegments([now, vesting, locked], BAR_SPAN, 10).map(([at, len]) => ({ y: BAR_TOP + at, h: len }));
  const mid = segs.map((s) => s.y + s.h / 2);
  const curve = (from: number, to: number) => `M8 ${from} C 55 ${from}, 45 ${to}, 100 ${to}`;
  const rows = [
    { amount: now, say: "to the farmer, now", kind: "now" },
    { amount: vesting, say: "vesting, released over time", kind: "vest" },
    { amount: locked, say: `stays locked for the other ${otherBags === undefined ? "" : `${otherBags} `}bags`, kind: "locked" },
  ];
  const classes = [
    "scene-pay",
    paid ? "" : "is-pending",
    active && !reduced ? "is-active" : "",
    active && !reduced && paid ? "is-playing" : "",
  ].filter(Boolean);

  return (
    <section className={classes.join(" ")} aria-label="Paid from the locked money">
      <div className="scene-pay__tag">
        <Hanging len={6}>
          <TagOutline title={paid ? "Cover burned" : "Burned when paid"} sub={bag ? `bag ${bag}` : undefined} />
        </Hanging>
      </div>
      <div className="scene-flow">
        <p className="sr-only">The {fmtUnits(deposit)} tUSD the seed company locked splits three ways.</p>
        <svg className="scene-flow__draw" viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <rect className="scene-flow__now-bar" x="0" y={segs[0]!.y} width="8" height={segs[0]!.h} />
          <rect className="scene-flow__vest-bar" x="0" y={segs[1]!.y} width="8" height={segs[1]!.h} />
          <rect className="scene-flow__locked-bar" x="0" y={segs[2]!.y} width="8" height={segs[2]!.h} />
          <path className="scene-flow__now" d={curve(mid[0]!, ROW_Y[0])} />
          <path className="scene-flow__vest" d={curve(mid[1]!, ROW_Y[1])} />
          <path className="scene-flow__locked" d={curve(mid[2]!, ROW_Y[2])} />
        </svg>
        <ul className="scene-flow__rows">
          {rows.map((r, i) => (
            <li key={r.kind} className={`scene-flow__row scene-flow__row--${r.kind}`} style={{ top: `${(ROW_Y[i]! / H) * 100}%` }}>
              <b>{fmtUnits(r.amount)} tUSD</b>
              <span>{r.say}</span>
            </li>
          ))}
        </ul>
      </div>
      {!paid && state?.note && (
        <p className={`scene-note scene-pay__note${state.status === "failed" ? " scene-note--error" : ""}`} role="status">
          {state.note}
        </p>
      )}
    </section>
  );
}
