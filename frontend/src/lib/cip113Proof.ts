import {
  type Data,
  deserializeAddress,
  guard,
  mConStr0,
  output,
  type PartEntry,
  type Payer,
  type PlutusScriptInput,
  type RedeemerContext,
  referenceInput,
  spend,
  TxBuilder,
  type TxWallet,
  type UTxO,
  withdrawal,
} from "@meshsdk/core";
import {
  cip113Wallet,
  type CoverDatum,
  coverDatumData,
  coverLogic,
  type Covers,
  decodeCoverDatum,
  type FurrowContract,
  type FurrowProvider,
  nodeFor,
  nodesOf,
  registryAddress,
} from "devex-hackathon-off-chain";

// The CIP-113 proof the app shows: build (never submit) a real transfer of a
// cover through the CIP-113 core, let Mesh's local evaluator run the scripts,
// and report the refusal. The parts mirror the transfer attempt in
// off-chain/src/furrow/furrow.integration.test.ts.

/** A placeholder buyer: the transfer tries to move the cover to this key's CIP-113 wallet. */
export const DEMO_BUYER_KEY_HASH = "b0".repeat(28);

export const cardanoscan = {
  token: (policy: string, name: string) => `https://preprod.cardanoscan.io/token/${policy}${name}`,
  address: (address: string) => `https://preprod.cardanoscan.io/address/${address}`,
};

// The three CIP-113 core redeemers, as @contracts-library/meshjs 0.2.0 encodes
// them (cip113/data.js). The frontend does not depend on that package, so they
// are written out here; cip113Proof.test.ts checks them against it.
/** `BaseSpendRedeemer { params_idx, wdrl_idx }`. */
export const baseSpendRedeemer = (paramsIdx: number, wdrlIdx: number): Data => mConStr0([paramsIdx, wdrlIdx]);
/** Dispatcher arm `TransferAct`. */
export const transferAct = (): Data => mConStr0([]);
/** `TransferRedeemer [TokenExists { node_idx }]`. */
export const transferRedeemer = (nodeIdxs: number[]): Data => mConStr0([nodeIdxs.map((i) => mConStr0([i]))]);

/**
 * Index of `programmable_logic_global` among the withdrawals, in ledger order.
 * All of them are script credentials, so the order is bytewise by hash.
 */
export function plgIndex(withdrawalHashes: string[], plgHash: string): number {
  const sorted = withdrawalHashes.map((h) => h.toLowerCase()).sort();
  const i = sorted.indexOf(plgHash.toLowerCase());
  if (i === -1) throw new Error("programmable_logic_global is not among the withdrawals");
  return i;
}

export interface TransferAttempt {
  /** The cover UTxO in the farmer's CIP-113 wallet. */
  cover: UTxO;
  /** The cover token's registry node. */
  node: UTxO;
  farmer: string;
  /** Key hash whose CIP-113 wallet would receive the cover. */
  toKeyHash: string;
}

/**
 * A cover transfer through the core's transfer path: the PLB spend with the
 * farmer's consent, the dispatcher (TransferAct), the core transfer delegate,
 * and Furrow as the cover's transfer logic. Furrow refuses it.
 */
export function transferParts(c: Covers, a: TransferAttempt): PartEntry[] {
  const { core, refs } = c.core;
  const wdrlIdx = plgIndex([core.programmableLogicGlobalHash, core.transferHash, c.furrowHash], core.programmableLogicGlobalHash);
  const w0 = (script: PlutusScriptInput, data: Data | ((tx: RedeemerContext) => Data)) =>
    withdrawal.plutus({ script, redeemer: { data }, amount: 0n });
  return [
    spend.plutus({
      utxo: a.cover,
      script: core.programmableLogicBase,
      redeemer: { data: (tx) => baseSpendRedeemer(tx.referenceInput(refs.protocolParams), wdrlIdx) },
    }),
    w0(core.programmableLogicGlobal, transferAct()),
    w0(core.transfer, (tx) => transferRedeemer([tx.referenceInput(a.node)])),
    w0(c.furrow, coverLogic.followBatch()),
    output({
      address: cip113Wallet(c.core, a.toKeyHash),
      value: Object.fromEntries(a.cover.output.amount.map((x) => [x.unit, BigInt(x.quantity)])),
      datum: { type: "inline", data: coverDatumData(decodeCoverDatum(a.cover.output.plutusData!)) },
    }),
    guard.pubKey({ keyHash: a.farmer }),
    referenceInput({ utxo: refs.protocolParams }),
    referenceInput({ utxo: a.node }),
  ];
}

/** The cover token's registry node, fresh from the chain. */
export async function fetchCoverNode(provider: FurrowProvider, c: Covers): Promise<UTxO> {
  const utxos = await provider.fetchAddressUTxOs(registryAddress(c.core));
  return nodeFor(nodesOf(c.core, utxos), c.coverPolicy).utxo;
}

