import { DEMO_BAGS, type StepId, type StepState, type StepStatus } from "./autoplay";
import type { ClaimResult } from "./claim";
import { parseLot } from "./lots";
import type { StoredTerms } from "./session";

// The replay: one real preprod run, recorded from the live demo, played back
// in about a minute through the same screen. Nothing here is made up: every
// state and transaction hash is what the runner reported during that run.

/** The demo's 13 steps, in the order they happen. */
export const STEP_IDS: readonly StepId[] = [
  "fund",
  "register",
  "activate1",
  "activate2",
  "weather",
  "transfer",
  "claim",
  "pay",
  "lot",
  "weatherPaid",
  "collect",
  "expire",
  "close",
];

export type Steps = Partial<Record<StepId, StepState>>;

/** What the screen shows that is not in the steps. */
export type RunFacts = {
  batchName: string;
  farmerAddress: string;
  terms: StoredTerms;
  /** When bag 1's cover was activated (POSIX ms). */
  activatedAt: number;
  /** When bag 1's claim window ends (POSIX ms). */
  claimUntil: number;
};

export type RecordedRun = RunFacts & {
  version: 1;
  /** When the live run started (POSIX ms). */
  recordedAt: number;
  /** How long the live run took (ms). */
  durationMs: number;
  /** Each step's last state, as the runner reported it. */
  steps: Record<StepId, StepState>;
};

const FINISHED: ReadonlySet<StepStatus | undefined> = new Set(["done", "skipped"]);

/** The recording of a finished live run, or undefined unless every step is done or skipped. */
export function recordRun(live: { steps: Steps; facts: Partial<RunFacts>; startedAt: number; endedAt: number }): RecordedRun | undefined {
  const { steps, facts } = live;
  const { batchName, farmerAddress, terms, activatedAt, claimUntil } = facts;
  if (!batchName || !farmerAddress || !terms || activatedAt === undefined || claimUntil === undefined) return undefined;
  if (!STEP_IDS.every((id) => FINISHED.has(steps[id]?.status))) return undefined;
  return {
    version: 1,
    recordedAt: live.startedAt,
    durationMs: live.endedAt - live.startedAt,
    batchName,
    farmerAddress,
    terms,
    activatedAt,
    claimUntil,
    steps: steps as Record<StepId, StepState>,
  };
}

// ---------- reading a recorded run ----------

function need(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(`The recorded run can't be read: ${what}.`);
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isStrs = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);
const optional = <T>(v: unknown, is: (v: unknown) => v is T): v is T | undefined => v === undefined || is(v);
const isHash = (v: unknown): v is string => isStr(v) && /^[0-9a-f]{64}$/i.test(v);
const isUnits = (v: unknown): v is string => isStr(v) && /^\d+$/.test(v);
const STATUSES: readonly unknown[] = ["waiting", "running", "sent", "done", "skipped", "failed"];
const VOTES: readonly unknown[] = ["approve", "reject", "abstain"];

function parseTerms(v: unknown): StoredTerms {
  need(isObj(v), "the batch terms are missing");
  const { payoutPerBag, upfrontPerBag, vestMs, sellBy, claimFromMs, claimUntilMs } = v;
  need(isUnits(payoutPerBag) && isUnits(upfrontPerBag), "the batch amounts are not whole numbers");
  need(isNum(vestMs) && isNum(sellBy) && isNum(claimFromMs) && isNum(claimUntilMs), "the batch times are missing");
  return { payoutPerBag, upfrontPerBag, vestMs, sellBy, claimFromMs, claimUntilMs };
}

const isMember = (m: unknown): boolean =>
  isObj(m) && [0, 1, 2].includes(m.member as number) && isStr(m.name) && VOTES.includes(m.vote) && isStrs(m.reasons);

/** The parts of a verifier answer the screen reads, checked; the rest is kept as recorded. */
function parseClaim(v: unknown, id: StepId): ClaimResult {
  const what = `the claim in step "${id}" is not complete`;
  need(isObj(v), what);
  const { decision, reasons, evidence, validUntil, committee, votes } = v;
  need(isStr(v.id) && (decision === "approved" || decision === "manual_review") && isStrs(reasons) && isStr(evidence), what);
  need(optional(validUntil, isNum), what);
  need(committee === undefined || (isObj(committee) && isNum(committee.quorum) && Array.isArray(committee.members) && committee.members.every(isMember)), what);
  need(votes === undefined || (Array.isArray(votes) && votes.every((x) => isObj(x) && Number.isInteger(x.member) && isStr(x.signature))), what);
  const { field } = v;
  need(field === undefined || (isObj(field) && isNum(field.lat) && isNum(field.lon)), what);
  return v as ClaimResult;
}

