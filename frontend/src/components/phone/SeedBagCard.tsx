import { useCallback, useEffect, useState } from "react";

import { DIAL, type DemoBag, fetchDemoBag } from "../../lib/phone";
import "./phone.css";

// The seed bag a farmer has just bought, as a card: the short code inside it
// comes from the verifier's pool of demo bags.

interface SeedBagCardProps {
  /** Put the code on the phone's input line. */
  onType: (code: string) => void;
  /** A new value opens a new bag (the last code was used). */
  refreshKey: number;
}

export function SeedBagCard({ onType, refreshKey }: SeedBagCardProps) {
  const [bag, setBag] = useState<DemoBag | string>();

  const load = useCallback(() => {
    setBag(undefined);
    fetchDemoBag().then(setBag, (e: unknown) => setBag(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(load, [load, refreshKey]);

  return (
    <article className="seedlabel seedbag" aria-labelledby="seedbag-title">
      <p className="seedlabel__brand">SEEDPROOF · CERTIFIED MAIZE SEED · 2 KG</p>
      <h2 id="seedbag-title" className="sr-only">
        Demo seed bag
      </h2>
      {bag === undefined && <p className="muted">Opening a bag…</p>}
      {typeof bag === "string" && (
        <div className="status status--error" role="alert">
          <p>{bag}</p>
          <button type="button" className="btn btn--quiet" onClick={load}>
            Retry
          </button>
        </div>
      )}
      {typeof bag === "object" && (
        <>
          <p className="seedlabel__bag">
            Bag <span>{bag.bag}</span> <span className="seedlabel__of">of a demo batch</span>
          </p>
          <p className="seedlabel__batch mono">Batch {bag.batch}…</p>
          <p className="small">Code inside the bag:</p>
          <p className="seedlabel__code mono">{bag.code}</p>
          <p className="small muted">
            Dial {DIAL}, choose 1 and type this code. The verifier registered this batch itself, so anyone can try it.
          </p>
          <div className="seedlabel__actions">
            <button type="button" className="link" onClick={() => onType(bag.code)}>
              Type it on the phone
            </button>
            <button type="button" className="link" onClick={load}>
              Another bag
            </button>
          </div>
        </>
      )}
    </article>
  );
}
