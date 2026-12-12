import { type ReactNode, useEffect, useMemo, useState } from "react";

import { VerifyCover } from "../components/cip113/VerifyCover";
import { LotCard } from "../components/LotCard";
import { CheckPayout } from "../components/MithrilProof";
import { checkDeployment, getContract, verifierUrl } from "../lib/chain";
import { READ_ONLY_WALLET } from "../lib/cip113Proof";
import { fmtUnits, shortHash, txLink } from "../lib/format";
import { fetchLots, type Lot, STATUS_LABEL } from "../lib/lots";
import { CERTIFY_DELAY } from "../lib/mithril";
import "./check.css";

// "Don't take our word for it": the claims Seedproof makes, each with a check
// that reads preprod or the verifier. A box ticks only once its check has
// passed. Details stay folded so the page reads in seconds.

export type CheckProps = {
  /** The farmer wallet in use, to fill in the lender check. */
  farmerAddress?: string;
};

type Key = "contract" | "cover" | "payout" | "lots";
type Pass = (ok: boolean) => void;

const policyLink = (id: string) => `https://preprod.cardanoscan.io/tokenPolicy/${id}`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function Check({ farmerAddress }: CheckProps) {
  const [pass, setPass] = useState<Partial<Record<Key, boolean>>>({});
  // Stable setters: the auto-run checks list them as effect dependencies.
  const mark = useMemo(() => {
    const one = (k: Key): Pass => (ok) => setPass((p) => (p[k] === ok ? p : { ...p, [k]: ok }));
    return { contract: one("contract"), cover: one("cover"), payout: one("payout"), lots: one("lots") };
  }, []);

  return (
    <div className="check-screen">
      <header className="check-head">
        <h1>Don't take our word for it.</h1>
        <p className="lede">Four checks anyone can run. No wallet needed.</p>
      </header>
      <ol className="check-list">
        <CheckRow id="check-contract" claim="This is the real contract." line={<>Script and <span className="cip">CIP-113</span> cover policy, read from preprod.</>} pass={pass.contract}>
          <ContractCheck onPass={mark.contract} />
        </CheckRow>
        <CheckRow id="check-cover" claim="This farmer is really covered." line={<>Covers are <span className="cip">CIP-113</span> tokens anyone can read.</>} pass={pass.cover}>
          <VerifyCover initial={farmerAddress} onPass={mark.cover} />
        </CheckRow>
        <CheckRow
          id="check-payout"
          claim="This payout really happened."
          line={<>Proved in your browser with <span className="cip">Mithril</span>.</>}
          pass={pass.payout}
          more={
            <p>
              Stake pools sign batches of preprod transactions. Your browser checks those signatures itself, without asking
              Seedproof. Payouts are certified {CERTIFY_DELAY} after they land.
            </p>
          }
        >
          <CheckPayout onPass={mark.payout} />
        </CheckRow>
        <CheckRow
          id="check-lots"
          claim="A whole seed lot failed, not one bag."
          line="Satellites compare a lot's fields with nearby fields."
          pass={pass.lots}
          more={
            <>
              <p>
                One bag that fails can be bad luck. A whole lot that fails is bad seed. Satellites compare every field sown from a
                lot with nearby fields planted in the same season.
              </p>
              <p>
                Score: the share of a lot's fields that greened, divided by the share of nearby fields that greened, out of 100. A
                flagged lot counts as evidence for the Satellite verifier, so its farmers can claim without a photo.
              </p>
            </>
          }
        >
          <LotsCheck onPass={mark.lots} />
        </CheckRow>
      </ol>
    </div>
  );
}

/** One claim: its box, the claim, one short line, the check's control and result, then an optional fold. */
function CheckRow({
  id,
  claim,
  line,
  pass,
  more,
  children,
}: {
  id: string;
  claim: string;
  line: ReactNode;
  pass?: boolean;
  more?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="check-row" data-pass={pass ? "" : undefined}>
      <span className="check-box" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <path d="M4 12.5l5.5 5.5L20 6.5" pathLength={1} />
        </svg>
      </span>
      <h2 id={id} className="check-claim">
        {claim}
        {pass && <span className="sr-only"> Checked.</span>}
      </h2>
      <p className="check-how">{line}</p>
      {children}
      {more && (
        <details className="check-more check-more--row">
          <summary>How it works</summary>
          {more}
        </details>
      )}
    </li>
  );
}

/** A shortened hash: the full value in its title and on the clipboard. */
function Hash({ value, href }: { value: string; href?: string }) {
  const [copied, setCopied] = useState<"yes" | "no">();
  const short = shortHash(value, 8);
  const copy = () => navigator.clipboard.writeText(value).then(() => setCopied("yes"), () => setCopied("no"));
  return (
    <span className="check-hash">
      {href ? (
        <a className="mono" href={href} target="_blank" rel="noreferrer" title={value}>
          {short}
          <span className="sr-only"> on Cardanoscan (opens in a new tab)</span>
        </a>
      ) : (
        <span className="mono" title={value}>
          {short}
        </span>
      )}
      <button type="button" className="link small" onClick={() => void copy()}>
        {copied === "yes" ? "Copied" : copied === "no" ? "Could not copy" : "Copy"}
      </button>
    </span>
  );
}

type Contract = {
  policyId: string;
  problem: string | null;
  fee: bigint;
  paused: boolean;
  quorum: number;
  members: number;
  coverPolicy: string;
  settings: { txHash: string; outputIndex: number };
};

