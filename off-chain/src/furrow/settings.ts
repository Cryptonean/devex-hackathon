import {
  applyParts,
  launchParts,
  proposalTiming,
  proposeParts,
  type SettingsDatum,
} from "@contracts-library/meshjs";
import {
  type BuiltTx,
  deserializeAddress,
  networkConfig,
  toMeshUtxo,
  TxBuilder,
  type UTxO,
} from "@meshsdk/core";

import {
  chainTime,
  findSettingsUtxo,
  PROPOSE_TTL_MS,
  type SettingsDeployment,
  type SettingsInput,
  type SettingsRef,
  settingsRefFor,
  settingsScriptFor,
} from "../settings.js";
import { decodeFurrowSettingsDatum, type FurrowParams, furrowSettingsData } from "./data.js";

// The Furrow protocol settings (fee, fee address, stablecoin, verifier
// committee keys and quorum, pause) in a contracts-library Settings instance.
// Changes are proposed, then applied after the instance's delay. No Node-only
// imports.

export type FurrowSettingsState = ReturnType<typeof decodeFurrowSettingsDatum> & {
  utxo: UTxO;
};

/** Launch a Settings instance holding `params`, owned by the wallet's key. */
export async function launchFurrowSettings(
  input: SettingsInput & {
    params: FurrowParams;
    /** Minimum ms between proposing a change and applying it: the notice farmers and
     * companies get before a new fee or verifier committee takes effect. */
    applyDelay: number;
  },
): Promise<{ built: BuiltTx; deployment: SettingsDeployment; ref: SettingsRef }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos[0];
  if (seed === undefined) throw new Error("No UTxOs found in wallet");
  const { pubKeyHash } = deserializeAddress(changeAddress);
  if (!pubKeyHash) throw new Error("The wallet's change address has no payment key");

  const datum = furrowSettingsData(input.params); // validates before anything is built
  if (!Number.isSafeInteger(input.applyDelay) || input.applyDelay < 0) {
    throw new Error("applyDelay must be a non-negative whole number of milliseconds");
  }
  const deployment: SettingsDeployment = {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    authKeyHash: pubKeyHash,
    applyDelay: input.applyDelay,
  };
  const networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
  const parts = launchParts({
    script: settingsScriptFor(deployment),
    seedUtxo: toMeshUtxo(seed),
    datum: { current: datum, next: null, nextApply: null },
    applyAuth: { kind: "key", hash: pubKeyHash },
    networkId,
    // Room for the current params and a pending change, both in the datum.
    minUtxoLovelace: 3_000_000n,
  });
  const built = await builder.build(parts, { payer: input.wallet });
  return { built, deployment, ref: settingsRefFor(deployment, networkId) };
}

/** The Settings UTxO, its current params and any pending change. */
export async function readFurrowSettings(
  input: Pick<SettingsInput, "provider">,
  ref: SettingsRef,
): Promise<FurrowSettingsState> {
  const utxo = await findSettingsUtxo(input.provider, ref);
  if (utxo?.output.plutusData === undefined) {
    throw new Error(`Settings UTxO not found at ${ref.address}. Launch it first.`);
  }
  return { utxo, ...decodeFurrowSettingsDatum(utxo.output.plutusData!) };
}

function settingsDatum(state: FurrowSettingsState): SettingsDatum {
  return {
    current: furrowSettingsData(state.current),
    next: state.pending ? furrowSettingsData(state.pending.params) : null,
    nextApply: state.pending ? state.pending.applyAfter : null,
  };
}

/** Propose new params. Returns the transaction and when it can be applied. */
export async function proposeFurrowParams(
  input: SettingsInput & { deployment: SettingsDeployment; params: FurrowParams; now?: number },
): Promise<{ built: BuiltTx; applyAfter: number }> {
  const networkId = networkConfig(input.network).networkId;
  const state = await readFurrowSettings(input, settingsRefFor(input.deployment, networkId));
  const timing = {
    validFrom: input.now ?? (await chainTime(input.provider)),
    applyDelay: input.deployment.applyDelay,
    ttlMs: PROPOSE_TTL_MS,
  };
  const parts = proposeParts({
    ...timing,
    script: settingsScriptFor(input.deployment),
    settingsUtxo: state.utxo,
    datum: settingsDatum(state),
    newValue: furrowSettingsData(input.params),
    proposeAuth: { kind: "key", hash: input.deployment.authKeyHash },
  });
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const built = await builder.build(parts, { payer: input.wallet });
  return { built, applyAfter: proposalTiming(timing).nextApply };
}

/** Apply the pending proposal once its delay has passed. */
export async function applyFurrowParams(
  input: SettingsInput & { deployment: SettingsDeployment; now?: number },
): Promise<BuiltTx> {
  const networkId = networkConfig(input.network).networkId;
  const state = await readFurrowSettings(input, settingsRefFor(input.deployment, networkId));
  const parts = applyParts({
    script: settingsScriptFor(input.deployment),
    settingsUtxo: state.utxo,
    datum: settingsDatum(state),
    validFrom: input.now ?? (await chainTime(input.provider)),
    applyAuth: { kind: "key", hash: input.deployment.authKeyHash },
  });
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  return builder.build(parts, { payer: input.wallet });
}
