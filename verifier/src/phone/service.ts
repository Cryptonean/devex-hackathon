import type { PolicyTerms, Vote } from "devex-hackathon-off-chain";

import { ClaimError } from "../claims.js";
import { isDemoFarm } from "../field.js";
import { messageOf } from "../http.js";
import { DEMO_FARM } from "../location.js";
import { RateLimit } from "../ratelimit.js";
import { geohashEncode } from "../weather.js";
import type { BagPool, DemoBag, ShownBag } from "./bags.js";
import { Jobs, type LatLon, MaybeSentError, type MenuActions, PhoneError, type PhoneCover, runMenu } from "./menu.js";
import type { PhoneWallet, PhoneWallets } from "./wallets.js";

// The phone service: the menu, run for one phone user at a time over their
// custodial wallet, the demo bag pool, the chain and the verifier committee.
// Every channel (the in-app simulator, Africa's Talking, Telegram) goes
// through `answer`. Each activation with a field pin also gets rain cover
// from the demo seed company, which the weather keeper pays by itself.

/** Rain cover: 5 tUSD (6 decimals) when under 20 mm of rain falls on the field's geohash-5 area in the window. */
export const RAIN_PAYOUT = 5_000_000n;
export const RAIN_THRESHOLD_TENTHS = 200;
export const RAIN_WINDOW_MS = 14 * 86_400_000;
/**
 * On the demo farm, a window as short as the one-click demo's: the weather
 * reading answers it with the farm's stored past dry spell, so the keeper
 * pays a few minutes later.
 */
export const RAIN_DEMO_WINDOW_MS = 2 * 60_000;

export type Photo = { bytes: Uint8Array; mime: string };

/** Chain work for phone wallets, by account in the verifier's mnemonic (see chain.ts). */
export type PhoneChain = {
  /** Sign and submit the activation of `bag` from phone wallet `account`; resolves to the tx hash. */
  activate(account: number, bag: DemoBag, field?: LatLon): Promise<string>;
  covers(account: number): Promise<PhoneCover[]>;
  /** Sign and submit the payout of an approved claim from phone wallet `account`; resolves to the tx hash. */
  pay(
    account: number,
    claim: { batchName: string; index: number; evidence: string; validUntil: number; votes: Vote[] },
  ): Promise<string>;
  /** The payment key hash of phone wallet `account`. */
  keyHash(account: number): Promise<string>;
  /** Issue rain cover for phone wallet `account` from the demo seed company; resolves to the tx hash. Absent: no rain cover. */
  rainCover?: (account: number, terms: Omit<PolicyTerms, "farmer">) => Promise<string>;
};

/** What the verifier committee says about a claim. */
export type CommitteeAnswer = {
  decision: "approved" | "manual_review";
  /** Signatures of the approving members; none unless the claim is approved. */
  votes: Vote[];
  quorum: number;
  evidence: string;
  /** Set when approved: the votes are valid until then. */
  validUntil?: number;
  /** Members that approved, and that rejected (one reject holds the claim for review). */
  approvals: number;
  rejects: number;
  /** The checks used the demo farm's stored season, not the farmer's own field. */
  demo: boolean;
};

/** Run a claim through the verifier committee, with no photo unless the farmer sent one. */
export type SubmitClaim = (claim: { batchName: string; index: number; farmer: string; photo?: Photo }) => Promise<CommitteeAnswer>;

/** A claim as the verifier's API answers it (app.ts `claimResult`). */
type ClaimResult = {
  decision: "approved" | "manual_review";
  votes: Vote[];
  committee: { quorum: number; members: { vote: string }[] };
  evidence: string;
  validUntil?: number;
  field: { source: string } | null;
};

/**
 * SubmitClaim over the verifier's own claim judge, e.g.
 * `(claim, photo) => judgeClaim(appDeps, claim, photo).then(claimResult)`.
 * Its refusals (no cover, window not open) are shown to the farmer as they are.
 */
