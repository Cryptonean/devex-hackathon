import { type BatchTerms, bagKey, buildCodeTree, isUsed, newBagCode } from "devex-hackathon-off-chain";
import { useEffect, useState } from "react";

import type { ScreenProps } from "../App";
import { Labels } from "../components/Labels";
import { ActionButton, Step, TxRef, useAction } from "../components/Step";
import { getContract, record } from "../lib/chain";
import { fmtTime, fmtUnits, parseUnits, shortHash } from "../lib/format";
import { encodeLabel } from "../lib/label";
import { type BatchRecord, fromStoredTerms, toStoredTerms } from "../lib/session";
import { CHAIN_LAG_MS, gate, quickDemoTerms, runTx } from "../lib/steps";
import { useNow } from "../lib/useNow";

type Props = ScreenProps & { onGiveLabel: (label: string) => void };

type Form = { bags: string; payout: string; upfront: string; vestMin: string; openSec: string; closeMin: string; sellByMin: string };

const MAX_BAGS = 64; // keeps labels printable and the demo quick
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
      payoutPerBag: parseUnits(f.payout, "Payout per bag"),
      upfrontPerBag: parseUnits(f.upfront, "Paid at once"),
      vestMs: Math.round(whole(f.vestMin, "the vesting time in minutes", 0.5, 60 * 24 * 365) * 60_000),
      claimFromMs: Math.round(whole(f.openSec, "when claims open, in seconds", 0, 60 * 60 * 24 * 365) * 1000),
      claimUntilMs: Math.round(whole(f.closeMin, "when claims close, in minutes", 1, 60 * 24 * 365) * 60_000),
      sellBy: now + Math.round(whole(f.sellByMin, "the sell-by time in minutes", 3, 60 * 24 * 365) * 60_000),
    },
  };
}

type Status = { used: number; bags: number; deposit: bigint } | "gone" | "error" | undefined;

function BatchCard({ batch, open, props, onGiveLabel }: { batch: BatchRecord; open: boolean; props: Props; onGiveLabel: Props["onGiveLabel"] }) {
  const { wallets, update, addActivity, changed } = props;
  const now = useNow();
  const close = useAction();
  const [status, setStatus] = useState<Status>();
  const [tick, setTick] = useState(0);
  const terms = fromStoredTerms(batch.terms);
  const closesAt = terms.sellBy + terms.claimUntilMs;

  useEffect(() => {
    // A closed batch is gone from the chain; an indexer may still serve it for a while.
    if (!wallets.company || batch.closedTx) return;
    let live = true;
    setStatus(undefined);
    (async () => {
      const contract = await getContract(wallets.company!.wallet);
      const { utxo, datum } = await contract.findBatch(batch.name);
      const used = Array.from({ length: datum.bagCount }, (_, i) => isUsed(datum.used, i)).filter(Boolean).length;
      const deposit = utxo.output.amount.filter((a) => a.unit === STABLE_UNIT).reduce((s, a) => s + BigInt(a.quantity), 0n);
      if (live) setStatus({ used, bags: datum.bagCount, deposit });
    })().catch((e: unknown) => live && setStatus(/not found/.test(String(e)) ? "gone" : "error"));
    return () => {
      live = false;
    };
  }, [batch.name, batch.closedTx, wallets.company, tick]);

  // A batch shows here as soon as it is sent, before the chain has it: keep
  // looking for it every 5 s for the first 5 minutes.
  useEffect(() => {
    if (status !== "gone" || batch.closedTx || Date.now() - batch.at > 300_000) return;
    const timer = setTimeout(() => setTick((t) => t + 1), 5_000);
    return () => clearTimeout(timer);
  }, [status, batch.closedTx, batch.at]);

  const runClose = () =>
    close.run(async (stage) => {
      const company = wallets.company!;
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
    }, "Batch closed. What was left of the deposit is back in the company's wallet.");

  return (
    <article className="batch">
      <header className="batch__head">
        <h3>
          Batch <span className="mono">{shortHash(batch.name, 6)}</span>
        </h3>
        <p className="muted small">
          Registered {fmtTime(batch.at)} · {batch.labels.length} bags · {fmtUnits(terms.payoutPerBag)} tUSD per bag,{" "}
          {fmtUnits(terms.upfrontPerBag)} at once · <TxRef hash={batch.txHash} />
        </p>
      </header>
      {batch.closedTx ? (
        <p className="batch__status" aria-live="polite">
          <span className="stamp">Closed</span>
          <span>
            What was left of the deposit went back to the company · <TxRef hash={batch.closedTx} />
          </span>
        </p>
      ) : (
      <p className="batch__status" aria-live="polite">
        {status === undefined && <span className="muted">Reading the batch from the chain…</span>}
        {status === "gone" &&
          (batch.closedTx ? (
            <span className="stamp">Closed</span>
          ) : (
            <span className="muted">Not on the chain yet (still confirming), or closed.</span>
          ))}
        {status === "error" && <span>Could not read the batch.</span>}
        {typeof status === "object" && (
          <>
            <span>
              Bags activated: <strong>{status.used}</strong> of {status.bags}
            </span>
            <span>
              Deposit left: <strong className="mono">{fmtUnits(status.deposit)}</strong> tUSD
            </span>
          </>
        )}
        <button type="button" className="link" onClick={() => setTick((t) => t + 1)}>
          Refresh
        </button>
      </p>
      )}
      <details className="batch__labels" open={open}>
        <summary>Bag labels</summary>
        <Labels batchName={batch.name} labels={batch.labels} onGiveLabel={onGiveLabel} />
      </details>
      {!batch.closedTx && (
        <div className="batch__close">
          <p className="small">
            When every claim window has ended, the company closes the batch and takes back what is left of the deposit.
          </p>
          <ActionButton
            kind="quiet"
            label="Close batch"
            action={close}
            onRun={runClose}
            now={now}
            gate={gate(now, closesAt + CHAIN_LAG_MS)}
            blocked={status === "gone" ? "Not on the chain" : undefined}
          />
        </div>
      )}
    </article>
  );
}

