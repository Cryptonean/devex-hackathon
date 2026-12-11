import { outputOf, pubKeyAddress, serializeAddressObj, serializeData, TxBuilder, utxosAfter } from "@meshsdk/core";
import { areaOf, chainTime, outputReferenceData, waitForTx } from "devex-hackathon-off-chain";
import { useSyncExternalStore } from "react";

import type { RoleWallets, ScreenProps } from "../App";
import { Committee } from "../components/Committee";
import { LotCard } from "../components/LotCard";
import { MithrilProof } from "../components/MithrilProof";
import { ClaimFieldView } from "../components/SatelliteView";
import { TxRef } from "../components/Step";
import { type AutoplayContext, runAutoplay, sendWithRetry, type StepId, type StepState } from "../lib/autoplay";
import { getContract, getProvider, getWeather, weatherRecord } from "../lib/chain";
import { tryMoveCover } from "../lib/cip113Proof";
import { requestTapTx, submitClaim } from "../lib/claim";
import { fetchReadings, readingLines } from "../lib/committee";
import { fmtCountdown, fmtTime } from "../lib/format";
import { encodeLabel } from "../lib/label";
import { fetchLots, pickDemoLot } from "../lib/lots";
import { toStoredTerms } from "../lib/session";
import { useNow } from "../lib/useNow";
import { createDemoWallets, demoWallet } from "../lib/wallets";
import { DEMO_FIELD } from "../lib/location";

// The one-click demo: every step runs by itself, each with a line saying what
// it shows, its live state and its transaction on Cardanoscan.


const SAMPLE_PHOTO = "/samples/sample-1.jpg";

/** Demo weather cover: 5 tUSD per bag if under 20 mm of rain falls in a 2-minute window. */
const WEATHER_PAYOUT = 5_000_000n;
const WEATHER_THRESHOLD_TENTHS = 200;
const WEATHER_WINDOW_MS = 120_000;
const WEATHER_WAIT_MS = 8 * 60_000;

const STEPS: { id: StepId; who: "Company" | "Farmer" | "Verifier" | "Anyone"; title: string; says: string }[] = [
  { id: "fund", who: "Anyone", title: "Fund two test wallets", says: "The tap gives a seed company and a farmer test ADA, and the company 1,000 tUSD." },
  { id: "register", who: "Company", title: "Lock the money first", says: "GreenSeed locks 20 tUSD for each of 8 bags and pays a 0.05 tUSD fee per bag, before any bag is sold." },
  { id: "activate1", who: "Farmer", title: "Activate bag 1 with its secret code", says: "The code proves the bag is genuine and is used once. A CIP-113 cover token lands in the farmer's wallet, and the field's location goes on chain." },
  { id: "activate2", who: "Farmer", title: "Activate bag 2", says: "A second bag is covered. The same code used again would be refused: the bag would be fake." },
  { id: "weather", who: "Company", title: "Add weather cover", says: "If the rain fails in the farm's area, the farmer is paid without making any claim." },
  { id: "transfer", who: "Anyone", title: "Try to move the cover", says: "CIP-113 asks the Seedproof contract before a cover token can move. It says no, so a cover can't be sold. Nothing is sent." },
  { id: "claim", who: "Verifier", title: "Claim: three verifiers vote", says: "Each committee member checks its own evidence: Photo AI the field photo, Satellite the field's green-up and its seed lot, Weather and records the rain and the batch's claims. A member signs only if it approves; two signatures pay, so one fooled check is not enough." },
  { id: "pay", who: "Farmer", title: "Get paid", says: "The contract checks two of the three committee signatures and pays from the locked money: 12 tUSD now, 8 tUSD over one minute. The cover token is burned." },
  { id: "lot", who: "Anyone", title: "Seed-Lot Index: the whole lot", says: "One failed bag can be bad luck; a failed lot is bad seed. Satellites compare fields sown from the lot with nearby fields after the same rain, and give the lot a public score. Demo data: real fields near the demo farm, split into lots for the demo." },
  { id: "weatherPaid", who: "Verifier", title: "Weather payout, automatically", says: "When the rain window ends, each committee member signs its own rainfall reading, and the keeper pays the farmer with two dry readings: no claim, no click. Demo data: a 2-minute window can't be measured, so the readings are a real past dry spell at the demo farm (16 to 29 June 2026)." },
  { id: "collect", who: "Farmer", title: "Collect the rest", says: "The vested 8 tUSD is collected: the farmer has all 20 tUSD." },
  { id: "expire", who: "Farmer", title: "An unused cover expires", says: "Bag 2 was never claimed. When its window ends, its cover is burned and its ADA goes back to the farmer." },
  { id: "close", who: "Company", title: "The company takes back the rest", says: "Every window is over, so GreenSeed closes the batch and gets back what was not paid out." },
];

/** Steps whose transaction pays the farmer: each gets a Mithril proof once in a block. */
const PAYOUTS = new Set<StepId>(["pay", "weatherPaid"]);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Run = { status: "idle" | "running" | "done" | "failed"; error?: string; startedAt?: number };
type Steps = Partial<Record<StepId, StepState>>;

