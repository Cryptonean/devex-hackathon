import { LotCard } from "../../components/LotCard";
import { Hanging, MiniTag, type Punch, Tag, TagOutline } from "../../components/tag/Tag";
import { DEMO_BAGS, type StepId, type StepState } from "../../lib/autoplay";
import { fmtUnits } from "../../lib/format";
import { happened, type Steps } from "../../lib/replay";

// The stage for every step that has no scene of its own: the cover tag as it
// stands at this step, the step's details, and the seed lot on the lot step.

type DefaultSceneProps = {
  id: StepId;
  /** The run as it stood at this step. */
  steps: Steps;
  /** Bag 1's tag rows, and bag 2's (no claim time known for it). */
  rows: [string, string][];
  rows2: [string, string][];
  payout: bigint;
};

/** A verifier that signed punches its hole; while the claim runs, all three are being checked. */
export function punchesOf(claim?: StepState): [Punch, Punch, Punch] {
  const signed = new Set(claim?.claim?.votes?.map((v) => v.member));
  const each = (m: number): Punch => (signed.has(m) ? "on" : claim?.status === "running" ? "wait" : "off");
  return [each(0), each(1), each(2)];
}

function BagSheet({ steps, payout }: { steps: Steps; payout: bigint }) {
  const closed = happened(steps.close);
  const bag = (i: number) => {
    if (i === 0 && happened(steps.pay)) return { tone: "used", state: "Paid", sub: "cover burned" } as const;
    if (i === 1 && happened(steps.expire)) return { tone: "used", state: "Expired", sub: "cover burned" } as const;
    if (i < 2 && happened(steps[i === 0 ? "activate1" : "activate2"])) return { tone: "tied", state: "Tied to a farmer" } as const;
    return { tone: "unsold", state: closed ? "Never sold" : "Not sold yet", sub: closed ? "money back to the company" : `${fmtUnits(payout)} tUSD locked` } as const;
  };
  return (
    <ul className="demo-sheet" aria-label={`The batch's ${DEMO_BAGS} bag tags`}>
      {Array.from({ length: DEMO_BAGS }, (_, i) => (
        <li key={i}>
          <MiniTag name={`Bag ${i + 1}`} {...bag(i)} />
        </li>
      ))}
    </ul>
  );
}

function Cover({ rows, punches, burned, bag, late }: { rows: [string, string][]; punches?: [Punch, Punch, Punch]; burned: boolean; bag: number; late?: boolean }) {
  return (
    <Hanging size="md" len={4} late={late} swing={!burned}>
      {burned ? <TagOutline size="md" title="Cover burned" sub={`bag ${bag} of ${DEMO_BAGS}`} /> : <Tag size="md" rows={rows} punches={punches} />}
    </Hanging>
  );
}

function Tags({ id, steps, rows, rows2 }: Omit<DefaultSceneProps, "payout">) {
  if (!happened(steps.activate1)) return <TagOutline size="md" title="No cover yet" sub="minted when a bag is activated" />;
  const bag1 = <Cover rows={rows} punches={punchesOf(steps.claim)} burned={happened(steps.pay)} bag={1} />;
  if (id === "activate2" || id === "expire") {
    return (
      <>
        {bag1}
        {happened(steps.activate2) && <Cover rows={rows2} burned={happened(steps.expire)} bag={2} late />}
      </>
    );
  }
  return bag1;
}

export function DefaultScene({ id, steps, rows, rows2, payout }: DefaultSceneProps) {
  const state = steps[id];
  const sheet = id === "register" || id === "close";
  // A sheet of bags, or two tags side by side, takes the full width; the details go below.
  const wide = sheet || id === "activate2" || id === "expire";
  return (
    <div className={`demo-scene${wide ? " demo-scene--wide" : ""}`}>
      <div className="demo-scene__tags">{sheet && happened(steps.register) ? <BagSheet steps={steps} payout={payout} /> : <Tags id={id} steps={steps} rows={rows} rows2={rows2} />}</div>
      <div className="demo-scene__more">
        {state?.detail && state.detail.length > 0 && (
          <ul className="demo-detail">
            {state.detail.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        )}
        {id === "lot" && state?.lot && <LotCard lot={state.lot} />}
      </div>
    </div>
  );
}
