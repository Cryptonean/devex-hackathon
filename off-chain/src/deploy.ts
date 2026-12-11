import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { scriptAddressOf, scriptHashOf } from "@contracts-library/meshjs";
import { deserializeAddress, output } from "@meshsdk/core";

import { type Account, type Chain, submit, waitForTx } from "./cip113/chain.js";
import { deployCore, loadCore } from "./cip113/deploy.js";
import { setupFurrowCovers } from "./cip113/setup.js";
import { blake2b256, memberSeed, publicKeyOf } from "./furrow/codes.js";
import { furrowScriptFor, libraryVestingHash } from "./furrow/contract.js";
import type { DeploymentRecord } from "./furrow/deployment.js";
import { launchFurrowSettings } from "./furrow/settings.js";
import { mintTestStable, TEST_STABLE_NAME, testStablePolicy } from "./furrow/stable.js";
import { createWalletFromEnv, loadEnv, resolveNetwork } from "./node.js";
import { type WeatherRecord, weatherScriptFor } from "./weather/contract.js";

// Deploy Furrow on the network in ../.env (CARDANO_NETWORK, or a devnet when
// INDEXER_URL is set), paid by the wallet in .env.local (MNEMONIC):
//
//   1. mint a test stablecoin to the deployer (1,000,000 tUSD, 6 decimals);
//   2. deploy the CIP-113 core (the deployer holds its upgrade key);
//   3. launch Settings: fee 0.05 tUSD per bag to the deployer, the test
//      stablecoin, the verifier committee (3 keys, 2 must sign), a 1-hour
//      notice before any change takes effect;
//   4. store Furrow as a reference script and register the cover token;
//   5. store the weather cover script as a reference script.
//
// Each finished step is saved to deployments/<network>.json, so a rerun after a
// failure continues where it stopped instead of paying again. The verifier's
// secret seed is created once and kept in .env.local (VERIFIER_SEED); member
// i's key is derived from it with `memberSeed(VERIFIER_SEED, i)`.
//
// A record from before the committee (one `verifier` key) is copied to
// deployments/<network>-v1.json, then Settings, Furrow, the cover token and
// weather are deployed fresh on the same CIP-113 core and test stablecoin.
//
// Run: npx tsx src/deploy.ts   (or `just deploy`)

const STABLE_SUPPLY = 1_000_000_000_000n; // 1,000,000 tUSD
const FEE_PER_BAG = 50_000n; // 0.05 tUSD
// Notice before a Settings change (fee, verifier committee, pause) takes effect.
const APPLY_DELAY_MS = 3_600_000;
const COMMITTEE_SIZE = 3;
const QUORUM = 2;

function log(step: string): void {
  process.stdout.write(`• ${step}\n`);
}

