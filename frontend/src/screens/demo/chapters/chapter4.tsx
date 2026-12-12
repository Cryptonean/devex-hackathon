import type { ReactNode } from "react";

import { Hanging, Tag, TagOutline } from "../../../components/tag/Tag";
import { DEMO_BAGS } from "../../../lib/autoplay";
import type { ClaimResult } from "../../../lib/claim";
import { readableName } from "../../../lib/format";
import { imageryTarget } from "../../../lib/imagery";
import { DEMO_FIELD } from "../../../lib/location";
import { type FieldResult, type Lot, STATUS_LABEL } from "../../../lib/lots";
import "./chapter4.css";
import {
  type CardText,
  greenedCount,
  type Member,
  type MemberView,
  memberView,
  parsePhoto,
  parseRain,
  parseSatellite,
  photoText,
  plotLot,
  quorumOf,
  RAIN_NEEDED_MM,
  RAIN_SOURCES,
  rainFraction,
  rainText,
  rainWindowText,
  satText,
} from "./evidence";
import type { Tk } from "./kit";
import { Icon, type IconName, Vault, Wallet } from "./parts";
import { SatScan } from "./SatScan";
import { coverRows } from "./seasonData";
import type { BeatContext, ChapterModule, StageProps } from "./types";

// Chapter 4: the seed failed. The farmer claims; three verifiers check real
// evidence one at a time (satellite, rain, photo) and each one that signs
// punches the tag; the payout leaves bag 1's locked money, the cover burns,
// and the whole seed lot is flagged. Scenes A, B and C follow one another.

/** The photo the live run sends with its claim (SAMPLE_PHOTO in liveRun.ts). */
const PHOTO = `${import.meta.env.BASE_URL}samples/sample-1.jpg`;

/** Base units (6 decimals) → tUSD. */
const tusd = (units: bigint) => Number(units) / 1_000_000;
const decimalsOf = (v: number) => (Number.isInteger(v) ? 0 : 2);

// ---------- the first state ----------

type CardProps = { id: "S" | "R" | "P"; icon: IconName; name: string; left: number; src: string; children: ReactNode };

/** One verifier's card: its name and status, its evidence, its finding. */
function Card({ id, icon, name, left, src, children }: CardProps) {
  return (
    <section className="cx-c4-ev" data-r={`ev${id}`} style={{ left: `${left}em` }}>
      <header>
        <Icon name={icon} />
        <b>{name}</b>
        <span className="cx-c4-st" data-r={`st${id}`}>
          Waiting
        </span>
      </header>
      <div>
        {children}
        <p className="cx-src" data-r={`src${id}`}>
          {src}
        </p>
      </div>
      <footer data-r={`f${id}`}>
        <b />
        <span />
      </footer>
    </section>
  );
}

