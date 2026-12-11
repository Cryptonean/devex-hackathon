import type { CoreConfig, OneShot } from "@contracts-library/meshjs";
import type { IFetcher, UTxO } from "@meshsdk/core";

import type { Chain } from "../cip113/chain.js";
import { loadCore } from "../cip113/deploy.js";
import type { SettingsDeployment, SettingsRef } from "../settings.js";
import type { FurrowDeployment } from "./contract.js";

// A Furrow deployment as saved to off-chain/deployments/<network>.json: public
// chain data only (UTxO references, hashes, parameters), safe to commit.
// `restoreDeployment` turns it back into what FurrowContract needs. No
// Node-only imports, so a frontend can import a saved record and use it.

export type DeploymentRecord = {
  network: string;
  /** The test stablecoin (a native-script token only the deployer can mint). */
  stable?: { policyId: string; name: string };
  /** The CIP-113 core, as `deployCore` returns it. */
  core?: {
    network: string;
    config: CoreConfig;
    refs: { protocolParams: OneShot; cborHex: OneShot; upgradeConfig: OneShot };
  };
  /** The Settings instance holding `FurrowSettings`, with its verifier committee. */
  settings?: { deployment: SettingsDeployment; ref: SettingsRef; verifiers: string[]; quorum: number };
  /** Furrow's reference script and cover token, from `setupFurrowCovers`. */
  covers?: { furrowRef: OneShot; coverPolicy: string; vestingHash: string };
  /** Summary for the README: script hashes and addresses. */
  summary?: Record<string, string>;
};

async function fetchRef(fetcher: IFetcher, ref: OneShot): Promise<UTxO> {
  const [utxo] = await fetcher.fetchUTxOs(ref.txHash, ref.outputIndex);
  if (!utxo) throw new Error(`UTxO ${ref.txHash}#${ref.outputIndex} not found`);
  return utxo;
}

/** The FurrowDeployment a saved, complete record describes. */
export async function restoreDeployment(
  chain: Pick<Chain, "provider" | "networkId">,
  record: DeploymentRecord,
): Promise<FurrowDeployment> {
  if (!record.core || !record.settings || !record.covers) {
    throw new Error(`The ${record.network} deployment is not complete: run the deploy command`);
  }
  const core = await loadCore(chain as Chain, record.core);
  return {
    settings: record.settings.ref,
    vestingHash: record.covers.vestingHash,
    core,
    furrowRef: await fetchRef(chain.provider, record.covers.furrowRef),
  };
}
