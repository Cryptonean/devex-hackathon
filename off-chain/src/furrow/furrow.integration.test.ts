import { existsSync } from "node:fs";

import {
  baseSpendRedeemer,
  claimParts,
  slotStart,
  transferAct,
  transferRedeemer,
  vestingScriptAddress,
  withdrawalIndexOf,
} from "@contracts-library/meshjs";
import {
  type BuiltTx,
  deserializeAddress,
  deserializeDatum,
  guard,
  MeshWallet,
  output,
  referenceInput,
  spend,
  TxBuilder,
  type UTxO,
  withdrawal,
  YaciProvider,
} from "@meshsdk/core";
import { config as loadDotenv } from "dotenv";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "../blueprint.js";
import { chainTime } from "../settings.js";
import { resolveNetwork, waitForTx, waitUntil } from "../node.js";
import {
  bagKey,
  blake2b256,
  buildCodeTree,
  coverName,
  memberSeed,
  newBagCode,
  publicKeyOf,
  signWith,
  verdictMessage,
  type Vote,
} from "./codes.js";
import { type Chain } from "../cip113/chain.js";
import { cip113Wallet, coverLogic, nodeFor, nodesOf, registryAddress } from "../cip113/covers.js";
import { deployCore, loadCore } from "../cip113/deploy.js";
import { setupFurrowCovers } from "../cip113/setup.js";
import { FurrowContract, libraryVestingHash } from "./contract.js";
import { coverDatumData, decodeCoverDatum } from "./data.js";
import { launchFurrowSettings } from "./settings.js";
import { mintTestStable, TEST_STABLE_NAME, testStablePolicy } from "./stable.js";

// The whole Furrow lifecycle on a local Yaci devnet: the CIP-113 core and the
// cover token, settings, a batch with a deposit and fee, activation (the cover
// lands in the farmer's CIP-113 wallet; a reused or wrong code is refused), a
// claim paid half now and half through library vesting, the farmer collecting
// from vesting, an unclaimed cover expiring and the batch closing. Runs only when a devnet is up
// (INDEXER_URL) and the blueprint is built; otherwise it skips.

for (const path of ["../.env", ".env.local", ".env"]) {
  if (existsSync(path)) loadDotenv({ path, override: false });
}
const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();

