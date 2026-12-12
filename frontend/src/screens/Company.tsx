import { type BatchTerms, bagKey, buildCodeTree, isUsed, newBagCode } from "devex-hackathon-off-chain";
import { useEffect, useMemo, useState } from "react";

import type { ScreenProps } from "../App";
import { type BagState, Labels } from "../components/Labels";
import { ActionButton, TxRef, useAction } from "../components/Step";
import { MiniTag } from "../components/tag/Tag";
import { getContract, record } from "../lib/chain";
import { fmtTime, fmtUnits, parseUnits, shortHash } from "../lib/format";
import { encodeLabel } from "../lib/label";
import { type BatchRecord, fromStoredTerms, toStoredTerms } from "../lib/session";
import { CHAIN_LAG_MS, gate, quickDemoTerms, runTx } from "../lib/steps";
import { useNow } from "../lib/useNow";
import type { RoleWallet } from "../lib/wallets";

type Props = ScreenProps & { company: RoleWallet; onGiveLabel: (label: string) => void };

type Form = { bags: string; payout: string; upfront: string; vestMin: string; openSec: string; closeMin: string; sellByMin: string };

const MAX_BAGS = 64; // keeps labels printable and the demo quick
const GHOST_TAGS = 8;
const STABLE_UNIT = (record.stable?.policyId ?? "") + (record.stable?.name ?? "");

function quickForm(): Form {
  const t = quickDemoTerms(0);
  return {
    bags: "8",
    payout: fmtUnits(t.payoutPerBag),
    upfront: fmtUnits(t.upfrontPerBag),
    vestMin: String(t.vestMs / 60_000),
    openSec: String(t.claimFromMs / 1000),
    closeMin: String(t.claimUntilMs / 60_000),
    sellByMin: String(t.sellBy / 60_000),
  };
}

function whole(text: string, what: string, min: number, max: number): number {
  const n = Number(text);
  if (!/^\d+(\.\d+)?$/.test(text.trim()) || n < min || n > max) throw new Error(`Enter ${what} between ${min} and ${max}`);
  return n;
}

function termsFrom(f: Form, now: number): { bags: number; terms: BatchTerms } {
  const bags = whole(f.bags, "the number of bags", 1, MAX_BAGS);
  if (!Number.isInteger(bags)) throw new Error("Enter a whole number of bags");
  return {
    bags,
    terms: {
      payoutPerBag: parseUnits(f.payout, "Pays per bag"),
      upfrontPerBag: parseUnits(f.upfront, "Paid at once"),
      vestMs: Math.round(whole(f.vestMin, "the vesting time in minutes", 0.5, 60 * 24 * 365) * 60_000),
      claimFromMs: Math.round(whole(f.openSec, "when claims open, in seconds", 0, 60 * 60 * 24 * 365) * 1000),
      claimUntilMs: Math.round(whole(f.closeMin, "when claims close, in minutes", 1, 60 * 24 * 365) * 60_000),
      sellBy: now + Math.round(whole(f.sellByMin, "the sell-by time in minutes", 3, 60 * 24 * 365) * 60_000),
    },
  };
}

/** The protocol fee per bag, read from the contract settings; undefined until read (or if it cannot be). */
function useFeePerBag(company: RoleWallet): bigint | undefined {
  const [fee, setFee] = useState<bigint>();
  useEffect(() => {
    let live = true;
    getContract(company.wallet)
      .then((c) => c.settings())
      .then(
        ({ params }) => live && setFee(params.feePerBag),
        // The fee line is left out rather than guessed; registering reports any real problem.
        () => live && setFee(undefined),
      );
    return () => {
      live = false;
    };
  }, [company]);
  return fee;
}

type Status = { tied: boolean[]; deposit: bigint } | "gone" | "error" | undefined;

function bagStates(batch: BatchRecord, status: Status): BagState[] {
  return batch.labels.map((_, i) => {
    if (batch.closedTx) return "closed";
    if (typeof status === "object") return status.tied[i] ? "tied" : "unsold";
    if (status === "gone") return "unsold";
    return status === "error" ? "unknown" : "checking";
  });
}

