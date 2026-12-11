import {
  type IFetcher,
  type ISubmitter,
  output,
  type PartEntry,
  type Signer,
  type TxBuilder,
  type UTxO,
  validity,
} from "@meshsdk/core";
import { waitForTx } from "devex-hackathon-off-chain";

import type { SignedTx } from "./broadcast.js";

// The demo tap: one transaction from the deployer funds a judge's two demo
// wallets. Each gets 15 tADA plus a separate 5 tADA UTxO (collateral), and the
// company 1,000 tUSD. The deployer keeps ~30 "kits" at its address, each one
// UTxO holding exactly one tap's payout plus a fee margin. A tap reserves one
// kit in memory and spends only that kit, so taps run side by side without
// ever picking the same input, and answer as soon as the tx is submitted (the
// browser chains on its CBOR). Refills split the deployer's other funds into
// new kits, one at a time, and never touch a kit.

const ADA = 1_000_000n;
export const TAP_ADA = 15n * ADA;
export const TAP_COLLATERAL = 5n * ADA;
export const TAP_STABLE = 1_000_000_000n; // 1,000 tUSD (6 decimals)
/** Pays the fee; the rest comes back to the deployer as change. */
const KIT_MARGIN = 2n * ADA;
export const KIT_LOVELACE = 2n * (TAP_ADA + TAP_COLLATERAL) + KIT_MARGIN;
export const KIT_TARGET = 30;
export const KIT_LOW = 10;
/** Kept back from refills for their own fee and change. */
const REFILL_RESERVE = 5n * ADA;
export const TAP_TTL_MS = 120_000;
/** A reservation outlives the tx's TTL a little, for the indexer to catch up. */
export const RESERVATION_MS = TAP_TTL_MS + 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export type TapTargets = { company: string; farmer: string };
export type TapResult = { txHash: string; cbor: string };

/** No free kit right now (a refill is on its way). */
export class TapBusyError extends Error {}

// ponytail: in memory, so a restart forgets who was funded; persist under data/ if abused.
export class TapLimiter {
  private funded = new Set<string>();
  private byIp = new Map<string, readonly number[]>();
  private all: readonly number[] = [];

  constructor(private readonly opts: { perIpPerHour: number; perDay: number }) {}

  /** A plain refusal, or null when this tap may run. */
  check(ip: string, addresses: string[], now: number): string | null {
    if (addresses.some((a) => this.funded.has(a))) return "This wallet was already funded";
    const recent = (this.byIp.get(ip) ?? []).filter((t) => t > now - HOUR_MS);
    if (recent.length >= this.opts.perIpPerHour) {
      return "Too many taps from your network: try again in an hour";
    }
    if (this.all.filter((t) => t > now - DAY_MS).length >= this.opts.perDay) {
      return "The tap has handed out all of today's test funds: try again tomorrow";
    }
    return null;
  }

  record(ip: string, addresses: string[], now: number): void {
    this.funded = new Set([...this.funded, ...addresses]);
    this.byIp.set(ip, [...(this.byIp.get(ip) ?? []).filter((t) => t > now - HOUR_MS), now]);
    this.all = [...this.all.filter((t) => t > now - DAY_MS), now];
  }

  /** Taps left in today's budget. */
  leftToday(now: number): number {
    return this.opts.perDay - this.all.filter((t) => t > now - DAY_MS).length;
  }

  /** Count a tap the verifier makes on its own (a phone wallet, the demo seed company) in today's budget; false when it is spent. */
  recordOwn(now: number): boolean {
    if (this.leftToday(now) <= 0) return false;
    this.all = [...this.all.filter((t) => t > now - DAY_MS), now];
    return true;
  }

  /** Forget a tap that failed or found the tap busy, so the judge can try again without using up a slot. */
  release(addresses: string[], ip?: string, at?: number): void {
    this.funded = new Set([...this.funded].filter((a) => !addresses.includes(a)));
    if (at === undefined) return;
    if (ip !== undefined) this.byIp.set(ip, (this.byIp.get(ip) ?? []).filter((t) => t !== at));
    const i = this.all.lastIndexOf(at);
    if (i >= 0) this.all = [...this.all.slice(0, i), ...this.all.slice(i + 1)];
  }
}

