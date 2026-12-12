import { useEffect, useState } from "react";

import type { ScreenProps } from "../App";
import { getContract } from "../lib/chain";
import { type ClaimResult, shrinkPhoto, submitClaim } from "../lib/claim";
import { fmtDateTime } from "../lib/cip113Proof";
import { canPay } from "../lib/committee";
import { fmtCountdown, fmtTime, fmtUnits, shortHash } from "../lib/format";
import { CHAIN_LAG_MS, gate, runTx } from "../lib/steps";
import { useNow } from "../lib/useNow";
import type { RoleWallet } from "../lib/wallets";
import { Committee } from "./Committee";
import { ClaimFieldView } from "./SatelliteView";
import { ActionButton, useAction } from "./Step";
import { CoverCertificate, useCover } from "./cip113/CoverCertificate";
import { RegistryView } from "./cip113/RegistryView";
import { TryTransfer } from "./cip113/TryTransfer";
import { Hanging, type Punch, Tag } from "./tag/Tag";

// One active cover in the farmer's wallet, hanging as its tag: the claim with
// a photo, the verifiers' votes punched into the tag, the payout, expiring it
// once the window has passed, and trying (and failing) to move it.

export type CoverView = {
  batchName: string;
  index: number;
  coverName: string;
  activatedAt: number;
  claimUntil: number;
  /** When claims open; unknown when the batch is closed. */
  opensAt?: number;
  payout?: bigint;
  upfront?: bigint;
  /** Bags in the batch; unknown when the batch is closed. */
  bags?: number;
};

type Props = Pick<ScreenProps, "session" | "update" | "addActivity"> & {
  cover: CoverView;
  farmer: RoleWallet;
  samples: string[];
  /** Swing out of step with the tag beside it. */
  late?: boolean;
  /** The paid cover's card goes away with this refresh, so the payout hash goes up with the notice. */
  onChanged: (notice?: string, payoutTx?: string) => void;
};

/** A verifier's hole is punched once it has signed; while a claim is being checked, the rest wait. */
function punchesOf(claim: ClaimResult | undefined, checking: boolean): [Punch, Punch, Punch] {
  const signed = new Set(claim?.votes?.map((v) => v.member));
  const at = (i: number): Punch => (signed.has(i) ? "on" : checking ? "wait" : "off");
  return [at(0), at(1), at(2)];
}

