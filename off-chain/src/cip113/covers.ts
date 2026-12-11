/**
 * Furrow covers as CIP-113 programmable tokens: scripts, addresses, datums,
 * and the transaction parts each Furrow action adds for CIP-113.
 *
 * The Furrow validator is the cover token's minting, transfer and third-party
 * logic (its withdraw handler). The cover policy is the core's
 * `issuance_mint` applied to Furrow's hash, so it is derived here, never
 * baked into Furrow. Furrow finds it on-chain through the registry node.
 *
 * The parts below are only the CIP-113 additions. The batch spend, Settings
 * reference, batch output, payouts and vesting stay with the Furrow builders.
 */

import {
  applyScript,
  baseSpendRedeemer,
  credentialToData,
  issuanceLogicRedeemer,
  issuanceMintRedeemer,
  type RegistryNode,
  registryInsertRedeemer,
  registryNodeToData,
  scriptAddressOf,
  scriptHashOf,
  transferAct,
  transferRedeemer,
  withdrawalIndexOf,
} from "@contracts-library/meshjs";
import {
  type Data,
  deserializeDatum,
  guard,
  mConStr0,
  mConStr1,
  mConStr2,
  mint,
  output,
  type PartEntry,
  type PlutusScript,
  type PlutusScriptInput,
  type RedeemerContext,
  referenceInput,
  spend,
  type UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";

import { type CoverDatum, coverDatumData } from "../furrow/data.js";
import type { Core } from "./deploy.js";

const MIN_ADA = 2_000_000n;
const EMPTY_VKEY = { kind: "key" as const, hash: "" };

// ------------------------------------------------------------------ scripts

/** Furrow's parameters that do not come from the CIP-113 core. */
export interface FurrowScriptParams {
  settingsPolicy: string;
  /** Settings token name, hex. */
  settingsName: string;
  vestingHash: string;
}

/** Furrow applied to its five parameters, in the validator's order. */
export function furrowScript(code: string, core: Core, p: FurrowScriptParams): PlutusScript {
  return applyScript(code, [
    p.settingsPolicy,
    p.settingsName,
    p.vestingHash,
    core.core.registryNodeCs,
    core.plbHash,
  ]);
}

/** Everything a cover transaction needs, derived from the core and Furrow. */
export interface Covers {
  core: Core;
  /** Furrow as the parts use it: attached, or a reference script UTxO. */
  furrow: PlutusScriptInput;
  furrowHash: string;
  /** The core's `issuance_mint` applied to Furrow: the cover policy script. */
  coverMint: PlutusScript;
  coverPolicy: string;
}

/**
 * `furrowRef`, a UTxO holding Furrow as a reference script, keeps Pay under
 * the 16 KB transaction limit: Furrow alone is about 7.6 KB.
 */
export function covers(core: Core, furrow: PlutusScript, furrowRef?: UTxO): Covers {
  const furrowHash = scriptHashOf(furrow);
  const coverMint = applyScript(core.issuanceMintCode, [
    credentialToData({ kind: "script", hash: furrowHash }),
    core.core.paramsPolicy,
  ]);
  return {
    core,
    furrow: furrowRef ? { reference: furrowRef } : furrow,
    furrowHash,
    coverMint,
    coverPolicy: scriptHashOf(coverMint),
  };
}

// ---------------------------------------------------------- addresses, data

/** The farmer's CIP-113 wallet: the PLB script, staked to the farmer's key. */
export function cip113Wallet(core: Core, farmerKeyHash: string): string {
  return scriptAddressOf(core.plbHash, core.config.networkId, {
    hash: farmerKeyHash,
    isScript: false,
  });
}

export function registryAddress(core: Core): string {
  return scriptAddressOf(core.core.registryNodeCs, core.config.networkId);
}

/** Redeemers of Furrow's withdraw handler (`CoverLogic`). */
export const coverLogic = {
  registerCovers: (): Data => mConStr0([]),
  followBatch: (): Data => mConStr1([]),
  expireCover: (): Data => mConStr2([]),
};

/** The registry node Furrow's `RegisterCovers` accepts, and nothing else. */
export function coverNode(c: Covers, next: string): RegistryNode {
  const furrow = { kind: "script" as const, hash: c.furrowHash };
  return {
    key: c.coverPolicy,
    next,
    mintingLogic: furrow,
    transferLogic: furrow,
    thirdPartyLogic: furrow,
    unfrackingLogic: EMPTY_VKEY,
    globalStateCs: "",
  };
}

type Json = { constructor?: number | bigint; fields?: Json[]; bytes?: string };

function credentialOf(d: Json): RegistryNode["mintingLogic"] {
  const hash = d.fields?.[0]?.bytes ?? "";
  return Number(d.constructor) === 1 ? { kind: "script", hash } : { kind: "key", hash };
}

/** Decode a registry node's inline datum (CBOR hex). */
export function decodeRegistryNode(datumCbor: string): RegistryNode {
  const d = deserializeDatum<Json>(datumCbor);
  const f = d.fields ?? [];
  if (f.length !== 7) throw new Error("not a registry node datum");
  return {
    key: f[0].bytes ?? "",
    next: f[1].bytes ?? "",
    mintingLogic: credentialOf(f[2]),
    transferLogic: credentialOf(f[3]),
    thirdPartyLogic: credentialOf(f[4]),
    unfrackingLogic: credentialOf(f[5]),
    globalStateCs: f[6].bytes ?? "",
  };
}

export interface NodeUtxo {
  utxo: UTxO;
  node: RegistryNode;
}

/** Every registry node, fresh from the chain. */
export function nodesOf(core: Core, utxos: UTxO[]): NodeUtxo[] {
  return utxos
    .filter((u) => u.output.plutusData && u.output.amount.some((a) => a.unit.startsWith(core.core.registryNodeCs)))
    .map((utxo) => ({ utxo, node: decodeRegistryNode(utxo.output.plutusData as string) }));
}

/** The node an insert of `key` must spend: key < new key < next. */
export function coveringNode(nodes: NodeUtxo[], key: string): NodeUtxo {
  const k = key.toLowerCase();
  const found = nodes.find((n) => n.node.key.toLowerCase() < k && k < n.node.next.toLowerCase());
  if (!found) throw new Error(`no registry node covers ${key}: already registered?`);
  return found;
}

/** The registry node whose key is `key`. */
export function nodeFor(nodes: NodeUtxo[], key: string): NodeUtxo {
  const found = nodes.find((n) => n.node.key === key);
  if (!found) throw new Error(`${key} is not registered`);
  return found;
}

// --------------------------------------------------------------- tx parts

function w0(script: PlutusScriptInput, data: Data | ((tx: RedeemerContext) => Data)): PartEntry {
  return withdrawal.plutus({ script, redeemer: { data }, amount: 0n });
}

function coverMintPart(c: Covers, assets: Record<string, bigint>): PartEntry {
  return mint.plutus({
    script: c.coverMint,
    redeemer: {
      data: (tx) => issuanceMintRedeemer(tx.referenceInput(c.core.refs.protocolParams)),
    },
    assets,
  });
}

function issuanceLogicPart(c: Covers, node: UTxO): PartEntry {
  return w0(c.core.core.issuanceLogic, (tx) =>
    issuanceLogicRedeemer([
      { policy: c.coverPolicy, index: tx.referenceInput(node), proof: "ref" },
    ]),
  );
}

/**
 * Insert the cover token into the registry. Anyone may submit it; Furrow's
 * stake credential must be registered first (`registerScriptStake`).
 */
export function registerCoversParts(c: Covers, covering: NodeUtxo): PartEntry[] {
  const { core } = c.core;
  const nodes = [{ ...covering.node, next: c.coverPolicy }, coverNode(c, covering.node.next)];
  return [
    spend.plutus({ utxo: covering.utxo, script: core.registry, redeemer: { data: mConStr0([]) } }),
    mint.plutus({
      script: core.registry,
      redeemer: {
        data: registryInsertRedeemer(c.coverPolicy, { kind: "script", hash: c.furrowHash }),
      },
      assets: { [c.coverPolicy]: 1n },
    }),
    w0(c.furrow, coverLogic.registerCovers()),
    ...nodes.map((node) =>
      output({
        address: registryAddress(c.core),
        value: { lovelace: MIN_ADA, [core.registryNodeCs + node.key]: 1n },
        datum: { type: "inline", data: registryNodeToData(node) },
      }),
    ),
    referenceInput({ utxo: c.core.refs.cborHex }),
  ];
}

export interface ActivateCover {
  /** The cover token registry node (fetch it fresh: inserts next to it move it). */
  node: UTxO;
  coverName: string;
  datum: CoverDatum;
  /** Ada in the cover output; the builder's minimum if left out. */
  lovelace?: bigint;
}

/**
 * What Activate adds: mint the cover under the cover policy into the
 * farmer's CIP-113 wallet. Furrow's withdraw runs as the cover's minting
 * logic (FollowBatch: the batch's Activate decides).
 */
export function activateCoverParts(c: Covers, a: ActivateCover): PartEntry[] {
  return [
    coverMintPart(c, { [a.coverName]: 1n }),
    w0(c.furrow, coverLogic.followBatch()),
    issuanceLogicPart(c, a.node),
    output({
      address: cip113Wallet(c.core, a.datum.farmer),
      value: {
        ...(a.lovelace === undefined ? {} : { lovelace: a.lovelace }),
        [c.coverPolicy + a.coverName]: 1n,
      },
      datum: { type: "inline", data: coverDatumData(a.datum) },
      label: "cover",
    }),
    referenceInput({ utxo: c.core.refs.protocolParams }),
    referenceInput({ utxo: a.node }),
  ];
}

export interface BurnCover {
  node: UTxO;
  /** The cover UTxO in the farmer's CIP-113 wallet. */
  cover: UTxO;
  coverName: string;
  farmer: string;
}

/**
 * Index of `programmable_logic_global` among this transaction's
 * withdrawals, which the PLB spend redeemer must name. It assumes the
 * transaction has no other withdrawals.
 */
export function plgIndex(c: Covers): number {
  const { core } = c.core;
  const keys = [
    core.programmableLogicGlobalHash,
    core.transferHash,
    c.furrowHash,
    core.issuanceLogicHash,
  ].map((hash) => ({ hash, isScript: true }));
  return withdrawalIndexOf(keys, { hash: core.programmableLogicGlobalHash, isScript: true });
}

/**
 * Spend and burn a cover through the core transfer path: the PLB spend, the
 * dispatcher (TransferAct), the core transfer delegate, Furrow (as transfer
 * and minting logic, one withdrawal), the issuance logic, the burn, and the
 * farmer's signature (the core requires the owner's consent).
 */
function burnCoverParts(c: Covers, b: BurnCover, redeemer: Data): PartEntry[] {
  const { core, refs } = c.core;
  const wdrlIdx = plgIndex(c);
  return [
    spend.plutus({
      utxo: b.cover,
      script: core.programmableLogicBase,
      redeemer: { data: (tx) => baseSpendRedeemer(tx.referenceInput(refs.protocolParams), wdrlIdx) },
    }),
    w0(core.programmableLogicGlobal, transferAct()),
    w0(core.transfer, (tx) => transferRedeemer([{ nodeIdx: tx.referenceInput(b.node) }])),
    w0(c.furrow, redeemer),
    coverMintPart(c, { [b.coverName]: -1n }),
    issuanceLogicPart(c, b.node),
    guard.pubKey({ keyHash: b.farmer }),
    referenceInput({ utxo: refs.protocolParams }),
    referenceInput({ utxo: b.node }),
  ];
}

/**
 * What Pay adds: burn the cover from the farmer's wallet (FollowBatch: the
 * batch's Pay decides). The farmer signs. The cover's ada is spent here and
 * must go to the farmer's tagged upfront output, which the Furrow builder
 * makes.
 */
export function payCoverParts(c: Covers, b: BurnCover): PartEntry[] {
  return burnCoverParts(c, b, coverLogic.followBatch());
}

/**
 * Expire: the farmer burns an unclaimed cover and keeps its ada. `validFrom`
 * must start after the cover's `claimUntil` (a slot start, so add a slot).
 */
export function expireCoverParts(c: Covers, b: BurnCover & { validFrom: number }): PartEntry[] {
  return [
    ...burnCoverParts(c, b, coverLogic.expireCover()),
    validity({ from: b.validFrom }),
  ];
}
