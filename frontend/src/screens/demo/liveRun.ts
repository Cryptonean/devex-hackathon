import { outputOf, pubKeyAddress, serializeAddressObj, serializeData, TxBuilder, utxosAfter } from "@meshsdk/core";
import { areaOf, chainTime, outputReferenceData, waitForTx } from "devex-hackathon-off-chain";
import { useSyncExternalStore } from "react";

import type { RoleWallets } from "../../App";
import { type AutoplayContext, runAutoplay, sendWithRetry, type StepId } from "../../lib/autoplay";
import { getContract, getProvider, getWeather, weatherRecord } from "../../lib/chain";
import { tryMoveCover } from "../../lib/cip113Proof";
import { requestTapTx, submitClaim } from "../../lib/claim";
import { fetchReadings, readingLines } from "../../lib/committee";
import { encodeLabel } from "../../lib/label";
import { DEMO_FIELD } from "../../lib/location";
import { fetchLots, pickDemoLot } from "../../lib/lots";
import type { RunFacts, Steps } from "../../lib/replay";
import { type Activity, type Session, toStoredTerms } from "../../lib/session";
import { createDemoWallets, demoWallet } from "../../lib/wallets";
import { STEP_COPY } from "./copy";

// The live run: every step with real preprod transactions, wired to the
// tested runner in lib/autoplay. It lives outside the screen, so switching
// tabs and coming back shows it still going.

const SAMPLE_PHOTO = "/samples/sample-1.jpg";

/** Demo weather cover: 5 tUSD per bag if under 20 mm of rain falls in a 2-minute window. */
export const WEATHER_PAYOUT = 5_000_000n;
export const WEATHER_THRESHOLD_TENTHS = 200;
const WEATHER_WINDOW_MS = 120_000;
const WEATHER_WAIT_MS = 8 * 60_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type LiveRun = { status: "idle" | "running" | "done" | "failed"; error?: string; startedAt?: number; endedAt?: number };
export type LiveSnapshot = {
  run: LiveRun;
  steps: Steps;
  facts: Partial<RunFacts>;
  /** The step the run is on now: the screen follows it. */
  current: StepId;
};

let snapshot: LiveSnapshot = { run: { status: "idle" }, steps: {}, facts: {}, current: "fund" };
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const publish = (change: Partial<LiveSnapshot>) => {
  snapshot = { ...snapshot, ...change };
  listeners.forEach((l) => l());
};

export const useLiveRun = (): LiveSnapshot => useSyncExternalStore(subscribe, () => snapshot);

export type LiveHooks = {
  update: (fn: (s: Session) => Session) => void;
  addActivity: (a: Activity) => void;
  changed: () => void;
  onWallets: (w: RoleWallets) => void;
};

