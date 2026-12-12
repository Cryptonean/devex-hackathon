import { useLayoutEffect, useRef, useState } from "react";

import cardanoLogo from "../assets/cardano-horizontal-blue.svg";
import { Hanging, Tag } from "../components/tag/Tag";
import { DEMO_BAGS, demoTerms } from "../lib/autoplay";
import { fmtUnits } from "../lib/format";
import "./home.css";

// The first screen: one sentence on the left; on the right the cover tag,
// still, with CIP-113 large behind it and a straight line from each piece of
// Cardano it is built on to the part of the tag that piece makes real.

const TERMS = demoTerms(0);
const LOCKED = TERMS.payoutPerBag * BigInt(DEMO_BAGS);

const ROWS: [string, string][] = [
  ["Lot", "GreenSeed demo"],
  ["Bag", `1 of ${DEMO_BAGS}`],
  // The bag's secret code is never shown: only its form.
  ["Code", "SP1-••••-0-••••"],
  ["Pays", `${fmtUnits(TERMS.payoutPerBag)} tUSD`],
  ["Held by", "the farmer"],
];

const LIFE = [
  { name: "Printed", says: "payout locked" },
  { name: "Tied", says: "cover minted" },
  { name: "Pulled", says: "transfer refused" },
  { name: "Punched", says: "2 of 3 verifiers" },
  { name: "Paid", says: "token burned" },
];

type Side = "l" | "r";
/** Where the line meets its part: its outer edge, its centre (a hole), or the start of its words. */
type Meet = "edge" | "centre" | "words";
type Callout = { name: string; says: string; side: Side; meet: Meet; part: (tag: HTMLElement) => Element | null | undefined };

const row = (tag: HTMLElement, label: string, cell: "dt" | "dd") =>
  [...tag.querySelectorAll(".tag__row")].find((r) => r.querySelector("dt")?.textContent === label)?.querySelector(cell);

const CALLOUTS: Callout[] = [
  { name: "CIP-113", says: "the cover can't move or be sold", side: "r", meet: "edge", part: (t) => t.querySelector(".tag__band") },
  { name: "Mithril", says: "the payout, proved in your browser", side: "r", meet: "edge", part: (t) => row(t, "Pays", "dd") },
  { name: "Earth data", says: "satellite and rain, read live", side: "r", meet: "centre", part: (t) => t.querySelectorAll(".punch i")[2] },
  { name: "Merkle proof", says: `${DEMO_BAGS} bag codes, one root on chain`, side: "l", meet: "edge", part: (t) => row(t, "Code", "dt") },
  { name: "Multi-signer", says: "2 of 3 verifiers must sign", side: "l", meet: "centre", part: (t) => t.querySelectorAll(".punch i")[0] },
  { name: "Aiken", says: "every rule, one contract", side: "l", meet: "words", part: (t) => t.querySelector(".tag__foot") },
];

/** Px between the part and the ring, so the ring never covers a letter. */
const CLEAR = 8;
/** Labels on one side never sit closer than this (px): their lines stay straight when there is room. */
const LABEL_GAP = 50;

type Drawn = { x: number; y: number; to: number; labelY: number };

