import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { serve } from "@hono/node-server";
import { MeshWallet, metadata, output, TxBuilder, type UTxO } from "@meshsdk/core";
import {
  type DeploymentRecord,
  FurrowContract,
  restoreDeployment,
  waitForTx,
  WeatherContract,
  weatherDeploymentFrom,
  type WeatherRecord,
} from "devex-hackathon-off-chain";
import preprod from "devex-hackathon-off-chain/deployments/preprod.json" with { type: "json" };
import { createProvider, loadEnv } from "devex-hackathon-off-chain/node";

import { type AppDeps, claimResult, createApp, judgeClaim } from "./app.js";
import { BagPool } from "./phone/bags.js";
import { createPhoneChain, meshWalletFor, type RefundWet } from "./phone/chain.js";
import { mountPhone } from "./phone/routes.js";
import { committeeClaims, createPhone } from "./phone/service.js";
import { type PaidRainCover, rainPaidNotifier, startTelegram, TelegramChats } from "./phone/telegram.js";
import { PhoneWallets } from "./phone/wallets.js";
import type { PhotoCheck } from "./decide.js";
import type { DemoFarm } from "./field.js";
import { checkLand, croplandNear } from "./landcover.js";
import { DEMO_FARM, fieldOf } from "./location.js";
import { checkNdvi } from "./ndvi.js";
import { checkPhoto } from "./photo.js";
import { checkRain, dailyRain } from "./rain.js";
import { ClaimStore } from "./store.js";
import { createTapper, isKit, KitPool, ownTap, plain, serial, TapLimiter } from "./tap.js";
import { createRelay } from "./broadcast.js";
import { startKeeper } from "./keeper.js";
import { createImagery, imageryFor } from "./imagery.js";
import { chainPlantings, createLotIndex, type Lot, LOT_LABEL } from "./lots.js";
import { geohashEncode, weatherReading } from "./weather.js";

// The verifier server. Run from verifier/: `node dist/server.js` (or
// `tsx src/server.ts`). Settings come from the environment, then .env.local
// in the working directory; a variable already set (by systemd, say) wins.
// It writes only under data/.
//
// Wallets, all from MNEMONIC: account 0 is the deployer (the tap's kits),
// account 1 the weather keeper (fees), account 2 the Seed-Lot Index anchors
// (fees). Accounts 1 and 2 are topped up from the deployer's plain coins.
// Phone access (on when PHONE_SALT is set): account 10 is the demo seed
// company that registers phone bag batches, issues the phone farmers' rain
// cover and takes back the cover the keeper finds wet; accounts 1000 and up
// are the farmers' phone wallets (see phone/wallets.ts).

const CLAIMS_PATH = "data/claims.json";
const SAMPLES_URL = new URL("../samples/samples.json", import.meta.url);
const DEMO_FARM_URL = new URL("../samples/demo-farm.json", import.meta.url);
const DEMO_LOTS_URL = new URL("../samples/demo-lots.json", import.meta.url);
const IMAGERY_DIR = fileURLToPath(new URL("../samples/imagery/", import.meta.url));
const KEEPER_ACCOUNT = 1;
const ANCHOR_ACCOUNT = 2;
const POLICY_KEY = "Furrow script hash (batch policy ID)";
const DEFAULT_PHOTO_MODEL = "google/gemini-3.8-flash";
const MIN_AT_KEY = 24;

function stop(message: string): never {
  process.stderr.write(`Cannot start the verifier: ${message}\n`);
  process.exit(1);
}

function whole(name: string, fallback: number): number {
  const raw = (process.env[name] ?? "").trim();
  if (!raw) return fallback;
  if (!/^\d+$/.test(raw)) stop(`${name} must be a whole number`);
  return Number(raw);
}

const loaded = loadEnv([".env.local"]);
if (!loaded.ok) stop(`missing settings: ${loaded.missing.join(", ")}`);
const env = loaded.env;
if (env.network !== "preprod" || env.provider.kind !== "blockfrost") {
  stop("the verifier runs on preprod through Demeter only (CARDANO_NETWORK=preprod, no INDEXER_URL)");
}
const seed = (process.env.VERIFIER_SEED ?? "").trim();
if (!/^[0-9a-fA-F]{64}$/.test(seed)) stop("VERIFIER_SEED must be 32 bytes of hex");
// The weather validator's script hash, which readings are signed for. Blank: no weather readings.
const weatherScript = (process.env.WEATHER_SCRIPT_HASH ?? "").trim();
if (weatherScript && !/^[0-9a-f]{56}$/.test(weatherScript)) stop("WEATHER_SCRIPT_HASH must be 28 bytes of lower-case hex");
// The Africa's Talking callback key. Blank turns the callback off; a short one could be guessed.
const atKey = (process.env.AT_CALLBACK_KEY ?? "").trim();
if (atKey && atKey.length < MIN_AT_KEY) stop(`AT_CALLBACK_KEY must be blank or at least ${MIN_AT_KEY} characters`);