function BatchCard({ batch, open, props }: { batch: BatchRecord; open: boolean; props: Props }) {
  const { company, update, addActivity, changed, onGiveLabel } = props;
  const now = useNow();
  const close = useAction();
  const [status, setStatus] = useState<Status>();
  const [tick, setTick] = useState(0);
  const terms = fromStoredTerms(batch.terms);
  const closesAt = terms.sellBy + terms.claimUntilMs;

  useEffect(() => {
    // A closed batch is gone from the chain; an indexer may still serve it for a while.
    if (batch.closedTx) return;
    let live = true;
    setStatus(undefined);
    (async () => {
      const contract = await getContract(company.wallet);
      const { utxo, datum } = await contract.findBatch(batch.name);
      const tied = Array.from({ length: datum.bagCount }, (_, i) => isUsed(datum.used, i));
      const deposit = utxo.output.amount.filter((a) => a.unit === STABLE_UNIT).reduce((s, a) => s + BigInt(a.quantity), 0n);
      if (live) setStatus({ tied, deposit });
    })().catch((e: unknown) => live && setStatus(/not found/.test(String(e)) ? "gone" : "error"));
    return () => {
      live = false;
    };
  }, [batch.name, batch.closedTx, company, tick]);

  // A batch shows here as soon as it is sent, before the chain has it: keep
  // looking for it every 5 s for the first 5 minutes.
  useEffect(() => {
    if (status !== "gone" || batch.closedTx || Date.now() - batch.at > 300_000) return;
    const timer = setTimeout(() => setTick((t) => t + 1), 5_000);
    return () => clearTimeout(timer);
  }, [status, batch.closedTx, batch.at]);

  const runClose = () =>
    close.run(async (stage) => {
      const contract = await getContract(company.wallet);
      const hash = await runTx(() => contract.closeBatch(batch.name), {
        key: `close:${batch.name}`,
        wallet: company,
        label: `Close batch ${shortHash(batch.name, 4)}`,
        onActivity: addActivity,
        onStage: stage,
      });
      update((s) => ({ ...s, batches: s.batches.map((b) => (b.name === batch.name ? { ...b, closedTx: hash } : b)) }));
      changed();
      setTick((t) => t + 1);
      return hash;
    }, "Closed. The rest of the deposit is back in your wallet.");

  const titleId = `batch-${batch.name}`;
  const tiedCount = typeof status === "object" ? status.tied.filter(Boolean).length : 0;
  const tags = <Labels batchName={batch.name} labels={batch.labels} states={bagStates(batch, status)} onGiveLabel={onGiveLabel} />;
  return (
    <article className="try-batch" aria-labelledby={titleId}>
      <header className="try-batch__head">
        <h3 id={titleId} title={`Locked at ${fmtTime(batch.at)}`}>
          Batch <span className="mono">{shortHash(batch.name, 6)}</span>
        </h3>
        <TxRef hash={batch.txHash} />
        {!batch.closedTx && (
          <button type="button" className="link small" onClick={() => setTick((t) => t + 1)}>
            Refresh
          </button>
        )}
      </header>

      <p className="try-batch__stats" aria-live="polite">
        <span>
          <b>{batch.labels.length}</b> bags × <b>{fmtUnits(terms.payoutPerBag)}</b> tUSD
        </span>
        {batch.closedTx ? (
          <span>
            <span className="stamp">Closed</span> Deposit returned <TxRef hash={batch.closedTx} />
          </span>
        ) : (
          <>
            {status === undefined && <span className="muted">Reading the chain…</span>}
            {status === "gone" && <span className="muted">Not on chain yet, or closed.</span>}
            {status === "error" && <span className="try-bad">Could not read the batch. Refresh to retry.</span>}
            {typeof status === "object" && (
              <>
                <span>
                  <b>{tiedCount}</b> of {status.tied.length} activated
                </span>
                <span>
                  <b>{fmtUnits(status.deposit)}</b> tUSD left
                </span>
              </>
            )}
          </>
        )}
      </p>

      {open ? (
        <div className="try-batch__tags">{tags}</div>
      ) : (
        <details className="try-batch__tags">
          <summary>Tags ({batch.labels.length})</summary>
          {tags}
        </details>
      )}

      {/* Nothing to close until the chain has the batch (the line above says so). */}
      {!batch.closedTx && (status !== "gone" || close.state.status !== "idle") && (
        <ActionButton
          kind="quiet"
          small
          label="Close batch"
          action={close}
          onRun={runClose}
          now={now}
          gate={gate(now, closesAt + CHAIN_LAG_MS)}
          blocked={status === "gone" ? "Not on chain yet" : undefined}
        />
      )}
    </article>
  );
}

/** Batches shown open; older ones go under "Earlier batches". */
const SHOWN_BATCHES = 1;

