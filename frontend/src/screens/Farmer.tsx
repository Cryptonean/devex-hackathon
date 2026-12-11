import { TxBuilder } from "@meshsdk/core";
import { chainTime, collectVestingParts, findVestings, type Vesting } from "devex-hackathon-off-chain";
import { useEffect, useMemo, useState } from "react";

import type { ScreenProps } from "../App";
import { CoverCard, type CoverView } from "../components/CoverCard";
import { MithrilProof } from "../components/MithrilProof";
import { ActionButton, Step, TxRef, useAction } from "../components/Step";
import { getContract, getProvider } from "../lib/chain";
import { fmtCountdown, fmtTime, fmtUnits } from "../lib/format";
import { decodeLabel } from "../lib/label";
import { CHAIN_LAG_MS, gate, runTx } from "../lib/steps";
import { useNow } from "../lib/useNow";
import type { RoleWallet } from "../lib/wallets";
import { RegistryView } from "../components/cip113/RegistryView";
import { currentLocation, DEMO_FIELD } from "../lib/location";

type Props = ScreenProps & { initialLabel: string };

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

function VestingCard({ v, farmer, props, onDone }: { v: Vesting; farmer: RoleWallet; props: Props; onDone: (n: string) => void }) {
  const now = useNow();
  const collect = useAction();
  const end = v.datum.endTime;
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
      onDone(`Collected ${fmtUnits(v.amount)} tUSD.`);
      return hash;
    });
  return (
    <article className="vesting">
      <p className="vesting__amount">
        <span className="mono">{fmtUnits(v.amount)}</span> tUSD
      </p>
      <p className="small">
        Unlocks bit by bit from {fmtTime(v.datum.startTime)}, all of it at {fmtTime(end)}
        {now < end && <span className="muted"> (in {fmtCountdown(end - now)})</span>}.
      </p>
      <ActionButton label="Collect" action={collect} onRun={run} now={now} gate={gate(now, end + CHAIN_LAG_MS)} />
    </article>
  );
}

export function Farmer(props: Props) {
  const { wallets, addActivity, changed, initialLabel } = props;
  const farmer = wallets.farmer;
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

  useEffect(() => {
    if (!farmer) return;
    let live = true;
    setCovers(undefined);
    setVestings(undefined);
    (async () => {
      const contract = await getContract(farmer.wallet);
      const found = await contract.coversOf(farmer.keyHash);
      const views = await Promise.all(
        found.map(async ({ datum, coverName }): Promise<CoverView> => {
          const base = { batchName: datum.batch, index: datum.index, coverName, activatedAt: datum.activatedAt, claimUntil: datum.claimUntil };
          try {
            const { datum: b } = await contract.findBatch(datum.batch);
            return { ...base, opensAt: datum.activatedAt + b.claimFromMs, payout: b.payoutPerBag, upfront: b.upfrontPerBag };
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

  if (!farmer) {
    return (
      <div className="empty">
        <h1>Farmer</h1>
        <p>
          First <a href="#start">start the demo or connect a wallet</a> for the farmer.
        </p>
      </div>
    );
  }

  const refresh = (text?: string, payoutTx?: string) => {
    setNotice(text ? { text, payoutTx } : undefined);
    setTick((t) => t + 1);
    changed();
  };
  const reload = () => refresh(notice?.text, notice?.payoutTx);

  const runActivate = () =>
    activate.run(async (stage) => {
      if (typeof decoded !== "object") throw new Error(decoded ?? "Paste the label from the bag first");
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
    }, "Covered. The cover is in your wallet below.");

  const list = typeof covers === "object" ? covers : [];
  return (
    <div className="screen">
      <h1>Farmer</h1>
      <p className="lede">Type the code from inside the bag to be covered. If the seed does not sprout, claim with a photo.</p>
      {notice && (
        <p className="notice" role="status">
          {notice.text}
          {notice.payoutTx && (
            <>
              {" "}
              Payout <TxRef hash={notice.payoutTx} />
            </>
          )}
        </p>
      )}
      {notice?.payoutTx && <MithrilProof key={notice.payoutTx} txHash={notice.payoutTx} />}

      <Step n={1} title="Activate cover with the bag's label" done={activate.state.status === "done"}>
        <label className="field field--wide">
          <span className="field__label">Bag label</span>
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
        <p id="label-check" className="small" aria-live="polite">
          {typeof decoded === "object" && (
            <span className="ok">
              Bag {decoded.index + 1} of batch <span className="mono">{decoded.batchName.slice(0, 12)}…</span>
            </span>
          )}
          {typeof decoded === "string" && <span className="status--error">{decoded}</span>}
          {decoded === undefined && <span className="muted">Paste the whole label. The seed company tab has a "Give to the farmer" link.</span>}
        </p>
        <label className="check">
          <input type="checkbox" checked={useMyField} onChange={(e) => setUseMyField(e.target.checked)} />
          Pin my current location as the field (otherwise the demo farm near Mukono, Uganda). The pin is public and is what the
          verifier checks with satellite and rain data.
        </label>
        <ActionButton
          label="Activate cover"
          action={activate}
          onRun={runActivate}
          blocked={typeof decoded === "object" ? undefined : "Paste a label first"}
        />
      </Step>

      <Step n={2} title="Your covers: claim, get paid, or expire" done={false}>
        <p className="small">
          <button type="button" className="link" onClick={reload}>
            Refresh from the chain
          </button>
        </p>
        {covers === undefined && <p className="muted">Reading your covers from the chain…</p>}
        {typeof covers === "string" && (
          <div className="status status--error" role="alert">
            <p>{covers}</p>
            <button type="button" className="btn btn--quiet" onClick={reload}>
              Retry
            </button>
          </div>
        )}
        {typeof covers === "object" && list.length === 0 && <p className="muted">No active cover yet.</p>}
        <div className="covers">
          {list.map((c) => (
            <CoverCard key={c.coverName} cover={c} farmer={farmer} samples={samples} onChanged={refresh} {...props} />
          ))}
        </div>
        {list.length > 0 && <RegistryView />}
      </Step>

      <Step n={3} title="Collect the vested part" done={false}>
        {vestings === undefined && <p className="muted">Reading your vesting payouts…</p>}
        {typeof vestings === "string" && (
          <div className="status status--error" role="alert">
            <p>{vestings}</p>
            <button type="button" className="btn btn--quiet" onClick={reload}>
              Retry
            </button>
          </div>
        )}
        {typeof vestings === "object" && vestings.length === 0 && (
          <p className="muted">Nothing vesting. After a paid claim, the later part shows here.</p>
        )}
        <div className="vestings">
          {typeof vestings === "object" &&
            vestings.map((v) => (
              <VestingCard key={`${v.utxo.input.txHash}#${v.utxo.input.outputIndex}`} v={v} farmer={farmer} props={props} onDone={refresh} />
            ))}
        </div>
      </Step>
    </div>
  );
}
