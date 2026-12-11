import { messageOf } from "../http.js";
import { DEMO_FARM } from "../location.js";
import { location } from "../validate.js";

// The phone menu, as a USSD gateway sees it. Every request carries the
// session's inputs so far joined by "*" ("" on the first screen, then "1",
// then "1*12345678"), and every reply starts with "CON " (wait for more input)
// or "END " (the session is over). The menu keeps no session state: what to
// show follows from the text alone. Chain work goes through `MenuActions`.
// Work that takes longer than the gateway waits goes on in the background,
// and its reply is shown the next time the farmer picks "2 My covers".

export const DIAL = "*384*7#";

/** Cardanoscan's page for a preprod transaction. */
export const txLink = (hash: string): string => `https://preprod.cardanoscan.io/transaction/${hash}`;

export type LatLon = { lat: number; lon: number };

/** A cover held by a phone wallet. Times are POSIX ms. */
export type PhoneCover = {
  batchName: string;
  index: number;
  opensAt: number;
  closesAt: number;
  /** tUSD paid at once on an approved claim, in millionths. */
  upfront: bigint;
};

/** `demo`: the checks used the demo farm's stored season, not the farmer's own field. */
export type ClaimOutcome =
  | { paid: true; amount: bigint; txHash: string; demo: boolean }
  | { paid: false; approvals: number; rejects: number; quorum: number; demo: boolean };

/** What the menu asks of the rest of the verifier, for the phone user `user`. */
export type MenuActions = {
  /** Activate the bag with this demo code; resolves once the tx is submitted. `rain`: the payout of the rain cover issued with it. */
  activate(user: string, code: string): Promise<{ txHash: string; index: number; rain?: bigint }>;
  covers(user: string): Promise<PhoneCover[]>;
  /** Send a claim to the verifier committee, and pay it when approved. */
  claim(user: string, cover: PhoneCover): Promise<ClaimOutcome>;
  setField(user: string, at: LatLon): Promise<void>;
  /** Whether the user's claims are judged on the demo farm's stored season (no field pin, or the demo farm's). */
  usesDemoField(user: string): boolean;
};

/** An error whose message is fit to show on the phone as it is. */
export class PhoneError extends Error {}

/** A transaction was sent, but its submission failed: it may still land on chain. */
export class MaybeSentError extends PhoneError {
  constructor(cause: unknown) {
    super("Sent, but not confirmed yet. Choose 2 in a few minutes to check.", { cause });
  }
}

/** A USSD gateway shows at most this many characters on one screen. */
export const SCREEN_MAX = 182;
/** Said wherever the demo farm's stored season stands in for the farmer's own field. */
export const DEMO_DATA = "Demo field: stored past season data.";
const CASH_OUT = "Cash-out to mobile money: simulated in this demo.";

export const MAIN = "CON Seedproof seed cover\n1 Activate cover\n2 My covers\n3 Report failed seeds\n4 Set field location\n5 Help";
const ASK_CODE = "CON Type the code from inside your seed bag:";
const NOT_A_CODE = `END That is not a bag code: it has 8 digits. Dial ${DIAL} to try again.`;
const NOT_AN_OPTION = `END Sorry, that is not an option. Dial ${DIAL} to start again.`;
const NO_COVER = "END No cover yet. Choose 1 to activate the code in your seed bag.";
const ASK_FIELD = "CON Field location (goes on chain when you activate):\n1 Demo farm near Mukono\n2 Type lat,lon";
const ASK_LATLON = "CON Type your field as lat,lon\ne.g. 0.34496,32.71154";
const NOT_LATLON = "END That is not lat,lon. Dial again and choose 4.";
const HELP =
  "END Seedproof covers your seed bag. 1: type the code in it. 3: seeds did not sprout? Get paid in tUSD. Test money. Also on Telegram: t.me/SeedProof_bot";
const SORRY = "END Sorry, something went wrong. Try again in a few minutes.";
const LATE = "END Working on it. Dial again in a minute and choose 2 for the result.";
const BUSY = "END Still working on your last request. Dial again in a minute and choose 2.";
/** Covers listed on one screen. */
const MAX_LISTED = 3;
const MAX_PICK = 5;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
/** "19 Dec 10:42", in UTC. */
function when(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
}