export async function startLiveRun({ update, addActivity, changed, onWallets }: LiveHooks): Promise<void> {
  if (snapshot.run.status === "running") return;
  publish({ run: { status: "running", startedAt: Date.now() }, steps: {}, facts: {}, current: "fund" });
  // The runner's context: read for the cover's activation time once it is known.
  let ctxSeen: AutoplayContext | undefined;
  try {
    // Fresh wallets every run, so one run never waits on another.
    const words = createDemoWallets();
    update((s) => ({ ...s, demo: words, tapTx: undefined }));
    const [company, farmer] = await Promise.all([demoWallet(words.company, "Demo seed company"), demoWallet(words.farmer, "Demo farmer")]);
    onWallets({ company, farmer }); // the wallet bar shows this run's wallets
    publish({ facts: { farmerAddress: farmer.address } });
    const provider = getProvider();
    const seen = new Set<string>();
    await runAutoplay(
      {
        company,
        farmer,
        builder: new TxBuilder({ network: "preprod", provider }),
        contract: (w) => getContract(w.wallet),
        provider,
        chainTime: () => chainTime(provider),
        // The tap answers 503 while it refills its funding kits: wait and ask again.
        tap: async (to) => {
          for (let attempt = 1; ; attempt++) {
            try {
              return await requestTapTx(to);
            } catch (e) {
              if (attempt >= 6 || !/refilling/i.test(String(e))) throw e;
              await sleep(15_000);
            }
          }
        },
        waitForTx: (hash, address) => waitForTx(provider, hash, address),
        claim: submitClaim,
        photo: async () => (await fetch(SAMPLE_PHOTO)).blob(),
        field: DEMO_FIELD,
        sleep,
        landed: async (hash) => (await provider.fetchUTxOs(hash).catch(() => [])).length > 0,
        weatherIssue: weatherRecord
          ? async (ctx: AutoplayContext) => {
              const weather = await getWeather(company.wallet);
              const start = await chainTime(provider);
              const area = areaOf(DEMO_FIELD.lat, DEMO_FIELD.lon);
              const terms = { farmer: farmer.keyHash, area, windowStart: start, windowEnd: start + WEATHER_WINDOW_MS, threshold: WEATHER_THRESHOLD_TENTHS, payout: WEATHER_PAYOUT };
              const built = await weather.issue([terms, terms], { after: ctx.pending, payerUtxos: ctx.companyUtxos.length ? ctx.companyUtxos : undefined });
              await sendWithRetry(built, company.wallet, { sleep, landed: async (h) => (await provider.fetchUTxOs(h).catch(() => [])).length > 0 });
              ctx.pending.push(built);
              ctx.companyUtxos = utxosAfter(ctx.companyUtxos, built, (o) => o.address === company.address);
              ctx.weatherRefs = [0, 1].map((i) => {
                const o = outputOf(built, `policy${i}`);
                return { txHash: o.txHash, outputIndex: o.outputIndex };
              });
              ctx.weatherWindow = { area, windowStart: start, windowEnd: start + WEATHER_WINDOW_MS };
              return built.txHash;
            }
          : undefined,
        weatherPaid: weatherRecord
          ? async (ctx: AutoplayContext) => {
              // The verifier's keeper pays each policy to the farmer's key, tagged
              // with the policy's out ref: look for those outputs.
              const tags = new Set((ctx.weatherRefs ?? []).map((r) => serializeData(outputReferenceData(r))));
              const addresses = [farmer.address, serializeAddressObj(pubKeyAddress(farmer.keyHash), 0)];
              const deadline = Date.now() + WEATHER_WAIT_MS;
              while (Date.now() < deadline) {
                for (const address of addresses) {
                  const utxos = await provider.fetchAddressUTxOs(address).catch(() => []);
                  const paid = utxos.find((u) => u.output.plutusData && tags.has(u.output.plutusData));
                  if (paid) return paid.input.txHash;
                }
                await sleep(5_000);
              }
              return undefined;
            }
          : undefined,
        weatherReadings: async (ctx: AutoplayContext) => {
          if (!ctx.weatherWindow) return [];
          const { readings, note } = await fetchReadings(ctx.weatherWindow);
          return [...readingLines(readings, WEATHER_THRESHOLD_TENTHS), ...(note ? [note] : [])];
        },
        lotIndex: async () => pickDemoLot(await fetchLots()),
        tryTransfer: async (ctx: AutoplayContext) => {
          const contract = await getContract(farmer.wallet);
          const cover = await contract.findCover(ctx.batchName, 0, farmer.keyHash);
          const outcome = await tryMoveCover({
            contract,
            provider,
            payer: farmer.wallet,
            attempt: { cover: cover.utxo, farmer: farmer.keyHash, toKeyHash: "b0".repeat(28) },
          });
          if (outcome.kind === "refused") return `Refused by script ${outcome.script ?? "Seedproof"}: covers can't be moved`;
          if (outcome.kind === "built") throw new Error("The transfer was not refused: this should never happen");
          throw new Error(`Could not check the transfer: ${outcome.message}`);
        },
      },
      {
        step: (id, state) => {
          const had = snapshot.steps[id];
          // An earlier step landing in a block does not pull the screen back to it.
          const follow = !had || state.status === "running" || state.status === "waiting" || state.status === "failed";
          const activatedAt = ctxSeen?.activatedAt;
          const learned =
            activatedAt !== undefined && snapshot.facts.activatedAt === undefined && ctxSeen
              ? { activatedAt, claimUntil: activatedAt + ctxSeen.terms.claimUntilMs }
              : {};
          publish({
            // Merge: a later update ("In a block") keeps the step's details.
            steps: { ...snapshot.steps, [id]: { ...had, ...state, detail: state.detail ?? had?.detail } },
            current: follow ? id : snapshot.current,
            facts: { ...snapshot.facts, ...learned },
          });
          if (state.txHash && !seen.has(state.txHash)) {
            seen.add(state.txHash);
            addActivity({ label: STEP_COPY[id].title, txHash: state.txHash, at: Date.now() });
          }
        },
        batch: (ctx, txHash) => {
          ctxSeen = ctx;
          publish({ facts: { ...snapshot.facts, batchName: ctx.batchName, terms: toStoredTerms(ctx.terms) } });
          update((s) => ({
            ...s,
            batches: [
              ...s.batches,
              {
                name: ctx.batchName,
                labels: ctx.labels.map((l, index) => encodeLabel({ batchName: ctx.batchName, index, code: l.code, proof: l.proof })),
                terms: toStoredTerms(ctx.terms),
                txHash,
                at: Date.now(),
              },
            ],
          }));
        },
      },
    );
    publish({ run: { ...snapshot.run, status: "done", endedAt: Date.now() } });
  } catch (e) {
    publish({ run: { ...snapshot.run, status: "failed", endedAt: Date.now(), error: e instanceof Error ? e.message : String(e) } });
  } finally {
    changed();
  }
}