const record = preprod as unknown as DeploymentRecord & { weather?: WeatherRecord };
const stable = record.stable;
if (!stable) stop("the preprod deployment record has no test stablecoin");

const provider = createProvider(env.provider);
const wallet = new MeshWallet({
  networkId: 0,
  fetcher: provider,
  submitter: provider,
  key: { type: "mnemonic", words: env.mnemonic },
});
await wallet.init();
const deployment = await restoreDeployment({ provider, networkId: 0 }, record);
const contract = new FurrowContract({ provider, network: "preprod", wallet, deployment });
if (contract.policyId !== record.summary?.[POLICY_KEY]) {
  stop("this build's Furrow script hash differs from the preprod deployment record: rebuild on-chain and off-chain");
}

mkdirSync("data", { recursive: true });
const samples = JSON.parse(readFileSync(SAMPLES_URL, "utf8")) as Record<string, PhotoCheck>;
const demoFarm = JSON.parse(readFileSync(DEMO_FARM_URL, "utf8")) as DemoFarm;
if (demoFarm.lat !== DEMO_FARM.lat || demoFarm.lon !== DEMO_FARM.lon) {
  stop("samples/demo-farm.json is for another point than DEMO_FARM: run scripts/make-demo-farm.ts");
}
const builder = new TxBuilder({ network: "preprod", provider });
const stableUnit = stable.policyId + stable.name;
const minRainMm = whole("MIN_RAIN_MM", 20);
const log = (message: string): void => console.log(message);
// Every tx the verifier submits also goes to Koios, and once more if unseen (broadcast.ts).
const relay = createRelay({
  fetch,
  submitTx: (cbor) => provider.submitTx(cbor),
  waitForTx: (txHash) => waitForTx(provider, txHash),
  log,
});
const tapper = createTapper({
  builder,
  signer: wallet,
  provider,
  address: await wallet.getChangeAddress(),
  pool: new KitPool(stableUnit),
  now: Date.now,
  log,
  relay,
});
// One daily budget for the judges' tap and the verifier's own fundings (phone wallets, the phone demo company).
const tapLimiter = new TapLimiter({ perIpPerHour: 5, perDay: 300 });

const lovelaceOf = (us: UTxO[]) => us.reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0), 0n);
/**
 * Keep a fee wallet at `address` above `low` lovelace with `amount` from the
 * deployer's plain (non-kit) coins. Queued with the tap's refills, so they
 * never spend the same coins.
 */
const topUp = (address: string, low: bigint, amount: bigint, name: string) => (): void =>
  void serial(async () => {
    if (lovelaceOf(await provider.fetchAddressUTxOs(address)) >= low) return;
    const deployerAddress = await wallet.getChangeAddress();
    const coins = (await provider.fetchAddressUTxOs(deployerAddress)).filter((u) => plain(u, stableUnit) && !isKit(u, stableUnit));
    const fund = await builder.build([output({ address, value: { lovelace: amount } })], {
      payer: { changeAddress: deployerAddress, utxos: coins },
    });
    await fund.sign({ signers: wallet });
    await fund.submit();
    void relay(fund);
    await waitForTx(provider, fund.txHash, address);
    log(`${name} funded: ${fund.txHash}`);
  }).catch((e: unknown) => log(`${name} funding failed: ${e instanceof Error ? e.message : String(e)}`));
const feeWallet = async (accountIndex: number): Promise<{ wallet: MeshWallet; address: string }> => {
  const w = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: env.mnemonic }, accountIndex });
  await w.init();
  return { wallet: w, address: await w.getChangeAddress() };
};