export function Company(props: Props) {
  const { company, session, update, addActivity, changed } = props;
  const [form, setForm] = useState<Form>(quickForm);
  const register = useAction();
  const feePerBag = useFeePerBag(company);
  const running = register.state.status === "running";
  // Newest first; batches from earlier runs in this browser fold away.
  const sorted = [...session.batches].sort((a, b) => b.at - a.at);
  const newest = sorted.slice(0, SHOWN_BATCHES);
  const earlier = sorted.slice(SHOWN_BATCHES);

  // Checked as you type: the button says exactly what it will lock.
  const plan = useMemo(() => {
    try {
      return termsFrom(form, Date.now());
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [form]);

  const field = (key: keyof Form, label: string) => (
    <label className="field">
      <span className="field__label">{label}</span>
      <input
        inputMode="decimal"
        value={form[key]}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        disabled={running}
      />
    </label>
  );

  const runRegister = () =>
    register.run(async (stage) => {
      const { bags, terms } = termsFrom(form, Date.now());
      const contract = await getContract(company.wallet);
      const hash = await runTx(
        async () => {
          stage("Making the bag codes…");
          const codes = Array.from({ length: bags }, newBagCode);
          const tree = buildCodeTree(await Promise.all(codes.map(bagKey)));
          const { built, batchName } = await contract.registerBatch(tree, terms);
          const labels = codes.map((code, index) => encodeLabel({ batchName, index, code, proof: tree.proof(index) }));
          // Keep the labels before anything is sent: they exist nowhere else.
          const saved: BatchRecord = { name: batchName, labels, terms: toStoredTerms(terms), txHash: built.txHash, at: Date.now() };
          update((s) => ({ ...s, batches: [saved, ...s.batches.filter((b) => b.name !== batchName)] }));
          return built;
        },
        { key: "register", wallet: company, label: "Register batch", onActivity: addActivity, onStage: stage },
      );
      changed();
      return hash;
    }, "Locked. Your tags are ready.");

  const ghosts = typeof plan === "object" ? Math.min(plan.bags, GHOST_TAGS) : GHOST_TAGS;
  const fee = typeof plan === "object" && feePerBag !== undefined && feePerBag > 0n ? feePerBag * BigInt(plan.bags) : 0n;

  return (
    <div className="try-split">
      <section className="try-side" aria-labelledby="company-title">
        <h1 id="company-title">Lock the money. Print the tags.</h1>
        <p className="lede">Every bag's payout is locked on Cardano first.</p>

        <div className="try-fields">
          {field("bags", "Bags")}
          {field("payout", "Pays per bag, tUSD")}
          {field("upfront", "Paid at once, tUSD")}
        </div>

        <details className="try-fold">
          <summary>Timing</summary>
          <div className="try-fields">
            {field("vestMin", "Vesting, min")}
            {field("openSec", "Claims open after, s")}
            {field("closeMin", "Claims close after, min")}
            {field("sellByMin", "Sell within, min")}
          </div>
          <button type="button" className="link small" onClick={() => setForm(quickForm())} disabled={running}>
            Back to demo values
          </button>
        </details>

        {/* The one place the numbers are checked: an error, or the fee. */}
        <p className="try-calc" aria-live="polite">
          {typeof plan === "string" ? <span className="try-bad">{plan}</span> : fee > 0n && <>Fee: {fmtUnits(fee)} tUSD</>}
        </p>

        <ActionButton
          label={
            typeof plan === "string"
              ? "Lock and print"
              : `Lock ${fmtUnits(plan.terms.payoutPerBag * BigInt(plan.bags))} tUSD, print ${plan.bags} tag${plan.bags === 1 ? "" : "s"}`
          }
          action={register}
          onRun={runRegister}
          // Empty: the line above already says what to fix.
          blocked={typeof plan === "string" ? "" : undefined}
        />

        <details className="try-fold try-how">
          <summary>How it works</summary>
          <ul>
            <li>Each bag gets a secret code, printed inside the bag.</li>
            <li>The payout for every bag is locked before any sale.</li>
            <li>A farmer types the code to get a cover. A code works once.</li>
            <li>Part of a payout is paid at once; the rest vests.</li>
            <li>When the claim windows end, close the batch to get back the unpaid money.</li>
          </ul>
        </details>
      </section>

      <section className="try-main" aria-labelledby="batches-title">
        <h2 id="batches-title" className="try-main__title">
          Your batches
        </h2>
        {session.batches.length === 0 ? (
          <>
            <p className="muted">Your tags print here.</p>
            <ul className="try-sheet try-sheet--ghost" aria-hidden="true">
              {Array.from({ length: ghosts }, (_, i) => (
                <li key={i}>
                  <MiniTag name={`Bag ${i + 1}`} state="" tone="used" />
                </li>
              ))}
            </ul>
          </>
        ) : (
          <div className="try-batches">
            {newest.map((b, i) => (
              <BatchCard key={b.name} batch={b} open={i === 0} props={props} />
            ))}
            {earlier.length > 0 && (
              <details className="try-earlier">
                <summary>Earlier batches ({earlier.length})</summary>
                {earlier.map((b) => (
                  <BatchCard key={b.name} batch={b} open={false} props={props} />
                ))}
              </details>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