/** Free kits the verifier's own fundings leave for the judges' tap. */
export const OWN_RESERVE = 5;

/**
 * The tap for wallets the verifier funds on its own: phone wallets and the
 * phone demo seed company. Each such tap counts in the judges' daily budget,
 * and none runs while fewer than OWN_RESERVE kits are free, so the phone path
 * cannot drain the kits the main demo tap needs. `canTap` says whether one
 * more would run now.
 */
export function ownTap(
  t: { tap: (to: TapTargets) => Promise<TapResult>; freeKits: () => Promise<number> },
  limiter: TapLimiter,
  now: () => number,
): { tap: (to: TapTargets) => Promise<TapResult>; canTap: () => Promise<boolean> } {
  return {
    canTap: async () => limiter.leftToday(now()) > 0 && (await t.freeKits()) >= OWN_RESERVE,
    async tap(to) {
      if ((await t.freeKits()) < OWN_RESERVE) throw new TapBusyError("The last tap kits are kept for the demo tap");
      const at = now();
      if (!limiter.recordOwn(at)) throw new Error("The tap has handed out all of today's test funds");
      try {
        return await t.tap(to);
      } catch (e) {
        limiter.release([], undefined, at);
        throw e;
      }
    },
  };
}

export function tapParts(to: TapTargets, stableUnit: string): PartEntry[] {
  return [
    output({ address: to.company, value: { lovelace: TAP_ADA, [stableUnit]: TAP_STABLE } }),
    output({ address: to.company, value: { lovelace: TAP_COLLATERAL } }),
    output({ address: to.farmer, value: { lovelace: TAP_ADA } }),
    output({ address: to.farmer, value: { lovelace: TAP_COLLATERAL } }),
  ];
}

export const refOf = (u: UTxO): string => `${u.input.txHash}#${u.input.outputIndex}`;

const quantity = (u: UTxO, unit: string): bigint =>
  BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0");

/** A plain key-held UTxO: no datum, no script, only lovelace and tUSD. */
export function plain(u: UTxO, stableUnit: string): boolean {
  return (
    !u.output.plutusData &&
    !u.output.dataHash &&
    !u.output.scriptRef &&
    u.output.amount.every((a) => a.unit === "lovelace" || a.unit === stableUnit)
  );
}

export const isKit = (u: UTxO, stableUnit: string): boolean =>
  plain(u, stableUnit) &&
  u.output.amount.length === 2 &&
  quantity(u, "lovelace") === KIT_LOVELACE &&
  quantity(u, stableUnit) === TAP_STABLE;

/** Which kits are taken, by out ref, until when. */
export class KitPool {
  private reserved: ReadonlyMap<string, number> = new Map();

  constructor(readonly stableUnit: string) {}

  /** Kits among `utxos` that no tap holds. */
  free(utxos: UTxO[], now: number): UTxO[] {
    return utxos.filter((u) => isKit(u, this.stableUnit) && !((this.reserved.get(refOf(u)) ?? 0) > now));
  }

  /** Take a free kit until now + RESERVATION_MS, or null when none is free. */
  reserve(utxos: UTxO[], now: number): UTxO | null {
    const kit = this.free(utxos, now)[0];
    if (!kit) return null;
    const live = [...this.reserved].filter(([, until]) => until > now);
    this.reserved = new Map([...live, [refOf(kit), now + RESERVATION_MS]]);
    return kit;
  }

  /** Give a kit back (its tx was never sent). */
  release(ref: string): void {
    this.reserved = new Map([...this.reserved].filter(([r]) => r !== ref));
  }
}

/** What a refill spends (every plain non-kit UTxO) and how many kits it makes. */
export function refillPlan(utxos: UTxO[], stableUnit: string, freeKits: number): { spend: UTxO[]; count: number } {
  const spend = utxos.filter((u) => plain(u, stableUnit) && !isKit(u, stableUnit));
  const lovelace = spend.reduce((s, u) => s + quantity(u, "lovelace"), 0n);
  const stable = spend.reduce((s, u) => s + quantity(u, stableUnit), 0n);
  const byAda = lovelace > REFILL_RESERVE ? (lovelace - REFILL_RESERVE) / KIT_LOVELACE : 0n;
  const count = Math.max(0, Math.min(KIT_TARGET - freeKits, Number(byAda), Number(stable / TAP_STABLE)));
  return { spend, count };
}

