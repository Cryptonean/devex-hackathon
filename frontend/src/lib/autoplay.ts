import { type BuiltTx, type BuiltTxData, outputOf, type TxBuilder, utxosAfter, type UtxoInput } from "@meshsdk/core";
import {
  type BatchTerms,
  bagKey,
  buildCodeTree,
  collectVestingParts,
  type FieldPin,
  findVestings,
  type FurrowContract,
  newBagCode,
} from "devex-hackathon-off-chain";

import type { ClaimResult, TapResult } from "./claim";
import { canPay, quorumLine } from "./committee";
import { type Lot, STATUS_LABEL } from "./lots";
import type { RoleWallet } from "./wallets";

// The one-click demo: the whole Seedproof journey with real preprod
// transactions. The first burst (fund, register, two activations, weather
// cover) is chained in the mempool, so its five transactions are sent within
// seconds; later
// steps wait only for the contract's own time windows, which a demo batch
// keeps short.

export type StepId =
  | "fund"
  | "register"
  | "activate1"
  | "activate2"
  | "weather"
  | "transfer"
  | "claim"
  | "pay"
  | "lot"
  | "weatherPaid"
  | "collect"
  | "expire"
  | "close";

export type StepStatus = "waiting" | "running" | "sent" | "done" | "skipped" | "failed";
export type StepState = {
  status: StepStatus;
  /** What is happening, in a few words. */
  note?: string;
  txHash?: string;
  /** The step waits for the chain's clock to reach this time (POSIX ms). */
  opensAt?: number;
  /** Anything the screen shows with the step (verifier reasons, amounts). */
  detail?: string[];
  /** The verifier's answer, for the committee's votes. */
  claim?: ClaimResult;
  /** A seed lot's index. */
  lot?: Lot;
};

/** A demo batch: windows short enough to finish in about five minutes. */
export function demoTerms(chainNow: number): BatchTerms {
  return {
    payoutPerBag: 20_000_000n,
    upfrontPerBag: 12_000_000n,
    vestMs: 60_000,
    claimFromMs: 0,
    claimUntilMs: 120_000,
    sellBy: chainNow + 150_000,
  };
}

export const DEMO_BAGS = 8;

type Sendable = Pick<BuiltTx, "txHash"> & {
  sign(options?: { signers?: unknown }): Promise<unknown>;
  submit(): Promise<unknown>;
};

/**
 * Sign once, then submit until the chain accepts it: resubmitting the same
 * bytes is safe, and covers a parent transaction that a provider has not seen
 * yet or a validity range that starts in a few seconds.
 */
export async function sendWithRetry(
  built: Sendable,
  signer: unknown,
  opts: {
    sleep: (ms: number) => Promise<void>;
    now?: () => number;
    retryMs?: number;
    timeoutMs?: number;
    /** Whether the transaction is already in a block (a refusal may just mean it landed). */
    landed?: (txHash: string) => Promise<boolean>;
  },
): Promise<string> {
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.timeoutMs ?? 90_000);
  await built.sign({ signers: signer });
  for (;;) {
    try {
      await built.submit();
      return built.txHash;
    } catch (e) {
      if (opts.landed && (await opts.landed(built.txHash).catch(() => false))) return built.txHash;
      if (now() >= deadline) throw e;
      await opts.sleep(opts.retryMs ?? 3_000);
    }
  }
}

export type AutoplayDeps = {
  company: RoleWallet;
  farmer: RoleWallet;
  builder: TxBuilder;
  contract: (w: RoleWallet) => Promise<FurrowContract>;
  provider: Parameters<typeof findVestings>[0];
  chainTime: () => Promise<number>;
  tap: (to: { company: string; farmer: string }) => Promise<TapResult>;
  waitForTx: (txHash: string, address?: string) => Promise<void>;
  claim: (input: { batchName: string; index: number; farmerAddress: string; photo: Blob }) => Promise<ClaimResult>;
  photo: () => Promise<Blob>;
  field: FieldPin;
  sleep: (ms: number) => Promise<void>;
  /** Whether a transaction is already in a block: a quick check, no waiting. */
  landed?: (txHash: string) => Promise<boolean>;
  /** Optional steps, wired when their parts exist. */
  weatherIssue?: (ctx: AutoplayContext) => Promise<string | undefined>;
  weatherPaid?: (ctx: AutoplayContext) => Promise<string | undefined>;
  /** The committee's rainfall readings for the weather window, as lines to show. */
  weatherReadings?: (ctx: AutoplayContext) => Promise<string[]>;
  tryTransfer?: (ctx: AutoplayContext) => Promise<string>;
  /** The demo seed lot's index, if the verifier has one. */
  lotIndex?: () => Promise<Lot | undefined>;
};

