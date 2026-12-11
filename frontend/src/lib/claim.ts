import { verifierUrl } from "./chain";
import type { Committee, Vote } from "./committee";

// Talking to the verifier: the demo tap and claims. Every failure becomes a
// plain sentence the screen can show next to a Retry button.

export type ClaimResult = {
  id: string;
  decision: "approved" | "manual_review";
  reasons: string[];
  evidence: string;
  /** The single-key verdict of earlier verifiers; the committee sends `votes`. */
  verdict?: string;
  validUntil?: number;
  /** How each of the three members voted (absent in answers stored before the committee). */
  committee?: Committee;
  /** The approving members' signatures, ascending by member: what `pay` needs. */
  votes?: Vote[];
  /** The field the checks were about, when the verifier says. */
  field?: { lat: number; lon: number; source?: "pin" | "demo" };
};

export const UNREADABLE = "The verifier sent an answer this app cannot read";

export type ClaimInput = {
  batchName: string;
  index: number;
  farmerAddress: string;
  photo: Blob;
  location?: { lat: number; lon: number };
};

export type VerifierOptions = { fetch?: typeof fetch; baseUrl?: string; timeoutMs?: number };

const CLAIM_TIMEOUT_MS = 60_000; // the photo check alone may take up to 35 s
const TAP_TIMEOUT_MS = 240_000; // the tap waits for its transaction to confirm
const MAX_PHOTO_SIDE = 1600;

export async function askVerifier<T>(path: string, init: RequestInit, opts: VerifierOptions, timeoutMs: number): Promise<T> {
  const doFetch = opts.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? timeoutMs);
  let reply: Response;
  try {
    reply = await doFetch(`${opts.baseUrl ?? verifierUrl()}${path}`, { ...init, signal: controller.signal });
  } catch (e) {
    if (controller.signal.aborted) throw new Error("The verifier took too long to answer. Try again.");
    throw new Error("The verifier could not be reached. Check your connection and try again.");
  } finally {
    clearTimeout(timer);
  }
  let body: unknown;
  try {
    body = await reply.json();
  } catch {
    body = undefined;
  }
  const error = (body as { error?: unknown } | undefined)?.error;
  if (!reply.ok) {
    if (typeof error === "string" && error) throw new Error(error);
    throw new Error(`The verifier had a problem (error ${reply.status}). Try again in a moment.`);
  }
  if (body === undefined) throw new Error(UNREADABLE);
  return body as T;
}

const isVote = (v: unknown): v is Vote =>
  Number.isInteger((v as Vote)?.member) && /^[0-9a-f]+$/i.test(String((v as Vote)?.signature ?? ""));

export async function submitClaim(input: ClaimInput, opts: VerifierOptions = {}): Promise<ClaimResult> {
  const form = new FormData();
  form.set("batchName", input.batchName);
  form.set("index", String(input.index));
  form.set("farmerAddress", input.farmerAddress);
  form.set("photo", input.photo, "photo.jpg");
  if (input.location) {
    form.set("lat", String(input.location.lat));
    form.set("lon", String(input.location.lon));
  }
  const result = await askVerifier<ClaimResult>("/api/claims", { method: "POST", body: form }, opts, CLAIM_TIMEOUT_MS);
  if (result.decision !== "approved" && result.decision !== "manual_review") throw new Error(UNREADABLE);
  if (result.votes !== undefined && !(Array.isArray(result.votes) && result.votes.every(isVote))) throw new Error(UNREADABLE);
  if (result.committee !== undefined && !Array.isArray(result.committee?.members)) throw new Error(UNREADABLE);
  return result;
}

/** The tap's answer: its transaction, and its signed bytes when the verifier sends them (for chaining). */
export type TapResult = { txHash: string; cbor?: string };

/** Ask the verifier's tap to fund both demo wallets. */
export async function requestTapTx(to: { company: string; farmer: string }, opts: VerifierOptions = {}): Promise<TapResult> {
  const result = await askVerifier<TapResult>(
    "/api/tap",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(to) },
    opts,
    TAP_TIMEOUT_MS,
  );
  if (!/^[0-9a-f]{64}$/i.test(result.txHash ?? "")) throw new Error(UNREADABLE);
  return { txHash: result.txHash, cbor: typeof result.cbor === "string" ? result.cbor : undefined };
}

/** Ask the verifier's tap to fund both demo wallets; its transaction hash. */
export async function requestTap(to: { company: string; farmer: string }, opts: VerifierOptions = {}): Promise<string> {
  return (await requestTapTx(to, opts)).txHash;
}

/**
 * Scale a photo down to at most 1600 px on its longest side, as JPEG. A photo
 * already that small is sent as it is (sample photos keep their exact bytes,
 * which the verifier knows by hash).
 */
export async function shrinkPhoto(photo: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(photo);
  const scale = MAX_PHOTO_SIDE / Math.max(bitmap.width, bitmap.height);
  if (scale >= 1) {
    bitmap.close();
    return photo;
  }
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not read this photo"))), "image/jpeg", 0.85),
  );
}