/** tUSD (6 decimals) without trailing zeros: 20, 12.5. */
export function fmtTusd(units: bigint): string {
  const whole = units / 1_000_000n;
  const frac = (units % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}

const bagName = (c: PhoneCover) => `Bag ${c.index + 1} (${c.batchName.slice(0, 4)})`;

function coverLine(c: PhoneCover, now: number): string {
  if (now < c.opensAt) return `${bagName(c)}: opens ${when(c.opensAt)}`;
  if (now < c.closesAt) return `${bagName(c)}: claim by ${when(c.closesAt)}`;
  return `${bagName(c)}: claim time over`;
}

function coverList(covers: PhoneCover[], now: number): string {
  if (covers.length === 0) return NO_COVER;
  const lines = covers.slice(0, MAX_LISTED).map((c, i) => `${i + 1} ${coverLine(c, now)}`);
  const more = covers.length > MAX_LISTED ? [`+${covers.length - MAX_LISTED} more`] : [];
  return ["END Your covers (UTC):", ...lines, ...more].join("\n");
}

const demoNote = (demo: boolean): string => (demo ? `${DEMO_DATA} ` : "");

/**
 * The plain words first and the link last: the link alone is 107 characters,
 * so with the demo note the reply runs past SCREEN_MAX, and a gateway that
 * cuts it loses only the link's tail.
 */
const paidReply = (o: { amount: bigint; txHash: string; demo: boolean }) =>
  `END Paid ${fmtTusd(o.amount)} tUSD. ${demoNote(o.demo)}${CASH_OUT} Tx ${txLink(o.txHash)}`;

function notPaidReply(o: { approvals: number; rejects: number; quorum: number; demo: boolean }): string {
  const why =
    o.rejects > 0 ? `${o.rejects} check${o.rejects === 1 ? " disagrees" : "s disagree"}` : `${o.approvals} of ${o.quorum} checks agree`;
  return `END Not paid yet: ${why}. A person will review it. ${demoNote(o.demo)}Choose 3 again later.`;
}

/**
 * Who is running what, and replies that came too late for their session.
 * ponytail: in memory, so a restart forgets a late reply; the chain still has the tx.
 */
export class Jobs {
  private running = new Set<string>();
  private notices = new Map<string, string>();

  busy(user: string): boolean {
    return this.running.has(user);
  }

  /** The reply of a request that finished after its session; read once. */
  take(user: string): string | undefined {
    const notice = this.notices.get(user);
    this.notices.delete(user);
    return notice;
  }

  /** Run `work` (which must not reject); its reply, or undefined when it is not done within `waitMs`. */
  async run(user: string, work: () => Promise<string>, waitMs: number): Promise<string | undefined> {
    this.running.add(user);
    let late = false;
    const done = work().then((reply) => {
      this.running.delete(user);
      if (late) this.notices.set(user, reply);
      return reply;
    });
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), waitMs);
    });
    const first = await Promise.race([done, timeout]);
    clearTimeout(timer);
    if (first === undefined) late = true;
    return first;
  }
}

export type MenuOptions = {
  jobs: Jobs;
  /** How long to wait for chain work before answering "working on it". */
  waitMs: number;
  log?: (message: string) => void;
};

/** The reply to `text`, the session's inputs joined by "*". */
export async function runMenu(
  input: { user: string; text: string; now: number },
  a: MenuActions,
  o: MenuOptions,
): Promise<string> {
  const { user, now } = input;
  const steps = input.text === "" ? [] : input.text.split("*").map((s) => s.trim());
  const [choice, second, third] = steps;

  const failed = (e: unknown): string => {
    if (e instanceof PhoneError) {
      if (e.cause !== undefined) o.log?.(`Phone menu: ${messageOf(e.cause)}`);
      return `END ${e.message}`;
    }
    o.log?.(`Phone menu: ${messageOf(e)}`);
    return SORRY;
  };
  const safely = async (work: () => Promise<string>): Promise<string> => {
    try {
      return await work();
    } catch (e) {
      return failed(e);
    }
  };
  /** Chain work that may outlast the session. */
  const job = async (work: () => Promise<string>): Promise<string> => {
    if (o.jobs.busy(user)) return BUSY;
    return (await o.jobs.run(user, () => safely(work), o.waitMs)) ?? LATE;
  };

  if (choice === undefined) return MAIN;
  switch (`${choice}:${steps.length}`) {
    case "1:1":
      return ASK_CODE;
    case "1:2": {
      const code = second.replace(/[\s-]/g, "");
      if (!/^\d{6,10}$/.test(code)) return NOT_A_CODE;
      return job(async () => {
        const { txHash, index, rain } = await a.activate(user, code);
        const plus = rain === undefined ? "" : ` + rain cover ${fmtTusd(rain)} tUSD`;
        return `END Covered: bag ${index + 1}${plus}. Seeds don't sprout? Choose 3. Tx ${txLink(txHash)}`;
      });
    }
    case "2:1": {
      const notice = o.jobs.take(user);
      if (notice) return notice;
      return safely(async () => coverList(await a.covers(user), now));
    }
    case "3:1":
      return safely(async () => {
        const covers = await a.covers(user);
        if (covers.length === 0) return NO_COVER;
        const lines = covers.slice(0, MAX_PICK).map((c, i) => `${i + 1} ${bagName(c)}`);
        const checks = a.usesDemoField(user) ? `No photo needed. ${DEMO_DATA}` : "No photo needed: satellites check your field.";
        return [`CON Which bag failed? ${checks}`, ...lines].join("\n");
      });
    case "3:2": {
      const n = /^\d{1,2}$/.test(second) ? Number(second) : 0;
      return job(async () => {
        const cover = (await a.covers(user)).slice(0, MAX_PICK)[n - 1];
        if (!cover) return NOT_AN_OPTION;
        if (now < cover.opensAt) return `END Claims for bag ${cover.index + 1} open ${when(cover.opensAt)} UTC. Try again then.`;
        if (now >= cover.closesAt) return `END The claim time for bag ${cover.index + 1} is over.`;
        const outcome = await a.claim(user, cover);
        return outcome.paid ? paidReply(outcome) : notPaidReply(outcome);
      });
    }
    case "4:1":
      return ASK_FIELD;
    case "4:2":
      if (second === "2") return ASK_LATLON;
      if (second !== "1") return NOT_AN_OPTION;
      return safely(async () => {
        await a.setField(user, { lat: DEMO_FARM.lat, lon: DEMO_FARM.lon });
        return `END Field set: demo farm near Mukono (${DEMO_FARM.lat}, ${DEMO_FARM.lon}).`;
      });
    case "4:3": {
      if (second !== "2") return NOT_AN_OPTION;
      const parts = third.split(/[\s,;]+/).filter(Boolean);
      const at = parts.length === 2 ? location(parts[0], parts[1]) : null;
      if (!at) return NOT_LATLON;
      return safely(async () => {
        await a.setField(user, at);
        return `END Field set: ${at.lat}, ${at.lon}. It goes on chain with your next activation.`;
      });
    }
    case "5:1":
      return HELP;
    default:
      return NOT_AN_OPTION;
  }
}
