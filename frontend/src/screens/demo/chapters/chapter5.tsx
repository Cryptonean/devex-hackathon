import type { ReactNode } from "react";

import { Hanging, Tag, TagOutline } from "../../../components/tag/Tag";
import { fmtUnits } from "../../../lib/format";
import { WEATHER_PAYOUT, WEATHER_THRESHOLD_TENTHS } from "../liveRun";
import { coverRows, drySpell, farmerHolds, RAIN_POLICIES, RAIN_SOURCES, rainReadings, seasonMoney } from "./seasonData";
import { Icon, type IconName, Vault, Wallet } from "./parts";
import type { BeatContext, ChapterModule, StageProps } from "./types";
import "./chapter5.css";

// Chapter 5, the season ends: four panels close one after another (the rain
// cover, the vesting, bag 2's cover, the locked money) and the two wallets on
// the right show where the money ends up. Every amount comes from the run's
// terms and the runner's own constants; a step that did not run says so.

const LIMIT_MM = WEATHER_THRESHOLD_TENTHS / 10;
/** tUSD units → tUSD, for the counters. The demo's amounts are whole tUSD. */
const tusd = (units: bigint) => Number(units) / 1e6;

type PanelProps = { n: 1 | 2 | 3 | 4; icon: IconName; title: string; at: [string, string]; result: string; children: ReactNode };

/** A panel: dim until its beat, then lit, then done with its result line. */
function Panel({ n, icon, title, at: [left, top], result, children }: PanelProps) {
  return (
    <section className="cx-c5-pn" style={{ left, top }} data-r={`p${n}`}>
      <h4>
        <Icon name={icon} />
        {title}
      </h4>
      {children}
      <p className="cx-c5-res" data-r={`r${n}`}>
        <Icon name="check" />
        <span>
          <span data-r={`r${n}Main`}>{result}</span>
          <small data-r={`r${n}Sub`} />
        </span>
      </p>
    </section>
  );
}

function Stage({ data }: StageProps) {
  const m = seasonMoney(data.terms, WEATHER_PAYOUT);
  return (
    <div className="cx-c5" data-r="root">
      <Panel n={1} icon="droplets" title="Rain cover" at={["0em", "0em"]} result="Paid, no claim">
        <div className="cx-rain" data-r="chart">
          {RAIN_SOURCES.map((source, i) => (
            <div key={source} className="cx-rain__row">
              <span>{source}</span>
              <div>
                <i data-r={`b${i + 1}`} />
                <b data-r={`v${i + 1}`}>0 mm</b>
              </div>
            </div>
          ))}
          <i className="cx-rain__need" style={{ left: "50%" }}>
            <span>under {LIMIT_MM} mm pays</span>
          </i>
        </div>
        <p className="cx-src" data-r="spell" />
      </Panel>

      <Panel n={2} icon="hourglass" title="Vesting" at={["21.3em", "0em"]} result="Released to the farmer">
        <div className="cx-c5-ring">
          <svg className="cx-ring" viewBox="0 0 36 36" aria-hidden="true">
            <circle className="cx-ring__bg" cx="18" cy="18" r="15.9" />
            <circle className="cx-ring__fg" cx="18" cy="18" r="15.9" pathLength={100} data-r="ring" />
          </svg>
          <div>
            <b data-r="vest">{fmtUnits(m.vested)}</b>
            <span>tUSD held back from the payout</span>
          </div>
        </div>
      </Panel>

      <Panel n={3} icon="tag" title="Bag 2's cover" at={["0em", "22.2em"]} result="Expired, burned">
        {/* The tag's top-left corner in panel em; its nail is 11 tag-em to the right. */}
        <div className="cx-at" style={{ left: "6.14em", top: "4.6em" }}>
          <div className="cx-tagwrap" style={{ fontSize: "0.36em" }}>
            <Hanging len={3}>
              <div data-r="t2">
                <Tag rows={coverRows(data.facts, data.terms.payoutPerBag, 2)} />
              </div>
              <div className="cx-c5-exp cx-hid" data-r="exp">
                <TagOutline title="Expired" sub="never claimed" />
              </div>
            </Hanging>
          </div>
        </div>
      </Panel>

      <Panel n={4} icon="store" title="Locked money" at={["21.3em", "22.2em"]} result="Batch closed">
        <Vault r="vault" state="paid1" perBag={tusd(data.terms.payoutPerBag)} mini style={{ left: "1.1em", top: "5em" }} />
      </Panel>

      <Wallet
        r="wfa"
        icon="sprout"
        name="Farmer"
        amount={fmtUnits(m.upfront)}
        unit="tUSD"
        sub={farmerHolds(m, false, false).sub}
        style={{ left: "44em", top: "5.5em" }}
      />
      <Wallet
        r="wco"
        icon="store"
        name="Seed company"
        amount="0"
        unit="tUSD back"
        sub={`from ${fmtUnits(m.deposit)} locked`}
        style={{ left: "44em", top: "27.6em" }}
      />
    </div>
  );
}

/** Light panel `n`; a stale beat (tk.fast) skips CSS transitions so it lands at once. */
function open({ r, tk }: BeatContext, n: number) {
  r.root.classList.toggle("cx-c5--now", tk.fast);
  r[`p${n}`].classList.add("is-active");
}

