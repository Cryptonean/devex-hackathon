import type { UTxO } from "@meshsdk/core";
import type { FurrowContract } from "devex-hackathon-off-chain";
import { useState } from "react";

import { getProvider } from "../../lib/chain";
import { DEMO_BUYER_KEY_HASH, type TransferOutcome, tryMoveCover } from "../../lib/cip113Proof";
import { shortHash } from "../../lib/format";
import type { RoleWallet } from "../../lib/wallets";
import "./cip113.css";

// "Try to move it": builds a real CIP-113 transfer of the cover with the
// farmer's wallet and lets Mesh's local evaluator run the scripts. It is
// never signed or sent. The chain's rules refuse it, and this shows why.

interface TryTransferProps {
  farmer: RoleWallet;
  contract: FurrowContract;
  /** The cover UTxO in the farmer's CIP-113 wallet. */
  cover: UTxO;
  /** Whose CIP-113 wallet the cover would go to; a demo buyer if left out. */
  toKeyHash?: string;
}

type State = { status: "idle" } | { status: "running" } | { status: "done"; outcome: TransferOutcome };

export function TryTransfer({ farmer, contract, cover, toKeyHash = DEMO_BUYER_KEY_HASH }: TryTransferProps) {
  const [state, setState] = useState<State>({ status: "idle" });
  const run = async () => {
    setState({ status: "running" });
    const outcome = await tryMoveCover({
      contract,
      provider: getProvider(),
      payer: farmer.wallet,
      attempt: { cover, farmer: farmer.keyHash, toKeyHash },
    });
    setState({ status: "done", outcome });
  };
  const outcome = state.status === "done" ? state.outcome : undefined;
  const bySeedproof = outcome?.kind === "refused" && outcome.script === contract.covers.furrowHash;

  return (
    <section className="try" aria-label="Try to move this cover">
      <p className="try__row">
        <button type="button" className="link try__btn" onClick={() => void run()} disabled={state.status === "running"}>
          {state.status === "done" ? "Try to move it again" : "Try to move it"}
        </button>
        {state.status === "idle" && <span className="small muted">Nothing is sent</span>}
      </p>
      {state.status === "running" && (
        <p className="status status--running" role="status">
          <span className="spinner" aria-hidden="true" /> Running the CIP-113 scripts…
        </p>
      )}
      <div aria-live="polite">
        {outcome?.kind === "refused" && (
          <div className="try__verdict">
            <p className="try__headline">
              <span className="stamp try__stamp">Refused</span>
              {bySeedproof ? "Seedproof's CIP-113 rule: covers can't move." : "The CIP-113 rules: covers can't move."}
            </p>
            <p className="small">Still yours. Nothing was sent.</p>
            <details className="try__more small">
              <summary>Script trace</summary>
              <p className="mono try__line">{outcome.line}</p>
              {outcome.script && (
                <p>
                  Refused by <span className="mono">{shortHash(outcome.script, 6)}</span>
                  {bySeedproof && " (Seedproof, the transfer logic in the CIP-113 registry)"}
                </p>
              )}
              <ol className="try__steps">
                <li>Spend the cover from your CIP-113 wallet, signed by your key.</li>
                <li>The CIP-113 core finds the cover in the registry.</li>
                <li>The registry names Seedproof as transfer logic. Seedproof refuses.</li>
                <li>
                  Output would go to a buyer's CIP-113 wallet (<span className="mono">{shortHash(toKeyHash, 4)}</span>).
                </li>
              </ol>
              <pre className="try__detail">{outcome.detail}</pre>
            </details>
          </div>
        )}
        {outcome?.kind === "built" && (
          <p className="status status--error" role="alert">
            The transfer passed the checks. This should not happen; it was not sent.
          </p>
        )}
        {outcome?.kind === "failed" && (
          <div className="status status--error" role="alert">
            <p>The test could not run: {outcome.message.split("\n")[0]}</p>
            <p className="small">Your wallet needs a little ADA for the test fee and collateral.</p>
          </div>
        )}
      </div>
    </section>
  );
}
