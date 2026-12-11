import type { BatchTerms } from "devex-hackathon-off-chain";

import type { ClaimResult } from "./claim";

// What survives a page refresh, in localStorage: the demo wallets' words, the
// batches this browser registered (with their labels), the claims the
// verifier answered, and every transaction sent. Covers, vesting and balances
// are always read back from the chain.

export const SESSION_KEY = "seedproof.session.v1";

/** BatchTerms with the bigints as strings, so it fits in JSON. */
export type StoredTerms = Omit<BatchTerms, "payoutPerBag" | "upfrontPerBag"> & {
  payoutPerBag: string;
  upfrontPerBag: string;
};
export type BatchRecord = { name: string; labels: string[]; terms: StoredTerms; txHash: string; at: number; closedTx?: string };
export type Activity = { label: string; txHash: string; at: number };
export type Session = {
  demo?: { company: string[]; farmer: string[] };
  /** The tap transaction that funded the demo wallets. */
  tapTx?: string;
  batches: BatchRecord[];
  activity: Activity[];
  /** Verifier answers, by `${batchName}:${index}`. */
  claims: Record<string, ClaimResult>;
};

export const emptySession = (): Session => ({ batches: [], activity: [], claims: {} });

export const toStoredTerms = (t: BatchTerms): StoredTerms => ({
  ...t,
  payoutPerBag: t.payoutPerBag.toString(),
  upfrontPerBag: t.upfrontPerBag.toString(),
});
export const fromStoredTerms = (t: StoredTerms): BatchTerms => ({
  ...t,
  payoutPerBag: BigInt(t.payoutPerBag),
  upfrontPerBag: BigInt(t.upfrontPerBag),
});

const isWords = (v: unknown) => Array.isArray(v) && v.length >= 12 && v.every((w) => typeof w === "string");

function isSession(v: unknown): v is Session {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  if (!Array.isArray(s.batches) || !Array.isArray(s.activity)) return false;
  if (typeof s.claims !== "object" || s.claims === null) return false;
  if (s.demo !== undefined) {
    const d = s.demo as Record<string, unknown>;
    if (typeof d !== "object" || d === null || !isWords(d.company) || !isWords(d.farmer)) return false;
  }
  return true;
}

export function loadSession(storage: Storage): Session {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(SESSION_KEY) ?? "null");
    return isSession(parsed) ? parsed : emptySession();
  } catch {
    return emptySession();
  }
}

export function saveSession(storage: Storage, s: Session): void {
  storage.setItem(SESSION_KEY, JSON.stringify(s));
}
