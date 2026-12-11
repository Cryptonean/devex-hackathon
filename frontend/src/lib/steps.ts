import type { BuiltTx } from "@meshsdk/core";
import { type BatchTerms, waitForTx } from "devex-hackathon-off-chain";

import { getProvider } from "./chain";
import type { Activity } from "./session";
import type { RoleWallet } from "./wallets";

// Every chain action runs the same way: build, sign, submit, wait until the
// indexer shows it. Errors come back as plain sentences.

/** Preprod's latest block lags the clock: open chain-checked steps this much late. */
export const CHAIN_LAG_MS = 30_000;
const CONFIRM_TIMEOUT_MS = 180_000;

export type Gate = { state: "early" | "open" | "closed"; at?: number };

/** Whether a step may run at `now`: before `opensAt` it is early, from `closesAt` it is closed. */
export function gate(now: number, opensAt?: number, closesAt?: number): Gate {
  if (opensAt !== undefined && now < opensAt) return { state: "early", at: opensAt };
  if (closesAt !== undefined && now >= closesAt) return { state: "closed", at: closesAt };
  return closesAt === undefined ? { state: "open" } : { state: "open", at: closesAt };
}

/** The quick demo batch: 8 bags, 20 tUSD each, 12 of it at once, the rest over 5 minutes. */
export function quickDemoTerms(now: number): BatchTerms {
  return {
    payoutPerBag: 20_000_000n,
    upfrontPerBag: 12_000_000n,
    vestMs: 5 * 60_000,
    claimFromMs: 60_000,
    claimUntilMs: 10 * 60_000,
    sellBy: now + 10 * 60_000,
  };
}

// Messages FurrowContract (and our own code) already writes for people.
const PLAIN = [
  /already used/,
  /does not belong/,
  /not found/,
  /^No bag/,
  /no active cover/,
  /Claims open at/,
  /claim window has closed/,
  /only after/,
  /^Only the/,
  /paused/,
  /verdict/i,
  /sell-by/,
  /^The (payout|upfront|vesting|batch|farmer|wallet)/,
  /^Claims? (must|times)/,
  /^A batch has/,
  /^(The )?[Vv]erifier/,
  /^Enter /,
  /: enter a number/,
  /^Too little time/,
  /^This wallet/,
  /^That address/,
  /^Switch your wallet/,
  /not confirmed in time/,
];

type MeshError = { code?: string; details?: { unit?: string } };

export function plainError(e: unknown): string {
  const { code, details } = (typeof e === "object" && e !== null ? e : {}) as MeshError;
  const message = e instanceof Error ? e.message : String(e);
  switch (code) {
    case "INSUFFICIENT_FUNDS":
      return details?.unit === "lovelace" ? "This wallet needs more test ADA" : "This wallet needs more tUSD";
    case "INSUFFICIENT_COLLATERAL":
    case "INVALID_COLLATERAL":
      return "This wallet needs a separate coin of about 5 test ADA to use as collateral";
    case "SIGN_DECLINED":
      return "The wallet did not sign. Nothing was sent.";
    case "PROVIDER_FAILED":
      return "The chain provider did not answer. Try again in a moment.";
    case "REJECTED":
      return `The chain refused this transaction: ${message}`;
    case "EXPIRED":
    case "NOT_YET_VALID":
      return "The chain's time moved on while this was being sent. Try again.";
  }
  if (/No UTxOs found/i.test(message)) return "This wallet has no funds yet. Fund it first (Start demo funds both demo wallets).";
  if (PLAIN.some((p) => p.test(message))) return message;
  return `Something went wrong: ${message}`;
}

// A transaction submitted but not seen yet, by step key: a retry waits for it
// again instead of building a second one.
const pending = new Map<string, string>();

export async function runTx(
  build: () => Promise<BuiltTx>,
  opts: {
    key: string;
    wallet: RoleWallet;
    label: string;
    onActivity: (a: Activity) => void;
    /** What is happening now, in a few words, for the screen. */
    onStage?: (stage: string, txHash?: string) => void;
  },
): Promise<string> {
  const stage = opts.onStage ?? (() => {});
  const known = pending.get(opts.key);
  try {
    let hash = known;
    if (!hash) {
      stage("Building the transaction and checking it against the chain…");
      const built = await build();
      stage(opts.wallet.kind === "browser" ? "Sign in your wallet…" : "Signing with the demo wallet…");
      await built.sign();
      stage("Sending…");
      await built.submit();
      hash = built.txHash;
      pending.set(opts.key, hash);
      opts.onActivity({ label: opts.label, txHash: hash, at: Date.now() });
    }
    stage("Waiting for the chain… about 20–60 seconds", hash);
    await waitForTx(getProvider(), hash, opts.wallet.address, CONFIRM_TIMEOUT_MS);
    pending.delete(opts.key);
    return hash;
  } catch (e) {
    // A second wait that also times out gives up on that transaction.
    if (known) pending.delete(opts.key);
    throw new Error(plainError(e));
  }
}