export function committeeClaims(judge: (claim: { batchName: string; index: number; farmer: string }, photo: Photo | null) => Promise<ClaimResult>): SubmitClaim {
  return async ({ photo, ...claim }) => {
    try {
      const r = await judge(claim, photo ?? null);
      const voted = (vote: string) => r.committee.members.filter((m) => m.vote === vote).length;
      return {
        decision: r.decision,
        votes: r.votes,
        quorum: r.committee.quorum,
        evidence: r.evidence,
        validUntil: r.validUntil,
        approvals: voted("approve"),
        rejects: voted("reject"),
        demo: r.field?.source === "demo",
      };
    } catch (e) {
      if (e instanceof ClaimError) throw new PhoneError(`${e.message}.`);
      throw e;
    }
  };
}

export type PhoneDeps = {
  wallets: PhoneWallets;
  bags: BagPool;
  chain: PhoneChain;
  submitClaim: SubmitClaim;
  /** Whether the tap can fund one more new phone wallet now (today's budget left, and kits above the demo tap's reserve). */
  canFund: () => Promise<boolean>;
  /** Farmer key hash to Telegram chat, recorded on a Telegram user's activation (data/telegram-chats.json). */
  telegramChats?: { record(farmer: string, chatId: number): void };
  now: () => number;
  log?: (message: string) => void;
};

export type Phone = {
  /**
   * The USSD reply to `text` (the session's inputs joined by "*") from `user`.
   * `origin` is where the request came from, for the limit on new phones: an
   * IP, or the channel "telegram" or "at"; `waitMs` is how long the channel can wait.
   * `telegramChat`: the Telegram chat asking, the only channel that can be told later that a rain cover paid.
   */
  answer(user: string, text: string, o: { waitMs: number; origin: string; telegramChat?: number }): Promise<string>;
  setField(user: string, at: LatLon): Promise<void>;
  /** Keep a photo for the user's next claim. */
  attachPhoto(user: string, photo: Photo): void;
  showBag(): ShownBag | null;
  /** Give an existing wallet with no field the demo farm (a demo bag's field). Opens no wallet. */
  demoFieldIfNone(user: string): Promise<void>;
};

const SETTING_UP = "Your phone wallet is being set up. Try again in a minute.";
/** A new phone wallet would take a tap kit the demo tap needs, or today's budget is spent. */
const BUSY = "END Phone demo is busy, try again later.";
/** Furrow's refusal of a bag whose bit is set in the batch. */
const USED_ON_CHAIN = /already used/i;
/** Origins that are a whole channel rather than one network. */
const CHANNELS = new Set(["telegram", "at"]);
/** Photos kept for a next claim, at most (oldest dropped first). */
const MAX_PHOTOS = 20;

