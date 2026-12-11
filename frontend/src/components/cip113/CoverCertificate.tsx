import type { UTxO } from "@meshsdk/core";
import type { CoverDatum, FurrowContract } from "devex-hackathon-off-chain";
import { useEffect, useState } from "react";

import { getContract } from "../../lib/chain";
import { cardanoscan, fmtDateTime } from "../../lib/cip113Proof";
import { shortHash } from "../../lib/format";
import type { RoleWallet } from "../../lib/wallets";
import { TryTransfer } from "./TryTransfer";
import "./cip113.css";

// One cover as a certificate: the CIP-113 token, the wallet it lives in and
// why, its on-chain datum, and its rules. Read fresh from the chain.

interface CoverCertificateProps {
  farmer: RoleWallet;
  batchName: string;
  index: number;
  /** Show the "Try to move this cover" button (default on). */
  tryTransfer?: boolean;
}

type Loaded = { contract: FurrowContract; utxo: UTxO; datum: CoverDatum };

const RULES = ["Can't be moved", "Can't be sold", "Burned when paid or expired"];

export function CoverCertificate({ farmer, batchName, index, tryTransfer = true }: CoverCertificateProps) {
  const [loaded, setLoaded] = useState<Loaded | string>();

  useEffect(() => {
    let live = true;
    setLoaded(undefined);
    (async () => {
      const contract = await getContract(farmer.wallet);
      const { utxo, datum } = await contract.findCover(batchName, index, farmer.keyHash);
      if (live) setLoaded({ contract, utxo, datum });
    })().catch((e: unknown) => live && setLoaded(`Could not read this cover: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      live = false;
    };
  }, [farmer, batchName, index]);

  if (loaded === undefined) return <p className="muted small">Reading the cover certificate from the chain…</p>;
  if (typeof loaded === "string") return <p className="status status--error">{loaded}</p>;

  const { contract, utxo, datum } = loaded;
  const policy = contract.covers.coverPolicy;
  const unit = utxo.output.amount.find((a) => a.unit.startsWith(policy))?.unit ?? policy;
  const name = unit.slice(policy.length);
  const address = utxo.output.address;
  const plb = contract.covers.core.plbHash;

  return (
    <article className="cert" aria-labelledby={`cert-${name}`}>
      <header className="cert__head">
        <p className="cert__kicker mono">CIP-113 programmable token</p>
        <h3 id={`cert-${name}`} className="cert__title">
          Cover certificate, bag {datum.index + 1}
        </h3>
        <span className="cert__seal" aria-hidden="true">
          CIP
          <br />
          113
        </span>
      </header>

      <dl className="cert__facts">
        <dt>Token</dt>
        <dd>
          <a href={cardanoscan.token(policy, name)} target="_blank" rel="noreferrer" className="mono">
            {shortHash(policy, 6)}.{shortHash(name, 6)}
          </a>
          <span className="small muted"> policy . asset name, on Cardanoscan</span>
        </dd>

        <dt>Lives in</dt>
        <dd>
          <a href={cardanoscan.address(address)} target="_blank" rel="noreferrer" className="mono break">
            {shortHash(address, 12)}
          </a>
          <p className="cert__why">
            Your CIP-113 wallet: the shared <b>programmable logic base</b> script{" "}
            <span className="mono small">({shortHash(plb, 4)})</span>, staked to <b>your key</b>{" "}
            <span className="mono small">({shortHash(farmer.keyHash, 4)})</span>.{" "}
            <em>Your key controls it, the contract decides how it moves.</em>
          </p>
        </dd>

        <dt>Datum</dt>
        <dd>
          <dl className="cert__datum">
            <dt>batch</dt>
            <dd className="mono">{shortHash(datum.batch, 8)}</dd>
            <dt>bag</dt>
            <dd className="mono">{datum.index + 1}</dd>
            <dt>activated</dt>
            <dd>{fmtDateTime(datum.activatedAt)}</dd>
            <dt>claims until</dt>
            <dd>{fmtDateTime(datum.claimUntil)}</dd>
          </dl>
        </dd>
      </dl>

      <ul className="cert__rules" aria-label="Rules the chain enforces">
        {RULES.map((r) => (
          <li key={r} className="cert__rule">
            {r}
          </li>
        ))}
      </ul>

      {tryTransfer && <TryTransfer farmer={farmer} contract={contract} cover={utxo} />}
    </article>
  );
}