function Stage({ data }: StageProps) {
  const { facts, terms } = data;
  // The live run claims for the demo farm; a replay already knows its field.
  const target = imageryTarget(data.steps.claim?.claim?.field ?? undefined, facts.activatedAt ?? Date.now());
  const { need, of } = quorumOf(undefined);
  return (
    <div className="cx-c4" data-r="root">
      <div className="cx-c4-scene" data-r="A">
        <Card id="S" icon="satellite" name="Satellite" left={0} src="Sentinel-2, 10 m per pixel. The ring is the field.">
          <div className="cx-c4-sat" data-r="sat" role="img" aria-label="Sentinel-2 picture of the field, before and after planting">
            <SatScan target={target} />
          </div>
        </Card>
        <Card id="R" icon="droplets" name="Rain" left={16.8} src="Rain from two weather archives.">
          <div className="cx-rain">
            {RAIN_SOURCES.map((name, i) => (
              <div className="cx-rain__row" key={name}>
                <span>{name}</span>
                <div>
                  <i data-r={`b${i + 1}`} />
                  <b data-r={`v${i + 1}`}>0 mm</b>
                </div>
              </div>
            ))}
            <i className="cx-rain__need" style={{ left: `${rainFraction(RAIN_NEEDED_MM) * 100}%` }}>
              <span>{RAIN_NEEDED_MM} mm needed</span>
            </i>
          </div>
        </Card>
        <Card id="P" icon="camera" name="Photo" left={33.6} src="The farmer's photo, read by a vision model.">
          <div className="cx-c4-photo" data-r="photo">
            <img src={PHOTO} alt="" />
            <i className="cx-c4-photo__vf" />
            <i className="cx-c4-beam" />
          </div>
        </Card>
      </div>

      <div className="cx-c4-scene is-off" data-r="B">
        <Wallet r="wfa" icon="sprout" name="Farmer" amount="0" unit="tUSD now" style={{ left: 0, top: "3em" }} />
        <div className="cx-wallet" data-r="vest" style={{ left: "20em", top: "3em" }}>
          <svg className="cx-ring" viewBox="0 0 36 36" aria-hidden="true">
            <circle className="cx-ring__bg" cx="18" cy="18" r="15.9" />
            <circle className="cx-ring__fg" cx="18" cy="18" r="15.9" pathLength={100} data-r="ring" />
          </svg>
          <div>
            <span className="cx-wallet__name">Vesting, released later</span>
            <span className="cx-wallet__amt" data-r="avest">
              0
            </span>
            <span className="cx-wallet__unit">tUSD</span>
          </div>
        </div>
        <p className="cx-c4-arrow" data-r="arrow">
          Paid from bag 1's locked money
        </p>
        <Vault r="vault" state="full" perBag={tusd(terms.payoutPerBag)} style={{ left: 0, top: "17.4em" }} />
      </div>

      <div className="cx-c4-scene is-off" data-r="C">
        <div className="cx-c4-map" data-r="map" role="img" />
        <div className="cx-c4-side">
          <h4 data-r="lotName">Seed lot</h4>
          <p data-r="lotIn">
            <i className="cx-c4-key cx-c4-key--lot" />
            <span data-r="lotInT" />
          </p>
          <p data-r="lotOut">
            <i className="cx-c4-key" />
            <span data-r="lotOutT" />
          </p>
          <span className="cx-stamp" data-r="lotStamp" />
        </div>
      </div>

      <span className="cx-c4-chip" data-r="claim">
        Seed did not sprout
      </span>
      <div className="cx-c4-tag" data-r="h4">
        <div className="cx-tagwrap" style={{ fontSize: "0.5em" }}>
          <Hanging len={4}>
            <Tag rows={coverRows(facts, terms.payoutPerBag, 1, facts.claimUntil)} />
            <div className="cx-c4-burned cx-hid" data-r="burned">
              <TagOutline title="Cover burned" sub={`bag 1 of ${DEMO_BAGS}`} />
            </div>
          </Hanging>
        </div>
      </div>
      <p className="cx-c4-quorum" data-r="q">
        <span>
          <b data-r="qn">0</b> of <span data-r="qof">{of}</span> signed
        </span>
        <small data-r="qneed">{need} needed to pay</small>
      </p>
    </div>
  );
}

// ---------- the beats ----------

type R = Record<string, HTMLElement>;

const claimOf = (ctx: BeatContext): ClaimResult | undefined => ctx.data().steps.claim?.claim;

/** Every beat starts here: a stale beat (tk.fast) cuts CSS motion too, so it lands on its end state. */
const begin = ({ tk, r }: BeatContext) => r.root.classList.toggle("cx-c4-now", tk.fast);

/** The claim step did not run here: the cards say so, no values. */
function notRunA(r: R) {
  for (const st of [r.stS, r.stR, r.stP]) {
    st.textContent = "Not run";
    st.className = "cx-c4-st";
  }
  // "0 mm" would read as a measurement.
  r.v1.textContent = "";
  r.v2.textContent = "";
  r.q.classList.add("is-gone");
}

/** The card's finding, under its evidence. */
function say(foot: HTMLElement, { title, sub }: CardText) {
  foot.querySelector("b")!.textContent = title;
  foot.querySelector("span")!.textContent = sub;
  foot.classList.add("is-on");
}

async function receive(tk: Tk, card: HTMLElement, st: HTMLElement) {
  card.classList.add("is-active");
  st.textContent = "Receiving";
  st.className = "cx-c4-st is-rx";
  await tk.wait(500);
}

