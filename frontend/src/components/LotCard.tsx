import { type KeyboardEvent, useState } from "react";

import { shortHash } from "../lib/format";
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
import "./evidence.css";

// One seed lot in the index: its score, its status, and every field sown
// from it against the nearby fields, by how much they greened. A field opens
// its satellite images.

type Picked = { kind: "lot" | "control"; n: number; field: FieldResult };

const W = 640;
const LEFT = 118;
const RIGHT = 16;
const ROWS = { lot: 46, control: 100 } as const;
const AXIS_Y = 136;
const TICKS = [-0.2, 0, 0.2, 0.4, 0.6];
const OUTCOME_TEXT: Record<Outcome, string> = { greened: "greened", bare: "stayed bare", unknown: "no clear result" };

const xOf = (v: number) => LEFT + greenUpPosition(v) * (W - LEFT - RIGHT);
const signed = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`;
const fieldName = (p: Pick<Picked, "kind" | "n">) => `${p.kind === "lot" ? "Lot field" : "Nearby field"} ${p.n + 1}`;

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
          className={`dot dot--${outcome}${isPicked ? " dot--picked" : ""}`}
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
  const unknown = [...lot.fields, ...lot.controls].filter((f) => f.greenUp === null).length;
  const rise = xOf(GREEN_RISE);

  return (
    <figure className="lotchart">
      <svg viewBox={`0 0 ${W} 156`} className="lotchart__svg" aria-labelledby={`chart-${lot.batchName}`}>
        <title id={`chart-${lot.batchName}`}>
          Green-up of {lot.fields.length} fields sown from this lot and {lot.controls.length} nearby fields, from{" "}
          {GREEN_UP_MIN} to {GREEN_UP_MAX} NDVI
        </title>
        <rect x={rise} y={14} width={W - RIGHT - rise} height={AXIS_Y - 20} className="lotchart__green" />
        <line x1={rise} x2={rise} y1={14} y2={AXIS_Y} className="lotchart__rise" />
        <text x={rise + 6} y={26} className="lotchart__note">
          greened (+{GREEN_RISE})
        </text>
        <text x={0} y={ROWS.lot + 4} className="lotchart__row">
          This lot
        </text>
        <text x={0} y={ROWS.control + 4} className="lotchart__row">
          Nearby fields
        </text>
        <line x1={LEFT} x2={W - RIGHT} y1={AXIS_Y} y2={AXIS_Y} className="lotchart__axis" />
        {TICKS.map((t) => (
          <text key={t} x={xOf(t)} y={AXIS_Y + 16} textAnchor="middle" className="lotchart__tick">
            {t === 0 ? "0" : signed(t)}
          </text>
        ))}
        {dots("control", lot.controls)}
        {dots("lot", lot.fields)}
      </svg>
      <figcaption className="small muted">
        NDVI green-up after planting, per field. Pick a dot to see that field from space.
        {unknown > 0 && ` ${unknown} field${unknown === 1 ? " has" : "s have"} no clear result and ${unknown === 1 ? "is" : "are"} not drawn.`}
      </figcaption>
    </figure>
  );
}

export function LotCard({ lot }: { lot: Lot }) {
  const [picked, setPicked] = useState<Picked>();
  const plantedAt = picked ? (picked.field.plantedAt ?? (lot.demo ? DEMO_PLANTED_AT : undefined)) : undefined;
  const greened = (list: FieldResult[]) => list.filter((f) => fieldOutcome(f) === "greened").length;
  const titleId = `lot-${lot.batchName}`;

  return (
    <article className={`lot lot--${lot.status}`} aria-labelledby={titleId}>
      <header className="lot__head">
        <p className="lot__score">
          <span className="sr-only">Score </span>
          <span className="lot__num">{lot.score ?? "—"}</span>
          <span className="lot__of">/100</span>
        </p>
        <div className="lot__title">
          <p className="lot__kicker mono">Seed lot</p>
          <h2 id={titleId} className="lot__name mono" title={lot.batchName}>
            {shortHash(lot.batchName, 12)}
          </h2>
          <p className="lot__stamps">
            <span className={`stamp lot__status lot__status--${lot.status}`}>{STATUS_LABEL[lot.status]}</span>
            {lot.demo && <span className="stamp lot__demo">Demo data</span>}
          </p>
        </div>
      </header>
      <p className="lot__sentence">{lotSentence(lot.status)}</p>
      <dl className="lot__facts">
        <dt>Lot fields</dt>
        <dd>
          {greened(lot.fields)} of {lot.fields.length} greened
        </dd>
        <dt>Nearby fields</dt>
        <dd>
          {greened(lot.controls)} of {lot.controls.length} greened
        </dd>
        {lot.anchorTx && (
          <>
            <dt>On chain</dt>
            <dd>
              Seed-quality record, label 1864
              <TxRef hash={lot.anchorTx} />
            </dd>
          </>
        )}
      </dl>
      <LotChart lot={lot} picked={picked} onPick={setPicked} />
      {lot.method && <p className="small muted">How: {lot.method}</p>}
      {lot.demo && (
        <p className="small muted">
          Demo data: real Sentinel-2 history of real cropland near the demo farm in the 2026 season. Splitting those fields into
          lots is simulated.
        </p>
      )}
      {picked && (
        <section className="lot__field" aria-label={`${fieldName(picked)} from space`}>
          <p className="lot__field-head">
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
    </article>
  );
}
