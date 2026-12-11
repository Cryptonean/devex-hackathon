import { existsSync } from "node:fs";

import { slotStart } from "@contracts-library/meshjs";
import { type BuiltTx, deserializeAddress, MeshWallet, TxBuilder, type UTxO, YaciProvider } from "@meshsdk/core";
import { config as loadDotenv } from "dotenv";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "../blueprint.js";
import { blake2b256, memberSeed, publicKeyOf, signWith } from "../furrow/codes.js";
import { launchFurrowSettings } from "../furrow/settings.js";
import { mintTestStable, TEST_STABLE_NAME, testStablePolicy } from "../furrow/stable.js";
import { resolveNetwork } from "../node.js";
import { chainTime } from "../settings.js";
import { waitForTx, waitUntil } from "../wait.js";
import { WeatherContract } from "./contract.js";
import type { Reading } from "./data.js";

// Weather cover on a local Yaci devnet: a company issues two policies, a keeper
// pays the dry one to the farmer against readings from two committee members,
// and the company takes back the wet one. Runs only when a devnet is up (INDEXER_URL) and the
// blueprint is built; otherwise it skips.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

async function submit(built: BuiltTx, provider: YaciProvider): Promise<string> {
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  return built.txHash;
}

async function newWallet(provider: YaciProvider, ada: string[]) {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  // The devnet faucet sometimes fails under load (yaci-devkit issue 221): retry.
  for (const amount of ada) {
    for (let attempt = 1; ; attempt++) {
      try {
        await provider.addressTopup(address, amount);
        break;
      } catch (error) {
        if (attempt === 5) throw error;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }
  for (let i = 0; (await provider.fetchAddressUTxOs(address)).length < ada.length; i++) {
    if (i > 60) throw new Error("faucet top-up did not arrive");
    await new Promise((r) => setTimeout(r, 1000));
  }
  const { pubKeyHash: keyHash, stakeCredentialHash: stakeHash } = deserializeAddress(address);
  return { wallet, address, keyHash, stakeHash, words };
}

const amountOf = (utxos: UTxO[], unit: string): bigint =>
  utxos.reduce(
    (sum, u) => sum + BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? 0),
    0n,
  );

(canRun ? describe : describe.skip)("Weather cover on a Yaci devnet", () => {
  it("issues, pays a dry policy and refunds a wet one", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const admin = await newWallet(provider, ["10", "1000"]);
    const company = await newWallet(provider, ["10", "1000"]);
    const keeper = await newWallet(provider, ["10", "100"]);
    const farmer = await newWallet(provider, ["10"]);
    const network = await resolveNetwork(
      { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: admin.words },
      provider,
    );
    const builder = new TxBuilder({ network, provider });
    const now = async () => slotStart(builder, await chainTime(provider));

    const stable = testStablePolicy(admin.keyHash);
    const unit = stable.policyId + TEST_STABLE_NAME;
    await submit(
      await mintTestStable({
        provider,
        network,
        issuer: admin.wallet,
        issuerKeyHash: admin.keyHash,
        to: company.address,
        amount: 10_000n,
      }),
      provider,
    );
    const verifierSeed = blake2b256("bb".repeat(16));
    const memberSeeds = [0, 1, 2].map((i) => memberSeed(verifierSeed, i));
    const launch = await launchFurrowSettings({
      provider,
      wallet: admin.wallet,
      network,
      applyDelay: 0,
      params: {
        paused: false,
        feePerBag: 0n,
        feeAddress: { payment: { kind: "key", hash: admin.keyHash } },
        stablePolicy: stable.policyId,
        stableName: TEST_STABLE_NAME,
        verifiers: await Promise.all(memberSeeds.map(publicKeyOf)),
        quorum: 2,
      },
    });
    await submit(launch.built, provider);
    const deployment = { settings: launch.ref };
    const asCompany = new WeatherContract({ provider, network, wallet: company.wallet, deployment });
    const asKeeper = new WeatherContract({ provider, network, wallet: keeper.wallet, deployment });

    // Two policies for the farmer, a 20 s window, 30.0 mm threshold.
    const windowStart = await now();
    const windowEnd = windowStart + 20_000;
    const terms = { farmer: farmer.keyHash, windowStart, windowEnd, threshold: 300 };
    await submit(
      await asCompany.issue([
        { ...terms, area: "s8p61", payout: 1_000n },
        { ...terms, area: "s8p62", payout: 2_000n },
      ]),
      provider,
    );
    const policies = await asCompany.findPolicies({ company: company.keyHash });
    expect(policies).toHaveLength(2);
    expect(policies.every((p) => p.funded)).toBe(true);
    const dryPolicy = policies.find((p) => p.datum.area === "s8p61")!;
    const wetPolicy = policies.find((p) => p.datum.area === "s8p62")!;

    // Each member signs its own rainfall figure.
    const sign = (area: string, figures: Record<number, number>): Promise<Reading[]> =>
      Promise.all(
        Object.entries(figures).map(async ([m, rainfall]) => ({
          member: Number(m),
          rainfall,
          signature: await signWith(
            memberSeeds[Number(m)],
            asKeeper.readingMessage({ area, windowStart, windowEnd }, rainfall),
          ),
        })),
      );
    const dry = await sign("s8p61", { 0: 120, 1: 95 });
    const wet = await sign("s8p62", { 0: 450, 2: 480 });
    const split = await sign("s8p61", { 0: 120, 1: 450 });

    // Not before the window ends.
    await expect(asKeeper.payout([dryPolicy.utxo], dry)).rejects.toThrow(/Payouts open after/);
    await waitUntil(provider, windowEnd + 2_000);

    // The keeper pays the dry policy to the farmer; it pays only the fee.
    await expect(asKeeper.payout([wetPolicy.utxo], wet)).rejects.toThrow(/threshold/);
    await expect(asKeeper.payout([dryPolicy.utxo], split)).rejects.toThrow(/threshold/);
    await expect(asKeeper.payout([dryPolicy.utxo], dry.slice(0, 1))).rejects.toThrow(/verifier committee/);
    await expect(asKeeper.payout([dryPolicy.utxo], wet)).rejects.toThrow(/verifier committee/);
    await submit(
      await asKeeper.payout([dryPolicy.utxo], dry, { [farmer.keyHash]: farmer.address }),
      provider,
    );
    expect(amountOf(await provider.fetchAddressUTxOs(farmer.address), unit)).toBe(1_000n);

    // The company takes back the wet policy; a dry reading or no reading is refused.
    await expect(asCompany.refund([wetPolicy.utxo])).rejects.toThrow(/only after/);
    await expect(asKeeper.refund([wetPolicy.utxo], wet)).rejects.toThrow(/Only the company/);
    const before = amountOf(await provider.fetchAddressUTxOs(company.address), unit);
    await submit(await asCompany.refund([wetPolicy.utxo], wet), provider);
    expect(amountOf(await provider.fetchAddressUTxOs(company.address), unit)).toBe(before + 2_000n);
    expect(await asCompany.findPolicies({ company: company.keyHash })).toHaveLength(0);
  }, 600_000);
});