/** Close panel `n` with its result line (the default one when `main` is left out). */
function close({ r }: BeatContext, n: number, main?: string, sub = "") {
  r[`p${n}`].classList.remove("is-active");
  r[`p${n}`].classList.add("is-done");
  if (main !== undefined) r[`r${n}Main`].textContent = main;
  r[`r${n}Sub`].textContent = sub;
  r[`r${n}`].classList.add("is-on");
}

/** The step did not run here: the panel says so, with the runner's own note, and nothing moves. */
function notRun(ctx: BeatContext, n: number, note?: string) {
  ctx.r[`r${n}`].classList.add("is-quiet");
  close(ctx, n, "Not run here", note);
}

export const chapter5: ChapterModule = {
  Stage,
  beats: {
    "5.1": async (ctx) => {
      const { r, tk } = ctx;
      open(ctx, 1);
      const run = ctx.data();
      const step = run.steps.weatherPaid;
      if (ctx.skipped) {
        RAIN_SOURCES.forEach((_, i) => (r[`v${i + 1}`].textContent = "no reading"));
        return notRun(ctx, 1, step?.note);
      }
      const m = seasonMoney(run.terms, WEATHER_PAYOUT);
      const spell = drySpell(step?.detail);
      r.spell.textContent = spell ? `Dry spell, ${spell} (recorded).` : "";
      await tk.wait(400);
      rainReadings(step?.detail).forEach(({ mm }, i) => {
        const value = r[`v${i + 1}`];
        if (mm === undefined) return void (value.textContent = "no reading");
        // The scale runs to twice the threshold, so the line sits in the middle.
        r[`b${i + 1}`].style.scale = `${Math.min(1, mm / (2 * LIMIT_MM))} 1`;
        tk.count(value, 0, mm, 1200, 1, " mm");
      });
      await tk.wait(1500);
      // One coin per rain policy: the keeper pays each to the farmer.
      const up = tusd(m.upfront);
      const per = tusd(WEATHER_PAYOUT);
      await tk.fly(r.chart, r.wfa, {
        n: RAIN_POLICIES,
        gap: 300,
        cls: "cx-coin cx-coin--rain",
        lift: 6,
        ms: 800,
        onLand: (i) => {
          tk.count(r.wfaAmt, up + i * per, up + (i + 1) * per, 300);
          tk.bump(r.wfa);
        },
      });
      r.wfaSub.textContent = farmerHolds(m, true, false).sub;
      close(ctx, 1, `Paid ${fmtUnits(m.rain)} tUSD, no claim`, `${fmtUnits(WEATHER_PAYOUT)} tUSD for each of the ${RAIN_POLICIES} covered bags`);
    },

    "5.2": async (ctx) => {
      const { r, tk } = ctx;
      open(ctx, 2);
      const run = ctx.data();
      if (ctx.skipped) return notRun(ctx, 2, run.steps.collect?.note);
      const m = seasonMoney(run.terms, WEATHER_PAYOUT);
      const rainPaid = run.steps.weatherPaid?.status === "done";
      r.ring.style.transitionDuration = "1.4s";
      r.ring.style.strokeDashoffset = "0";
      await tk.wait(1500);
      const from = tusd(farmerHolds(m, rainPaid, false).total);
      const vested = tusd(m.vested);
      const half = vested / 2;
      await tk.fly(r.ring, r.wfa, {
        n: 2,
        lift: 5,
        onLand: (i) => {
          tk.count(r.wfaAmt, from + i * half, from + (i + 1) * half, 220);
          tk.count(r.vest, vested - i * half, vested - (i + 1) * half, 220);
          tk.bump(r.wfa);
        },
      });
      r.wfaSub.textContent = farmerHolds(m, rainPaid, true).sub;
      close(ctx, 2);
    },

    "5.3": async (ctx) => {
      const { r, tk } = ctx;
      open(ctx, 3);
      // Read the step's note when it is shown: a live step's note changes as it finishes.
      const note = () => ctx.data().steps.expire?.note;
      if (ctx.skipped) return notRun(ctx, 3, note());
      await tk.wait(500);
      r.t2.classList.add("cx-fade");
      await tk.wait(800);
      r.exp.classList.replace("cx-hid", "cx-in");
      await tk.wait(500);
      close(ctx, 3, undefined, note());
    },

    "5.4": async (ctx) => {
      const { r, tk } = ctx;
      open(ctx, 4);
      const run = ctx.data();
      if (ctx.skipped) return notRun(ctx, 4, run.steps.close?.note);
      const per = tusd(run.terms.payoutPerBag);
      await tk.wait(400);
      r.vault.classList.replace("is-locked", "is-open");
      await tk.wait(500);
      // Every bag still locked goes back to the company, one cell at a time.
      const cells = [...r.vault.querySelectorAll<HTMLElement>(".cx-cell.is-full")];
      const locked = cells.length * per;
      await Promise.all(
        cells.map(async (cell, i) => {
          await tk.wait(i * 190);
          cell.classList.replace("is-full", "is-gone");
          tk.count(r.vaultTotal, locked - i * per, locked - (i + 1) * per, 180);
          await tk.fly(cell, r.wco, { lift: 4, ms: 650 });
          tk.count(r.wcoAmt, i * per, (i + 1) * per, 200);
          tk.bump(r.wco);
        }),
      );
      close(ctx, 4);
      await tk.wait(600);
    },
  },
};