// ---- Seed-Lot Index anchors: metadata-only txs (label 1864) paid by account 2,
// one at a time, each waiting to be seen so the next spends its change.
const anchorer = await feeWallet(ANCHOR_ACCOUNT);
const fundAnchorer = topUp(anchorer.address, 5_000_000n, 20_000_000n, "Lot anchor wallet");
fundAnchorer();
setInterval(fundAnchorer, 10 * 60_000).unref();
let anchorTail: Promise<unknown> = Promise.resolve();
const anchor = (value: Parameters<typeof metadata>[0]["value"]): Promise<string> => {
  const run = anchorTail.then(async () => {
    const utxos = await provider.fetchAddressUTxOs(anchorer.address);
    const built = await builder.build([metadata({ metadataLabel: LOT_LABEL, value })], {
      payer: { changeAddress: anchorer.address, utxos },
    });
    await built.sign({ signers: anchorer.wallet });
    await built.submit();
    void relay(built);
    await waitForTx(provider, built.txHash, anchorer.address);
    return built.txHash;
  });
  anchorTail = run.catch(() => undefined);
  return run;
};
// samples/demo-lots.json may be absent (scripts/make-demo-lots.ts writes it): then there are no demo lots.
const demoLots = existsSync(DEMO_LOTS_URL) ? (JSON.parse(readFileSync(DEMO_LOTS_URL, "utf8")) as Lot[]) : [];
const checkNdviNow = (at: { lat: number; lon: number }, plantedAt: number) => checkNdvi(at, plantedAt, { now: Date.now() });
const lots = createLotIndex({
  demo: demoLots,
  plantings: chainPlantings({
    chainUrl: env.provider.url,
    fetch,
    coverPolicy: contract.coverPolicy,
    bagCount: async (name) => {
      try {
        return (await contract.findBatch(name)).datum.bagCount;
      } catch (e) {
        if (e instanceof Error && /not found/i.test(e.message)) return null;
        throw e;
      }
    },
    fieldOf: (txHash) => fieldOf(txHash, { chainUrl: env.provider.url }),
  }),
  checkNdvi: checkNdviNow,
  croplandNear: (centre, count) => croplandNear(centre, count),
  seed,
  anchor,
  anchorsPath: "data/lot-anchors.json",
  now: Date.now,
  log,
});

const appDeps: AppDeps = {
  contract,
  store: new ClaimStore(CLAIMS_PATH),
  limiter: tapLimiter,
  tap: tapper.tap,
  checkPhoto: (photo, mime) =>
    checkPhoto(photo, {
      apiKey: (process.env.OPENROUTER_API_KEY ?? "").trim(),
      model: (process.env.PHOTO_MODEL ?? "").trim() || DEFAULT_PHOTO_MODEL,
      samples,
      mime,
    }),
  checkRain: (at, window) => checkRain(at, window, { minMm: minRainMm }),
  checkNdvi: checkNdviNow,
  checkLand: (at) => checkLand(at),
  fieldOf: (txHash) => fieldOf(txHash, { chainUrl: env.provider.url }),
  demoFarm,
  minRainMm,
  weather: (q) =>
    weatherReading(q, {
      seed,
      scriptHash: weatherScript,
      demoArea: geohashEncode(DEMO_FARM),
      demo: demoFarm.weather,
      daily: (at, w) => dailyRain(at, w),
      now: Date.now,
    }),
  lots,
  imagery: createImagery({
    samplesDir: IMAGERY_DIR,
    cacheDir: "data/imagery",
    compute: (at, plantedAt) => imageryFor(at, plantedAt, { ndvi: checkNdviNow }),
    now: Date.now,
    log,
  }),
  seed,
  minBatchClaims: whole("MIN_BATCH_CLAIMS", 3),
  adminToken: (process.env.ADMIN_TOKEN ?? "").trim(),
  chainUrl: env.provider.url,
  fetch,
  now: Date.now,
  relay,
};
const app = createApp(appDeps);

const hostname = (process.env.HOST ?? "").trim() || "127.0.0.1";
const port = whole("PORT", 8787);
// ---- Weather keeper: pays dry-area policies to farmers. It pays only fees,
// from its own wallet (account 1 of the same words), so it never touches the
// tap's kits; the money it moves can only go to the farmer.
const weatherRecordOf = record.weather;
const weatherDeployment =
  weatherScript && weatherRecordOf?.scriptHash === weatherScript && record.settings
    ? await weatherDeploymentFrom(provider, record.settings.ref, weatherRecordOf)
    : undefined;