/** Each callout's line, measured from where the tag's parts really are. */
function useCallouts(stage: React.RefObject<HTMLDivElement>, tag: React.RefObject<HTMLDivElement>) {
  const [drawn, setDrawn] = useState<Drawn[]>([]);
  useLayoutEffect(() => {
    const measure = () => {
      const s = stage.current;
      const t = tag.current;
      if (!s || !t) return;
      const box = s.getBoundingClientRect();
      const lines = CALLOUTS.map((c): Drawn | undefined => {
        const el = c.part(t);
        if (!el) return undefined;
        let r = el.getBoundingClientRect();
        if (c.meet === "words") {
          const words = document.createRange();
          words.selectNodeContents(el);
          r = words.getBoundingClientRect();
        }
        const y = r.top + r.height / 2 - box.top;
        const out = c.side === "l" ? -1 : 1;
        const x =
          c.meet === "centre" ? r.left + r.width / 2 - box.left : (c.side === "l" ? r.left : r.right) - box.left + (el.matches(".tag__band") ? 0 : out * CLEAR);
        const col = s.querySelector<HTMLElement>(`.home__col--${c.side}`);
        const to = col ? (c.side === "l" ? col.offsetLeft + col.offsetWidth : col.offsetLeft) : x;
        return { x, y, to, labelY: y };
      });
      // Keep each side's labels apart; a label pushed down gets a slanted line.
      for (const side of ["l", "r"] as const) {
        const mine = CALLOUTS.map((c, i) => (c.side === side ? lines[i] : undefined))
          .filter((d): d is Drawn => d !== undefined)
          .sort((a, b) => a.y - b.y);
        mine.forEach((d, i) => {
          if (i > 0) d.labelY = Math.max(d.y, mine[i - 1].labelY + LABEL_GAP);
        });
      }
      setDrawn(lines.map((d) => d ?? { x: 0, y: 0, to: 0, labelY: -999 }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    if (stage.current) watch.observe(stage.current);
    void document.fonts?.ready.then(measure);
    return () => watch.disconnect();
  }, [stage, tag]);
  return drawn;
}

export function Home() {
  const stage = useRef<HTMLDivElement>(null);
  const tag = useRef<HTMLDivElement>(null);
  const drawn = useCallouts(stage, tag);

  return (
    <div className="home">
      <section className="home__hero" aria-labelledby="home-title">
        <div className="home__copy">
          <h1 id="home-title" className="home__title">
            Insurance, built into every seed bag.
          </h1>
          <p className="home__lede">Locked before the seed is sold. Checked from space if it fails. Paid to the farmer in minutes.</p>
          <div className="home__cta">
            <a className="btn home__play" href="#demo/replay">
              <svg className="home__play-ic" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8 5.5v13l11-6.5z" />
              </svg>
              Watch a real run <small>1½ min</small>
            </a>
            <a className="link home__live" href="#demo/live">
              Run it live, 6½ min
            </a>
          </div>
          <p className="home__chain">
            Built on
            <span className="home__cardano">
              <img src={cardanoLogo} alt="Cardano" width={160} height={32} />
            </span>
          </p>
        </div>

        <div className="home__right">
          <div className="home__stage" ref={stage}>
            <p className="home__giant" aria-hidden="true">
              CIP-113
            </p>
            <div className="home__tag" ref={tag}>
              <Hanging swing={false}>
                <Tag rows={ROWS} />
              </Hanging>
            </div>
            <i className="home__col home__col--l" aria-hidden="true" />
            <i className="home__col home__col--r" aria-hidden="true" />
            <svg className="home__lines" aria-hidden="true">
              {drawn.map((d, i) =>
                d.labelY < 0 ? null : (
                  <g key={CALLOUTS[i].name}>
                    <line x1={d.x} y1={d.y} x2={d.to} y2={d.labelY} />
                    <circle cx={d.x} cy={d.y} r={4.5} />
                  </g>
                ),
              )}
            </svg>
            <ul className="home__built" aria-label="What the cover is built on">
              {CALLOUTS.map((c, i) => (
                <li
                  key={c.name}
                  className={`home__callout home__callout--${c.side}`}
                  style={drawn[i] && drawn[i].labelY >= 0 ? { top: drawn[i].labelY } : { visibility: "hidden" }}
                >
                  <b>{c.name}</b>
                  <span>{c.says}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section className="home__life" aria-labelledby="life-title">
        <h2 id="life-title" className="sr-only">
          The life of a cover
        </h2>
        <ol className="home__states">
          {LIFE.map((s) => (
            <li key={s.name} className="home__state">
              <b>{s.name}</b>
              <span>{s.says}</span>
            </li>
          ))}
        </ol>
        <p className="home__sum">
          <b className="mono">{fmtUnits(LOCKED)} tUSD</b>
          <span>locked before any bag is sold</span>
        </p>
      </section>
    </div>
  );
}
