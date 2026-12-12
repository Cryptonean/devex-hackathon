import { DIAL, type DemoBag } from "../../lib/phone";
import "./phone.css";

// The seed bag a farmer has just bought, drawn as a woven sack with a
// stitched top: the short code inside it comes from the verifier's pool of
// demo bags (Phone.tsx fetches it).

interface SeedBagCardProps {
  /** The bag, an error message, or undefined while it is being fetched. */
  bag: DemoBag | string | undefined;
  /** Put the code on the phone's input line. */
  onType: (code: string) => void;
  /** Fetch another bag. */
  onAnother: () => void;
}

export function SeedBagCard({ bag, onType, onAnother }: SeedBagCardProps) {
  return (
    <article className="phone-bag" aria-labelledby="phone-bag-title">
      <div className="phone-bag__sack">
        <p className="phone-bag__brand">Seedproof</p>
        <h2 id="phone-bag-title" className="phone-bag__title">
          <span className="sr-only">Demo seed bag: </span>Certified maize seed <span className="phone-bag__weight">2 kg</span>
        </h2>
        <div aria-live="polite">
          {bag === undefined && <p className="muted">Opening a bag…</p>}
          {typeof bag === "string" && (
            <div className="status status--error" role="alert">
              <p>{bag}</p>
              <button type="button" className="btn btn--quiet btn--sm" onClick={onAnother}>
                Try again
              </button>
            </div>
          )}
          {typeof bag === "object" && (
            <>
              <p className="phone-bag__which">
                Bag {bag.bag} of a demo batch, <span className="mono">{bag.batch}…</span>
              </p>
              <div className="phone-bag__code">
                <p className="small">Code inside the bag</p>
                <p className="phone-bag__digits mono">{bag.code}</p>
              </div>
            </>
          )}
        </div>
        {typeof bag === "object" && (
          <div className="phone-bag__actions">
            <button type="button" className="btn btn--sm" onClick={() => onType(bag.code)}>
              Type it on the phone
            </button>
            <button type="button" className="link" onClick={onAnother}>
              Open another bag
            </button>
          </div>
        )}
      </div>
      <p className="small muted phone-bag__how">
        Dial {DIAL}, choose 1 and type the code. The verifier registered this batch itself, so anyone can try it.
      </p>
    </article>
  );
}
