import { Hanging, Tag } from "../../../components/tag/Tag";
import { DEMO_BAGS } from "../../../lib/autoplay";
import { fmtUnits, shortHash } from "../../../lib/format";
import { WEATHER_PAYOUT } from "../liveRun";
import "./chapter2.css";
import type { Tk } from "./kit";
import { Icon } from "./parts";
import { fmtWhen, shortAddr } from "./seasonData";
import type { ChapterData, ChapterModule, StageProps } from "./types";

// Chapter 2, "Tie the cover": the code comes out of the bag, goes into the
// phone, and the cover (the CIP-113 token, drawn as the app's tag) drops into
// the farmer's wallet. Then bag 2, then a rain cover under each.

/**
 * A bag's label as lib/label.ts prints it (SP1-<batch>-<bag index>-<code>-<proof>),
 * shortened, with the secret code and its proof hidden: the run never records them.
 */
export const maskedLabel = (batchName: string | undefined, index: number): string =>
  `SP1-${batchName ? `${batchName.slice(0, 4)}…` : "••••"}-${index}-••••`;

type Row = [string, string];

/** The tag's rows, real values only. An empty value is filled in by a beat, or hidden. */
function tagRows(d: ChapterData, bag: number, held: string, until?: string): Row[] {
  const rows: [string, string | undefined][] = [
    ["Batch", d.facts.batchName && shortHash(d.facts.batchName, 6)],
    ["Bag", `${bag} of ${DEMO_BAGS}`],
    ["Pays", `${fmtUnits(d.terms.payoutPerBag)} tUSD`],
    ["Held by", held],
    ["Claim until", until],
  ];
  return rows.filter((r): r is Row => r[1] !== undefined);
}

function RainTag({ r, says }: { r: string; says: string }) {
  return (
    <div className="cx-c2-rain cx-hid" data-r={r}>
      <Icon name="droplets" />
      <div>
        <b>Rain cover</b>
        <span>{says}</span>
      </div>
    </div>
  );
}

function Stage({ data }: StageProps) {
  const { farmerAddress, claimUntil, batchName } = data.facts;
  const pays = `pays ${fmtUnits(WEATHER_PAYOUT)} tUSD`;
  return (
    <>
      <div className="cx-at" style={{ left: 0, top: "7em" }}>
        <svg className="cx-c2-bag" viewBox="0 0 150 246" aria-hidden="true" data-r="bag">
          <g className="cx-c2-slip">
            <rect x="27" y="2" width="96" height="40" rx="3" fill="#fff" stroke="#11261B" strokeWidth="2" />
            <text x="75" y="18" textAnchor="middle" fontSize="8" fill="#4B6152">
              Code inside
            </text>
            <text className="cx-c2-mono" x="75" y="33" textAnchor="middle" fontSize="9" fontWeight="600" fill="#11261B">
              {maskedLabel(batchName, 0)}
            </text>
          </g>
          <path d="M22 48 Q10 135 20 232 Q75 244 130 232 Q140 135 128 48 Z" fill="#E8DABA" stroke="#11261B" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M18 34 Q75 22 132 34 L128 52 Q75 40 22 52 Z" fill="#D8C79C" stroke="#11261B" strokeWidth="2.4" strokeLinejoin="round" />
          <path d="M24 44 Q75 32 126 44" fill="none" stroke="#11261B" strokeWidth="1.6" strokeDasharray="4 4" />
          <rect x="36" y="86" width="78" height="100" rx="5" fill="#F9FCF5" stroke="#11261B" strokeWidth="2" />
          <rect x="36" y="86" width="78" height="26" rx="5" fill="#1F6B3D" />
          <rect x="36" y="100" width="78" height="12" fill="#1F6B3D" />
          <text x="75" y="104" textAnchor="middle" fontSize="13" fontWeight="800" fill="#fff">
            GreenSeed
          </text>
          <text x="75" y="132" textAnchor="middle" fontSize="9.5" fill="#11261B">
            Certified
          </text>
          <text x="75" y="145" textAnchor="middle" fontSize="9.5" fill="#11261B">
            maize seed
          </text>
          <text x="75" y="172" textAnchor="middle" fontSize="11" fontWeight="700" fill="#11261B">
            Bag 1 of {DEMO_BAGS}
          </text>
        </svg>
      </div>

      <div className="cx-c2-phone" data-r="phone">
        <p className="cx-c2-app">Seedproof</p>
        <p className="cx-c2-l">Code from the bag</p>
        <p className="cx-c2-in" data-r="input" />
        <p className="cx-c2-btn" data-r="btn">
          Activate cover
        </p>
        <p className="cx-c2-ok cx-later" data-r="ok">
          <Icon name="check" />
          Covered
        </p>
        <p className="cx-c2-skip cx-later" data-r="skip1">
          Not run here
        </p>
      </div>

      <p className="cx-lbl" style={{ left: "37em", top: "0.4em" }}>
        <b>Farmer's wallet</b>the cover lands here
      </p>

      {/* Each wrapper's top left is placed so the nail sits where the sketch's did. */}
      <div className="cx-at" style={{ left: "37.9em", top: "5.2em" }}>
        <div className="cx-tagwrap cx-c2-hang" data-r="h1">
          <Hanging len={4}>
            <Tag className="cx-hid" rows={tagRows(data, 1, "", claimUntil === undefined ? "" : fmtWhen(claimUntil))} />
            <RainTag r="rt1" says={`${pays} in a dry spell`} />
          </Hanging>
        </div>
      </div>
      <div className="cx-at" style={{ left: "51.8em", top: "5.2em" }}>
        <div className="cx-tagwrap cx-c2-hang cx-c2-hang--small" data-r="h2">
          <Hanging len={6} late>
            {/* Bag 2's own claim window is not in the run record: no "Claim until" row. */}
            <Tag className="cx-hid" rows={tagRows(data, 2, farmerAddress ? shortAddr(farmerAddress) : "")} />
            <RainTag r="rt2" says={pays} />
          </Hanging>
        </div>
      </div>
      <p className="cx-c2-skip cx-later" style={{ left: "52.8em", top: "8.4em" }} data-r="skip2">
        Not run here
      </p>
      <p className="cx-c2-skip cx-later" style={{ left: "38em", top: "26em" }} data-r="skip3">
        Rain cover: not run here
      </p>
    </>
  );
}

