import type { UTxO } from "@meshsdk/core";
import { decodeRegistryNode, type FurrowContract } from "devex-hackathon-off-chain";
import { useEffect, useId, useState } from "react";

import { getContract, getProvider } from "../../lib/chain";
import { cardanoscan, fetchCoverNode, READ_ONLY_WALLET } from "../../lib/cip113Proof";
import { shortHash, txLink } from "../../lib/format";
import "./cip113.css";

// The cover token's entry in the CIP-113 registry, read from the chain, and
// how a transfer is decided: wallet, programmable logic base, registry,
// Seedproof, allowed or refused.

type Node = ReturnType<typeof decodeRegistryNode>;
type Loaded = { contract: FurrowContract; utxo: UTxO; node: Node };

function Logic({ cred, furrowHash }: { cred: Node["transferLogic"]; furrowHash: string }) {
  if (cred.hash === "") return <span>off</span>;
  const ours = cred.kind === "script" && cred.hash === furrowHash;
  return (
    <span>
      {ours ? <b>Seedproof contract</b> : cred.kind === "script" ? "another script" : "a key"}{" "}
      <span className="mono small muted">{shortHash(cred.hash, 6)}</span>
    </span>
  );
}

export function RegistryView() {
  const [loaded, setLoaded] = useState<Loaded | string>();
  const titleId = useId();

  useEffect(() => {
    let live = true;
    (async () => {
      const contract = await getContract(READ_ONLY_WALLET);
      const utxo = await fetchCoverNode(getProvider(), contract.covers);
      if (live) setLoaded({ contract, utxo, node: decodeRegistryNode(utxo.output.plutusData!) });
    })().catch((e: unknown) => live && setLoaded(`Could not read the registry: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      live = false;
    };
  }, []);

  return (
    <section className="registry" aria-labelledby={titleId}>
      <h4 id={titleId} className="registry__title">
        How the chain decides who can move a cover
      </h4>
      <ol className="flow" aria-label="Path of a cover transfer">
        <li className="flow__box">
          <span className="flow__n mono">1</span>Farmer's CIP-113 wallet
          <span className="small muted">holds the cover</span>
        </li>
        <li className="flow__box">
          <span className="flow__n mono">2</span>Programmable logic base
          <span className="small muted">CIP-113 core, guards every token</span>
        </li>
        <li className="flow__box flow__box--ask">
          <span className="flow__n mono">3</span>Asks Seedproof
          <span className="small muted">named in the registry</span>
        </li>
        <li className="flow__split">
          <span className="flow__out flow__out--ok">Allowed: activate, pay, expire</span>
          <span className="flow__out flow__out--no">Refused: move or sell</span>
        </li>
      </ol>

      {loaded === undefined && <p className="muted small">Reading the registry entry from the chain…</p>}
      {typeof loaded === "string" && <p className="status status--error">{loaded}</p>}
      {typeof loaded === "object" && (
        <dl className="cert__facts registry__node">
          <dt>Key</dt>
          <dd>
            <span className="mono">{shortHash(loaded.node.key, 8)}</span>{" "}
            <span className="small muted">
              the cover policy{loaded.node.key === loaded.contract.covers.coverPolicy ? "" : " (does not match this app)"}
            </span>
          </dd>
          <dt>Minting logic</dt>
          <dd>
            <Logic cred={loaded.node.mintingLogic} furrowHash={loaded.contract.covers.furrowHash} />
          </dd>
          <dt>Transfer logic</dt>
          <dd>
            <Logic cred={loaded.node.transferLogic} furrowHash={loaded.contract.covers.furrowHash} />
          </dd>
          <dt>Third-party logic</dt>
          <dd>
            <Logic cred={loaded.node.thirdPartyLogic} furrowHash={loaded.contract.covers.furrowHash} />
          </dd>
          <dt>Unfracking</dt>
          <dd>
            <Logic cred={loaded.node.unfrackingLogic} furrowHash={loaded.contract.covers.furrowHash} />
          </dd>
          <dt>Registry node</dt>
          <dd>
            <a href={txLink(loaded.utxo.input.txHash)} target="_blank" rel="noreferrer" className="mono">
              {shortHash(loaded.utxo.input.txHash, 6)}#{loaded.utxo.input.outputIndex}
            </a>{" "}
            <a href={cardanoscan.address(loaded.utxo.output.address)} target="_blank" rel="noreferrer" className="small">
              registry address
            </a>
          </dd>
        </dl>
      )}
    </section>
  );
}
