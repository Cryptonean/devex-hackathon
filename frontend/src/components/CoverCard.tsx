import { useEffect, useState } from "react";

import type { ScreenProps } from "../App";
import { getContract } from "../lib/chain";
import { type ClaimResult, shrinkPhoto, submitClaim } from "../lib/claim";
import { canPay } from "../lib/committee";
import { fmtCountdown, fmtTime, fmtUnits, shortHash } from "../lib/format";
import { CHAIN_LAG_MS, gate, runTx } from "../lib/steps";
import { useNow } from "../lib/useNow";
import type { RoleWallet } from "../lib/wallets";
import { Committee } from "./Committee";
import { ClaimFieldView } from "./SatelliteView";
import { ActionButton, useAction } from "./Step";
import { CoverCertificate } from "./cip113/CoverCertificate";

// One active cover in the farmer's wallet: its claim window, the claim with a
// photo, the payout, or expiring it once the window has passed.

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
};

type Props = Pick<ScreenProps, "session" | "update" | "addActivity"> & {
  cover: CoverView;
  farmer: RoleWallet;
  samples: string[];
  /** The paid cover's card goes away with this refresh, so the payout hash goes up with the notice. */
  onChanged: (notice?: string, payoutTx?: string) => void;
};

function Verdict({ result, now, activatedAt }: { result: ClaimResult; now: number; activatedAt: number }) {
  const approved = result.decision === "approved";
  return (
    <div className={`verdict verdict--${approved ? "ok" : "review"}`}>
      <p>
        <span className={`stamp ${approved ? "stamp--ok" : "stamp--warn"}`}>{approved ? "Approved" : "Manual review"}</span>
        {approved && result.validUntil !== undefined && (
          <span className="small muted">
            {" "}
            Signatures valid until {fmtTime(result.validUntil)}
            {result.validUntil <= now && " (expired: send the claim again)"}
          </span>
        )}
      </p>
      {result.committee ? (
        <Committee claim={result} satellite={<ClaimFieldView field={result.field} activatedAt={activatedAt} />} />
      ) : (
        <ul className="verdict__reasons">
          {result.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      {!approved && (
        <p className="small">
          A person will look at this claim. You can also send another photo.
        </p>
      )}
      <p className="small muted mono">Evidence {shortHash(result.evidence, 10)}</p>
    </div>
  );
}

export function CoverCard({ cover, farmer, samples, session, update, addActivity, onChanged }: Props) {
  const now = useNow();
  const key = `${cover.batchName}:${cover.index}`;
  const stored = session.claims[key];
  const send = useAction();
  const pay = useAction();
  const expire = useAction();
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

  const pickSample = async (url: string) => {
    const blob = await (await fetch(url)).blob();
    setPhoto({ blob, name: url.split("/").pop() ?? "sample", sample: true });
  };

  const runSend = () =>
    send.run(async (stage) => {
      if (!photo) throw new Error("Choose a photo of the field first");
      stage("Preparing the photo…");
      const upload = photo.sample ? photo.blob : await shrinkPhoto(photo.blob);
      stage("Three verifiers are checking: the photo, the satellite view of the field, and the rain and records. Up to 30 seconds…");
      const result = await submitClaim({
        batchName: cover.batchName,
        index: cover.index,
        farmerAddress: farmer.address,
        photo: upload,
      });
      update((s) => ({ ...s, claims: { ...s.claims, [key]: result } }));
    }, "Answered. The checks used the field pin written when the cover was activated.");

  const runPay = () =>
    pay.run(async (stage) => {
      if (!stored || !canPay(stored, Date.now())) throw new Error("There are not enough live committee signatures: send the claim again");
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
        { key: `pay:${key}`, wallet: farmer, label: `Claim paid, bag ${cover.index + 1}`, onActivity: addActivity, onStage: stage },
      );
      const rest = cover.payout !== undefined && cover.upfront !== undefined ? cover.payout - cover.upfront : undefined;
      onChanged(
        `Paid for bag ${cover.index + 1}: ${cover.upfront !== undefined ? fmtUnits(cover.upfront) : "the upfront part"} tUSD is in your wallet now` +
          (rest ? `, and ${fmtUnits(rest)} tUSD vests below.` : "."),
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
        label: `Cover expired, bag ${cover.index + 1}`,
        onActivity: addActivity,
        onStage: stage,
      });
      onChanged(`The cover on bag ${cover.index + 1} expired. Its ADA is back in your wallet.`);
      return hash;
    });

  return (
    <article className="cover">
      <header className="cover__head">
        <h3>
          Bag {cover.index + 1} <span className="muted mono small">batch {shortHash(cover.batchName, 6)}</span>
        </h3>
        <span className="stamp stamp--ok">Covered</span>
      </header>
      <dl className="cover__facts">
        <dt>Activated</dt>
        <dd>{fmtTime(cover.activatedAt)}</dd>
        <dt>Claims</dt>
        <dd>
          {cover.opensAt === undefined
            ? "Batch closed"
            : `${fmtTime(cover.opensAt + CHAIN_LAG_MS)} to ${fmtTime(cover.claimUntil)}`}
          {claimGate?.state === "early" && <span className="muted"> · opens in {fmtCountdown(claimGate.at! - now)}</span>}
          {windowOpen && <span className="muted"> · closes in {fmtCountdown(cover.claimUntil - now)}</span>}
        </dd>
        {cover.payout !== undefined && (
          <>
            <dt>Payout</dt>
            <dd>
              {fmtUnits(cover.payout)} tUSD ({fmtUnits(cover.upfront ?? 0n)} at once)
            </dd>
          </>
        )}
      </dl>
      <CoverCertificate farmer={farmer} batchName={cover.batchName} index={cover.index} />

      {!pastWindow && (
        <section className="cover__claim" aria-label={`Claim on bag ${cover.index + 1}`}>
          <h4>Claim: the seed did not sprout</h4>
          <div className="photo">
            <label className="btn btn--quiet file">
              Take or choose a photo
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
              <button key={url} type="button" className="btn btn--quiet" disabled={busy} onClick={() => void pickSample(url)}>
                Use sample photo {samples.length > 1 ? i + 1 : ""}
              </button>
            ))}
            {preview && <img className="photo__preview" src={preview} alt="The field photo to send" width={160} height={120} />}
          </div>
          <ActionButton
            label={stored ? "Send the claim again" : "Send to the verifier"}
            action={send}
            onRun={runSend}
            now={now}
            gate={claimGate}
            blocked={cover.opensAt === undefined ? "The batch is closed" : !photo ? "Choose a photo first" : undefined}
            kind={verdictLive ? "quiet" : "primary"}
          />
          {stored && <Verdict result={stored} now={now} activatedAt={cover.activatedAt} />}
          {stored?.decision === "approved" && (
            <ActionButton
              label="Get paid"
              action={pay}
              onRun={runPay}
              now={now}
              gate={claimGate}
              blocked={verdictLive ? undefined : "The signatures have expired or are too few: send the claim again"}
            />
          )}
        </section>
      )}

      {(pastWindow || expire.state.status !== "idle") && (
        <section className="cover__expire">
          <p className="small">The claim window has passed. Expire the cover to take back the ADA it holds.</p>
          <ActionButton
            kind="quiet"
            label="Expire cover"
            action={expire}
            onRun={runExpire}
            now={now}
            gate={gate(now, cover.claimUntil + CHAIN_LAG_MS)}
          />
        </section>
      )}
    </article>
  );
}
