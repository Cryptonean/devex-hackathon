import {
  type BuiltTx,
  deserializeAddress,
  type IFetcher,
  type ISubmitter,
  MeshWallet,
  type UTxO,
} from "@meshsdk/core";
import type { BatchTerms, CodeTree, FurrowContract, Reading, WeatherContract } from "devex-hackathon-off-chain";

import type { SignedTx } from "../broadcast.js";
import type { TapResult, TapTargets } from "../tap.js";
import { BAG_COMPANY_ACCOUNT, type RegisterBatch } from "./bags.js";
import { JsonFile } from "./jsonfile.js";
import { MaybeSentError, PhoneError } from "./menu.js";
import type { PhoneChain } from "./service.js";

// The chain side of the phone service: Furrow transactions signed by the
// verifier for phone wallets and for the demo seed company, each one an
// account of the verifier's mnemonic (see wallets.ts for the account ranges).
// Funding goes through the tap's kits: a phone wallet's kit pays its company
// half to the demo seed company, which registers the demo batches and issues
// the farmers' rain cover from it, and takes that cover back when the weather
// keeper finds it wet. The company's txs run one at a time, each after the
// last one is on chain, so two never spend the same coin.
//
// Only the policies this service issued are taken back: anyone can put a
// funded policy naming the demo company at the script, and each refund holds
// the company's queue for up to a tx's confirmation. Their out refs are kept
// in a file (issuedPath), and refunds are capped per hour.

/** What the phone service needs of Furrow. */
export type PhoneContract = Pick<FurrowContract, "activate" | "coversOf" | "findBatch" | "registerBatch" | "pay">;
/** What the phone service needs of the weather cover. */
export type PhoneWeather = Pick<WeatherContract, "issue" | "refund">;
/**
 * Take back the rain cover this service issued among `policies`, with wet
 * `readings` (each at or above every threshold, member order); resolves to
 * the tx hash, or undefined when it issued none of them. Rejects past
 * MAX_REFUNDS_PER_HOUR.
 */
export type RefundWet = (policies: { utxo: UTxO }[], readings: Reading[]) => Promise<string | undefined>;

/** Refunds the demo company sends per hour, at most. */
export const MAX_REFUNDS_PER_HOUR = 20;
const HOUR_MS = 3_600_000;

type Wallet = { getChangeAddress(): Promise<string> };

/** The demo batches' terms: everything paid at once, claims open as soon as the cover is on chain. */
export const DEMO_TERMS = {
  payoutPerBag: 20_000_000n, // 20 tUSD
  vestMs: 60_000, // unused: nothing vests
  sellByMs: 7 * 86_400_000,
  claimUntilMs: 7 * 86_400_000,
} as const;
/** Kept on top of the deposit for the protocol fee. */
const FEE_ALLOWANCE_PER_BAG = 5_000_000n;
/** For the batch output, the fee output and the tx fee. */
const COMPANY_MIN_LOVELACE = 10_000_000n;

const quantity = (utxos: UTxO[], unit: string): bigint =>
  utxos.reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? 0), 0n);

export type PhoneChainDeps<W extends Wallet> = {
  provider: Pick<IFetcher, "fetchAddressUTxOs">;
  /** Account `account` of the verifier's mnemonic, ready to sign (see meshWalletFor). */
  walletFor: (account: number) => Promise<W>;
  /** Furrow with `wallet` as its payer and signer. */
  contractFor: (wallet: W) => PhoneContract;
  /** The weather cover with `wallet` as its company. Absent: no rain cover. */
  weatherFor?: (wallet: W) => PhoneWeather;
  /** Where the out refs of the rain cover policies it issued are kept (data/phone-rain-covers.json). */
  issuedPath: string;
  /** The tap: one kit, half to `company`, half to `farmer`; resolves once submitted. */
  tap: (to: TapTargets) => Promise<TapResult>;
  /** Where a kit's farmer half goes when only the demo company needs funds. */
  deployerAddress: string;
  stableUnit: string;
  now: () => number;
  /** Resolves once `txHash` is on chain and `address` lists its outputs. */
  waitForTx: (txHash: string, address: string) => Promise<void>;
  /** After each submit, in the background: the tx to a second node, and once more if not seen (broadcast.ts). */
  relay?: (tx: SignedTx) => Promise<void>;
};

