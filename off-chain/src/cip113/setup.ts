import { scriptAddressOf } from "@contracts-library/meshjs";
import { output, type UTxO } from "@meshsdk/core";

import { furrowScriptFor, type FurrowDeployment } from "../furrow/contract.js";
import { type Account, type Chain, registerScriptStake, submit } from "./chain.js";
import { coveringNode, covers, nodesOf, registerCoversParts, registryAddress } from "./covers.js";

// One-time setup of Furrow's cover token on a CIP-113 core, after the core is
// deployed (./deploy.ts) and Settings is launched:
//   1. store Furrow as a reference script, locked for good at the core's
//      always-fail address (Pay is over the 16 KB limit without it);
//   2. register Furrow's stake credential, so its withdraw-0 (the cover logic)
//      is allowed;
//   3. insert the cover token into the CIP-113 registry.
// Returns the reference script UTxO, to put in the FurrowDeployment.

export async function setupFurrowCovers(
  chain: Chain,
  payer: Account,
  deployment: Omit<FurrowDeployment, "furrowRef">,
): Promise<{ furrowRef: UTxO; coverPolicy: string }> {
  const script = furrowScriptFor(deployment);
  const refTx = await submit(chain, payer, [
    output({
      address: scriptAddressOf(deployment.core.core.alwaysFailHash, chain.networkId),
      value: {},
      scriptRef: script,
    }),
  ]);
  const furrowRef = (await chain.provider.fetchUTxOs(refTx)).find((u) => u.output.scriptRef);
  if (!furrowRef) throw new Error("The reference script output was not found");

  const c = covers(deployment.core, script, furrowRef);
  await registerScriptStake(chain, payer, c.furrowHash);
  const nodes = nodesOf(deployment.core, await chain.provider.fetchAddressUTxOs(registryAddress(deployment.core)));
  await submit(chain, payer, registerCoversParts(c, coveringNode(nodes, c.coverPolicy)));
  return { furrowRef, coverPolicy: c.coverPolicy };
}
