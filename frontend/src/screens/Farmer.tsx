import { TxBuilder } from "@meshsdk/core";
import { chainTime, collectVestingParts, findVestings, type Vesting } from "devex-hackathon-off-chain";
import { useEffect, useMemo, useState } from "react";

import type { ScreenProps } from "../App";
import { CoverCard, type CoverView } from "../components/CoverCard";
import { MithrilProof } from "../components/MithrilProof";
import { ActionButton, TxRef, useAction } from "../components/Step";
import { TagOutline } from "../components/tag/Tag";
import { getContract, getProvider } from "../lib/chain";
import { fmtCountdown, fmtTime, fmtUnits } from "../lib/format";
import { decodeLabel } from "../lib/label";
import { currentLocation, DEMO_FIELD } from "../lib/location";
import { CHAIN_LAG_MS, gate, runTx } from "../lib/steps";
import { useNow } from "../lib/useNow";
import type { RoleWallet } from "../lib/wallets";

type Props = ScreenProps & { farmer: RoleWallet; initialLabel: string };

const SAMPLE_URLS = ["samples/sample-1.jpg", "samples/sample-2.jpg"].map((p) => `${import.meta.env.BASE_URL}${p}`);

/** The sample photos that are really there (the dev server answers a missing file with the page). */
function useSamples(): string[] {
  const [found, setFound] = useState<string[]>([]);
  useEffect(() => {
    Promise.all(
      SAMPLE_URLS.map((url) =>
        fetch(url, { method: "HEAD" })
          .then((r) => (r.ok && (r.headers.get("content-type") ?? "").startsWith("image/") ? url : null))
          .catch(() => null),
      ),
    ).then((urls) => setFound(urls.filter((u): u is string => u !== null)));
  }, []);
  return found;
}

function VestingLine({ v, farmer, props, onDone }: { v: Vesting; farmer: RoleWallet; props: Props; onDone: (n: string) => void }) {
  const now = useNow();
  const collect = useAction();
  const end = v.datum.endTime;
  const amount = fmtUnits(v.amount);
  const run = () =>
    collect.run(async (stage) => {
      const provider = getProvider();
      const hash = await runTx(
        async () =>
          new TxBuilder({ network: "preprod", provider }).build(collectVestingParts(v, await chainTime(provider)), {
            payer: farmer.wallet,
          }),
        {
          key: `collect:${v.utxo.input.txHash}#${v.utxo.input.outputIndex}`,
          wallet: farmer,
          label: "Vested payout collected",
          onActivity: props.addActivity,
          onStage: stage,
        },
      );
      onDone(`Collected ${amount} tUSD.`);
      return hash;
    });
  return (
    <li className="try-vest">
      <p>
        <b className="mono">{amount} tUSD</b> vesting until {fmtTime(end)}
        {now < end && <span className="muted"> (in {fmtCountdown(end - now)})</span>}
      </p>
      <ActionButton kind="quiet" small label={`Collect ${amount} tUSD`} action={collect} onRun={run} now={now} gate={gate(now, end + CHAIN_LAG_MS)} />
    </li>
  );
}