/**
 * The member's real verdict. One that signed sends its dot to its hole in the
 * tag (Photo AI, Satellite, Weather = members 0, 1, 2) and counts towards the
 * quorum; one that rejected or abstained shows that, and its hole stays open.
 */
async function verdict(ctx: BeatContext, member: Member, card: HTMLElement, st: HTMLElement, view: MemberView) {
  const { tk, r } = ctx;
  st.textContent = view.status;
  st.className = `cx-c4-st is-${view.tone}`;
  if (view.signed) {
    const punch = r.h4.querySelectorAll<HTMLElement>(".punch")[member];
    const hole = punch?.querySelector("i");
    if (punch && hole) {
      await tk.fly(st, hole, { cls: "cx-sig", lift: 4, ms: 700 });
      punch.classList.replace("punch--off", "punch--on");
    }
    const n = r.h4.querySelectorAll(".punch--on").length;
    r.qn.textContent = String(n);
    r.q.classList.toggle("is-ok", n >= quorumOf(claimOf(ctx)).need);
  }
  card.classList.replace("is-active", "is-done");
}

function fillLot(r: R, lot: Lot, farm: { lat: number; lon: number }) {
  const count = (row: HTMLElement, text: HTMLElement, fields: FieldResult[], what: string) => {
    row.hidden = fields.length === 0;
    const b = document.createElement("b");
    b.textContent = String(greenedCount(fields));
    text.replaceChildren(b, ` of ${fields.length} ${what} greened`);
  };
  const name = readableName(lot.batchName);
  r.lotName.textContent = name;
  count(r.lotIn, r.lotInT, lot.fields, "lot fields");
  count(r.lotOut, r.lotOutT, lot.controls, "nearby fields");
  r.map.setAttribute("aria-label", `Map of ${name}: ${r.lotInT.textContent}, ${r.lotOutT.textContent}.`);
  r.map.replaceChildren(
    ...plotLot(lot, farm).map((d) => {
      const dot = document.createElement("i");
      dot.className = `cx-c4-dot--${d.outcome}${d.lot ? " cx-c4-dot--lot" : ""}${d.me ? " cx-c4-dot--me" : ""}`;
      dot.style.left = `${d.x}%`;
      dot.style.top = `${d.y}%`;
      return dot;
    }),
  );
  r.lotStamp.textContent = STATUS_LABEL[lot.status];
  if (lot.status === "healthy") r.lotStamp.classList.add("cx-stamp--ok");
  else if (lot.status !== "flagged") r.lotStamp.classList.add("cx-c4-stamp--quiet");
}

