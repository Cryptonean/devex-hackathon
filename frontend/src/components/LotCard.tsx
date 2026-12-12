import { type KeyboardEvent, useState } from "react";

import { readableName } from "../lib/format";
import { DEMO_PLANTED_AT } from "../lib/location";
import {
  type FieldResult,
  fieldOutcome,
  GREEN_RISE,
  GREEN_UP_MAX,
  GREEN_UP_MIN,
  greenUpPosition,
  type Lot,
  lotSentence,
  type Outcome,
  STATUS_LABEL,
} from "../lib/lots";
import { SatelliteView } from "./SatelliteView";
import { TxRef } from "./Step";
// SatelliteView needs its sat__ styles from evidence.css; the card itself is styled in check.css.
import "./evidence.css";
import "../screens/check.css";

// One seed lot in the index: its score, its status, and every field sown
// from it against the nearby fields, by how much they greened. A field opens
// its satellite images. The words behind the numbers stay folded.

type Picked = { kind: "lot" | "control"; n: number; field: FieldResult };

const W = 640;
const LEFT = 132;
const RIGHT = 22;
const ROWS = { lot: 46, control: 100 } as const;
const AXIS_Y = 136;
const TICKS = [-0.2, 0, 0.2, 0.4, 0.6];
const OUTCOME_TEXT: Record<Outcome, string> = { greened: "greened", bare: "stayed bare", unknown: "no clear result" };