export function createPhoneChain<W extends Wallet>(
  d: PhoneChainDeps<W>,
): { chain: PhoneChain; fund: (account: number) => Promise<string>; register: RegisterBatch; refundWet?: RefundWet } {
  const contracts = new Map<number, PhoneContract>();
  const contractOf = async (account: number) => {
    let contract = contracts.get(account);
    if (!contract) {
      contract = d.contractFor(await d.walletFor(account));
      contracts.set(account, contract);
    }
    return contract;
  };
  const { weatherFor } = d;
  let companyWeather: PhoneWeather | undefined;
  // ponytail: grows by one ref per rain cover and is never pruned; drop refs no longer at the script if it gets large.
  const issuedFile = new JsonFile<string[]>(d.issuedPath);
  let issued: ReadonlySet<string> = new Set(issuedFile.read([]));
  /** When each refund of the last hour was sent. */
  let refunds: readonly number[] = [];
  /** The demo company's txs, one after the other (see asCompany). */
  let companyTail: Promise<unknown> = Promise.resolve();
  const addressOf = async (account: number) => (await d.walletFor(account)).getChangeAddress();
  const keyHash = async (account: number) => deserializeAddress(await addressOf(account)).pubKeyHash;
  const submit = async (built: Pick<BuiltTx, "sign" | "submit" | "txHash" | "signedTx">) => {
    await built.sign();
    try {
      await built.submit();
    } catch (e) {
      // The node may have taken it even so (a timeout, a provider error).
      throw new MaybeSentError(e);
    }
    // Demeter has dropped a tx it took: send it through Koios too.
    void d.relay?.(built);
    return built.txHash;
  };

  const chain: PhoneChain = {
    async activate(account, bag, field) {
      const address = await addressOf(account);
      // The tap kit is submitted but not on chain yet.
      if ((await d.provider.fetchAddressUTxOs(address)).length === 0) {
        throw new PhoneError("Your phone wallet is being set up. Try again in a minute.");
      }
      const contract = await contractOf(account);
      return submit(
        await contract.activate({
          batchName: bag.batchName,
          index: bag.index,
          code: bag.bagCode,
          proof: bag.proof,
          farmer: deserializeAddress(address).pubKeyHash,
          field,
        }),
      );
    },
    async covers(account) {
      const contract = await contractOf(account);
      const found = await contract.coversOf(await keyHash(account));
      const covers = await Promise.all(
        found.map(async ({ datum }) => {
          // A closed batch pays nothing more; its covers still show.
          const batch = await contract.findBatch(datum.batch).catch(() => null);
          return {
            batchName: datum.batch,
            index: datum.index,
            opensAt: datum.activatedAt + (batch?.datum.claimFromMs ?? 0),
            closesAt: datum.claimUntil,
            upfront: batch?.datum.upfrontPerBag ?? 0n,
          };
        }),
      );
      return covers.sort((a, b) => a.opensAt - b.opensAt || a.index - b.index);
    },
    async pay(account, claim) {
      const contract = await contractOf(account);
      return submit(await contract.pay({ ...claim, farmerAddress: await addressOf(account) }));
    },
    keyHash,
    rainCover:
      weatherFor &&
      (async (account, terms) => {
        const farmer = await keyHash(account);
        return asWeatherCompany(weatherFor, async (weather) => {
          await fundCompany(terms.payout);
          const built = await weather.issue([{ ...terms, farmer }]);
          // Kept before the submit, so a tx that lands after a failed submit is still taken back when wet.
          const refs = built.outputs.filter((o) => o.label?.startsWith("policy")).map((o) => `${o.txHash}#${o.outputIndex}`);
          const next = new Set([...issued, ...refs]);
          issuedFile.write([...next]);
          issued = next;
          return built;
        });
      }),
  };

  const refundWet: RefundWet | undefined =
    weatherFor &&
    (async (policies, readings) => {
      const own = policies.map((p) => p.utxo).filter((u) => issued.has(`${u.input.txHash}#${u.input.outputIndex}`));
      if (own.length === 0) return undefined;
      const now = d.now();
      refunds = refunds.filter((t) => t > now - HOUR_MS);
      if (refunds.length >= MAX_REFUNDS_PER_HOUR) throw new Error("hourly refund limit reached");
      refunds = [...refunds, now];
      // The keeper logs the failure: the node's words, not the phone menu's.
      return asWeatherCompany(weatherFor, (weather) => weather.refund(own, readings)).catch((e: unknown) => {
        throw e instanceof MaybeSentError ? e.cause : e;
      });
    });

  /** A weather tx from the demo company, in its queue: the next company tx waits until this one is on chain. */
  function asWeatherCompany(weatherFor: (wallet: W) => PhoneWeather, build: (weather: PhoneWeather) => Promise<BuiltTx>): Promise<string> {
    return asCompany(
      async () => {
        companyWeather ??= weatherFor(await d.walletFor(BAG_COMPANY_ACCOUNT));
        return submit(await build(companyWeather));
      },
      async (txHash) => d.waitForTx(txHash, await addressOf(BAG_COMPANY_ACCOUNT)),
    );
  }

  async function fund(account: number): Promise<string> {
    const to = { company: await addressOf(BAG_COMPANY_ACCOUNT), farmer: await addressOf(account) };
    return (await d.tap(to)).txHash;
  }

  /** A kit sent to the demo company and not seen on chain yet: waited for, never sent twice. */
  let companyFunding: string | undefined;
  /** Tap a kit to the demo company unless it holds `stable` tUSD and its ada margin; resolves to its address. */
  async function fundCompany(stable: bigint): Promise<string> {
    const company = await addressOf(BAG_COMPANY_ACCOUNT);
    if (companyFunding) {
      await d.waitForTx(companyFunding, company);
      companyFunding = undefined;
    }
    const held = await d.provider.fetchAddressUTxOs(company);
    if (quantity(held, d.stableUnit) < stable || quantity(held, "lovelace") < COMPANY_MIN_LOVELACE) {
      companyFunding = (await d.tap({ company, farmer: d.deployerAddress })).txHash;
      await d.waitForTx(companyFunding, company);
      companyFunding = undefined;
    }
    return company;
  }

  /** Run `work` after the company's last tx; the one after it also waits for `landed`. */
  function asCompany<T>(work: () => Promise<T>, landed: (result: T) => Promise<unknown> = async () => undefined): Promise<T> {
    const run = companyTail.then(work);
    companyTail = run.then(landed).catch(() => undefined);
    return run;
  }

  const register: RegisterBatch = (codes: CodeTree) =>
    asCompany(async () => {
      const company = await fundCompany((DEMO_TERMS.payoutPerBag + FEE_ALLOWANCE_PER_BAG) * BigInt(codes.size));
      const now = d.now();
      const terms: BatchTerms = {
        payoutPerBag: DEMO_TERMS.payoutPerBag,
        upfrontPerBag: DEMO_TERMS.payoutPerBag,
        vestMs: DEMO_TERMS.vestMs,
        sellBy: now + DEMO_TERMS.sellByMs,
        claimFromMs: 0,
        claimUntilMs: DEMO_TERMS.claimUntilMs,
      };
      const { built, batchName } = await (await contractOf(BAG_COMPANY_ACCOUNT)).registerBatch(codes, terms);
      // Activations read the batch from the chain: wait until it is there.
      await d.waitForTx(await submit(built), company);
      return { batchName, sellBy: terms.sellBy };
    });

  return { chain, fund, register, refundWet };
}

/** Account `account` of `words` as a MeshWallet on preprod, made once and kept. */
export function meshWalletFor(provider: IFetcher & ISubmitter, words: string[]): (account: number) => Promise<MeshWallet> {
  const made = new Map<number, Promise<MeshWallet>>();
  return (account) => {
    let wallet = made.get(account);
    if (!wallet) {
      wallet = (async () => {
        const w = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words }, accountIndex: account });
        await w.init();
        return w;
      })();
      wallet.catch(() => made.delete(account));
      made.set(account, wallet);
    }
    return wallet;
  };
}
