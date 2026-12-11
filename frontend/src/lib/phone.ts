import { verifierUrl } from "./chain";

// The phone simulator's calls to the verifier: one USSD request per key press
// of "send", the way a mobile network's gateway would make it, and a demo
// seed bag for the card beside the phone.

export const DIAL = "*384*7#";
export const BOT_LINK = "https://t.me/SeedProof_bot";

export type DemoBag = { code: string; bag: number; batch: string };
type Options = { fetch?: typeof fetch; baseUrl?: string };

/** The verifier may run a whole claim and payout before it answers. */
const DIAL_TIMEOUT_MS = 75_000;
const BAG_TIMEOUT_MS = 15_000;

async function ask(path: string, init: RequestInit, opts: Options, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(`${opts.baseUrl ?? verifierUrl()}${path}`, { ...init, signal: controller.signal });
  } catch {
    if (controller.signal.aborted) throw new Error("The network took too long to answer. Try again.");
    throw new Error("The verifier could not be reached. Check your connection and try again.");
  } finally {
    clearTimeout(timer);
  }
  const body = (await res.json().catch(() => undefined)) as { error?: unknown } | undefined;
  if (!res.ok) {
    throw new Error(typeof body?.error === "string" ? body.error : `The verifier had a problem (error ${res.status}). Try again.`);
  }
  return body;
}

/** The menu's reply ("CON …" or "END …") to `text`, the session's inputs joined by "*". */
export async function dialUssd(input: { sessionId: string; phone: string; text: string }, opts: Options = {}): Promise<string> {
  const body = (await ask(
    "/api/phone/ussd",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
    opts,
    DIAL_TIMEOUT_MS,
  )) as { reply?: unknown } | undefined;
  const reply = body?.reply;
  if (typeof reply !== "string" || !/^(CON|END) /.test(reply)) throw new Error("The verifier sent an answer this phone cannot read");
  return reply;
}

export async function fetchDemoBag(opts: Options = {}): Promise<DemoBag> {
  const bag = (await ask("/api/phone/bag", {}, opts, BAG_TIMEOUT_MS)) as Partial<DemoBag> | undefined;
  if (typeof bag?.code !== "string" || typeof bag.bag !== "number" || typeof bag.batch !== "string") {
    throw new Error("The verifier sent a seed bag this page cannot read");
  }
  return { code: bag.code, bag: bag.bag, batch: bag.batch };
}

/** A made-up Ugandan mobile number for this browser's demo phone. */
export function newDemoPhone(): string {
  const digits = crypto.getRandomValues(new Uint8Array(8));
  return `+2567${Array.from(digits, (d) => d % 10).join("")}`;
}

export const newSessionId = (): string => crypto.randomUUID();

/** Text with its web links marked, so the screen can make them clickable. */
export function splitLinks(text: string): { text: string; href?: string }[] {
  return text
    .split(/(https:\/\/[^\s)]+)/)
    .filter(Boolean)
    .map((part) => (part.startsWith("https://") ? { text: part, href: part } : { text: part }));
}