export type TapperDeps = {
  builder: Pick<TxBuilder, "build">;
  /** The deployer: signs, submits and reads its own address. */
  signer: Signer;
  provider: IFetcher & ISubmitter;
  address: string;
  pool: KitPool;
  now: () => number;
  log?: (message: string) => void;
  /** After each submit, in the background: the tx to a second node, and once more if not seen (broadcast.ts). */
  relay?: (tx: SignedTx) => Promise<void>;
};

let tail: Promise<unknown> = Promise.resolve();
let waiting = 0;

/** Run `fn` after every earlier call has finished, one at a time, in call order. */
export function serial<T>(fn: () => Promise<T>): Promise<T> {
  waiting += 1;
  const run = tail.then(fn).finally(() => {
    waiting -= 1;
  });
  tail = run.catch(() => undefined);
  return run;
}

/** Calls of `serial` not finished yet (the running one included). */
export function queueLength(): number {
  return waiting;
}

/** The tap and its refill, over one deployer wallet. */
export function createTapper(d: TapperDeps): {
  tap: (to: TapTargets) => Promise<TapResult>;
  refill: () => Promise<string | null>;
  /** Kits at the deployer that no tap holds. */
  freeKits: () => Promise<number>;
} {
  let refilling: Promise<string | null> | null = null;
  const stableUnit = d.pool.stableUnit;

  async function runRefill(): Promise<string | null> {
    const utxos = await d.provider.fetchAddressUTxOs(d.address);
    const { spend, count } = refillPlan(utxos, stableUnit, d.pool.free(utxos, d.now()).length);
    if (count === 0) return null;
    const kit = output({ address: d.address, value: { lovelace: KIT_LOVELACE, [stableUnit]: TAP_STABLE } });
    const built = await d.builder.build(Array.from({ length: count }, () => kit), {
      payer: { changeAddress: d.address, utxos: spend },
    });
    await built.sign({ signers: d.signer });
    await built.submit({ submitter: d.provider });
    void d.relay?.(built);
    d.log?.(`Refill ${built.txHash}: ${count} new tap kits`);
    // Wait, so the next refill does not spend the same funds again.
    await waitForTx(d.provider, built.txHash, d.address);
    return built.txHash;
  }

  /** At most one refill runs or waits at a time. */
  function refill(): Promise<string | null> {
    refilling ??= serial(runRefill).finally(() => {
      refilling = null;
    });
    return refilling;
  }

  const refillQuietly = (): void => {
    refill().catch((e: unknown) => d.log?.(`Refill failed: ${e instanceof Error ? e.message : String(e)}`));
  };

  async function tap(to: TapTargets): Promise<TapResult> {
    const utxos = await d.provider.fetchAddressUTxOs(d.address);
    const now = d.now();
    const kit = d.pool.reserve(utxos, now);
    if (d.pool.free(utxos, now).length < KIT_LOW) refillQuietly();
    if (!kit) throw new TapBusyError("No tap kit is free");
    let sent = false;
    try {
      const built = await d.builder.build([...tapParts(to, stableUnit), validity({ until: now + TAP_TTL_MS })], {
        payer: { changeAddress: d.address, utxos: [kit] },
      });
      await built.sign({ signers: d.signer, partial: false });
      const cbor = built.signedTx;
      if (!cbor) throw new Error("The tap transaction was not signed");
      sent = true;
      await built.submit({ submitter: d.provider });
      void d.relay?.(built);
      return { txHash: built.txHash, cbor };
    } catch (e) {
      // A failed submit may still have reached the node: then the kit stays
      // reserved until the tx's TTL has passed.
      if (!sent) d.pool.release(refOf(kit));
      throw e;
    }
  }

  const freeKits = async (): Promise<number> => d.pool.free(await d.provider.fetchAddressUTxOs(d.address), d.now()).length;

  return { tap, refill, freeKits };
}
