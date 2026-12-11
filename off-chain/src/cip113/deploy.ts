/**
 * Deploy the CIP-113 core (registry, protocol params, programmable logic
 * base, delegates, issuance) on a network, and load a saved deployment.
 *
 * Third-party code, adapted from input-output-hk/contracts-library v0.2.0,
 * offchain/meshjs/e2e/src/cip113/deploy.ts (Apache-2.0): the same five
 * genesis transactions in the same order, rewritten with Mesh transaction
 * parts and this project's chain helpers, plus a first transaction that makes
 * the four one-shot UTxOs, so a wallet with a single UTxO works too.
 */

import {
  type CoreConfig,
  type CoreDeployment,
  type CoreScripts,
  type OneShot,
  registryNodeToData,
  scriptAddressOf,
  scriptHashOf,
} from "@contracts-library/meshjs";
import {
  guard,
  mConStr0,
  mint,
  output,
  referenceInput,
  spend,
  stringToHex,
  type UTxO,
  withdrawal,
} from "@meshsdk/core";

import { type Account, type Chain, registerScriptStake, submit } from "./chain.js";
import { issuanceMintCompiledCode } from "./blueprint.js";
import {
  issuanceCborHexToData,
  multisigSignature,
  multisigToData,
  protocolParamsToData,
} from "./data.js";
import { applyCoreScripts } from "./scripts.js";
import { issuanceTemplate } from "./template.js";

const MIN_ADA = 2_000_000n;
/** The template datum is ~2.6 KB, so its output needs more than MIN_ADA. */
const TEMPLATE_LOCK_ADA = 15_000_000n;
const SEED_ADA = 5_000_000n;
export const SENTINEL_NEXT = "ff".repeat(30);
const EMPTY_VKEY = { kind: "key" as const, hash: "" };

const hex = (s: string) => stringToHex(s);
const ISSUANCE_CBOR_HEX_NAME = hex("IssuanceCborHex");
const PROTOCOL_PARAMS_NAME = hex("ProtocolParams");
const UPGRADE_MULTISIG_NAME = hex("UpgradeMultisig");

/** What is saved after a deployment: enough to rebuild every script. */
export interface SavedCore {
  network: string;
  config: CoreConfig;
  refs: { protocolParams: OneShot; cborHex: OneShot; upgradeConfig: OneShot };
}

export interface Core extends CoreDeployment {
  /** Hash of the programmable logic base: the payment part of CIP-113 wallets. */
  plbHash: string;
}

const keyOf = (r: OneShot) => `${r.txHash}#${r.outputIndex}`;
const refOf = (u: UTxO): OneShot => ({ txHash: u.input.txHash, outputIndex: u.input.outputIndex });

/** The applied core scripts for a saved deployment, with no chain access. */
export function coreScripts(config: CoreConfig): CoreScripts & { plbHash: string } {
  const core = applyCoreScripts(config);
  return { ...core, plbHash: scriptHashOf(core.programmableLogicBase) };
}

/** Reload a saved deployment: rebuild scripts, fetch its reference UTxOs. */
export async function loadCore(chain: Chain, saved: SavedCore): Promise<Core> {
  const core = coreScripts(saved.config);
  const fetchRef = async (r: OneShot) => {
    const [u] = await chain.provider.fetchUTxOs(r.txHash, r.outputIndex);
    if (!u) throw new Error(`core UTxO ${keyOf(r)} not found`);
    return u;
  };
  const [protocolParams, cborHex] = await Promise.all([
    fetchRef(saved.refs.protocolParams),
    fetchRef(saved.refs.cborHex),
  ]);
  const nodes = await chain.provider.fetchAddressUTxOs(
    scriptAddressOf(core.registryNodeCs, chain.networkId),
  );
  const originNode = nodes.find((u) =>
    u.output.amount.some((a) => a.unit === core.registryNodeCs),
  );
  if (!originNode) throw new Error("registry origin node not found");
  return {
    config: saved.config,
    core,
    refs: { protocolParams, cborHex, originNode },
    issuanceMintCode: issuanceMintCompiledCode,
    plbHash: core.plbHash,
  };
}

/**
 * Deploy the whole core with `payer` paying, as its own upgrade authority
 * (a single-signature upgrade tree). Returns what to save.
 */