export type TransferOutcome =
  /** `script`: hash of the script that failed, when the evaluator names it. */
  | { kind: "refused"; line: string; script?: string; detail: string }
  /** The evaluator accepted it. Never expected; nothing is submitted either way. */
  | { kind: "built" }
  /** It failed before the scripts ran (no ADA for fees, provider down, ...). */
  | { kind: "failed"; message: string };

const SCRIPT_FAILURE = /EVALUATION_FAILED|evaluat|script|validator|budget|redeemer/i;

/** Every message in an error and its causes, outermost first. */
function messagesOf(error: unknown): string[] {
  const out: string[] = [];
  for (let e: unknown = error, depth = 0; e !== undefined && e !== null && depth < 8; depth++) {
    if (e instanceof Error) {
      out.push(e.message);
      e = (e as { cause?: unknown }).cause;
    } else {
      out.push(typeof e === "string" ? e : JSON.stringify(e));
      break;
    }
  }
  return out;
}

/** Sort a build error into a script refusal (with its most telling line) or another failure. */
export function explainFailure(error: unknown): TransferOutcome {
  const code = (error as { code?: unknown } | null)?.code;
  const detail = messagesOf(error).join("\n");
  if (code !== "EVALUATION_FAILED" && !SCRIPT_FAILURE.test(detail)) return { kind: "failed", message: detail };
  const lines = [...new Set(detail.split(/\\n|\n/).map((l) => l.trim()).filter(Boolean))];
  const line = lines.find((l) => /failed/i.test(l)) ?? lines[0] ?? "Script failed";
  const script = /script:\s*([0-9a-f]{56})/i.exec(detail)?.[1]?.toLowerCase();
  return { kind: "refused", line: line.slice(0, 300), script, detail: lines.join("\n").slice(0, 4000) };
}

/**
 * Build the transfer with `payer` paying fees and collateral, and return how
 * it ended. Never signs, never submits.
 */
export async function tryMoveCover(input: {
  contract: Pick<FurrowContract, "covers">;
  provider: FurrowProvider;
  /** Who pays fees and collateral: the farmer's wallet, or any funded address (it is never signed). */
  payer: Payer;
  attempt: Omit<TransferAttempt, "node">;
}): Promise<TransferOutcome> {
  const { contract, provider, payer, attempt } = input;
  let parts: PartEntry[];
  try {
    const node = await fetchCoverNode(provider, contract.covers);
    parts = transferParts(contract.covers, { ...attempt, node });
  } catch (e) {
    return { kind: "failed", message: messagesOf(e).join("\n") };
  }
  try {
    await new TxBuilder({ network: "preprod", provider }).build(parts, { payer });
    return { kind: "built" };
  } catch (e) {
    return explainFailure(e);
  }
}

/**
 * A farmer's key hash from what a lender pastes: a 56-hex key hash, the
 * farmer's own address, or the farmer's CIP-113 wallet (PLB + farmer's stake key).
 */
export function farmerKeyHashFrom(text: string, plbHash: string): string {
  const t = text.trim();
  if (/^[0-9a-fA-F]{56}$/.test(t)) return t.toLowerCase();
  if (!/^addr(_test)?1[0-9a-z]+$/.test(t)) throw new Error("Paste a preprod address (addr_test1…) or a 56-character key hash");
  let parts: ReturnType<typeof deserializeAddress>;
  try {
    parts = deserializeAddress(t);
  } catch {
    throw new Error("This is not a valid address");
  }
  if (parts.scriptHash === plbHash) {
    if (!parts.stakeCredentialHash) throw new Error("This CIP-113 wallet has no owner key");
    return parts.stakeCredentialHash;
  }
  if (!parts.pubKeyHash) throw new Error("This address belongs to a script, not to a farmer's key");
  return parts.pubKeyHash;
}

export interface CoverSummary {
  batch: string;
  bag: number;
  claimUntil: number;
}

/** "This farmer holds 1 active Seedproof cover: bag 3 of batch 2119…6aaa." */
export function lenderSentence(covers: CoverSummary[], shortBatch: (b: string) => string): string {
  if (covers.length === 0) return "This farmer holds no active Seedproof cover.";
  const bags = covers.map((c) => `bag ${c.bag + 1} of batch ${shortBatch(c.batch)}`).join("; ");
  return `This farmer holds ${covers.length} active Seedproof cover${covers.length === 1 ? "" : "s"}: ${bags}.`;
}

/**
 * A stand-in wallet for read-only views (the lender check, the registry):
 * FurrowContract needs one, but reading covers never uses it.
 */
export const READ_ONLY_WALLET = {
  getChangeAddress: () => Promise.reject(new Error("Read-only view: connect a wallet to build transactions")),
  getUtxos: () => Promise.reject(new Error("Read-only view: connect a wallet to build transactions")),
} as unknown as TxWallet;

/** Date and time, for datums that can be days old. */
export const fmtDateTime = (ms: number): string =>
  new Date(ms).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export type { CoverDatum };
