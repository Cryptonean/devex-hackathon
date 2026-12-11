import { randomInt } from "node:crypto";

import { bagKey, buildCodeTree, type CodeTree, newBagCode } from "devex-hackathon-off-chain";

import { messageOf } from "../http.js";
import { JsonFile } from "./jsonfile.js";
import { PhoneError } from "./menu.js";

// Demo seed bags for the phone simulator. A feature phone cannot type a
// 32-character bag code and its proof, so the verifier registers small demo
// batches itself, from its own demo company account (BAG_COMPANY_ACCOUNT),
// and gives each bag a short code of 8 digits. The "seed bag" card in the
// simulator shows one; the farmer types it, and the verifier activates with
// the full code it keeps here. When few unused codes are left, it registers
// another batch. A real seed company would print such short codes and hand
// the full ones to the verifier the same way.

/** The demo seed company's account in the verifier's mnemonic (see wallets.ts for the others). */
export const BAG_COMPANY_ACCOUNT = 10;
const BATCH_SIZE = 8;
const LOW = 3;
/** A bag shown to one visitor is not shown to another for this long, while others are free. */
const SHOWN_MS = 10 * 60_000;
/** Bags this close to their batch's sell-by date are not offered: the activation would come too late. */
const SELL_BY_MARGIN_MS = 10 * 60_000;
/** After a failed registration, wait this long: each try may tap a kit. */
const RETRY_MS = 5 * 60_000;

export type DemoBag = {
  /** What the farmer types: 8 digits, unique in the pool. */
  code: string;
  batchName: string;
  index: number;
  /** The code inside the bag (32 hex characters), whose key signs the activation. */
  bagCode: string;
  proof: string[];
  sellBy: number;
  used: boolean;
};

/** What the simulator's seed bag card shows. */
export type ShownBag = { code: string; bag: number; batch: string };

export type RegisterBatch = (codes: CodeTree) => Promise<{ batchName: string; sellBy: number }>;

// ponytail: used bags stay in the file (8 per batch); prune them if it ever grows large.
// ponytail: a crash between a registration and its save strands that demo batch
// (160 test tUSD, back to the company by closeBatch after its window); save the codes first if it matters.
export class BagPool {
  private bags: readonly DemoBag[];
  private topping: Promise<void> | null = null;
  private failedAt = -Infinity;
  /** When each code was last shown, in memory only. */
  private shownAt = new Map<string, number>();
  /** Holds the bag codes, which activate covers. */
  private readonly file: JsonFile<{ bags: DemoBag[] }>;
  private readonly batchSize: number;
  private readonly low: number;

  constructor(
    private readonly opts: {
      path: string;
      /** Register a demo batch with these codes; resolves once it is on chain. */
      register: RegisterBatch;
      now: () => number;
      log?: (message: string) => void;
      batchSize?: number;
      low?: number;
    },
  ) {
    this.file = new JsonFile(opts.path);
    this.bags = this.file.read({ bags: [] }).bags;
    this.batchSize = opts.batchSize ?? BATCH_SIZE;
    this.low = opts.low ?? LOW;
  }

  private fresh = (b: DemoBag, now: number) => b.sellBy > now + SELL_BY_MARGIN_MS;

  /** Bags not used yet whose batch still sells. */
  free(): DemoBag[] {
    const now = this.opts.now();
    return this.bags.filter((b) => !b.used && this.fresh(b, now));
  }

  /** A code for the seed bag card: the free bag shown least recently. Null while none is ready. */
  show(): ShownBag | null {
    this.topUpQuietly();
    const now = this.opts.now();
    const shown = (b: DemoBag) => this.shownAt.get(b.code) ?? 0;
    const bag = [...this.free()].sort((a, b) => shown(a) - shown(b))[0];
    if (!bag) return null;
    if (shown(bag) > now - SHOWN_MS) this.opts.log?.("Phone bags: every free code was shown recently; showing one again");
    this.shownAt.set(bag.code, now);
    return { code: bag.code, bag: bag.index + 1, batch: bag.batchName.slice(0, 8) };
  }

  /** Reserve the bag with this code for an activation. Throws a PhoneError the farmer can read. */
  take(code: string): DemoBag {
    const bag = this.bags.find((b) => b.code === code);
    if (!bag) throw new PhoneError("That code is not in our list. Check the code inside the bag.");
    if (bag.used) throw new PhoneError("That code was already used: the bag may be fake.");
    if (!this.fresh(bag, this.opts.now())) throw new PhoneError("That bag is past its sell-by date.");
    this.set(code, { used: true });
    this.topUpQuietly();
    return bag;
  }

  /** Give a code back after its activation failed. */
  release(code: string): void {
    this.set(code, { used: false });
  }

  /** Register a new demo batch when few codes are left. One at a time, and not again soon after a failure. */
  topUp(): Promise<void> {
    if (this.free().length >= this.low || this.opts.now() - this.failedAt < RETRY_MS) return this.topping ?? Promise.resolve();
    this.topping ??= this.register()
      .catch((e: unknown) => {
        this.failedAt = this.opts.now();
        throw e;
      })
      .finally(() => {
        this.topping = null;
      });
    return this.topping;
  }

  private topUpQuietly(): void {
    this.topUp().catch((e: unknown) => this.opts.log?.(`Phone bags: top-up failed: ${messageOf(e)}`));
  }

  private async register(): Promise<void> {
    const bagCodes = Array.from({ length: this.batchSize }, () => newBagCode());
    const tree = buildCodeTree(await Promise.all(bagCodes.map((c) => bagKey(c))));
    const { batchName, sellBy } = await this.opts.register(tree);
    const taken = new Set(this.bags.map((b) => b.code));
    const added = bagCodes.map((bagCode, index): DemoBag => {
      let code: string;
      do code = String(randomInt(10_000_000, 100_000_000));
      while (taken.has(code));
      taken.add(code);
      return { code, batchName, index, bagCode, proof: tree.proof(index), sellBy, used: false };
    });
    this.save([...this.bags, ...added]);
    this.opts.log?.(`Phone bags: registered demo batch ${batchName} (${added.length} bags)`);
  }

  private set(code: string, patch: Partial<DemoBag>): void {
    this.save(this.bags.map((b) => (b.code === code ? { ...b, ...patch } : b)));
  }

  private save(bags: DemoBag[]): void {
    this.file.write({ bags });
    this.bags = bags;
  }
}
