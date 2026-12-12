import { Hanging, Tag, TagOutline } from "../../../components/tag/Tag";
import { coverRows, refusingScript } from "./seasonData";
import type { BeatContext, ChapterModule, StageProps } from "./types";
import "./chapter3.css";

// Chapter 3, try to take it: the farmer's cover never moves. A dashed copy
// travels the CIP-113 transfer path (logic base, registry, the Seedproof
// script named there), is refused and comes back. The box shows the run's
// real answer: the script that refused.

function Stage({ data }: StageProps) {
  const rows = coverRows(data.facts, data.terms.payoutPerBag, 1, data.facts.claimUntil);
  // Each tag's top-left corner in stage em; its nail is 11 tag-em to the right.
  return (
    <div className="cx-c3" data-r="root">
      <div className="cx-at" style={{ left: "2.4em", top: "2.5em" }}>
        <div className="cx-tagwrap">
          <Hanging>
            <Tag rows={rows} />
          </Hanging>
        </div>
      </div>
      <div className="cx-at" style={{ left: "45.4em", top: "2.5em" }}>
        <div className="cx-tagwrap">
          <Hanging swing={false}>
            <TagOutline title="Empty" sub="a buyer's wallet" />
          </Hanging>
        </div>
      </div>

      <div className="cx-c3-track">
        <span className="cx-c3-node" style={{ left: "6em" }} data-r="n1">
          <b>Logic base</b>
        </span>
        <span className="cx-c3-node is-down" style={{ left: "13em" }} data-r="n2">
          <b>Registry</b>
        </span>
        <span className="cx-c3-node cx-c3-node--gate" style={{ left: "20em" }} data-r="n3">
          <b>Seedproof script</b>
        </span>
        <span className="cx-c3-packet" data-r="pk">
          <svg viewBox="0 0 30 42" aria-hidden="true">
            <polygon points="5,1 25,1 29,5 29,41 1,41 1,5" />
          </svg>
        </span>
        <span className="cx-stamp" style={{ left: "10.6em", top: "2.3em" }} data-r="stamp">
          Refused
        </span>
      </div>

      <p className="cx-c3-who" style={{ left: "1em" }}>
        <b>Farmer's wallet</b>
        <small>holds the cover</small>
      </p>
      <p className="cx-c3-who" style={{ left: "44em" }}>
        <b>A buyer</b>
        <small>wants the cover</small>
      </p>

      <p className="cx-c3-box cx-later" style={{ left: "14.5em", top: "29em" }} data-r="box">
        <b data-r="boxHead">Refused.</b> <span data-r="boxText">Nothing was signed or sent.</span>
        <code data-r="boxCode" />
      </p>
    </div>
  );
}

/** A stale beat (tk.fast) skips CSS transitions too, so it lands on its end state at once. */
const begin = ({ r, tk }: BeatContext) => r.root.classList.toggle("cx-c3--now", tk.fast);

/** Move the dashed copy along the track to `em`, taking `ms`. */
async function go({ r, tk }: BeatContext, em: number, ms = 900) {
  r.pk.style.transitionDuration = `${ms}ms, 300ms`;
  r.pk.style.translate = `${em}em 0`;
  await tk.wait(ms);
}

/** The step did not run here: say so in the box, with the runner's own note. */
function notRun({ r, data }: BeatContext) {
  r.box.classList.add("is-quiet", "is-on");
  r.boxHead.textContent = "Not run here.";
  r.boxText.textContent = data().steps.transfer?.note ?? "";
}

export const chapter3: ChapterModule = {
  Stage,
  beats: {
    "3.1": async (ctx) => {
      begin(ctx);
      if (ctx.skipped) return notRun(ctx);
      const { r, tk } = ctx;
      r.pk.style.opacity = "1";
      await tk.wait(300);
      await go(ctx, 6);
      r.n1.classList.add("is-on");
      await go(ctx, 13);
      r.n2.classList.add("is-on");
    },
    "3.2": async (ctx) => {
      begin(ctx);
      if (ctx.skipped) return notRun(ctx);
      await go(ctx, 17.6, 700);
      ctx.r.n3.classList.add("is-ask");
      await ctx.tk.wait(1900);
    },
    "3.3": async (ctx) => {
      begin(ctx);
      if (ctx.skipped) return notRun(ctx);
      const { r, tk } = ctx;
      r.n1.classList.add("is-on");
      r.n2.classList.add("is-on");
      r.n3.classList.remove("is-ask");
      r.n3.classList.add("is-no");
      r.stamp.classList.add("is-on");
      r.pk.classList.add("is-shake");
      await tk.wait(600);
      await go(ctx, 0, 800);
      r.pk.style.opacity = "0";
      const script = refusingScript(ctx.data().steps.transfer?.detail);
      r.boxCode.textContent = script ? `script ${script}` : "";
      r.boxCode.hidden = !script;
      r.box.classList.add("is-on");
      await tk.wait(900);
    },
  },
};