/** What the run knows after its first steps: shared with the optional steps. */
export type AutoplayContext = {
  batchName: string;
  labels: { code: string; proof: string[] }[];
  terms: BatchTerms;
  /** Transactions sent but maybe not in a block yet, oldest first. */
  pending: BuiltTxData[];
  companyUtxos: UtxoInput[];
  farmerUtxos: UtxoInput[];
  cover1?: UtxoInput;
  activatedAt?: number;
  /** The weather policies issued for the farmer's bags. */
  weatherRefs?: { txHash: string; outputIndex: number }[];
  weatherWindow?: { area: string; windowStart: number; windowEnd: number };
};

export type AutoplayEvents = {
  step: (id: StepId, state: StepState) => void;
  /** The batch exists: its name, codes and terms, for the company screen. */
  batch?: (ctx: AutoplayContext, txHash: string) => void;
};

/** Run the whole journey. Throws with a plain message when a step fails. */
export async function runAutoplay(deps: AutoplayDeps, on: AutoplayEvents): Promise<void> {
  const { company, farmer } = deps;
  const owns = (who: RoleWallet) => (o: { address: string }) => o.address === who.address;
  let current: StepId = "fund";
  const step = (id: StepId, state: StepState) => {
    current = id;
    on.step(id, state);
  };
  // In a block: checked on the transaction itself, since a later chained
  // transaction may already have spent its outputs at the wallet's address.
  const included = (txHash: string, id: StepId) => {
    deps
      .waitForTx(txHash)
      .then(() => on.step(id, { status: "done", txHash, note: "In a block" }))
      .catch(() => on.step(id, { status: "sent", txHash, note: "Sent; not seen in a block yet" }));
  };
  // A failed read of the chain's clock is retried, never fatal.
  const untilChain = async (id: StepId, at: number, note: string) => {
    step(id, { status: "waiting", opensAt: at, note });
    for (;;) {
      const t = await deps.chainTime().catch(() => -1);
      if (t >= at) return;
      await deps.sleep(3_000);
    }
  };

  try {
    // 1. Fund both wallets from the tap.
    step("fund", { status: "running", note: "Asking the tap for test ADA and tUSD…" });
    const tap = await deps.tap({ company: company.address, farmer: farmer.address });
    let tapTx: BuiltTxData | undefined;
    if (tap.cbor) tapTx = await deps.builder.fromCbor(tap.cbor);
    if (!tapTx) await deps.waitForTx(tap.txHash, farmer.address);
    step("fund", { status: tapTx ? "sent" : "done", txHash: tap.txHash, note: tapTx ? "Sent" : "In a block" });
    if (tapTx) included(tapTx.txHash, "fund");
    const pending: BuiltTxData[] = tapTx ? [tapTx] : [];
    const fromTap = (who: RoleWallet): UtxoInput[] | undefined => (tapTx ? utxosAfter([], tapTx, owns(who)) : undefined);

    // 2. The company registers a demo batch of 8 bags.
    step("register", { status: "running", note: "Making 8 secret bag codes and locking the deposit…" });
    const codes = Array.from({ length: DEMO_BAGS }, newBagCode);
    const tree = buildCodeTree(await Promise.all(codes.map(bagKey)));
    const terms = demoTerms(await deps.chainTime());
    const asCompany = await deps.contract(company);
    const { built: reg, batchName } = await asCompany.registerBatch(tree, terms, {
      after: pending,
      payerUtxos: fromTap(company),
    });
    await sendWithRetry(reg, company.wallet, { sleep: deps.sleep, landed: deps.landed });
    pending.push(reg);
    const ctx: AutoplayContext = {
      batchName,
      labels: codes.map((code, i) => ({ code, proof: tree.proof(i) })),
      terms,
      pending,
      companyUtxos: utxosAfter(fromTap(company) ?? [], reg, owns(company)),
      farmerUtxos: fromTap(farmer) ?? [],
    };
    on.batch?.(ctx, reg.txHash);
    step("register", { status: "sent", txHash: reg.txHash, note: "Sent", detail: ["160 tUSD locked for 8 bags", "Protocol fee: 0.4 tUSD"] });
    included(reg.txHash, "register");

    // 3-4. The farmer activates bags 1 and 2, chained on the batch output.
    const asFarmer = await deps.contract(farmer);
    let batchOut: UtxoInput = outputOf(reg, "batch");
    let lastFarmerTx = "";
    let farmerPayer = tapTx ? ctx.farmerUtxos : undefined;
    for (const [id, index] of [["activate1", 0], ["activate2", 1]] as const) {
      step(id, { status: "running", note: `Activating bag ${index + 1} with its secret code…` });
      const act = await asFarmer.activate(
        { batchName, index, code: codes[index]!, proof: tree.proof(index), farmer: farmer.keyHash, batch: batchOut, field: deps.field },
        { after: pending, payerUtxos: farmerPayer },
      );
      await sendWithRetry(act, farmer.wallet, { sleep: deps.sleep, landed: deps.landed });
      pending.push(act);
      batchOut = outputOf(act, "batchOut");
      if (farmerPayer) farmerPayer = utxosAfter(farmerPayer, act, owns(farmer));
      if (index === 0) {
        ctx.cover1 = outputOf(act, "cover");
        const cover = await asFarmer.findCover(batchName, 0, farmer.keyHash, ctx.cover1);
        ctx.activatedAt = cover.datum.activatedAt;
      }
      step(id, { status: "sent", txHash: act.txHash, note: "Sent", detail: [`A CIP-113 cover token for bag ${index + 1} goes to the farmer's wallet`] });
      included(act.txHash, id);
      lastFarmerTx = act.txHash;
    }
    ctx.farmerUtxos = farmerPayer ?? [];

    // 5. Weather cover for both bags (when the weather part is wired).
    // Optional steps: a failure is shown on the step and the journey goes on.
    let weatherIssued = false;
    if (deps.weatherIssue) {
      step("weather", { status: "running", note: "Adding weather cover for the farm's area…" });
      try {
        const hash = await deps.weatherIssue(ctx);
        weatherIssued = Boolean(hash);
        const detail = ["5 tUSD per bag if under 20 mm of rain falls in the farm's area", "Paid when 2 of the 3 committee members each sign a reading under 20 mm"];
        step("weather", { status: hash ? "sent" : "skipped", txHash: hash, note: hash ? "Sent" : "Not available", detail: hash ? detail : undefined });
        if (hash) included(hash, "weather");
      } catch (e) {
        on.step("weather", { status: "failed", note: `Skipped: ${e instanceof Error ? e.message : String(e)}` });
      }
    } else step("weather", { status: "skipped", note: "Not available on this server" });

    // 7. Claim bag 1 once its window opens, with a sample photo.
    const activatedAt = ctx.activatedAt!;
    await untilChain("claim", activatedAt + terms.claimFromMs + 1_000, "Claims open when bag 1's activation is in a block…");
    // The farmer's last activation must be in a block (its change is at the farmer's address).
    await deps.waitForTx(lastFarmerTx, farmer.address);

    // 6. Try to move the cover: the CIP-113 rules refuse (nothing is sent).
    if (deps.tryTransfer) {
      step("transfer", { status: "running", note: "Trying to move bag 1's cover to another wallet…" });
      try {
        const why = await deps.tryTransfer(ctx);
        step("transfer", { status: "done", note: "Refused by the contract", detail: [why] });
      } catch (e) {
        on.step("transfer", { status: "failed", note: `Could not check: ${e instanceof Error ? e.message : String(e)}` });
      }
    } else step("transfer", { status: "skipped" });
    step("claim", { status: "running", note: "Sending a field photo to the committee…" });
    let verdict: ClaimResult | undefined;
    for (let attempt = 0; attempt < 5 && !verdict; attempt++) {
      try {
        verdict = await deps.claim({ batchName, index: 0, farmerAddress: farmer.address, photo: await deps.photo() });
      } catch (e) {
        if (attempt === 4) throw e;
        await deps.sleep(5_000);
      }
    }
    // The committee's cards replace the flat reasons when the answer has them.
    const reasons = (v?: ClaimResult) => (v?.committee ? undefined : v?.reasons);
    if (!verdict || !canPay(verdict, Date.now())) {
      step("claim", { status: "failed", note: "Sent to manual review", detail: reasons(verdict), claim: verdict });
      throw new Error("The committee sent the claim to manual review, so the demo stops here.");
    }
    const signed = verdict.committee ? quorumLine(verdict.committee, verdict.votes ?? []) : "Approved and signed";
    step("claim", { status: "done", note: signed, detail: reasons(verdict), claim: verdict });

    // 8. Get paid: 12 tUSD now, 8 tUSD vesting.
    step("pay", { status: "running", note: "Paying from the company's deposit…" });
    const pay = await asFarmer.pay({
      batchName,
      index: 0,
      evidence: verdict.evidence,
      validUntil: verdict.validUntil!,
      votes: verdict.votes!,
      farmerAddress: farmer.address,
    });
    await sendWithRetry(pay, farmer.wallet, { sleep: deps.sleep, landed: deps.landed });
    const paid = [`${verdict.votes!.length} committee signatures checked on chain`, "12 tUSD to the farmer now", "8 tUSD into vesting", "Cover token burned"];
    step("pay", { status: "sent", txHash: pay.txHash, note: "Sent", detail: paid });
    await deps.waitForTx(pay.txHash, farmer.address);
    step("pay", { status: "done", txHash: pay.txHash, note: "In a block", detail: paid });

    // The whole seed lot, from satellites (optional, instant for the demo lot).
    if (deps.lotIndex) {
      step("lot", { status: "running", note: "Reading the demo seed lot's index…" });
      try {
        const lot = await deps.lotIndex();
        if (!lot) step("lot", { status: "skipped", note: "No seed lot on this server" });
        else {
          const score = lot.score === null ? "no score yet" : `score ${lot.score} of 100`;
          step("lot", { status: "done", note: `${STATUS_LABEL[lot.status]}: ${score}`, lot });
        }
      } catch (e) {
        on.step("lot", { status: "failed", note: `Skipped: ${e instanceof Error ? e.message : String(e)}` });
      }
    } else step("lot", { status: "skipped", note: "Not available on this server" });

    // 9. The weather payout arrives by itself (the verifier's keeper pays it).
    if (deps.weatherPaid && weatherIssued) {
      step("weatherPaid", { status: "waiting", note: "Waiting for the rain window to end; the farmer does nothing…" });
      const hash = await deps.weatherPaid(ctx).catch(() => undefined);
      const readings = await deps.weatherReadings?.(ctx).catch(() => undefined);
      step("weatherPaid", {
        status: hash ? "done" : "skipped",
        txHash: hash,
        note: hash ? "Paid automatically" : "No payout seen in time",
        detail: readings?.length ? readings : undefined,
      });
    } else step("weatherPaid", { status: "skipped", note: "Not available on this server" });

    // 10. Collect the vested part.
    const [vesting] = await findVestings(deps.provider, 0, farmer.keyHash);
    if (!vesting) throw new Error("The vesting payout was not found on chain");
    await untilChain("collect", vesting.datum.endTime + 1_000, "The 8 tUSD unlock over one minute…");
    step("collect", { status: "running", note: "Collecting the vested 8 tUSD…" });
    const collect = await deps.builder.build(collectVestingParts(vesting, await deps.chainTime()), { payer: farmer.wallet });
    await sendWithRetry(collect, farmer.wallet, { sleep: deps.sleep, landed: deps.landed });
    await deps.waitForTx(collect.txHash, farmer.address);
    step("collect", { status: "done", txHash: collect.txHash, note: "The farmer has all 20 tUSD" });

    // 11. Bag 2 was never claimed: its cover expires.
    const cover2 = await asFarmer.findCover(batchName, 1, farmer.keyHash);
    await untilChain("expire", cover2.datum.claimUntil + 1_000, "Waiting for bag 2's claim window to end…");
    step("expire", { status: "running", note: "Expiring bag 2's unused cover…" });
    const expire = await asFarmer.expireCover(batchName, 1);
    await sendWithRetry(expire, farmer.wallet, { sleep: deps.sleep, landed: deps.landed });
    await deps.waitForTx(expire.txHash, farmer.address);
    step("expire", { status: "done", txHash: expire.txHash, note: "The cover's ADA is back with the farmer" });

    // 12. The company closes the batch and takes back what is left.
    await untilChain("close", terms.sellBy + terms.claimUntilMs + 1_000, "Waiting for every claim window to end…");
    step("close", { status: "running", note: "Closing the batch…" });
    const close = await asCompany.closeBatch(batchName);
    await sendWithRetry(close, company.wallet, { sleep: deps.sleep, landed: deps.landed });
    await deps.waitForTx(close.txHash, company.address);
    step("close", { status: "done", txHash: close.txHash, note: "140 tUSD back to the company" });
  } catch (e) {
    on.step(current, { status: "failed", note: e instanceof Error ? e.message : String(e) });
    throw e;
  }
}
