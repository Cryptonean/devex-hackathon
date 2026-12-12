import type { UTxO } from "@meshsdk/core";
import type { CoverDatum, FurrowContract } from "devex-hackathon-off-chain";
import { useEffect, useState } from "react";

import { getContract } from "../../lib/chain";
import { cardanoscan, fmtDateTime } from "../../lib/cip113Proof";
import { shortHash } from "../../lib/format";
import type { RoleWallet } from "../../lib/wallets";
import "./cip113.css";

// One cover's CIP-113 facts: the token, the wallet it lives in and why, its
// on-chain datum, and its rules. Read fresh from the chain.

export type LoadedCover = { contract: FurrowContract; utxo: UTxO; datum: CoverDatum };

/** The cover's UTxO in the farmer's CIP-113 wallet: undefined while reading, a sentence if it failed. */
export function useCover(farmer: RoleWallet, batchName: string, index: number): LoadedCover | string | undefined {
  const [loaded, setLoaded] = useState<LoadedCover | string>();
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
  return loaded;
}

const RULES = ["Can't be moved", "Can't be sold", "Burned when paid or expired"];

type Props = { farmer: RoleWallet; cover: LoadedCover | string | undefined };

export function CoverCertificate({ farmer, cover }: Props) {
  if (cover === undefined) return <p className="muted small">Reading the cover from the chain…</p>;
  if (typeof cover === "string") return <p className="status status--error">{cover}</p>;

  const { contract, utxo, datum } = cover;
  const policy = contract.covers.coverPolicy;
  const unit = utxo.output.amount.find((a) => a.unit.startsWith(policy))?.unit ?? policy;
  const name = unit.slice(policy.length);
  const address = utxo.output.address;
  const plb = contract.covers.core.plbHash;

  return (
    <section className="cert" aria-label={`CIP-113 token, bag ${datum.index + 1}`}>
      <dl className="cert__facts">
        <dt>Token</dt>
        <dd>
          <a href={cardanoscan.token(policy, name)} target="_blank" rel="noreferrer" className="mono">
            {shortHash(policy, 6)}.{shortHash(name, 6)}
          </a>
          <span className="small muted"> policy and asset name, on Cardanoscan</span>
        </dd>

        <dt>Lives in</dt>
        <dd>
          <a href={cardanoscan.address(address)} target="_blank" rel="noreferrer" className="mono break">
            {shortHash(address, 12)}
          </a>
          <p className="cert__why">
            Your CIP-113 wallet: the shared <b>programmable logic base</b> script{" "}
            <span className="mono small">({shortHash(plb, 4)})</span>, staked to <b>your key</b>{" "}
            <span className="mono small">({shortHash(farmer.keyHash, 4)})</span>. Your key controls it; the contract decides how
            it moves.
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

        <dt>Rules</dt>
        <dd>
          <ul className="cert__rules" aria-label="Rules the chain enforces">
            {RULES.map((r) => (
              <li key={r} className="cert__rule">
                {r}
              </li>
            ))}
          </ul>
        </dd>
      </dl>
    </section>
  );
}
