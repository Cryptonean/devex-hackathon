import { createHmac } from "node:crypto";

import { messageOf } from "../http.js";
import { JsonFile } from "./jsonfile.js";
import type { LatLon } from "./menu.js";

// Custodial demo wallets for farmers on a phone, the way mobile money holds
// funds: one per phone number (or Telegram user), signed for by the verifier.
// Keys come from the verifier's mnemonic. Accounts in use there:
//   0           the deployer (tap kits, Furrow deployment)
//   1           the weather keeper
//   2           the Seed-Lot Index anchor (server.ts ANCHOR_ACCOUNT)
//   10          the phone demo seed company (BAG_COMPANY_ACCOUNT, bags.ts)
//   1000 and up phone wallets, one each, in order of first use
// A phone number is never stored: users are known by an HMAC of it under
// PHONE_SALT, which only the server has.

export const PHONE_ACCOUNT_BASE = 1000;
const MIN_SALT = 16;

/**
 * The id of a phone user: HMAC-SHA256 of "kind:value" under the server's
 * salt, hex. Kinds: "tel" a phone number from the gateway, "sim" a number
 * typed into the simulator, "tg" a Telegram user id.
 */
export function userId(salt: string, kind: "tel" | "sim" | "tg", value: string): string {
  if (salt.length < MIN_SALT) throw new Error(`PHONE_SALT must be at least ${MIN_SALT} characters`);
  return createHmac("sha256", salt).update(`${kind}:${value}`).digest("hex");
}

/** A phone number as "+" and digits (6 to 15), or null. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw.trim().replace(/[\s().-]/g, "");
  return /^\+?\d{6,15}$/.test(clean) ? clean : null;
}

export type PhoneWallet = {
  account: number;
  /** The tap transaction that funded it, once submitted. */
  fundTx?: string;
  /** Where the farmer's field is, written into the next activation. */
  field?: LatLon;
};

type Saved = { next: number; users: Record<string, PhoneWallet> };

/** After a failed funding, wait this long before trying again: a tap that failed late may have sent its kit. */
const FUND_RETRY_MS = 5 * 60_000;

// ponytail: whole-file rewrite like ClaimStore, fine for a demo's few hundred phones.
export class PhoneWallets {
  private saved: Saved;
  private funding = new Set<string>();
  private failedAt = new Map<string, number>();
  private readonly file: JsonFile<Saved>;
  private readonly now: () => number;

  constructor(
    private readonly opts: {
      path: string;
      /** Send a tap kit to phone wallet `account`; resolves to the tx hash once submitted. */
      fund: (account: number) => Promise<string>;
      now?: () => number;
      log?: (message: string) => void;
    },
  ) {
    this.file = new JsonFile(opts.path);
    this.saved = this.file.read({ next: PHONE_ACCOUNT_BASE, users: {} });
    this.now = opts.now ?? Date.now;
  }

  has(user: string): boolean {
    return user in this.saved.users;
  }

  get(user: string): PhoneWallet | undefined {
    return this.saved.users[user];
  }

  /** The user's wallet. The first call makes it (on disk before anything else); until it is funded, calls start funding. */
  open(user: string): PhoneWallet {
    let wallet = this.get(user);
    if (!wallet) {
      wallet = { account: this.saved.next };
      this.save({ next: this.saved.next + 1, users: { ...this.saved.users, [user]: wallet } });
    }
    const failed = this.failedAt.get(user);
    const due = failed === undefined || this.now() - failed >= FUND_RETRY_MS;
    if (!wallet.fundTx && !this.funding.has(user) && due) this.startFunding(user, wallet.account);
    return wallet;
  }

  async setField(user: string, field: LatLon): Promise<void> {
    this.patch(user, { ...this.open(user), field });
  }

  private patch(user: string, wallet: PhoneWallet): void {
    this.save({ ...this.saved, users: { ...this.saved.users, [user]: wallet } });
  }

  private startFunding(user: string, account: number): void {
    this.funding.add(user);
    this.opts
      .fund(account)
      .then((fundTx) => {
        this.failedAt.delete(user);
        this.patch(user, { ...this.get(user)!, fundTx });
        this.opts.log?.(`Phone wallet ${account} funded: ${fundTx}`);
      })
      .catch((e: unknown) => {
        this.failedAt.set(user, this.now());
        this.opts.log?.(`Phone wallet ${account} not funded yet: ${messageOf(e)}`);
      })
      .finally(() => this.funding.delete(user));
  }

  private save(next: Saved): void {
    this.file.write(next);
    this.saved = next;
  }
}