const demoArea = geohashEncode(DEMO_FARM);
type Policy = PaidRainCover & { ref: string; utxo: UTxO };
/** Telegram notices of the keeper's payouts; set once the Telegram bot runs (phone access, below). */
let notifyRainPaid: ((paid: Policy[], txHash: string) => Promise<void>) | undefined;
/** The phone demo company (account 10) takes back the wet rain cover it issued; set with phone access, below. */
let refundCompanyWet: RefundWet | undefined;
if (weatherDeployment && weatherRecordOf) {
  const { wallet: keeperWallet, address: keeperAddress } = await feeWallet(KEEPER_ACCOUNT);
  const weather = new WeatherContract({ provider, network: "preprod", wallet: keeperWallet, deployment: weatherDeployment });
  if (weather.scriptHash !== weatherRecordOf.scriptHash) {
    stop("this build's weather script hash differs from the deployment record: rebuild on-chain and off-chain");
  }
  // Keep about 100 tADA for fees and collateral. Queued before the tap
  // refill, which turns plain coins into kits; checked again every 10 minutes.
  const fundKeeper = topUp(keeperAddress, 30_000_000n, 100_000_000n, "Keeper");
  fundKeeper();
  setInterval(fundKeeper, 10 * 60_000).unref();

  startKeeper<Policy>({
    listPolicies: async () =>
      (await weather.findPolicies()).filter((p) => p.funded).map((p) => ({
        ref: `${p.utxo.input.txHash}#${p.utxo.input.outputIndex}`,
        area: p.datum.area,
        windowStart: p.datum.windowStart,
        windowEnd: p.datum.windowEnd,
        threshold: p.datum.threshold,
        farmer: p.datum.farmer,
        payout: p.datum.payoutAmount,
        utxo: p.utxo,
      })),
    reading: (area, windowStart, windowEnd) =>
      weatherReading(
        { area, windowStart: String(windowStart), windowEnd: String(windowEnd) },
        { seed, scriptHash: weatherScript, demoArea, demo: demoFarm.weather, daily: (at, w) => dailyRain(at, w), now: Date.now },
      ),
    settle: async (policies, readings) => {
      const built = await weather.payout(policies.map((p) => p.utxo), readings);
      await built.sign();
      await built.submit();
      void relay(built);
      return built.txHash;
    },
    onPaid: (paid, txHash) => notifyRainPaid?.(paid, txHash),
    // Only the rain cover the phone demo company issued is taken back (its out
    // refs are in data/phone-rain-covers.json); any other wet policy is only skipped.
    refundWet: (policies, readings) => refundCompanyWet?.(policies, readings),
    now: Date.now,
    log,
  });
  log(`Weather keeper running (script ${weatherScript}, keeper ${keeperAddress})`);
} else if (weatherScript) {
  log("Weather keeper off: WEATHER_SCRIPT_HASH does not match the deployment record");
}

// After the keeper's funding is queued, so the refill never takes its coins first.
tapper.refill().catch((e: unknown) => log(`Refill failed: ${e instanceof Error ? e.message : String(e)}`));

// ---- Phone access: the in-app simulator, Africa's Talking and Telegram. Off without PHONE_SALT.
const phoneSalt = (process.env.PHONE_SALT ?? "").trim();
if (phoneSalt) {
  if (phoneSalt.length < 32) stop("PHONE_SALT must be at least 32 characters");
  // Phone fundings count in the tap's daily budget and leave the demo tap a reserve of kits.
  const phoneTap = ownTap(tapper, tapLimiter, Date.now);
  const phoneChain = createPhoneChain({
    provider,
    walletFor: meshWalletFor(provider, env.mnemonic),
    contractFor: (w) => new FurrowContract({ provider, network: "preprod", wallet: w, deployment }),
    // Rain cover on each phone activation with a field pin, issued by the demo seed company.
    weatherFor: weatherDeployment && ((w) => new WeatherContract({ provider, network: "preprod", wallet: w, deployment: weatherDeployment })),
    issuedPath: "data/phone-rain-covers.json",
    tap: phoneTap.tap,
    deployerAddress: await wallet.getChangeAddress(),
    stableUnit,
    now: Date.now,
    waitForTx: (txHash, address) => waitForTx(provider, txHash, address),
    relay,
  });
  refundCompanyWet = phoneChain.refundWet;
  const bags = new BagPool({ path: "data/phone-bags.json", register: phoneChain.register, now: Date.now, log });
  const telegramToken = (process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
  const telegramChats = telegramToken ? new TelegramChats("data/telegram-chats.json") : undefined;
  const phone = createPhone({
    wallets: new PhoneWallets({ path: "data/phone-wallets.json", fund: phoneChain.fund, log }),
    bags,
    chain: phoneChain.chain,
    submitClaim: committeeClaims(async (claim, photo) => claimResult(await judgeClaim(appDeps, claim, photo))),
    canFund: phoneTap.canTap,
    telegramChats,
    now: Date.now,
    log,
  });
  mountPhone(app, { phone, salt: phoneSalt, atKey, now: Date.now });
  if (telegramToken && telegramChats) {
    const bot = startTelegram({ token: telegramToken, salt: phoneSalt, phone, fetch, log });
    notifyRainPaid = rainPaidNotifier({ chats: telegramChats, notify: bot.notify, demoArea, log: bot.log });
    log("Telegram bot polling");
  }
  bags.topUp().catch((e: unknown) => log(`Phone bags: ${e instanceof Error ? e.message : String(e)}`));
}

serve({ fetch: app.fetch, hostname, port }, () => {
  console.log(`Seedproof verifier on http://${hostname}:${port} (policy ${contract.policyId})`);
});