export const chapter4: ChapterModule = {
  Stage,
  beats: {
    // The farmer reports it: the claim lands on the tag.
    "4.1": async (ctx) => {
      begin(ctx);
      if (ctx.skipped && !claimOf(ctx)) return notRunA(ctx.r);
      ctx.r.claim.classList.add("is-on");
      await ctx.tk.wait(1600);
    },

    // The answer is in. Satellite: the after picture scans in over the before one.
    "4.2": async (ctx) => {
      begin(ctx);
      const { tk, r } = ctx;
      const claim = claimOf(ctx);
      if (!claim) return notRunA(r);
      const { need, of } = quorumOf(claim);
      r.qof.textContent = String(of);
      r.qneed.textContent = `${need} needed to pay`;
      const view = memberView(claim, 1);
      await receive(tk, r.evS, r.stS);
      r.sat.classList.add("is-scan");
      await tk.wait(1100);
      r.sat.classList.add("is-after");
      await tk.wait(1200);
      r.sat.classList.add("is-pulse");
      say(r.fS, satText(parseSatellite(view.reasons)));
      await tk.wait(700);
      await verdict(ctx, 1, r.evS, r.stS, view);
    },

    // Rain: each archive's millimetres against the line the verifier needs.
    "4.3": async (ctx) => {
      begin(ctx);
      const { tk, r } = ctx;
      const claim = claimOf(ctx);
      if (!claim) return notRunA(r);
      const view = memberView(claim, 2);
      const rain = parseRain(view.reasons);
      await receive(tk, r.evR, r.stR);
      r.srcR.textContent = rainWindowText(rain) ?? r.srcR.textContent;
      for (const [i, name] of RAIN_SOURCES.entries()) {
        if (i > 0) await tk.wait(250);
        const mm = rain?.sources[name];
        const value = r[`v${i + 1}`];
        if (mm === undefined) {
          value.textContent = "no answer";
          continue;
        }
        r[`b${i + 1}`].style.scale = `${rainFraction(mm)} 1`;
        tk.count(value, 0, mm, 1300, 1, " mm");
      }
      await tk.wait(1400);
      say(r.fR, rainText(rain));
      await tk.wait(600);
      await verdict(ctx, 2, r.evR, r.stR, view);
    },

    // Photo: the farmer's photo, read by the vision model.
    "4.4": async (ctx) => {
      begin(ctx);
      const { tk, r } = ctx;
      const claim = claimOf(ctx);
      if (!claim) return notRunA(r);
      const view = memberView(claim, 0);
      const photo = parsePhoto(view.reasons);
      // A claim sent without a photo shows none.
      const shown = photo?.status !== "skipped";
      await receive(tk, r.evP, r.stP);
      if (shown) r.photo.classList.add("is-in");
      await tk.wait(700);
      if (shown) r.photo.classList.add("is-scan");
      await tk.wait(1500);
      say(r.fP, photoText(photo));
      await tk.wait(500);
      await verdict(ctx, 0, r.evP, r.stP, view);
      if (claim.decision === "manual_review") r.qneed.textContent = "so a person reviews it";
    },

    // Paid from bag 1's cell: part now, the rest vests. The cover burns.
    "4.5": async (ctx) => {
      begin(ctx);
      const { tk, r } = ctx;
      r.A.classList.add("is-gone");
      r.claim.classList.remove("is-on");
      r.B.classList.remove("is-off");
      if (ctx.skipped) {
        r.arrow.textContent = "Payout: not run here";
        r.q.classList.add("is-gone");
        return;
      }
      await tk.wait(700);
      const { payoutPerBag, upfrontPerBag } = ctx.data().terms;
      const perBag = tusd(payoutPerBag);
      const now = tusd(upfrontPerBag);
      const later = tusd(payoutPerBag - upfrontPerBag);
      const cell = r.vault.querySelector<HTMLElement>(".cx-cell");
      if (!cell) return;
      tk.count(r.vaultTotal, perBag * DEMO_BAGS, perBag * (DEMO_BAGS - 1), 900, decimalsOf(perBag));
      await tk.fly(cell, r.wfa, {
        n: 3,
        lift: 5,
        onLand: (i) => {
          tk.count(r.wfaAmt, (now * i) / 3, (now * (i + 1)) / 3, 200, decimalsOf(now));
          tk.bump(r.wfa);
        },
      });
      await tk.fly(cell, r.vest, {
        n: 2,
        lift: 5,
        onLand: (i) => {
          tk.count(r.avest, (later * i) / 2, (later * (i + 1)) / 2, 200, decimalsOf(later));
          tk.bump(r.vest);
        },
      });
      cell.classList.replace("is-full", "is-paid");
      cell.querySelector("b")!.textContent = "paid";
      // The vesting clock starts.
      r.ring.style.strokeDashoffset = "70";
      r.h4.querySelector(".tag")?.classList.add("cx-burn");
      await tk.wait(1400);
      r.burned.classList.replace("cx-hid", "cx-in");
      r.q.classList.add("is-gone");
    },

    // The seed lot: its fields stayed bare while the fields around them greened.
    "4.6": async (ctx) => {
      begin(ctx);
      const { tk, r } = ctx;
      const lot = ctx.skipped ? undefined : ctx.data().steps.lot?.lot;
      if (lot) fillLot(r, lot, claimOf(ctx)?.field ?? DEMO_FIELD);
      else {
        r.lotInT.textContent = "Not run here";
        r.lotIn.querySelector("i")?.remove();
        r.lotOut.hidden = true;
        r.map.hidden = true;
      }
      r.B.classList.add("is-gone");
      r.C.classList.remove("is-off");
      if (!lot) return;
      await tk.wait(500);
      for (const dot of r.map.children) {
        dot.classList.add("is-in");
        await tk.wait(70);
      }
      r.lotStamp.classList.add("is-on");
      await tk.wait(900);
    },
  },
};
