import type { CoverDatum } from "devex-hackathon-off-chain";
import { type FormEvent, useEffect, useState } from "react";

import { getContract } from "../../lib/chain";
import { cardanoscan, farmerKeyHashFrom, fmtDateTime, lenderSentence, READ_ONLY_WALLET } from "../../lib/cip113Proof";
import { shortHash } from "../../lib/format";
import { MiniTag } from "../tag/Tag";
import "../../screens/check.css";

// "Lender check": anyone can paste a farmer's address and see the farmer's
// active covers, read from the chain. A cover can't be moved or faked, so a
// lender or a cooperative can rely on it. Renders a check row's control and
// result (see screens/Check.tsx).

type Found = { asked: string; keyHash: string; covers: { datum: CoverDatum; coverName: string; policy: string }[] };
type State = { status: "idle" | "running" } | { status: "done"; found: Found } | { status: "error"; message: string };

interface VerifyCoverProps {
  /** Pre-filled address or key hash, e.g. the demo farmer's. */
  initial?: string;
  /** Told whether the last check found at least one cover. */
  onPass?: (covered: boolean) => void;
}

const shortAddress = (a: string) => (a.length > 24 ? `${a.slice(0, 12)}…${a.slice(-6)}` : a);

export function VerifyCover({ initial = "", onPass }: VerifyCoverProps) {
  const [text, setText] = useState(initial);
  const [state, setState] = useState<State>({ status: "idle" });
  // The farmer wallet can arrive after the first render (restored from this browser).
  useEffect(() => {
    if (initial) setText((t) => t || initial);
  }, [initial]);

  const check = async (e: FormEvent) => {
    e.preventDefault();
    const asked = text.trim();
    setState({ status: "running" });
    onPass?.(false);
    try {
      const contract = await getContract(READ_ONLY_WALLET);
      const keyHash = farmerKeyHashFrom(asked, contract.covers.core.plbHash);
      const covers = (await contract.coversOf(keyHash))
        .map(({ datum, coverName }) => ({ datum, coverName, policy: contract.covers.coverPolicy }))
        .sort((a, b) => a.datum.activatedAt - b.datum.activatedAt);
      setState({ status: "done", found: { asked, keyHash, covers } });
      onPass?.(covers.length > 0);
    } catch (err) {
      setState({ status: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const running = state.status === "running";
  return (
    <>
      <form className="check-control check-form" onSubmit={(e) => void check(e)}>
        <label className="check-field">
          <span className="field__label">Farmer's address or key hash</span>
          <input
            className="input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="addr_test1…"
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <button type="submit" className="btn btn--sm" disabled={running || !text.trim()}>
          {running ? "Checking…" : "Check covers"}
        </button>
      </form>
      <div className="check-result" aria-live="polite">
        {running && (
          <p className="status status--running">
            <span className="spinner" aria-hidden="true" /> Reading covers from preprod…
          </p>
        )}
        {state.status === "error" && (
          <p className="status status--error" role="alert">
            {state.message}
          </p>
        )}
        {state.status === "done" && <Covers found={state.found} />}
      </div>
    </>
  );
}

function Covers({ found }: { found: Found }) {
  const { covers } = found;
  const n = covers.length;
  return (
    <>
      <p className={n > 0 ? "check-say check-say--ok" : "check-say"}>
        {n > 0 ? `${n} active cover${n === 1 ? "" : "s"}.` : "No active cover."}
      </p>
      {n > 0 && (
        <ul className="check-covers">
          {covers.map((c) => (
            <li key={c.coverName}>
              <MiniTag name={`Bag ${c.datum.index + 1}`} state="Tied to a farmer" sub={shortAddress(found.asked)}>
                Claims until {fmtDateTime(c.datum.claimUntil)}
              </MiniTag>
              <a className="small" href={cardanoscan.token(c.policy, c.coverName)} target="_blank" rel="noreferrer">
                See the token<span className="sr-only"> of bag {c.datum.index + 1} on Cardanoscan (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <details className="check-more">
        <summary>What was read</summary>
        <p>
          {lenderSentence(
            covers.map((c) => ({ batch: c.datum.batch, bag: c.datum.index, claimUntil: c.datum.claimUntil })),
            (b) => shortHash(b, 6),
          )}
          {n > 0 && " A cover can't be moved or sold, so it belongs to this farmer. A lender can rely on it."}
        </p>
        <p>
          Farmer key{" "}
          <span className="mono" title={found.keyHash}>
            {shortHash(found.keyHash, 6)}
          </span>
          , read from preprod just now. No account, no login.
        </p>
      </details>
    </>
  );
}