export async function deployCore(chain: Chain, payer: Account): Promise<SavedCore> {
  // 0. Four fresh one-shot UTxOs, so later coin selection cannot eat them.
  const seedTx = await submit(
    chain,
    payer,
    [0, 1, 2, 3].map(() => output({ address: payer.address, value: { lovelace: SEED_ADA } })),
  );
  const seeds = (await chain.provider.fetchUTxOs(seedTx)).filter(
    (u) =>
      u.output.address === payer.address &&
      u.output.amount.length === 1 &&
      u.output.amount[0].quantity === SEED_ADA.toString(),
  );
  if (seeds.length < 4) throw new Error("deployCore: seed transaction made too few outputs");
  const [paramsRef, registryRef, cborRef, configRef] = seeds;
  const keep = seeds.map(refOf);

  const config: CoreConfig = {
    networkId: chain.networkId,
    maxInlineDatumBytes: 1024,
    alwaysFailNonce: "ab".repeat(32),
    protocolParamsRef: refOf(paramsRef),
    registryRef: refOf(registryRef),
    cborHexRef: refOf(cborRef),
    upgradeConfigRef: refOf(configRef),
  };
  const core = applyCoreScripts(config);
  const at = (hash: string) => scriptAddressOf(hash, chain.networkId);

  // 1. Every withdraw-0 credential of the core.
  for (const script of [
    core.programmableLogicGlobal,
    core.transfer,
    core.thirdParty,
    core.unfracking,
    core.issuanceLogic,
    core.upgradeMultisig,
  ]) {
    await registerScriptStake(chain, payer, scriptHashOf(script), keep);
  }

  // 2. Registry origin node.
  await submit(
    chain,
    payer,
    [
      spend.pubKey({ utxo: registryRef }),
      mint.plutus({
        script: core.registry,
        redeemer: { data: mConStr0([]) },
        assets: { "": 1n },
      }),
      output({
        address: at(core.registryNodeCs),
        value: { lovelace: MIN_ADA, [core.registryNodeCs]: 1n },
        datum: {
          type: "inline",
          data: registryNodeToData({
            key: "",
            next: SENTINEL_NEXT,
            mintingLogic: EMPTY_VKEY,
            transferLogic: EMPTY_VKEY,
            thirdPartyLogic: EMPTY_VKEY,
            unfrackingLogic: EMPTY_VKEY,
            globalStateCs: "",
          }),
        },
      }),
    ],
    { keep },
  );

  // 3. The IssuanceCborHex template, locked for good at the always-fail
  //    address. It does not depend on the minting logic, so a placeholder
  //    hash gives the template every token of this deployment uses.
  const template = issuanceTemplate(issuanceMintCompiledCode, "00".repeat(28), core.paramsPolicy);
  const cborTx = await submit(
    chain,
    payer,
    [
      spend.pubKey({ utxo: cborRef }),
      mint.plutus({
        script: core.issuanceCborHexMint,
        redeemer: { data: mConStr0([]) },
        assets: { [ISSUANCE_CBOR_HEX_NAME]: 1n },
      }),
      output({
        address: at(core.alwaysFailHash),
        value: { lovelace: TEMPLATE_LOCK_ADA, [core.cborHexCs + ISSUANCE_CBOR_HEX_NAME]: 1n },
        datum: { type: "inline", data: issuanceCborHexToData(template.prefix, template.postfix) },
      }),
    ],
    { keep },
  );

  // 4. Upgrade authority config: one-shot NFT and a single-key approval tree.
  const configTx = await submit(
    chain,
    payer,
    [
      spend.pubKey({ utxo: configRef }),
      mint.plutus({
        script: core.upgradeMultisig,
        redeemer: { data: mConStr0([]) },
        assets: { [UPGRADE_MULTISIG_NAME]: 1n },
      }),
      output({
        address: at(core.upgradeMultisigHash),
        value: { lovelace: MIN_ADA, [core.upgradeMultisigHash + UPGRADE_MULTISIG_NAME]: 1n },
        datum: { type: "inline", data: multisigToData(multisigSignature(payer.keyHash)) },
      }),
    ],
    { keep },
  );
  const upgradeConfig = await outputHolding(chain, configTx, core.upgradeMultisigHash + UPGRADE_MULTISIG_NAME);

  // 5. Protocol params, approved by the upgrade authority's withdraw-0.
  const paramsTx = await submit(
    chain,
    payer,
    [
      spend.pubKey({ utxo: paramsRef }),
      referenceInput({ utxo: upgradeConfig }),
      mint.plutus({
        script: core.protocolParams,
        redeemer: { data: mConStr0([]) },
        assets: { [PROTOCOL_PARAMS_NAME]: 1n },
      }),
      withdrawal.plutus({
        script: core.upgradeMultisig,
        redeemer: { data: mConStr0([]) },
        amount: 0n,
      }),
      guard.pubKey({ keyHash: payer.keyHash }),
      output({
        address: at(core.paramsPolicy),
        value: { lovelace: MIN_ADA, [core.paramsPolicy + PROTOCOL_PARAMS_NAME]: 1n },
        datum: {
          type: "inline",
          data: protocolParamsToData({
            programmableLogicGlobalCred: { kind: "script", hash: core.programmableLogicGlobalHash },
            issuanceLogicCred: { kind: "script", hash: core.issuanceLogicHash },
            transferCred: { kind: "script", hash: core.transferHash },
            thirdPartyCred: { kind: "script", hash: core.thirdPartyHash },
            upgradeCred: { kind: "script", hash: core.upgradeMultisigHash },
            pendingUpgradeCred: null,
          }),
        },
      }),
    ],
    { keep },
  );

  return {
    network: chain.name,
    config,
    refs: {
      protocolParams: refOf(await outputHolding(chain, paramsTx, core.paramsPolicy + PROTOCOL_PARAMS_NAME)),
      cborHex: refOf(await outputHolding(chain, cborTx, core.cborHexCs + ISSUANCE_CBOR_HEX_NAME)),
      upgradeConfig: refOf(upgradeConfig),
    },
  };
}

/** The output of `txHash` holding `unit`. */
export async function outputHolding(chain: Chain, txHash: string, unit: string): Promise<UTxO> {
  const found = (await chain.provider.fetchUTxOs(txHash)).find((u) =>
    u.output.amount.some((a) => a.unit === unit),
  );
  if (!found) throw new Error(`no output holding ${unit} in ${txHash}`);
  return found;
}
