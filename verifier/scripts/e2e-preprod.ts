// The whole Seedproof journey on preprod, through a running verifier:
// tap two fresh wallets, register a batch, activate two bags, claim one with a
// photo, get paid, collect the vested part, expire the other cover, close.
// Spends real test ADA from the tap wallet. Run by hand, from verifier/:
//
//   just verifier                          (in another terminal)
//   npx tsx scripts/e2e-preprod.ts [photo.jpg]
//
// Reads DEMETER_API_KEY from .env.local; VERIFIER_URL defaults to localhost.

import { readFileSync } from "node:fs";

import { deserializeAddress, MeshWallet, TxBuilder, type BuiltTx } from "@meshsdk/core";
import {
  bagKey,
  buildCodeTree,
  chainTime,
  collectVestingParts,
  type DeploymentRecord,
  findVestings,
  FurrowContract,
  newBagCode,
  restoreDeployment,
  waitForTx,
  waitUntil,
} from "devex-hackathon-off-chain";
import preprod from "devex-hackathon-off-chain/deployments/preprod.json" with { type: "json" };
import { createProvider, loadEnv } from "devex-hackathon-off-chain/node";

const VERIFIER = (process.env.VERIFIER_URL ?? "http://localhost:8787").replace(/\/$/, "");
// A 1x1 PNG: enough for the flow when no photo is given (the photo check
// then says what it thinks of it, and a sample photo is better).
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const loaded = loadEnv([".env.local"]);
if (!loaded.ok) throw new Error(`Missing settings: ${loaded.missing.join(", ")}`);
const provider = createProvider(loaded.env.provider);
const deployment = await restoreDeployment({ provider, networkId: 0 }, preprod as DeploymentRecord);
const builder = new TxBuilder({ network: "preprod", provider });
const started = Date.now();

function step(text: string): void {
  const s = Math.round((Date.now() - started) / 1000);
  process.stdout.write(`[${String(s).padStart(4)} s] ${text}\n`);
}

async function newWallet() {
  const words = MeshWallet.brew() as string[];
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  const keyHash = deserializeAddress(address).pubKeyHash;
  const contract = new FurrowContract({ provider, network: "preprod", wallet, deployment });
  return { wallet, address, keyHash, contract };
}

async function send(label: string, built: BuiltTx, address: string): Promise<string> {
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, address);
  step(`${label}: https://preprod.cardanoscan.io/transaction/${built.txHash}`);
  return built.txHash;
}

async function post(path: string, body: BodyInit, json = false): Promise<Record<string, unknown>> {
  const res = await fetch(VERIFIER + path, {
    method: "POST",
    body,
    headers: json ? { "content-type": "application/json" } : undefined,
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${path}: ${res.status} ${String(data.error)}`);
  return data;
}

const company = await newWallet();
const farmer = await newWallet();
step(`company ${company.address}`);
step(`farmer  ${farmer.address}`);

const tap = await post("/api/tap", JSON.stringify({ company: company.address, farmer: farmer.address }), true);
step(`tap: https://preprod.cardanoscan.io/transaction/${String(tap.txHash)}`);
await waitForTx(provider, String(tap.txHash), farmer.address);

// A short batch: claims open 60 s after activation and close 5 min after it.
const codes = Array.from({ length: 8 }, newBagCode);
const tree = buildCodeTree(await Promise.all(codes.map(bagKey)));
const t0 = await chainTime(provider);
const terms = {
  payoutPerBag: 20_000_000n,
  upfrontPerBag: 12_000_000n,
  vestMs: 120_000,
  sellBy: t0 + 360_000,
  claimFromMs: 60_000,
  claimUntilMs: 300_000,
};
const reg = await company.contract.registerBatch(tree, terms);
await send("register", reg.built, company.address);
const batchName = reg.batchName;

for (const index of [0, 1]) {
  const built = await farmer.contract.activate({
    batchName,
    index,
    code: codes[index]!,
    proof: tree.proof(index),
    farmer: farmer.keyHash,
  });
  await send(`activate bag ${index}`, built, farmer.address);
}

const cover0 = await farmer.contract.findCover(batchName, 0, farmer.keyHash);
await waitUntil(provider, cover0.datum.activatedAt + terms.claimFromMs + 2_000);
const photoPath = process.argv[2];
const photo = photoPath ? readFileSync(photoPath) : TINY_PNG;
const form = new FormData();
form.set("batchName", batchName);
form.set("index", "0");
form.set("farmerAddress", farmer.address);
form.set("photo", new Blob([photo], { type: photoPath ? "image/jpeg" : "image/png" }), "field.jpg");
const claim = await post("/api/claims", form);
step(`verifier: ${String(claim.decision)} — ${(claim.reasons as string[]).join(" | ")}`);
step(`committee: ${(claim.votes as unknown[]).length} of 3 members signed`);
if (claim.decision !== "approved") throw new Error("The claim went to manual review");

const pay = await farmer.contract.pay({
  batchName,
  index: 0,
  evidence: String(claim.evidence),
  validUntil: Number(claim.validUntil),
  votes: claim.votes as { member: number; signature: string }[],
  farmerAddress: farmer.address,
});
await send("pay claim on bag 0", pay, farmer.address);

const [vesting] = await findVestings(provider, 0, farmer.keyHash);
if (!vesting) throw new Error("No vesting payout found for the farmer");
await waitUntil(provider, vesting.datum.endTime + 2_000);
const collect = await builder.build(collectVestingParts(vesting, await chainTime(provider)), {
  payer: farmer.wallet,
});
await send("collect vested part", collect, farmer.address);

const cover1 = await farmer.contract.findCover(batchName, 1, farmer.keyHash);
await waitUntil(provider, cover1.datum.claimUntil + 2_000);
await send("expire bag 1", await farmer.contract.expireCover(batchName, 1), farmer.address);

await waitUntil(provider, terms.sellBy + terms.claimUntilMs + 2_000);
await send("close batch", await company.contract.closeBatch(batchName), company.address);
step("the whole journey passed");