export function Company(props: Props) {
  const { wallets, session, update, addActivity, changed, onGiveLabel } = props;
  const [form, setForm] = useState<Form>(quickForm);
  const register = useAction();
  const company = wallets.company;

  if (!company) {
    return (
      <div className="empty">
        <h1>Seed company</h1>
        <p>
          First <a href="#start">start the demo or connect a wallet</a> for the seed company.
        </p>
      </div>
    );
  }

  const field = (key: keyof Form, label: string, hint: string) => (
    <label className="field">
      <span className="field__label">{label}</span>
      <input
        inputMode="decimal"
        value={form[key]}
        onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
        disabled={register.state.status === "running"}
      />
      <span className="field__hint">{hint}</span>
    </label>
  );

  const runRegister = () =>
    register.run(async (stage) => {
      const { bags, terms } = termsFrom(form, Date.now());
      const contract = await getContract(company.wallet);
      const hash = await runTx(
        async () => {
          stage("Making a secret code for each bag…");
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
    }, "Batch registered. Print the labels below.");

  return (
    <div className="screen">
      <h1>Seed company</h1>
      <p className="lede">
        Lock a deposit that pays every bag in a batch, then print a label with a one-time code for each bag.
      </p>

      <Step n={1} title="Set the batch terms" done={session.batches.length > 0}>
        <div className="terms">
          {field("bags", "Bags", `1 to ${MAX_BAGS}`)}
          {field("payout", "Payout per bag", "tUSD")}
          {field("upfront", "Paid at once", "tUSD; the rest vests")}
          {field("vestMin", "Vesting", "minutes")}
          {field("openSec", "Claims open", "seconds after activation")}
          {field("closeMin", "Claims close", "minutes after activation")}
          {field("sellByMin", "Sell by", "minutes from now")}
        </div>
        <button type="button" className="link" onClick={() => setForm(quickForm())}>
          Use the quick demo values
        </button>
      </Step>

      <Step n={2} title="Register the batch" done={register.state.status === "done"}>
        <p className="small">
          This locks payout × bags in tUSD and pays the protocol fee per bag. The company's wallet signs.
        </p>
        <ActionButton label={session.batches.length ? "Register another batch" : "Register batch"} action={register} onRun={runRegister} />
      </Step>

      <Step n={3} title="Print the labels and hand out the bags" done={false}>
        {session.batches.length === 0 ? (
          <p className="muted">Labels appear here once a batch is registered.</p>
        ) : (
          <div className="batches">
            {session.batches.map((b, i) => (
              <BatchCard key={b.name} batch={b} open={i === 0} props={props} onGiveLabel={onGiveLabel} />
            ))}
          </div>
        )}
      </Step>
    </div>
  );
}
