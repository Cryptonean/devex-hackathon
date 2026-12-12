import { MithrilProof } from "../../components/MithrilProof";
import { DEMO_BAGS, demoTerms, type StepId } from "../../lib/autoplay";
import { fmtCountdown, fmtTime, fmtUnits, shortHash, txLink } from "../../lib/format";
import { moneyOf, type RunFacts, STEP_IDS, type Steps, stepsUpTo } from "../../lib/replay";
import { fromStoredTerms } from "../../lib/session";
import { CHIP, STEP_COPY } from "./copy";
import { DefaultScene } from "./DefaultScene";
import { DemoRail } from "./DemoRail";
import { PayScene, TransferScene, VoteScene } from "./scenes";

// One step of the run on screen, the same for the replay and the live run:
// the sentence on the left, the stage on the right, the rail below.

/** Steps whose transaction pays the farmer: each gets a Mithril proof once in a block. */
const PAYOUTS = new Set<StepId>(["pay", "weatherPaid"]);

const shortAddr = (a: string) => (a.length > 18 ? `${a.slice(0, 12)}…${a.slice(-5)}` : a);
const fmtWhen = (ms: number) => new Date(ms).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The tag's rows: real values only, so a value not known yet is left out. */
function tagRows(facts: Partial<RunFacts>, payout: bigint, bag: number, claimUntil?: number): [string, string][] {
  const rows: [string, string | undefined][] = [
    ["Batch", facts.batchName && shortHash(facts.batchName, 6)],
    ["Bag", `${bag} of ${DEMO_BAGS}`],
    ["Pays", `${fmtUnits(payout)} tUSD`],
    ["Held by", facts.farmerAddress && shortAddr(facts.farmerAddress)],
    ["Claim until", claimUntil === undefined ? undefined : fmtWhen(claimUntil)],
  ];
  return rows.filter((r): r is [string, string] => Boolean(r[1]));
}

export type DemoViewProps = {
  /** The step on screen. */
  index: number;
  /** Every step's state known so far: the ticks show these. */
  steps: Steps;
  facts: Partial<RunFacts>;
  replay: boolean;
  /** Replay only: how far through the step on screen. */
  progress?: number;
  /** For the imagery when the run has not said when the cover was activated. */
  fallbackActivatedAt: number;
  now: number;
  onPick: (index: number) => void;
};

export function DemoView({ index, steps, facts, replay, progress, fallbackActivatedAt, now, onPick }: DemoViewProps) {
  const id = STEP_IDS[index];
  const copy = STEP_COPY[id];
  const shown = stepsUpTo(steps, index);
  const state = shown[id];
  // Before the batch exists, the demo's own terms (the same constants the run uses).
  const terms = facts.terms ? fromStoredTerms(facts.terms) : demoTerms(0);
  const rows = tagRows(facts, terms.payoutPerBag, 1, facts.claimUntil);
  const scene = { state, active: true, replay, tagRows: rows };
  const opensIn = state?.status === "waiting" && state.opensAt !== undefined ? state.opensAt - now : undefined;

  return (
    <div className="demo-view">
      <section className="demo-copy" aria-labelledby="demo-step-title">
        <div aria-live="polite" aria-atomic="true">
          <div key={id} className="demo-copy__in">
            <p className="demo-copy__n">
              <span className="mono">
                Step {index + 1} of {STEP_IDS.length}
              </span>
              <span className="chip">{copy.who}</span>
            </p>
            <h2 id="demo-step-title" className="demo-copy__title">
              {copy.title}
            </h2>
            <p className="lede">{copy.says}</p>
          </div>
        </div>
        <p className="demo-copy__state" aria-live="polite">
          {state && <span className={`chip chip--${state.status}`}>{CHIP[state.status]}</span>}
          {state?.note && <span>{state.note}</span>}
        </p>
        {opensIn !== undefined && opensIn > 0 && (
          <p className="demo-copy__opens mono small">
            Opens at {fmtTime(state!.opensAt!)}, in {fmtCountdown(opensIn)}
          </p>
        )}
        {state?.txHash && copy.tx && (
          <a className="link demo-copy__tx" href={txLink(state.txHash)} target="_blank" rel="noreferrer">
            {copy.tx} on Cardanoscan <span className="mono">{shortHash(state.txHash)}</span>
          </a>
        )}
        {PAYOUTS.has(id) && state?.status === "done" && state.txHash && <MithrilProof key={state.txHash} txHash={state.txHash} />}
      </section>

      <div key={id} className="demo-stage">
        {id === "transfer" ? (
          <TransferScene {...scene} />
        ) : id === "claim" ? (
          <VoteScene {...scene} claim={state?.claim} activatedAt={facts.activatedAt ?? fallbackActivatedAt} />
        ) : id === "pay" ? (
          <PayScene {...scene} payout={terms.payoutPerBag} upfront={terms.upfrontPerBag} deposit={terms.payoutPerBag * BigInt(DEMO_BAGS)} />
        ) : (
          <DefaultScene id={id} steps={shown} rows={rows} rows2={tagRows(facts, terms.payoutPerBag, 2)} payout={terms.payoutPerBag} />
        )}
      </div>

      <DemoRail index={index} steps={steps} progress={progress} onPick={onPick} money={moneyOf(shown, terms)} />
    </div>
  );
}
