import type { CoverDatum } from "devex-hackathon-off-chain";
import { type FormEvent, useState } from "react";

import { getContract } from "../../lib/chain";
import { cardanoscan, farmerKeyHashFrom, fmtDateTime, lenderSentence, READ_ONLY_WALLET } from "../../lib/cip113Proof";
import { shortHash } from "../../lib/format";
import "./cip113.css";

// "Lender check": anyone can paste a farmer's address and see the farmer's
// active covers, read from the chain. A cover can't be moved or faked, so a
// lender or a cooperative can rely on it.

type Found = { keyHash: string; covers: { datum: CoverDatum; coverName: string; policy: string }[] };

interface VerifyCoverProps {
  /** Pre-filled address or key hash, e.g. the demo farmer's. */
  initial?: string;
}

export function VerifyCover({ initial = "" }: VerifyCoverProps) {
  const [text, setText] = useState(initial);
  const [state, setState] = useState<{ status: "idle" | "running" } | { status: "done"; found: Found } | { status: "error"; message: string }>({
    status: "idle",
  });

  const check = async (e: FormEvent) => {
    e.preventDefault();
    setState({ status: "running" });
    try {
      const contract = await getContract(READ_ONLY_WALLET);
      const keyHash = farmerKeyHashFrom(text, contract.covers.core.plbHash);
      const covers = (await contract.coversOf(keyHash))
        .map(({ datum, coverName }) => ({ datum, coverName, policy: contract.covers.coverPolicy }))
        .sort((a, b) => a.datum.activatedAt - b.datum.activatedAt);
      setState({ status: "done", found: { keyHash, covers } });
    } catch (err) {
      setState({ status: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <section className="lender" aria-labelledby="lender-title">
      <h3 id="lender-title">Lender check</h3>
      <p className="small">
        A lender or a cooperative can check a farmer's covers straight from the chain. No account, no login. A cover can't be
        moved, sold or faked, so it really belongs to this farmer.
      </p>
      <form className="lender__form" onSubmit={(e) => void check(e)}>
        <label className="field field--wide">
          <span className="field__label">Farmer's address or key hash</span>
          <input
            className="mono"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="addr_test1…"
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <button type="submit" className="btn btn--primary" disabled={state.status === "running" || !text.trim()}>
          {state.status === "running" ? "Checking…" : "Check covers"}
        </button>
      </form>
      <div aria-live="polite">
        {state.status === "error" && <p className="status status--error">{state.message}</p>}
        {state.status === "done" && (
          <div className="lender__result">
            <p className="lender__sentence">
              {lenderSentence(
                state.found.covers.map((c) => ({ batch: c.datum.batch, bag: c.datum.index, claimUntil: c.datum.claimUntil })),
                (b) => shortHash(b, 6),
              )}
            </p>
            {state.found.covers.length > 0 && (
              <ul className="lender__list">
                {state.found.covers.map((c) => (
                  <li key={c.coverName}>
                    Bag {c.datum.index + 1}, batch <span className="mono">{shortHash(c.datum.batch, 6)}</span>, claims until{" "}
                    {fmtDateTime(c.datum.claimUntil)}.{" "}
                    <a href={cardanoscan.token(c.policy, c.coverName)} target="_blank" rel="noreferrer">
                      See the token
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <p className="small muted">
              Farmer key <span className="mono">{shortHash(state.found.keyHash, 6)}</span>, checked on preprod just now.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
