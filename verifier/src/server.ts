import { mkdirSync, readFileSync } from "node:fs";

import { serve } from "@hono/node-server";
import { MeshWallet, output, TxBuilder, type UTxO } from "@meshsdk/core";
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

import { createApp } from "./app.js";
import type { PhotoCheck } from "./decide.js";
import type { DemoFarm } from "./field.js";
import { checkLand } from "./landcover.js";
import { DEMO_FARM, fieldOf } from "./location.js";
import { checkNdvi } from "./ndvi.js";
import { checkPhoto } from "./photo.js";
import { checkRain, dailyRain } from "./rain.js";
import { ClaimStore } from "./store.js";
import { createTapper, isKit, KitPool, plain, serial, TapLimiter } from "./tap.js";
import { startKeeper } from "./keeper.js";
import { geohashEncode, weatherReading } from "./weather.js";

// The verifier server. Run from verifier/: `node dist/server.js` (or
// `tsx src/server.ts`). Settings come from the environment, then .env.local
// in the working directory; a variable already set (by systemd, say) wins.
// It writes only under data/.

const CLAIMS_PATH = "data/claims.json";
const SAMPLES_URL = new URL("../samples/samples.json", import.meta.url);
const DEMO_FARM_URL = new URL("../samples/demo-farm.json", import.meta.url);
const POLICY_KEY = "Furrow script hash (batch policy ID)";
const DEFAULT_PHOTO_MODEL = "google/gemini-3.8-flash";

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

const record = preprod as DeploymentRecord;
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
const contract = new FurrowContract({
  provider,
  network: "preprod",
  wallet,
  deployment: await restoreDeployment({ provider, networkId: 0 }, record),
});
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
const tapper = createTapper({
  builder,
  signer: wallet,
  provider,
  address: await wallet.getChangeAddress(),
  pool: new KitPool(stableUnit),
  now: Date.now,
  log,
});

const app = createApp({
  contract,
  store: new ClaimStore(CLAIMS_PATH),
  limiter: new TapLimiter({ perIpPerHour: 5, perDay: 300 }),
  tap: tapper.tap,
  checkPhoto: (photo, mime) =>
    checkPhoto(photo, {
      apiKey: (process.env.OPENROUTER_API_KEY ?? "").trim(),
      model: (process.env.PHOTO_MODEL ?? "").trim() || DEFAULT_PHOTO_MODEL,
      samples,
      mime,
    }),
  checkRain: (at, window) => checkRain(at, window, { minMm: minRainMm }),
  checkNdvi: (at, plantedAt) => checkNdvi(at, plantedAt, { now: Date.now() }),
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
  seed,
  minBatchClaims: whole("MIN_BATCH_CLAIMS", 3),
  adminToken: (process.env.ADMIN_TOKEN ?? "").trim(),
  chainUrl: env.provider.url,
  fetch,
  now: Date.now,
});

const hostname = (process.env.HOST ?? "").trim() || "127.0.0.1";
const port = whole("PORT", 8787);
// ---- Weather keeper: pays dry-area policies to farmers. It pays only fees,
// from its own wallet (account 1 of the same words), so it never touches the
// tap's kits; the money it moves can only go to the farmer.
const weatherRecordOf = (preprod as DeploymentRecord & { weather?: WeatherRecord }).weather;
if (weatherScript && weatherRecordOf && weatherRecordOf.scriptHash === weatherScript && record.settings) {
  const keeperWallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: env.mnemonic },
    accountIndex: 1,
  });
  await keeperWallet.init();
  const keeperAddress = await keeperWallet.getChangeAddress();
  const weather = new WeatherContract({
    provider,
    network: "preprod",
    wallet: keeperWallet,
    deployment: await weatherDeploymentFrom(provider, record.settings.ref, weatherRecordOf),
  });
  // Keep about 100 tADA for fees and collateral, topped up from plain (non-kit) deployer coins.
  const KEEPER_LOW = 30_000_000n;
  const lovelaceOf = (us: UTxO[]) => us.reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0), 0n);
  if (weather.scriptHash !== weatherRecordOf.scriptHash) {
    stop("this build's weather script hash differs from the deployment record: rebuild on-chain and off-chain");
  }
  const fundKeeper = () => serial(async () => {
    if (lovelaceOf(await provider.fetchAddressUTxOs(keeperAddress)) >= KEEPER_LOW) return;
    const deployerAddress = await wallet.getChangeAddress();
    const coins = (await provider.fetchAddressUTxOs(deployerAddress)).filter((u) => plain(u, stableUnit) && !isKit(u, stableUnit));
    const fund = await builder.build([output({ address: keeperAddress, value: { lovelace: 100_000_000n } })], {
      payer: { changeAddress: deployerAddress, utxos: coins },
    });
    await fund.sign({ signers: wallet });
    await fund.submit();
    await waitForTx(provider, fund.txHash, keeperAddress);
    log(`Keeper funded: ${fund.txHash}`);
  }).catch((e: unknown) => log(`Keeper funding failed: ${e instanceof Error ? e.message : String(e)}`));
  // Queued before the tap refill, which turns plain coins into kits; checked again every 10 minutes.
  void fundKeeper();
  setInterval(() => void fundKeeper(), 10 * 60_000).unref();

  type Policy = { ref: string; area: string; windowStart: number; windowEnd: number; threshold: number; utxo: UTxO };
  startKeeper<Policy>({
    listPolicies: async () =>
      (await weather.findPolicies()).filter((p) => p.funded).map((p) => ({
        ref: `${p.utxo.input.txHash}#${p.utxo.input.outputIndex}`,
        area: p.datum.area,
        windowStart: p.datum.windowStart,
        windowEnd: p.datum.windowEnd,
        threshold: p.datum.threshold,
        utxo: p.utxo,
      })),
    reading: (area, windowStart, windowEnd) =>
      weatherReading(
        { area, windowStart: String(windowStart), windowEnd: String(windowEnd) },
        { seed, scriptHash: weatherScript, demoArea: geohashEncode(DEMO_FARM), demo: demoFarm.weather, daily: (at, w) => dailyRain(at, w), now: Date.now },
      ),
    settle: async (policies, reading) => {
      const built = await weather.payout(policies.map((p) => p.utxo), { rainfall: reading.rainfall, signature: reading.signature });
      await built.sign();
      await built.submit();
      return built.txHash;
    },
    now: Date.now,
    log,
  });
  log(`Weather keeper running (script ${weatherScript}, keeper ${keeperAddress})`);
} else if (weatherScript) {
  log("Weather keeper off: WEATHER_SCRIPT_HASH does not match the deployment record");
}

// After the keeper's funding is queued, so the refill never takes its coins first.
tapper.refill().catch((e: unknown) => log(`Refill failed: ${e instanceof Error ? e.message : String(e)}`));

serve({ fetch: app.fetch, hostname, port }, () => {
  console.log(`Seedproof verifier on http://${hostname}:${port} (policy ${contract.policyId})`);
});