function Verdict({ result, now, activatedAt }: { result: ClaimResult; now: number; activatedAt: number }) {
  const approved = result.decision === "approved";
  return (
    <div className="try-verdict">
      <p className="try-verdict__head">
        <span className={`stamp ${approved ? "stamp--ok" : "stamp--warn"}`}>{approved ? "Approved" : "Manual review"}</span>
        {approved && result.validUntil !== undefined && (
          <span className="small muted">
            {result.validUntil <= now ? "Signatures expired: send again" : `Signed until ${fmtTime(result.validUntil)}`}
          </span>
        )}
      </p>
      {result.committee ? (
        <Committee claim={result} satellite={<ClaimFieldView field={result.field} activatedAt={activatedAt} />} />
      ) : (
        <ul className="try-verdict__reasons">
          {result.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {!approved && <p className="small">A person will review it. Or send another photo.</p>}
      <p className="small muted">
        Evidence <span className="mono">{shortHash(result.evidence, 10)}</span>
      </p>
    </div>
  );
}

export function CoverCard({ cover, farmer, samples, late, session, update, addActivity, onChanged }: Props) {
  const now = useNow();
  const key = `${cover.batchName}:${cover.index}`;
  const bag = cover.index + 1;
  const stored = session.claims[key];
  const send = useAction();
  const pay = useAction();
  const expire = useAction();
  const onChain = useCover(farmer, cover.batchName, cover.index);
  const [claiming, setClaiming] = useState(false);
  const [resend, setResend] = useState(false);
  const [details, setDetails] = useState(false);
  const [photo, setPhoto] = useState<{ blob: Blob; name: string; sample: boolean }>();
  const [preview, setPreview] = useState<string>();

  useEffect(() => {
    if (!photo) return setPreview(undefined);
    const url = URL.createObjectURL(photo.blob);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const claimGate =
    cover.opensAt === undefined ? undefined : gate(now, cover.opensAt + CHAIN_LAG_MS, cover.claimUntil);
  const windowOpen = claimGate?.state === "open";
  const pastWindow = now >= cover.claimUntil;
  const verdictLive = stored !== undefined && canPay(stored, now);
  const busy = [send, pay, expire].some((a) => a.state.status === "running");
  const showClaim = !pastWindow && (claiming || stored !== undefined);
  // With live signatures the photo is done with; it comes back on request, or when they expire.
  const showPicker = !verdictLive || resend || send.state.status !== "idle";

  const pickSample = async (url: string) => {
    const blob = await (await fetch(url)).blob();
    setPhoto({ blob, name: url.split("/").pop() ?? "sample", sample: true });
  };

  const runSend = () =>
    send.run(async (stage) => {
      if (!photo) throw new Error("Choose a photo of the field first");
      stage("Preparing the photo…");
      const upload = photo.sample ? photo.blob : await shrinkPhoto(photo.blob);
      stage("Three verifiers are checking. Up to 30 seconds…");
      const result = await submitClaim({
        batchName: cover.batchName,
        index: cover.index,
        farmerAddress: farmer.address,
        photo: upload,
      });
      update((s) => ({ ...s, claims: { ...s.claims, [key]: result } }));
    }, "The verifiers answered.");

  const runPay = () =>
    pay.run(async (stage) => {
      if (!stored || !canPay(stored, Date.now())) throw new Error("Not enough live signatures: send the claim again");
      const { evidence, validUntil, votes } = stored;
      const contract = await getContract(farmer.wallet);
      const hash = await runTx(
        () =>
          contract.pay({
            batchName: cover.batchName,
            index: cover.index,
            evidence,
            validUntil: validUntil!,
            votes: votes!,
            farmerAddress: farmer.address,
          }),
        { key: `pay:${key}`, wallet: farmer, label: `Claim paid, bag ${bag}`, onActivity: addActivity, onStage: stage },
      );
      const rest = cover.payout !== undefined && cover.upfront !== undefined ? cover.payout - cover.upfront : undefined;
      onChanged(
        `Paid for bag ${bag}: ${cover.upfront !== undefined ? `${fmtUnits(cover.upfront)} tUSD` : "the first part"} now` +
          (rest ? `, ${fmtUnits(rest)} tUSD vesting below.` : "."),
        hash,
      );
      return hash;
    });

  const runExpire = () =>
    expire.run(async (stage) => {
      const contract = await getContract(farmer.wallet);
      const hash = await runTx(() => contract.expireCover(cover.batchName, cover.index), {
        key: `expire:${key}`,
        wallet: farmer,
        label: `Cover expired, bag ${bag}`,
        onActivity: addActivity,
        onStage: stage,
      });
      onChanged(`Bag ${bag}'s cover expired. Its ADA is back in your wallet.`);
      return hash;
    });

  const rows: [string, string][] = [
    ["Bag", cover.bags ? `${bag} of ${cover.bags}` : String(bag)],
    ...(cover.payout !== undefined ? ([["Pays", `${fmtUnits(cover.payout)} tUSD`]] as [string, string][]) : []),
    ["Claim until", fmtDateTime(cover.claimUntil)],
  ];

  let state: string;
  let when: string | undefined;
  if (pastWindow) state = "Claim window closed";
  else if (cover.opensAt === undefined) state = "Batch closed";
  else if (stored?.decision === "approved") state = verdictLive ? "Approved: ready to pay" : "Signatures expired";
  else if (stored) state = "In manual review";
  else if (claimGate?.state === "early") {
    state = "Claims open soon";
    when = `in ${fmtCountdown(claimGate.at! - now)}`;
  } else state = "Claim window open";
  if (windowOpen && !when) when = `closes in ${fmtCountdown(cover.claimUntil - now)}`;

  return (
    <li className={`try-cover${showClaim ? " try-cover--wide" : ""}`}>
      <div className="try-cover__tag">
        <Hanging size="sm" late={late}>
          <Tag rows={rows} punches={punchesOf(stored, send.state.status === "running")} />
        </Hanging>
      </div>

      <div className="try-cover__now">
        <h3 className="try-cover__state">
          <span className="sr-only">Bag {bag}: </span>
          {state}
        </h3>
        {when && <p className="small muted">{when}</p>}
        <div className="try-cover__acts">
          {!pastWindow && !showClaim && (
            <button type="button" className="btn btn--quiet btn--sm" onClick={() => setClaiming(true)}>
              Report failed seed
            </button>
          )}
          {typeof onChain === "object" && <TryTransfer farmer={farmer} contract={onChain.contract} cover={onChain.utxo} />}
        </div>
        {(pastWindow || expire.state.status !== "idle") && (
          <ActionButton
            kind="quiet"
            small
            label="Expire cover, get ADA back"
            action={expire}
            onRun={runExpire}
            now={now}
            gate={gate(now, cover.claimUntil + CHAIN_LAG_MS)}
          />
        )}
      </div>

      {showClaim && (
        <section className="try-claim" aria-label={`Report failed seed, bag ${bag}`}>
          <h4 className="try-claim__title">Report failed seed</h4>
          {showPicker && (
            <>
              <div className="try-photo">
                <label className="btn btn--quiet btn--sm try-file">
                  Choose a photo
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    disabled={busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) setPhoto({ blob: f, name: f.name, sample: false });
                    }}
                  />
                </label>
                {samples.map((url, i) => (
                  <button
                    key={url}
                    type="button"
                    className="link small"
                    disabled={busy}
                    onClick={() => void pickSample(url)}
                    aria-label={`Use sample photo ${i + 1}`}
                  >
                    Sample {i + 1}
                  </button>
                ))}
                {preview && <img className="try-photo__preview" src={preview} alt="The field photo to send" width={160} height={120} />}
              </div>
              <ActionButton
                label={stored ? "Send again" : "Send to verifiers"}
                action={send}
                onRun={runSend}
                now={now}
                gate={claimGate}
                blocked={cover.opensAt === undefined ? "The batch is closed" : !photo ? "Choose a photo first" : undefined}
                kind={verdictLive ? "quiet" : "primary"}
              />
              {!stored && send.state.status === "idle" && (
                <button type="button" className="link small try-claim__cancel" onClick={() => setClaiming(false)}>
                  Not now
                </button>
              )}
            </>
          )}
          {stored && <Verdict result={stored} now={now} activatedAt={cover.activatedAt} />}
          {stored?.decision === "approved" && (
            <ActionButton
              label="Get paid"
              action={pay}
              onRun={runPay}
              now={now}
              gate={claimGate}
              blocked={verdictLive ? undefined : "Signatures expired or too few: send again"}
            />
          )}
          {!showPicker && (
            <button type="button" className="link small try-claim__cancel" onClick={() => setResend(true)}>
              Send another photo
            </button>
          )}
        </section>
      )}

      <details className="try-cover__details" onToggle={(e) => setDetails(e.currentTarget.open)}>
        <summary>CIP-113 details</summary>
        {details && (
          <div className="try-cover__cip">
            <CoverCertificate farmer={farmer} cover={onChain} />
            <RegistryView />
          </div>
        )}
      </details>
    </li>
  );
}