const tagOf = (hang: Element): HTMLElement => hang.querySelector<HTMLElement>(".tag")!;
const nailOf = (hang: Element): HTMLElement => hang.querySelector<HTMLElement>(".hanger__nail")!;

/** Set a tag row's value, or hide the row (undefined: the run has not said it). Returns the value's element. */
function fill(tag: Element, label: string, value: string | undefined): HTMLElement | undefined {
  const row = [...tag.querySelectorAll<HTMLElement>(".tag__row")].find((x) => x.querySelector("dt")?.textContent === label);
  const dd = row?.querySelector<HTMLElement>("dd");
  if (!row || !dd) return undefined;
  row.style.display = value === undefined ? "none" : "";
  if (value !== undefined) dd.textContent = value;
  return dd;
}

/** Show a hidden thing with its entrance animation, or at once when fast. */
function reveal(tk: Tk, el: Element, anim: string): void {
  el.classList.remove("cx-hid");
  if (!tk.fast) el.classList.add(anim);
}

export const chapter2: ChapterModule = {
  Stage,
  beats: {
    "2.1": async ({ tk, r, data, skipped }) => {
      if (skipped) return void r.skip1.classList.add("is-on");
      r.bag.classList.add("is-open");
      await tk.wait(800);
      r.input.classList.add("is-typing");
      await tk.type(r.input, maskedLabel(data().facts.batchName, 0), 95);
      await tk.wait(250);
      r.input.classList.remove("is-typing");
      if (!tk.fast) r.btn.classList.add("is-pressed");
    },

    "2.2": async ({ tk, r, data, skipped }) => {
      if (skipped) return void r.skip1.classList.add("is-on");
      const { farmerAddress, claimUntil } = data().facts;
      const tag = tagOf(r.h1);
      r.ok.classList.add("is-on");
      await tk.fly(r.btn, nailOf(r.h1), { cls: "cx-spark", lift: 6, ms: 650 });
      reveal(tk, tag, "cx-drop");
      // A live run learns the claim window as this activation is sent.
      fill(tag, "Claim until", claimUntil === undefined ? undefined : fmtWhen(claimUntil));
      await tk.wait(950);
      const held = fill(tag, "Held by", farmerAddress ? "" : undefined);
      if (held && farmerAddress) await tk.type(held, shortAddr(farmerAddress), 55);
    },

    "2.3": async ({ tk, r, data, skipped }) => {
      if (skipped) return void r.skip2.classList.add("is-on");
      const { farmerAddress } = data().facts;
      const tag = tagOf(r.h2);
      fill(tag, "Held by", farmerAddress ? shortAddr(farmerAddress) : undefined);
      await tk.fly(r.btn, nailOf(r.h2), { cls: "cx-spark", lift: 6, ms: 650 });
      reveal(tk, tag, "cx-drop");
      await tk.wait(900);
    },

    "2.4": async ({ tk, r, skipped }) => {
      if (skipped) return void r.skip3.classList.add("is-on");
      // The run issues one rain policy per covered bag: each hangs under its cover.
      for (const [hang, rain] of [
        [r.h1, r.rt1],
        [r.h2, r.rt2],
      ] as const) {
        if (tagOf(hang).classList.contains("cx-hid")) continue;
        reveal(tk, rain, "cx-c2-clip");
        await tk.wait(450);
      }
      await tk.wait(450);
    },
  },
};