/** The verifier's secret seed: created once, kept with the other secrets. */
function verifierSeed(): string {
  const existing = (process.env.VERIFIER_SEED ?? "").trim();
  if (existing) return existing;
  const seed = blake2b256(Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"));
  appendFileSync(".env.local", `\n# Claim verifier's Ed25519 seed. Secret.\nVERIFIER_SEED=${seed}\n`, {
    mode: 0o600,
  });
  process.env.VERIFIER_SEED = seed;
  return seed;
}

async function main(): Promise<void> {
  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`Missing settings: ${loaded.missing.join(", ")}`);
  const env = loaded.env;
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);
  const name = env.provider.kind === "yaci" ? "devnet" : env.network;
  const chain: Chain = { provider, network, networkId: env.networkId, name };
  const address = await wallet.getChangeAddress();
  const keyHash = deserializeAddress(address).pubKeyHash;
  const account: Account = { wallet, address, keyHash };

  const file = `deployments/${name}.json`;
  mkdirSync("deployments", { recursive: true });
  let record: DeploymentRecord & { weather?: WeatherRecord } = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf-8"))
    : { network: name };
  const save = () => writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  log(`Deploying on ${name} from ${address} (record: ${file})`);

  if (record.settings && !Array.isArray(record.settings.verifiers)) {
    const archive = `deployments/${name}-v1.json`;
    if (!existsSync(archive)) copyFileSync(file, archive);
    record = { network: record.network, stable: record.stable, core: record.core };
    save();
    log(`Kept the single-verifier deployment as ${archive}; deploying the committee version`);
  }

  if (!record.stable) {
    const { policyId } = testStablePolicy(keyHash);
    const built = await mintTestStable({
      provider,
      network,
      issuer: wallet,
      issuerKeyHash: keyHash,
      to: address,
      amount: STABLE_SUPPLY,
    });
    await built.sign();
    await built.submit();
    await waitForTx(chain, built.txHash, address);
    record.stable = { policyId, name: TEST_STABLE_NAME };
    save();
    log(`Minted test stablecoin ${policyId}`);
  }

  if (!record.core) {
    log("Deploying the CIP-113 core (about 12 transactions)...");
    record.core = await deployCore(chain, account);
    save();
    log("CIP-113 core deployed");
  }
  const core = await loadCore(chain, record.core);

  if (!record.settings) {
    const seed = verifierSeed();
    const verifiers = await Promise.all(
      Array.from({ length: COMMITTEE_SIZE }, (_, i) => publicKeyOf(memberSeed(seed, i))),
    );
    const launch = await launchFurrowSettings({
      provider,
      wallet,
      network,
      applyDelay: APPLY_DELAY_MS,
      params: {
        paused: false,
        feePerBag: FEE_PER_BAG,
        feeAddress: {
          payment: { kind: "key", hash: keyHash },
          ...(deserializeAddress(address).stakeCredentialHash
            ? { stake: { kind: "key" as const, hash: deserializeAddress(address).stakeCredentialHash } }
            : {}),
        },
        stablePolicy: record.stable.policyId,
        stableName: record.stable.name,
        verifiers,
        quorum: QUORUM,
      },
    });
    await launch.built.sign();
    await launch.built.submit();
    await waitForTx(chain, launch.built.txHash, address);
    record.settings = { deployment: launch.deployment, ref: launch.ref, verifiers, quorum: QUORUM };
    save();
    log(`Settings launched: ${launch.ref.policyId}`);
  }

  const vestingHash = libraryVestingHash();
  if (!record.covers) {
    log("Storing Furrow as a reference script and registering the cover token...");
    const { furrowRef, coverPolicy } = await setupFurrowCovers(chain, account, {
      settings: record.settings.ref,
      vestingHash,
      core,
    });
    record.covers = {
      furrowRef: { txHash: furrowRef.input.txHash, outputIndex: furrowRef.input.outputIndex },
      coverPolicy,
      vestingHash,
    };
    save();
    log(`Cover token registered: ${coverPolicy}`);
  }

  if (!record.weather) {
    log("Storing the weather script as a reference script...");
    const weather = weatherScriptFor(record.settings.ref);
    const scriptHash = scriptHashOf(weather);
    // Locked for good at the core's always-fail address, like Furrow's.
    const txHash = await submit(chain, account, [
      output({ address: scriptAddressOf(core.core.alwaysFailHash, chain.networkId), value: {}, scriptRef: weather }),
    ]);
    const ref = (await provider.fetchUTxOs(txHash)).find((u) => u.output.scriptRef);
    if (!ref) throw new Error("The weather reference script output was not found");
    record.weather = {
      scriptHash,
      address: scriptAddressOf(scriptHash, chain.networkId),
      ref: { txHash: ref.input.txHash, outputIndex: ref.input.outputIndex },
    };
    save();
    log(`Weather script stored: ${scriptHash}`);
  }

  const furrow = furrowScriptFor({ settings: record.settings.ref, vestingHash, core });
  const furrowHash = scriptHashOf(furrow);
  record.summary = {
    "Furrow script hash (batch policy ID)": furrowHash,
    "Furrow script address": scriptAddressOf(furrowHash, chain.networkId),
    "Cover policy ID (CIP-113)": record.covers.coverPolicy,
    "Furrow reference script UTxO": `${record.covers.furrowRef.txHash}#${record.covers.furrowRef.outputIndex}`,
    "Settings policy ID": record.settings.ref.policyId,
    "Settings address": record.settings.ref.address,
    "Vesting script hash (contracts-library)": vestingHash,
    "CIP-113 programmable logic base": core.plbHash,
    "CIP-113 registry policy ID": core.core.registryNodeCs,
    "Test stablecoin policy ID (tUSD)": record.stable.policyId,
    ...Object.fromEntries(
      record.settings.verifiers.map((key, i) => [`Verifier committee member ${i} public key`, key]),
    ),
    "Verifier quorum": `${record.settings.quorum} of ${record.settings.verifiers.length}`,
    "Weather script hash": record.weather.scriptHash,
    "Weather script address": record.weather.address,
    "Weather reference script UTxO": `${record.weather.ref.txHash}#${record.weather.ref.outputIndex}`,
  };
  save();
  log("Done.");
  for (const [label, value] of Object.entries(record.summary)) log(`${label}: ${value}`);
}

main().catch((error: unknown) => {
  process.stderr.write(`Deployment failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.stderr.write("Fix the cause and run it again: finished steps are kept.\n");
  process.exit(1);
});