export function Farmer(props: Props) {
  const { farmer, addActivity, changed, initialLabel } = props;
  const [useMyField, setUseMyField] = useState(false);
  const [text, setText] = useState(initialLabel);
  const activate = useAction();
  const [covers, setCovers] = useState<CoverView[] | string>();
  const [vestings, setVestings] = useState<Vesting[] | string>();
  const [tick, setTick] = useState(0);
  const [notice, setNotice] = useState<{ text: string; payoutTx?: string }>();
  const samples = useSamples();

  useEffect(() => setText((t) => initialLabel || t), [initialLabel]);

  const decoded = useMemo(() => {
    if (!text.trim()) return undefined;
    try {
      return decodeLabel(text);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [text]);

  // A new wallet starts from nothing; a refresh keeps the tags hanging while it reads, so only new ones hang in.
  useEffect(() => {
    setCovers(undefined);
    setVestings(undefined);
  }, [farmer]);

  useEffect(() => {
    let live = true;
    (async () => {
      const contract = await getContract(farmer.wallet);
      const found = await contract.coversOf(farmer.keyHash);
      const views = await Promise.all(
        found.map(async ({ datum, coverName }): Promise<CoverView> => {
          const base = { batchName: datum.batch, index: datum.index, coverName, activatedAt: datum.activatedAt, claimUntil: datum.claimUntil };
          try {
            const { datum: b } = await contract.findBatch(datum.batch);
            return {
              ...base,
              opensAt: datum.activatedAt + b.claimFromMs,
              payout: b.payoutPerBag,
              upfront: b.upfrontPerBag,
              bags: b.bagCount,
            };
          } catch {
            return base;
          }
        }),
      );
      if (live) setCovers(views.sort((a, b) => a.activatedAt - b.activatedAt));
    })().catch((e: unknown) => live && setCovers(`Could not read your covers: ${e instanceof Error ? e.message : String(e)}`));
    findVestings(getProvider(), 0, farmer.keyHash).then(
      (v) => live && setVestings(v),
      (e: unknown) => live && setVestings(`Could not read your vesting payouts: ${e instanceof Error ? e.message : String(e)}`),
    );
    return () => {
      live = false;
    };
  }, [farmer, tick]);

  const refresh = (text?: string, payoutTx?: string) => {
    setNotice(text ? { text, payoutTx } : undefined);
    setTick((t) => t + 1);
    changed();
  };
  const reload = () => refresh(notice?.text, notice?.payoutTx);

  const runActivate = () =>
    activate.run(async (stage) => {
      if (typeof decoded !== "object") throw new Error(decoded ?? "Type the code from the bag first");
      const label = decoded;
      const contract = await getContract(farmer.wallet);
      // The field pin goes on chain with the activation, before any claim exists.
      let field = DEMO_FIELD;
      if (useMyField) {
        stage("Reading your location for the field pin…");
        field = (await currentLocation()) ?? DEMO_FIELD;
      }
      const hash = await runTx(() => contract.activate({ ...label, farmer: farmer.keyHash, field }), {
        key: `activate:${label.batchName}:${label.index}`,
        wallet: farmer,
        label: `Cover activated, bag ${label.index + 1}`,
        onActivity: addActivity,
        onStage: stage,
      });
      refresh();
      return hash;
    }, "Covered. The tag is in your wallet.");

  const list = typeof covers === "object" ? covers : [];
  return (
    <>
      <div className="try-split">
        <section className="try-side" aria-labelledby="farmer-title">
          <h1 id="farmer-title">Type the code from inside the bag.</h1>
          <p className="lede">Each code works once, so a fake bag shows.</p>

          <label className="field try-code">
            <span className="field__label">Bag code</span>
            <textarea
              className="mono"
              rows={3}
              placeholder="SP1-…"
              value={text}
              onChange={(e) => setText(e.target.value)}
              spellCheck={false}
              aria-describedby="label-check"
            />
          </label>
          <p id="label-check" className="small try-code__check" aria-live="polite">
            {typeof decoded === "object" && (
              <span className="ok">
                Bag {decoded.index + 1}, batch <span className="mono">{decoded.batchName.slice(0, 8)}…</span>
              </span>
            )}
            {typeof decoded === "string" && <span className="try-bad">{decoded}</span>}
          </p>
          <label className="check try-pin">
            <input type="checkbox" checked={useMyField} onChange={(e) => setUseMyField(e.target.checked)} />
            <span>Pin my field here</span>
          </label>
          <ActionButton
            label="Activate cover"
            action={activate}
            onRun={runActivate}
            // A bad code is explained in the line under the field.
            blocked={decoded === undefined ? "Enter a code first" : typeof decoded === "string" ? "" : undefined}
          />

          <details className="try-fold try-how">
            <summary>How it works</summary>
            <ul>
              <li>Each bag code works once. A second use is refused, so a fake bag shows.</li>
              <li>
                Your cover is a <span className="cip">CIP-113</span> token. It can't be moved or sold.
              </li>
              <li>Seed failed? Send a field photo. Three verifiers check it; two signatures pay.</li>
              <li>Part is paid at once; the rest vests and you collect it here.</li>
              <li>The field pin is public. Without yours, it is a demo farm near Mukono, Uganda.</li>
              <li>After the claim window, expire the cover to get its ADA back.</li>
            </ul>
          </details>
        </section>

        <section className="try-main" aria-labelledby="covers-title">
          <div className="try-main__head">
            <h2 id="covers-title" className="try-main__title">
              Your covers
            </h2>
            <button type="button" className="link small" onClick={reload}>
              Refresh
            </button>
          </div>
          {notice && (
            <div className="try-paid" role="status">
              <p>
                {notice.text}
                {notice.payoutTx && (
                  <>
                    {" "}
                    Payout <TxRef hash={notice.payoutTx} />
                  </>
                )}
              </p>
              {notice.payoutTx && <MithrilProof key={notice.payoutTx} txHash={notice.payoutTx} />}
            </div>
          )}
          {covers === undefined && <p className="muted">Reading the chain…</p>}
          {typeof covers === "string" && (
            <div className="status status--error" role="alert">
              <p>{covers}</p>
              <button type="button" className="btn btn--quiet btn--sm" onClick={reload}>
                Retry
              </button>
            </div>
          )}
          {typeof covers === "object" && list.length === 0 && (
            <div className="try-none">
              <TagOutline title="No cover yet" size="sm" />
            </div>
          )}
          {list.length > 0 && (
            <ul className="try-covers">
              {list.map((c, i) => (
                <CoverCard
                  key={c.coverName}
                  cover={c}
                  farmer={farmer}
                  samples={samples}
                  late={i % 2 === 1}
                  onChanged={refresh}
                  session={props.session}
                  update={props.update}
                  addActivity={addActivity}
                />
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Shown only when something vests, or reading it failed. */}
      {(typeof vestings === "string" || (vestings !== undefined && vestings.length > 0)) && (
        <section className="try-rail" aria-labelledby="vest-title">
          <h2 id="vest-title" className="try-main__title">
            Vesting
          </h2>
          {typeof vestings === "string" ? (
            <div className="status status--error" role="alert">
              <p>{vestings}</p>
              <button type="button" className="btn btn--quiet btn--sm" onClick={reload}>
                Retry
              </button>
            </div>
          ) : (
            <ul className="try-vests">
              {vestings.map((v) => (
                <VestingLine key={`${v.utxo.input.txHash}#${v.utxo.input.outputIndex}`} v={v} farmer={farmer} props={props} onDone={refresh} />
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
