import { BlockfrostProvider, type TxWallet } from "@meshsdk/core";
import {
  type DeploymentRecord,
  FurrowContract,
  type FurrowDeployment,
  restoreDeployment,
  WeatherContract,
  type WeatherDeployment,
  weatherDeploymentFrom,
  type WeatherRecord,
} from "devex-hackathon-off-chain";
import preprod from "devex-hackathon-off-chain/deployments/preprod.json";

// Where the app reads the chain and reaches the verifier, and the one shared
// provider every wallet and contract uses (Mesh clears a wallet's UTxO cache
// on submit only when they share the provider object).

export const record = preprod as DeploymentRecord;
export const DEPLOYED_POLICY_ID = record.summary?.["Furrow script hash (batch policy ID)"] ?? "";

export function chainUrl(): string {
  return import.meta.env.VITE_CHAIN_URL || `${globalThis.location?.origin ?? ""}/api/chain`;
}

export function verifierUrl(): string {
  return (import.meta.env.VITE_VERIFIER_URL || "http://localhost:8787").replace(/\/+$/, "");
}

let provider: BlockfrostProvider | undefined;
export function getProvider(): BlockfrostProvider {
  provider ??= new BlockfrostProvider(chainUrl());
  return provider;
}

let deployment: Promise<FurrowDeployment> | undefined;
export async function getContract(wallet: TxWallet): Promise<FurrowContract> {
  deployment ??= restoreDeployment({ provider: getProvider(), networkId: 0 }, record).catch((e: unknown) => {
    deployment = undefined; // let a retry read the chain again
    throw e;
  });
  return new FurrowContract({ provider: getProvider(), network: "preprod", wallet, deployment: await deployment });
}

/** A message when this build's Furrow script is not the deployed one. */
export function checkDeployment(contract: Pick<FurrowContract, "policyId">): string | null {
  if (contract.policyId === DEPLOYED_POLICY_ID) return null;
  return (
    `This app's contract (${contract.policyId}) is not the one deployed on preprod ` +
    `(${DEPLOYED_POLICY_ID}). Rebuild on-chain and off-chain, then reload.`
  );
}

/** The weather cover record, when this deployment has one. */
export const weatherRecord = (record as DeploymentRecord & { weather?: WeatherRecord }).weather;

let weatherDeployment: Promise<WeatherDeployment> | undefined;
export async function getWeather(wallet: TxWallet): Promise<WeatherContract> {
  if (!weatherRecord || !record.settings) throw new Error("Weather cover is not deployed on this network");
  const settings = record.settings.ref;
  weatherDeployment ??= weatherDeploymentFrom(getProvider(), settings, weatherRecord).catch((e: unknown) => {
    weatherDeployment = undefined;
    throw e;
  });
  const weather = new WeatherContract({ provider: getProvider(), network: "preprod", wallet, deployment: await weatherDeployment });
  if (weather.scriptHash !== weatherRecord.scriptHash) {
    throw new Error("This app's weather script is not the one deployed on preprod: rebuild on-chain and off-chain");
  }
  return weather;
}