async function submit(
  built: BuiltTx,
  provider: YaciProvider,
  coSigner?: MeshWallet,
): Promise<string> {
  await built.sign();
  if (coSigner) await built.sign({ signers: coSigner });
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

(canRun ? describe : describe.skip)("Furrow on a Yaci devnet", () => {
  it("runs a batch from registration to close", async () => {
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const admin = await newWallet(provider, ["10", "1000", "1000"]);
    const company = await newWallet(provider, ["10", "1000"]);
    const farmer = await newWallet(provider, ["10", "20"]);
    const network = await resolveNetwork(
      { network: "preview", networkId: 0, provider: { kind: "yaci", url: indexerUrl, adminUrl }, mnemonic: admin.words },
      provider,
    );
    const builder = new TxBuilder({ network, provider });
    const now = async () => slotStart(builder, await chainTime(provider));

    // Test stablecoin for the company.
    const stable = testStablePolicy(admin.keyHash);
    const unit = stable.policyId + TEST_STABLE_NAME;
    await submit(
      await mintTestStable({
        provider,
        network,
        issuer: admin.wallet,
        issuerKeyHash: admin.keyHash,
        to: company.address,
        amount: 100_000n,
      }),
      provider,
    );

    // Settings: fee 5 per bag to the admin, a verifier committee of 3, 2 must sign.
    const verifierSeed = blake2b256("aa".repeat(16));
    const memberSeeds = [0, 1, 2].map((i) => memberSeed(verifierSeed, i));
    const launch = await launchFurrowSettings({
      provider,
      wallet: admin.wallet,
      network,
      applyDelay: 0,
      params: {
        paused: false,
        feePerBag: 5n,
        feeAddress: {
          payment: { kind: "key", hash: admin.keyHash },
          stake: { kind: "key", hash: admin.stakeHash },
        },
        stablePolicy: stable.policyId,
        stableName: TEST_STABLE_NAME,
        verifiers: await Promise.all(memberSeeds.map(publicKeyOf)),
        quorum: 2,
      },
    });
    await submit(launch.built, provider);
    // The CIP-113 core, and Furrow's cover token registered with it.
    const chain: Chain = { provider, network, networkId: 0, name: "devnet" };
    const adminAccount = { wallet: admin.wallet, address: admin.address, keyHash: admin.keyHash };
    const core = await loadCore(chain, await deployCore(chain, adminAccount));
    const base = { settings: launch.ref, vestingHash: libraryVestingHash(), core };
    const { furrowRef } = await setupFurrowCovers(chain, adminAccount, base);
    const deployment = { ...base, furrowRef };
    const asCompany = new FurrowContract({ provider, network, wallet: company.wallet, deployment });
    const asFarmer = new FurrowContract({ provider, network, wallet: farmer.wallet, deployment });

    // Batch A: 3 bags (not a power of two), 2_000 per bag, 1_200 of it
    // upfront, 30 s vesting. Batch B: 1 bag, everything vested.
    const codes = Array.from({ length: 3 }, newBagCode);
    const tree = buildCodeTree(await Promise.all(codes.map(bagKey)));
    const t0 = await now();
    const sellBy = t0 + 240_000;
    const claimUntilMs = 150_000;
    const terms = {
      payoutPerBag: 2_000n,
      upfrontPerBag: 1_200n,
      vestMs: 30_000,
      sellBy,
      claimFromMs: 0,
      claimUntilMs,
    };
    const reg = await asCompany.registerBatch(tree, terms);
    await submit(reg.built, provider);
    const { batchName } = reg;
    const codeB = newBagCode();
    const treeB = buildCodeTree([await bagKey(codeB)]);
    const regB = await asCompany.registerBatch(treeB, { ...terms, upfrontPerBag: 0n });
    await submit(regB.built, provider);
    const batchB = regB.batchName;
    expect(amountOf([(await asCompany.findBatch(batchName)).utxo], unit)).toBe(6_000n);
    expect(amountOf([(await asCompany.findBatch(batchB)).utxo], unit)).toBe(2_000n);
    expect(amountOf(await provider.fetchAddressUTxOs(admin.address), unit)).toBe(20n);

    // Activate bags 0 and 1 of A and the bag of B for the farmer. The
    // company's wallet submits.
    const activate = (index: number, code = codes[index]) =>
      asCompany.activate({ batchName, index, code, proof: tree.proof(index), farmer: farmer.keyHash });
    await submit(await activate(0), provider);
    await submit(await activate(1), provider);
    await submit(
      await asCompany.activate({
        batchName: batchB,
        index: 0,
        code: codeB,
        proof: treeB.proof(0),
        farmer: farmer.keyHash,
      }),
      provider,
    );
    await expect(activate(0)).rejects.toThrow(/already used/);
    await expect(activate(2, codes[1])).rejects.toThrow(/does not belong to bag 2/);
    expect((await asCompany.findBatch(batchName)).datum.used).toBe("03");
    // The covers sit in the farmer's own CIP-113 wallet.
    const coverHolder = (await asCompany.findCover(batchName, 0, farmer.keyHash)).utxo.output.address;
    expect(coverHolder).toBe(cip113Wallet(core, farmer.keyHash));

    // Even the farmer cannot move a cover: a transfer through the CIP-113
    // core runs Furrow as the transfer logic, which refuses.
    const c = asCompany.covers;
    const s = core.core;
    const coverUtxo = (await asCompany.findCover(batchName, 0, farmer.keyHash)).utxo;
    const node = nodeFor(
      nodesOf(core, await provider.fetchAddressUTxOs(registryAddress(core))),
      c.coverPolicy,
    ).utxo;
    const plgIdx = withdrawalIndexOf(
      [s.programmableLogicGlobalHash, s.transferHash, c.furrowHash].map((hash) => ({
        hash,
        isScript: true,
      })),
      { hash: s.programmableLogicGlobalHash, isScript: true },
    );
    const moved = builder
      .build(
        [
          spend.plutus({
            utxo: coverUtxo,
            script: s.programmableLogicBase,
            redeemer: {
              data: (tx) => baseSpendRedeemer(tx.referenceInput(core.refs.protocolParams), plgIdx),
            },
          }),
          withdrawal.plutus({ script: s.programmableLogicGlobal, redeemer: { data: transferAct() }, amount: 0n }),
          withdrawal.plutus({
            script: s.transfer,
            redeemer: { data: (tx) => transferRedeemer([{ nodeIdx: tx.referenceInput(node) }]) },
            amount: 0n,
          }),
          withdrawal.plutus({ script: c.furrow, redeemer: { data: coverLogic.followBatch() }, amount: 0n }),
          output({
            address: cip113Wallet(core, company.keyHash),
            value: Object.fromEntries(coverUtxo.output.amount.map((a) => [a.unit, BigInt(a.quantity)])),
            datum: { type: "inline", data: coverDatumData(decodeCoverDatum(coverUtxo.output.plutusData!)) },
          }),
          guard.pubKey({ keyHash: farmer.keyHash }),
          referenceInput({ utxo: core.refs.protocolParams }),
          referenceInput({ utxo: node }),
        ],
        { payer: farmer.wallet },
      )
      .then(
        () => "built",
        (error: unknown) => String(error),
      );
    const reason = await moved;
    console.log("transfer attempt:", reason.slice(0, 400));
    expect(reason).not.toBe("built");
    // Bag 1's claim window is open, so its cover cannot be expired yet.
    await expect(asFarmer.expireCover(batchName, 1)).rejects.toThrow(/only after/);

    // Claim on bag 0: members 2 and 0 of the committee sign (any order), the
    // company's wallet submits.
    const cover0 = await asCompany.findCover(batchName, 0, farmer.keyHash);
    await waitUntil(provider, cover0.datum.activatedAt);
    const evidence = blake2b256("deadbeef");
    const validUntil = (await now()) + 600_000;
    const votesFor = (batch: string, members: number[]): Promise<Vote[]> =>
      Promise.all(
        members.map(async (member) => ({
          member,
          signature: await signWith(
            memberSeeds[member],
            verdictMessage(asCompany.policyId, coverName(batch, 0), evidence, validUntil),
          ),
        })),
      );
    await expect(
      asCompany.pay({
        batchName,
        index: 0,
        evidence,
        validUntil,
        votes: await votesFor(batchName, [1]),
        farmerAddress: farmer.address,
      }),
    ).rejects.toThrow(/verifier committee/);
    await submit(
      await asCompany.pay({
        batchName,
        index: 0,
        evidence,
        validUntil,
        votes: await votesFor(batchName, [2, 0]),
        farmerAddress: farmer.address,
      }),
      provider,
      farmer.wallet,
    );
    expect(amountOf(await provider.fetchAddressUTxOs(farmer.address), unit)).toBe(1_200n);
    expect(amountOf([(await asCompany.findBatch(batchName)).utxo], unit)).toBe(4_000n);
    await expect(asCompany.findCover(batchName, 0, farmer.keyHash)).rejects.toThrow(/no active cover/);

    // Batch B's only claim empties its deposit and vests the whole payout.
    const coverB = await asCompany.findCover(batchB, 0, farmer.keyHash);
    await waitUntil(provider, coverB.datum.activatedAt);
    const votesB = await votesFor(batchB, [0, 1]);
    await submit(
      await asCompany.pay({
        batchName: batchB,
        index: 0,
        evidence,
        validUntil,
        votes: votesB,
        farmerAddress: farmer.address,
      }),
      provider,
      farmer.wallet,
    );
    expect(amountOf([(await asCompany.findBatch(batchB)).utxo], unit)).toBe(0n);
    expect(
      (await provider.fetchAddressUTxOs(vestingScriptAddress(0))).some(
        (u) => amountOf([u], unit) === 2_000n,
      ),
    ).toBe(true);
    // Votes for another bag are refused before anything is built.
    await expect(
      asCompany.pay({
        batchName,
        index: 1,
        evidence,
        validUntil,
        votes: votesB,
        farmerAddress: farmer.address,
      }),
    ).rejects.toThrow(/verifier committee/);

    // The farmer collects the vested 800 once vesting ends.
    const vestingUtxo = (await provider.fetchAddressUTxOs(vestingScriptAddress(0))).find(
      (u) => amountOf([u], unit) === 800n,
    )!;
    const f = deserializeDatum<{ fields: { int?: bigint }[] }>(vestingUtxo.output.plutusData!).fields;
    const [startTime, endTime, recoveryTime] = [3, 4, 5].map((i) => Number(f[i].int));
    await waitUntil(provider, endTime + 1_000);
    const claim = await builder.build(
      claimParts({
        vestingUtxo,
        datum: {
          beneficiary: { kind: "key", hash: farmer.keyHash },
          locker: { kind: "key", hash: company.keyHash },
          vesting: [{ policyId: stable.policyId, assetName: TEST_STABLE_NAME, total: 800n }],
          startTime,
          endTime,
          recoveryTime,
        },
        validFrom: await now(),
      }),
      { payer: farmer.wallet },
    );
    await submit(claim, provider);
    expect(amountOf(await provider.fetchAddressUTxOs(farmer.address), unit)).toBe(2_000n);

    // Bag 1 was never claimed: after its window the farmer expires the cover.
    const cover1 = await asFarmer.findCover(batchName, 1, farmer.keyHash);
    await waitUntil(provider, cover1.datum.claimUntil + 2_000);
    await submit(await asFarmer.expireCover(batchName, 1), provider);
    await expect(asFarmer.findCover(batchName, 1, farmer.keyHash)).rejects.toThrow(/no active cover/);

    // After every claim window the company closes the batch and takes the rest.
    const before = amountOf(await provider.fetchAddressUTxOs(company.address), unit);
    await waitUntil(provider, sellBy + claimUntilMs + 2_000);
    await expect(asFarmer.closeBatch(batchName)).rejects.toThrow(/Only the seed company/);
    await submit(await asCompany.closeBatch(batchName), provider);
    await submit(await asCompany.closeBatch(batchB), provider);
    await expect(asCompany.findBatch(batchName)).rejects.toThrow(/not found/);
    expect(amountOf(await provider.fetchAddressUTxOs(company.address), unit)).toBe(before + 4_000n);
  }, 1_200_000);
});
