import { type FormEvent, type ReactNode, useState } from "react";

import { shortHash, txLink } from "../lib/format";
import { CERTIFY_DELAY, certificateUrl, EXPLORER_URL, type Proof, proveTx } from "../lib/mithril";
import "./mithril.css";

// "Prove with Mithril": this browser checks that a transaction is on Cardano,
// from a certificate signed by stake pools, without trusting our server or any
// explorer. It says nothing about what the transaction paid.

type State = { status: "idle" | "running" } | Proof;

/** A real payout from 11 Dec 2026, long since certified, for anyone without a hash at hand. */
const EXAMPLE_PAYOUT = "72ec964b7c0f4a94fe1fb0373c6f539cb9761d0fe181263215ee04caf7997c18";

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function useProof() {
  const [state, setState] = useState<State>({ status: "idle" });
  const prove = async (txHash: string) => {
    setState({ status: "running" });
    setState(await proveTx(txHash));
  };
  const reset = () => setState({ status: "idle" });
  return { state, prove, reset };
}

function NewTabLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return (
    <a className={className} href={href} target="_blank" rel="noreferrer">
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** The transaction a result is about, so it can never sit under a different hash. */
function TxFact({ txHash }: { txHash: string }) {
  return (
    <>
      <dt>Transaction</dt>
      <dd>
        <NewTabLink className="mono" href={txLink(txHash)}>
          {shortHash(txHash)}
        </NewTabLink>{" "}
        on Cardanoscan
      </dd>
    </>
  );
}

function ProofView({ state, onRetry }: { state: State; onRetry: () => void }) {
  if (state.status === "running") {
    return (
      <p className="status status--running">
        <span className="spinner" aria-hidden="true" /> Checking the proof, and every certificate back to Mithril's genesis key, in
        this browser. This takes about a minute…
      </p>
    );
  }
  if (state.status === "invalid") {
    // No "Try again": the same text would fail the same way.
    return (
      <div className="status status--error" role="alert">
        <p>{state.note}</p>
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="status status--error" role="alert">
        <p>{state.note}</p>
        <button type="button" className="btn btn--quiet" onClick={onRetry}>
          Try again
        </button>
      </div>
    );
  }
  if (state.status === "not_yet") {
    return (
      <div className="mithril mithril--wait">
        <p className="mithril__headline">Not certified yet</p>
        <p className="small">{state.note}</p>
        <dl className="mithril__facts">
          <TxFact txHash={state.txHash} />
        </dl>
        <button type="button" className="btn btn--quiet mithril__again" onClick={onRetry}>
          Check again
        </button>
      </div>
    );
  }
  if (state.status !== "certified") return null;
  return (
    <div className="mithril mithril--ok">
      <p className="mithril__headline">
        <span aria-hidden="true">✅ </span>This transaction is on Cardano
      </p>
      <p className="small">
        Your browser checked it itself: stake pools signed a set of preprod transactions that holds this one, and their
        signatures lead back to Mithril's genesis key. No need to trust Seedproof, Demeter or Cardanoscan. It proves the
        transaction is on chain, not what it paid or to whom.
      </p>
      <dl className="mithril__facts">
        <TxFact txHash={state.txHash} />
        <dt>Certificate</dt>
        <dd>
          <NewTabLink className="mono" href={certificateUrl(state.certificateHash)}>
            {shortHash(state.certificateHash)}
          </NewTabLink>{" "}
          · <NewTabLink href={EXPLORER_URL}>Mithril explorer</NewTabLink>
        </dd>
        <dt>Epoch</dt>
        <dd className="mono">{state.epoch}</dd>
        {state.signers !== undefined && state.stake !== undefined && (
          <>
            <dt>Signed by</dt>
            <dd>
              {state.signers} stake pools with {compact.format(state.stake / 1e6)} test ADA of stake
            </dd>
          </>
        )}
        {state.blockNumber !== undefined && (
          <>
            <dt>Covers</dt>
            <dd>preprod up to block {state.blockNumber.toLocaleString("en-US")}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

/** A "Prove with Mithril" button for one payout transaction. */
export function MithrilProof({ txHash }: { txHash: string }) {
  const { state, prove } = useProof();
  const run = () => void prove(txHash);
  return (
    <div className="mithril-proof">
      {state.status === "idle" && (
        // The accessible name starts with the visible text, so speech input ("click Prove with Mithril") works.
        <button type="button" className="btn btn--quiet" onClick={run} aria-label={`Prove with Mithril, payout ${shortHash(txHash)}`}>
          Prove with Mithril
        </button>
      )}
      <div aria-live="polite">
        <ProofView state={state} onRetry={run} />
      </div>
    </div>
  );
}

/** Paste any payout transaction hash and prove it. */
export function CheckPayout() {
  const [text, setText] = useState("");
  const { state, prove, reset } = useProof();
  const running = state.status === "running";
  // A result belongs to the text it was proven from: drop it once the text changes.
  const edit = (next: string) => {
    if (next !== text) reset();
    setText(next);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void prove(text);
  };
  return (
    <section className="proof-check" aria-labelledby="proof-check-title">
      <h3 id="proof-check-title">Check any payout</h3>
      <p className="small">
        Paste a payout's transaction hash. Your browser proves it is on Cardano preprod with Mithril, from signatures of stake
        pools, without asking Seedproof. Payouts are certified {CERTIFY_DELAY} after they land.
      </p>
      <form className="proof-check__form" onSubmit={submit}>
        <label className="field field--wide">
          <span className="field__label">Transaction hash</span>
          <input
            className="mono"
            value={text}
            onChange={(e) => edit(e.target.value)}
            disabled={running}
            placeholder="64 hex characters"
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <button type="submit" className="btn btn--primary" disabled={running || !text.trim()}>
          {running ? "Proving…" : "Prove with Mithril"}
        </button>
      </form>
      <p className="small proof-check__example">
        <button type="button" className="link" disabled={running} onClick={() => edit(EXAMPLE_PAYOUT)}>
          Use a real payout from 11 Dec 2026
        </button>
      </p>
      <div aria-live="polite">
        <ProofView state={state} onRetry={() => void prove(text)} />
      </div>
    </section>
  );
}