const xOf = (v: number) => LEFT + greenUpPosition(v) * (W - LEFT - RIGHT);
const signed = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`;
const fieldName = (p: Pick<Picked, "kind" | "n">) => `${p.kind === "lot" ? "Lot field" : "Nearby field"} ${p.n + 1}`;
const greened = (list: FieldResult[]) => `${list.filter((f) => fieldOutcome(f) === "greened").length} of ${list.length} greened`;

function LotChart({ lot, picked, onPick }: { lot: Lot; picked?: Picked; onPick: (p: Picked) => void }) {
  const dots = (kind: Picked["kind"], list: FieldResult[]) =>
    list.map((field, n) => {
      if (field.greenUp === null) return null;
      const outcome = fieldOutcome(field);
      const p = { kind, n, field };
      const label = `${fieldName(p)}: green-up ${signed(field.greenUp)}, ${OUTCOME_TEXT[outcome]}. Show its satellite images.`;
      const choose = () => onPick(p);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          choose();
        }
      };
      const isPicked = picked?.kind === kind && picked.n === n;
      return (
        <g
          key={`${kind}${n}`}
          className={`check-dot check-dot--${outcome}${isPicked ? " check-dot--picked" : ""}`}
          role="button"
          tabIndex={0}
          aria-label={label}
          aria-pressed={isPicked}
          onClick={choose}
          onKeyDown={onKey}
          transform={`translate(${xOf(field.greenUp)} ${ROWS[kind] + ((n % 3) - 1) * 9})`}
        >
          <circle r={7} />
        </g>
      );
    });
  const rise = xOf(GREEN_RISE);
  // Each row's name with its count: the count is what the dots add up to.
  const rowLabel = (kind: Picked["kind"], name: string, list: FieldResult[]) => (
    <>
      <text x={0} y={ROWS[kind] - 3} className="check-chart__row">
        {name}
      </text>
      <text x={0} y={ROWS[kind] + 15} className="check-chart__count">
        {greened(list)}
      </text>
    </>
  );

  return (
    <figure className="check-chart">
      <svg viewBox={`0 0 ${W} 156`} className="check-chart__svg" aria-labelledby={`chart-${lot.batchName}`}>
        <title id={`chart-${lot.batchName}`}>
          Green-up of {lot.fields.length} fields sown from this lot and {lot.controls.length} nearby fields, from{" "}
          {GREEN_UP_MIN} to {GREEN_UP_MAX} NDVI
        </title>
        <rect x={rise} y={14} width={W - RIGHT - rise} height={AXIS_Y - 20} className="check-chart__green" />
        <line x1={rise} x2={rise} y1={14} y2={AXIS_Y} className="check-chart__rise" />
        <text x={rise + 6} y={26} className="check-chart__note">
          greened
        </text>
        {rowLabel("lot", "This lot", lot.fields)}
        {rowLabel("control", "Nearby fields", lot.controls)}
        <line x1={LEFT} x2={W - RIGHT} y1={AXIS_Y} y2={AXIS_Y} className="check-chart__axis" />
        {TICKS.map((t) => (
          <text key={t} x={xOf(t)} y={AXIS_Y + 16} textAnchor="middle" className="check-chart__tick">
            {t === 0 ? "0" : signed(t)}
          </text>
        ))}
        {dots("control", lot.controls)}
        {dots("lot", lot.fields)}
      </svg>
      <figcaption className="small muted">Pick a dot to see a field from space.</figcaption>
    </figure>
  );
}

export function LotCard({ lot }: { lot: Lot }) {
  const [picked, setPicked] = useState<Picked>();
  const plantedAt = picked ? (picked.field.plantedAt ?? (lot.demo ? DEMO_PLANTED_AT : undefined)) : undefined;
  const unknown = [...lot.fields, ...lot.controls].filter((f) => f.greenUp === null).length;
  const titleId = `lot-${lot.batchName}`;

  return (
    <article className={`check-lot check-lot--${lot.status}`} aria-labelledby={titleId}>
      <header className="check-lot__head">
        <div className="check-lot__title">
          <h3 id={titleId} className="check-lot__name" title={lot.batchName}>
            {readableName(lot.batchName)}
          </h3>
          <p className="check-lot__stamps">
            <span className="stamp check-lot__status">{STATUS_LABEL[lot.status]}</span>
            {lot.demo && <span className="stamp check-lot__demo">Demo data</span>}
          </p>
        </div>
        {lot.score === null ? (
          <p className="check-lot__score check-lot__score--none">No score yet</p>
        ) : (
          <p className="check-lot__score">
            <span className="sr-only">Score </span>
            <span className="check-lot__num">{lot.score}</span>
            <span className="check-lot__of"> of 100</span>
          </p>
        )}
      </header>
      <LotChart lot={lot} picked={picked} onPick={setPicked} />
      {picked && (
        <section className="check-lot__field" aria-label={`${fieldName(picked)} from space`}>
          <p className="check-lot__field-head">
            <strong>{fieldName(picked)}</strong>
            {picked.field.greenUp !== null && <span className="mono small"> green-up {signed(picked.field.greenUp)}</span>}
            <button type="button" className="link small" onClick={() => setPicked(undefined)}>
              Close
            </button>
          </p>
          {plantedAt === undefined ? (
            <p className="small muted">The verifier did not send this field's planting date, so its images cannot be picked.</p>
          ) : (
            <SatelliteView lat={picked.field.lat} lon={picked.field.lon} plantedAt={plantedAt} />
          )}
        </section>
      )}
      <details className="check-more">
        <summary>Details</summary>
        <p>{lotSentence(lot.status)}</p>
        <p>
          Each dot is a field's NDVI green-up after planting: green dots greened, red dots stayed bare. The dashed line marks a
          rise of {GREEN_RISE}.
          {unknown > 0 && ` ${unknown} field${unknown === 1 ? " has" : "s have"} no clear result and ${unknown === 1 ? "is" : "are"} not drawn.`}
        </p>
        {lot.demo && (
          <p>
            Demo data: real Sentinel-2 history of real cropland near the demo farm in the 2026 season. Splitting those fields into
            lots is simulated.
          </p>
        )}
        {lot.anchorTx && (
          <p>
            On chain: seed-quality record, label 1864
            <TxRef hash={lot.anchorTx} />
          </p>
        )}
        {lot.method && <p>How the score is worked out: {lot.method}</p>}
      </details>
    </article>
  );
}