function parseStep(v: unknown, id: StepId): StepState {
  need(isObj(v), `step "${id}" is missing`);
  const { status, note, txHash, opensAt, detail, claim, lot } = v;
  need(STATUSES.includes(status), `step "${id}" has no status`);
  need(optional(note, isStr), `step "${id}" has a note that is not text`);
  need(optional(txHash, isHash), `step "${id}" has a transaction hash that is not one`);
  need(optional(opensAt, isNum), `step "${id}" has an opening time that is not one`);
  need(optional(detail, isStrs), `step "${id}" has details that are not text`);
  let parsedLot: StepState["lot"];
  try {
    parsedLot = lot === undefined ? undefined : parseLot(lot);
  } catch {
    need(false, `the seed lot in step "${id}" is not complete`);
  }
  return {
    status: status as StepStatus,
    ...(note === undefined ? {} : { note }),
    ...(txHash === undefined ? {} : { txHash }),
    ...(opensAt === undefined ? {} : { opensAt }),
    ...(detail === undefined ? {} : { detail }),
    ...(claim === undefined ? {} : { claim: parseClaim(claim, id) }),
    ...(parsedLot === undefined ? {} : { lot: parsedLot }),
  };
}

/** A recorded run from JSON; throws a plain message when anything is missing or wrong. */
export function parseRecordedRun(v: unknown): RecordedRun {
  need(isObj(v), "it is not a recorded run");
  const { version, recordedAt, durationMs, batchName, farmerAddress, activatedAt, claimUntil, steps } = v;
  need(version === 1, "it was made by another version of this app");
  need(isNum(recordedAt) && isNum(durationMs), "the run's times are missing");
  need(isStr(batchName) && isStr(farmerAddress), "the batch or the farmer is missing");
  need(isNum(activatedAt) && isNum(claimUntil), "the cover's times are missing");
  const terms = parseTerms(v.terms);
  need(isObj(steps), "the steps are missing");
  const parsed = Object.fromEntries(STEP_IDS.map((id) => [id, parseStep(steps[id], id)])) as Record<StepId, StepState>;
  return { version: 1, recordedAt, durationMs, batchName, farmerAddress, terms, activatedAt, claimUntil, steps: parsed };
}

/**
 * The recorded run the site ships, or undefined when there is none yet.
 * Throws when the file is there but can't be read.
 */
export async function loadRecordedRun(fetchFn: typeof fetch = fetch, base: string = import.meta.env.BASE_URL): Promise<RecordedRun | undefined> {
  const reply = await fetchFn(`${base}replay/run.json`);
  // The dev server answers a missing file with index.html, so look at the type too.
  if (!reply.ok || !(reply.headers.get("content-type") ?? "").includes("json")) return undefined;
  const body: unknown = await reply.json().catch(() => need(false, "it is not JSON"));
  return parseRecordedRun(body);
}

// ---------- the schedule: about 60 s for the whole run ----------

/** Seconds each step stays on screen. The three told as a story get longer. */
export const REPLAY_SECONDS: Record<StepId, number> = {
  fund: 3,
  register: 4,
  activate1: 4,
  activate2: 3,
  weather: 3,
  transfer: 10,
  claim: 8,
  pay: 6,
  lot: 5,
  weatherPaid: 4,
  collect: 3,
  expire: 3,
  close: 4,
};

const DURATIONS = STEP_IDS.map((id) => REPLAY_SECONDS[id] * 1000);
export const REPLAY_TOTAL_MS = DURATIONS.reduce((a, b) => a + b, 0);

/** When step `index` starts in the replay (ms from the start). */
export const replayStartMs = (index: number): number => DURATIONS.slice(0, index).reduce((a, b) => a + b, 0);

/** Which step is on screen `elapsedMs` into the replay, and how far through it (0 to 1). */
export function replayAt(elapsedMs: number): { index: number; progress: number; done: boolean } {
  let start = 0;
  for (const [index, ms] of DURATIONS.entries()) {
    if (elapsedMs < start + ms) return { index, progress: Math.max(0, elapsedMs - start) / ms, done: false };
    start += ms;
  }
  return { index: DURATIONS.length - 1, progress: 1, done: true };
}

/** 14_000 → "0:14". */
export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The run as it stood at step `index`: later steps have not happened yet. */
export const stepsUpTo = (steps: Steps, index: number): Steps =>
  Object.fromEntries(STEP_IDS.slice(0, index + 1).flatMap((id) => (steps[id] ? [[id, steps[id]]] : [])));

// ---------- where the batch's money is ----------

export type Money = { locked: bigint; vesting: bigint; paid: bigint; back: bigint };

/** A step whose transaction was sent counts: the screen shows it the moment it is sent. */
export const happened = (s?: StepState): boolean => s?.status === "sent" || s?.status === "done";

/** The batch deposit: locked, vesting, paid to the farmer, and back with the company once closed. */
export function moneyOf(steps: Steps, terms: { payoutPerBag: bigint; upfrontPerBag: bigint }): Money {
  if (!happened(steps.register)) return { locked: 0n, vesting: 0n, paid: 0n, back: 0n };
  const deposit = terms.payoutPerBag * BigInt(DEMO_BAGS);
  const paidOut = happened(steps.pay) ? terms.payoutPerBag : 0n;
  const paid = !happened(steps.pay) ? 0n : happened(steps.collect) ? terms.payoutPerBag : terms.upfrontPerBag;
  const back = happened(steps.close) ? deposit - paidOut : 0n;
  return { locked: deposit - paidOut - back, vesting: paidOut - paid, paid, back };
}
