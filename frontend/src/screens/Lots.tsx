import { useEffect, useState } from "react";

import { LotCard } from "../components/LotCard";
import { fetchLots, type Lot } from "../lib/lots";

// The Seed-Lot Index: a public seed-quality score per lot, from satellites.

export function Lots() {
  const [lots, setLots] = useState<Lot[] | string>();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setLots(undefined);
    fetchLots().then(
      (l) => live && setLots(l),
      (e: unknown) => live && setLots(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [tick]);

  return (
    <div className="screen lots">
      <header className="lots__head">
        <h1>Seed-Lot Index</h1>
        <p className="lede">
          One bag that fails can be bad luck. A whole lot that fails is bad seed. Satellites compare every field sown from a lot
          with fields nearby that were planted in the same season.
        </p>
        <p className="lots__how">
          <strong>Score</strong> = the share of the lot's fields that greened, divided by the share of nearby fields that
          greened, out of 100. A flagged lot counts as evidence for the Satellite member, so its farmers can claim without a
          photo.
        </p>
      </header>

      {lots === undefined && <p className="muted">Reading the seed lots from the verifier…</p>}
      {typeof lots === "string" && (
        <div className="status status--error" role="alert">
          <p>Could not read the seed lots: {lots}</p>
          <button type="button" className="btn btn--quiet" onClick={() => setTick((t) => t + 1)}>
            Retry
          </button>
        </div>
      )}
      {typeof lots === "object" && lots.length === 0 && <p className="muted">No seed lot has a result yet.</p>}
      {typeof lots === "object" && (
        <div className="lots__list">
          {lots.map((l) => (
            <LotCard key={l.batchName} lot={l} />
          ))}
        </div>
      )}
    </div>
  );
}