// The run lives outside the screen: switching tabs and coming back shows it
// still going (a judge may look at the company or farmer tab meanwhile).
let snapshot: { run: Run; steps: Steps } = { run: { status: "idle" }, steps: {} };
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const publish = (next: typeof snapshot) => {
  snapshot = next;
  listeners.forEach((l) => l());
};
const setRun = (fn: Run | ((r: Run) => Run)) => publish({ ...snapshot, run: typeof fn === "function" ? fn(snapshot.run) : fn });
const setSteps = (fn: Steps | ((s: Steps) => Steps)) => publish({ ...snapshot, steps: typeof fn === "function" ? fn(snapshot.steps) : fn });

export function Autoplay({ session, update, addActivity, changed, onWallets }: ScreenProps & { onWallets: (w: RoleWallets) => void }) {
  const now = useNow();
  const { run, steps } = useSyncExternalStore(subscribe, () => snapshot);

  const start = async () => {
    if (snapshot.run.status === "running") return;
    setSteps({});
    setRun({ status: "running", startedAt: Date.now() });
    try {
      // Fresh wallets every run, so one run never waits on another.
      const words = createDemoWallets();
      update((s) => ({ ...s, demo: words, tapTx: undefined }));
      const [company, farmer] = await Promise.all([demoWallet(words.company, "Demo seed company"), demoWallet(words.farmer, "Demo farmer")]);
      onWallets({ company, farmer }); // the wallet bar shows this run's wallets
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
            // Merge: a later update ("In a block") keeps the step's details.
            setSteps((s) => ({ ...s, [id]: { ...s[id], ...state, detail: state.detail ?? s[id]?.detail } }));
            if (state.txHash && !seen.has(state.txHash)) {
              seen.add(state.txHash);
              addActivity({ label: STEPS.find((x) => x.id === id)!.title, txHash: state.txHash, at: Date.now() });
            }
          },
          batch: (ctx, txHash) =>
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
            })),
        },
      );
      setRun((r) => ({ ...r, status: "done" }));
    } catch (e) {
      setRun((r) => ({ ...r, status: "failed", error: e instanceof Error ? e.message : String(e) }));
    } finally {
      changed();
    }
  };

  const elapsed = run.startedAt ? Math.round((now - run.startedAt) / 1000) : 0;
  return (
    <section className="autoplay" aria-labelledby="autoplay-title">
      <header className="autoplay__head">
        <h1 id="autoplay-title">Watch the whole journey</h1>
        <p className="lede">
          One click runs every step with real transactions on Cardano preprod: about six to seven minutes. You only watch.
          Each step says what it shows and links to the chain.
        </p>
        <div className="autoplay__actions">
          <button type="button" className="btn btn--primary" onClick={start} disabled={run.status === "running"}>
            {run.status === "running" ? "Running…" : run.status === "idle" ? "Run the demo" : "Run it again"}
          </button>
          {run.status !== "idle" && (
            <span className="mono small" aria-live="polite">
              {run.status === "running" ? `Running for ${fmtCountdown(elapsed * 1000)}` : run.status === "done" ? `Finished in ${fmtCountdown(elapsed * 1000)}` : "Stopped"}
            </span>
          )}
        </div>
        {run.error && (
          <p className="status status--error" role="alert">
            {run.error}
          </p>
        )}
        {session.batches.length > 0 && run.status === "done" && (
          <p className="small muted">The batch and its labels are on the Seed company tab; every transaction is listed there too.</p>
        )}
      </header>

      <ol className="timeline">
        {STEPS.map((s, i) => {
          const st = steps[s.id];
          const status = st?.status ?? "waiting";
          const waitingFor = st?.opensAt && status === "waiting" ? st.opensAt - now : undefined;
          return (
            <li key={s.id} className={`tl tl--${st ? status : "idle"}`}>
              <span className="tl__n" aria-hidden="true">
                {i + 1}
              </span>
              <div className="tl__body">
                <p className="tl__who">{s.who}</p>
                <h2 className="tl__title">{s.title}</h2>
                <p className="tl__says">{s.says}</p>
                {st && (
                  <p className="tl__state" aria-live="polite">
                    <span className={`chip chip--${status}`}>{CHIP[status]}</span>
                    {st.note && <span>{st.note}</span>}
                    {waitingFor !== undefined && waitingFor > 0 && <span className="mono">opens {fmtTime(st.opensAt!)} (in {fmtCountdown(waitingFor)})</span>}
                    {st.txHash && <TxRef hash={st.txHash} />}
                  </p>
                )}
                {st?.detail && st.detail.length > 0 && (
                  <ul className="tl__detail">
                    {st.detail.map((d) => (
                      <li key={d}>{d}</li>
                    ))}
                  </ul>
                )}
                {st?.claim?.committee && <Committee claim={st.claim} satellite={<ClaimFieldView field={st.claim.field} activatedAt={run.startedAt ?? now} />} />}
                {st?.lot && (
                  <div className="tl__lot">
                    <LotCard lot={st.lot} />
                  </div>
                )}
                {PAYOUTS.has(s.id) && st?.status === "done" && st.txHash && <MithrilProof key={st.txHash} txHash={st.txHash} />}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const CHIP: Record<StepState["status"], string> = {
  waiting: "Waiting",
  running: "Working",
  sent: "Sent",
  done: "Done",
  skipped: "Skipped",
  failed: "Failed",
};