function ContractCheck({ onPass }: { onPass: Pass }) {
  const [info, setInfo] = useState<Contract | { error: string }>();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setInfo(undefined);
    onPass(false);
    (async (): Promise<Contract> => {
      const contract = await getContract(READ_ONLY_WALLET);
      const { utxo, params } = await contract.settings();
      return {
        policyId: contract.policyId,
        problem: checkDeployment(contract),
        fee: params.feePerBag,
        paused: params.paused,
        quorum: params.quorum,
        members: params.verifiers.length,
        coverPolicy: contract.covers.coverPolicy,
        settings: utxo.input,
      };
    })().then(
      (c) => {
        if (!live) return;
        setInfo(c);
        onPass(c.problem === null);
      },
      (e: unknown) => live && setInfo({ error: `Could not read the contract from preprod: ${errorText(e)}. Try again.` }),
    );
    return () => {
      live = false;
    };
  }, [tick, onPass]);

  return (
    <>
      <div className="check-control">
        <ReadAgain busy={info === undefined} about="check-contract" onClick={() => setTick((t) => t + 1)} />
      </div>
      <div className="check-result">
        <div aria-live="polite">
          {info === undefined && <Reading>Reading from preprod…</Reading>}
          {info && "error" in info && (
            <p className="status status--error" role="alert">
              {info.error}
            </p>
          )}
          {info && !("error" in info) && (
            <p className={info.problem ? "status status--error" : "check-say check-say--ok"}>
              {info.problem ?? "Matches the deployment record."}
            </p>
          )}
        </div>
        {info && !("error" in info) && (
          <details className="check-more">
            <summary>What was read</summary>
            <dl className="check-facts">
              <dt>Batch policy</dt>
              <dd>
                <Hash value={info.policyId} href={policyLink(info.policyId)} />
              </dd>
              <dt>
                Cover policy (<span className="cip">CIP-113</span>)
              </dt>
              <dd>
                <Hash value={info.coverPolicy} href={policyLink(info.coverPolicy)} />
              </dd>
              <dt>Settings UTxO</dt>
              <dd>
                <a className="mono" href={txLink(info.settings.txHash)} target="_blank" rel="noreferrer" title={info.settings.txHash}>
                  {shortHash(info.settings.txHash, 6)}#{info.settings.outputIndex}
                  <span className="sr-only"> on Cardanoscan (opens in a new tab)</span>
                </a>
              </dd>
              <dt>Fee</dt>
              <dd>
                <span className="mono">{fmtUnits(info.fee)}</span> tUSD per bag
              </dd>
              <dt>Paused</dt>
              <dd>{info.paused ? "Yes: no new batches or covers" : "No"}</dd>
              <dt>Committee</dt>
              <dd>
                {info.quorum} of {info.members} keys sign a claim
              </dd>
              <dt>Verifier</dt>
              <dd className="mono check-break">{verifierUrl()}</dd>
            </dl>
            <p>Fee, pause and committee come from the Settings UTxO.</p>
          </details>
        )}
      </div>
    </>
  );
}

/** "Read again", named by the claim it re-runs. */
function ReadAgain({ busy, about, onClick }: { busy: boolean; about: string; onClick: () => void }) {
  return (
    <button type="button" className="btn btn--quiet btn--sm" disabled={busy} aria-describedby={about} onClick={onClick}>
      {busy ? "Reading…" : "Read again"}
    </button>
  );
}

function Reading({ children }: { children: ReactNode }) {
  return (
    <p className="status status--running">
      <span className="spinner" aria-hidden="true" /> {children}
    </p>
  );
}

/** "2 lots: 1 flagged, 1 healthy." */
function lotsSummary(lots: Lot[]): string {
  const counts = new Map<string, number>();
  for (const l of lots) {
    const label = STATUS_LABEL[l.status].toLowerCase();
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const parts = [...counts].map(([label, n]) => `${n} ${label}`).join(", ");
  return `${lots.length} lot${lots.length === 1 ? "" : "s"}: ${parts}.`;
}

function LotsCheck({ onPass }: { onPass: Pass }) {
  const [lots, setLots] = useState<Lot[] | string>();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    setLots(undefined);
    onPass(false);
    fetchLots().then(
      (l) => {
        if (!live) return;
        // Flagged lots first: they are the ones the claim is about.
        setLots([...l].sort((a, b) => Number(b.status === "flagged") - Number(a.status === "flagged")));
        onPass(l.some((x) => x.status === "flagged"));
      },
      (e: unknown) => live && setLots(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [tick, onPass]);

  return (
    <>
      <div className="check-control">
        <ReadAgain busy={lots === undefined} about="check-lots" onClick={() => setTick((t) => t + 1)} />
      </div>
      <div className="check-result">
        <div aria-live="polite">
          {lots === undefined && <Reading>Reading the seed lots…</Reading>}
          {typeof lots === "string" && (
            <p className="status status--error" role="alert">
              Could not read the seed lots: {lots}
            </p>
          )}
          {typeof lots === "object" && (
            <p className="check-say">{lots.length === 0 ? "No seed lot has a result yet." : lotsSummary(lots)}</p>
          )}
        </div>
        {typeof lots === "object" && lots.length > 0 && (
          <div className="check-lots">
            {lots.map((l) => (
              <LotCard key={l.batchName} lot={l} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