export function createPhone(d: PhoneDeps): Phone {
  const jobs = new Jobs();
  const perUser = new RateLimit({ max: 30, windowMs: 10 * 60_000 });
  // Each claim runs every committee check (satellite, rain, maybe the photo model).
  const claimsPerUser = new RateLimit({ max: 5, windowMs: 3_600_000 });
  // Each new phone costs a tap kit. A channel (Telegram, Africa's Talking)
  // speaks for many farmers, so it gets more than one network does. A
  // network's origin is its IPv6 /64 or IPv4 address (routes.ts). The kits
  // also count in the tap's daily budget (see ownTap in tap.ts).
  const newPerIp = new RateLimit({ max: 10, windowMs: 3_600_000 });
  const newPerChannel = new RateLimit({ max: 20, windowMs: 3_600_000 });
  const newPerDay = new RateLimit({ max: 100, windowMs: 86_400_000 });
  let photos: ReadonlyMap<string, Photo> = new Map();

  /** Rain cover for a wallet with a field pin: its payout, or undefined when none was issued. Never throws. */
  async function rainCover({ account, field }: PhoneWallet): Promise<bigint | undefined> {
    if (!field || !d.chain.rainCover) return undefined;
    const windowStart = d.now();
    const windowMs = isDemoFarm(field, DEMO_FARM) ? RAIN_DEMO_WINDOW_MS : RAIN_WINDOW_MS;
    const terms = { area: geohashEncode(field), windowStart, windowEnd: windowStart + windowMs, threshold: RAIN_THRESHOLD_TENTHS, payout: RAIN_PAYOUT };
    try {
      d.log?.(`Phone wallet ${account}: rain cover issued in ${await d.chain.rainCover(account, terms)}`);
      return RAIN_PAYOUT;
    } catch (e) {
      d.log?.(`Phone wallet ${account}: no rain cover (${messageOf(e instanceof MaybeSentError ? e.cause : e)})`);
      return undefined;
    }
  }

  async function activate(user: string, code: string, telegramChat?: number): Promise<{ txHash: string; index: number; rain?: bigint }> {
    const wallet = d.wallets.open(user);
    if (!wallet.fundTx) throw new PhoneError(SETTING_UP);
    const bag = d.bags.take(code);
    let txHash: string;
    try {
      txHash = await d.chain.activate(wallet.account, bag, wallet.field);
    } catch (e) {
      // A tx that may be on chain keeps its code; so does a code the chain says is used.
      if (e instanceof MaybeSentError) throw e;
      if (e instanceof Error && USED_ON_CHAIN.test(e.message)) throw new PhoneError("That code was already used: the bag may be fake.");
      d.bags.release(code);
      throw e;
    }
    if (telegramChat !== undefined && d.telegramChats) {
      try {
        d.telegramChats.record(await d.chain.keyHash(wallet.account), telegramChat);
      } catch (e) {
        d.log?.(`Phone wallet ${wallet.account}: Telegram chat not saved (${messageOf(e)})`);
      }
    }
    return { txHash, index: bag.index, rain: await rainCover(wallet) };
  }

  const actions: Omit<MenuActions, "activate"> = {
    async covers(user) {
      const wallet = d.wallets.get(user);
      return wallet ? d.chain.covers(wallet.account) : [];
    },
    async claim(user, cover) {
      if (!claimsPerUser.allow(user, d.now())) throw new PhoneError("Too many reports from this phone. Try again in an hour.");
      const { account } = d.wallets.open(user);
      const photo = photos.get(user);
      photos = new Map([...photos].filter(([u]) => u !== user));
      const answer = await d.submitClaim({ batchName: cover.batchName, index: cover.index, farmer: await d.chain.keyHash(account), photo });
      const { demo } = answer;
      if (answer.decision !== "approved" || answer.validUntil === undefined || answer.votes.length < answer.quorum) {
        return { paid: false, approvals: answer.approvals, rejects: answer.rejects, quorum: answer.quorum, demo };
      }
      const claim = { batchName: cover.batchName, index: cover.index, evidence: answer.evidence, validUntil: answer.validUntil, votes: answer.votes };
      return { paid: true, amount: cover.upfront, txHash: await d.chain.pay(account, claim), demo };
    },
    setField: (user, at) => d.wallets.setField(user, at),
    // The wallet's field goes on chain with each activation, so this matches
    // the covers unless the field changed after one; the claim's own answer
    // (`demo` above) is always exact.
    usesDemoField(user) {
      const field = d.wallets.get(user)?.field;
      return !field || isDemoFarm(field, DEMO_FARM);
    },
  };

  return {
    async answer(user, text, o) {
      const now = d.now();
      if (!perUser.allow(user, now)) return "END Too many requests from this phone. Wait a few minutes.";
      if (!d.wallets.has(user)) {
        const newPerOrigin = CHANNELS.has(o.origin) ? newPerChannel : newPerIp;
        if (!(newPerOrigin.allow(o.origin, now) && newPerDay.allow("all", now))) {
          return "END Too many new phones from your network. Try again later.";
        }
        if (!(await d.canFund())) return BUSY;
      }
      d.wallets.open(user);
      const menuActions = { ...actions, activate: (u: string, code: string) => activate(u, code, o.telegramChat) };
      return runMenu({ user, text, now }, menuActions, { jobs, waitMs: o.waitMs, log: d.log });
    },
    setField: actions.setField,
    attachPhoto(user, photo) {
      const others = [...photos].filter(([u]) => u !== user).slice(-(MAX_PHOTOS - 1));
      photos = new Map([...others, [user, photo]]);
    },
    showBag: () => d.bags.show(),
    async demoFieldIfNone(user) {
      const wallet = d.wallets.get(user);
      if (wallet && !wallet.field) await d.wallets.setField(user, { lat: DEMO_FARM.lat, lon: DEMO_FARM.lon });
    },
  };
}
