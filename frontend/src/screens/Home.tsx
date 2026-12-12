import { Hanging, Tag } from "../components/tag/Tag";
import { DEMO_BAGS, demoTerms } from "../lib/autoplay";
import { fmtUnits } from "../lib/format";
import "./home.css";

// The first screen: one sentence on the left; on the right, CIP-113 written
// large behind the cover tag, which swings in front of it.

const TERMS = demoTerms(0);
const LOCKED = TERMS.payoutPerBag * BigInt(DEMO_BAGS);

const ROWS: [string, string][] = [
  ["Lot", "GreenSeed demo"],
  ["Bag", `1 of ${DEMO_BAGS}`],
  ["Pays", `${fmtUnits(TERMS.payoutPerBag)} tUSD`],
  ["Held by", "the farmer"],
  ["Transfers", "refused"],
];

const LIFE = [
  { name: "Printed", says: "payout locked" },
  { name: "Tied", says: "cover minted" },
  { name: "Pulled", says: "transfer refused" },
  { name: "Punched", says: "2 of 3 verifiers" },
  { name: "Paid", says: "token burned" },
];

export function Home() {
  return (
    <div className="home">
      <section className="home__hero" aria-labelledby="home-title">
        <div className="home__copy">
          <h1 id="home-title" className="home__title">
            Crop cover, tied to the seed bag.
          </h1>
          <p className="home__lede">
            The seed company locks the payout before the bag is sold. The farmer's cover is a CIP-113 token that can't be sold
            or moved. If the seed fails, two of three verifiers release the money.
          </p>
          <div className="home__cta">
            <a className="btn" href="#demo/replay">
              Watch a real run <small>1½ min</small>
            </a>
            <a className="link home__live" href="#demo/live">
              Run it live, 6½ min
            </a>
          </div>
          <p className="home__fine">The replay is a real preprod run. Every link opens its real transaction.</p>
        </div>

        <div className="home__right">
          <div className="home__stage">
            <p className="home__giant" aria-hidden="true">
              CIP-113
            </p>
            <Hanging className="home__hang">
              <Tag rows={ROWS} />
            </Hanging>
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
