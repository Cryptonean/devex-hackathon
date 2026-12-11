import {
  lockParts,
  nftNameFromRef,
  slotStart,
  vestingScript,
  type VestingDatum,
} from "@contracts-library/meshjs";
import {
  type BuiltTx,
  type BuiltTxData,
  deserializeAddress,
  guard,
  type IFetcher,
  type ISubmitter,
  metadata,
  mint,
  type NetworkInput,
  networkConfig,
  output,
  type PartEntry,
  pubKeyAddress,
  referenceInput,
  resolveScriptHash,
  serializeAddressObj,
  spend,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
  type UtxoInput,
  validity,
} from "@meshsdk/core";

import {
  activateCoverParts,
  cip113Wallet,
  type Covers,
  covers,
  expireCoverParts,
  furrowScript,
  nodeFor,
  nodesOf,
  payCoverParts,
  registryAddress,
} from "../cip113/covers.js";
import type { Core } from "../cip113/deploy.js";
import { findValidator } from "../blueprint.js";
import { bundledBlueprint } from "../blueprint.generated.js";
import { chainTime, type SettingsRef } from "../settings.js";
import {
  activationMessage,
  assertHex,
  bagSeed,
  byMember,
  type CodeTree,
  coverName,
  emptyBitmap,
  isUsed,
  markUsed,
  publicKeyOf,
  quorumSigned,
  signWith,
  verdictMessage,
  verifyProof,
  type Vote,
} from "./codes.js";
import {
  activateRedeemer,
  batchDatumData,
  type BatchDatum,
  closeBatchRedeemer,
  type CoverDatum,
  decodeBatchDatum,
  decodeCoverDatum,
  type FurrowParams,
  type PlutusAddress,
  payRedeemer,
  registerBatchRedeemer,
  useTokenRedeemer,
} from "./data.js";
import { readFurrowSettings } from "./settings.js";

// Transaction builders for the `furrow` validator (on-chain/validators/furrow.ak).
// Each returns a built, UNSIGNED transaction: `await built.sign()`, then
// `await built.submit()`. No Node-only imports, so a frontend can use it.
//
// Covers are CIP-113 programmable tokens (see ../cip113/covers.ts): they live in
// the farmer's CIP-113 wallet, cannot be moved, and are minted by Activate and
// burned by Pay or ExpireCover. The batch token is a plain native token.

/** How long the builders make a transaction valid for. */
const TTL_MS = 5 * 60_000;
/** Activations record the end of their validity range as the activation
 * time, and vesting starts at the end of a payment's range: keep both short
 * (a block comes every 20 s on average, so 90 s rarely runs out). */
const ACTIVATE_TTL_MS = 90_000;
const PAY_TTL_MS = 90_000;

/** Metadata label for the farmer's field pin, written into the activation. */
export const FIELD_METADATA_LABEL = 1863;

/** A field location as written into an activation's metadata. */
export type FieldPin = { lat: number; lon: number };

/** The activation metadata for a field pin: strings with 5 decimals. */
export function fieldMetadata(field: FieldPin): { seedproof: { field: [string, string] } } {
  const ok = (v: number, max: number) => Number.isFinite(v) && Math.abs(v) <= max;
  if (!ok(field.lat, 90) || !ok(field.lon, 180)) throw new Error("The field location is not a valid latitude and longitude");
  return { seedproof: { field: [field.lat.toFixed(5), field.lon.toFixed(5)] } };
}

/**
 * Building on transactions that are sent but not yet in a block (mempool
 * chaining): `after` are those transactions, `payerUtxos` the payer's
 * spendable UTxOs including their outputs (see Mesh's `utxosAfter`). The
 * payer is then not read from the chain, so sign with the wallet explicitly:
 * `built.sign({ signers: wallet })`.
 */
export type ChainOptions = {
  after?: readonly BuiltTxData[];
  payerUtxos?: readonly UtxoInput[];
};

/** A UTxO from the chain, or an output of a built transaction. */
export type KnownUtxo = UTxO | UtxoInput;
const meshUtxo = (u: KnownUtxo): UTxO =>
  typeof u === "object" && "input" in u ? (u as UTxO) : toMeshUtxo(u as UtxoInput);
/** After vesting ends, the farmer has this long before the company may recover. */
export const RECOVERY_MS = 15_552_000_000;

export type FurrowProvider = IFetcher & ISubmitter;

export type FurrowDeployment = {
  /** The contracts-library Settings instance holding `FurrowSettings`. */
  settings: SettingsRef;
  /** Hash of the contracts-library vesting script payouts are locked in. */
  vestingHash: string;
  /** The CIP-113 core the covers are registered with (see ../cip113/deploy.ts). */
  core: Core;
  /** A UTxO holding Furrow as a reference script. Needed for Pay, which is
   * over the 16 KB transaction limit with Furrow attached. */
  furrowRef?: UTxO;
};

/** The Furrow script applied to its five parameters, from the bundled blueprint. */
export function furrowScriptFor(d: Omit<FurrowDeployment, "furrowRef">) {
  if (bundledBlueprint === null) {
    throw new Error("No blueprint was bundled: build the on-chain component, then the off-chain one");
  }
  return furrowScript(findValidator(bundledBlueprint, "furrow.spend"), d.core, {
    settingsPolicy: d.settings.policyId,
    settingsName: d.settings.tokenName,
    vestingHash: d.vestingHash,
  });
}

/** The library's vesting script hash (pinned in @contracts-library/meshjs). */
export function libraryVestingHash(): string {
  const script = vestingScript();
  return resolveScriptHash(script.code, script.version);
}

/** The terms a seed company chooses for a batch. Times are POSIX ms. */
export type BatchTerms = {
  payoutPerBag: bigint;
  upfrontPerBag: bigint;
  vestMs: number;
  sellBy: number;
  claimFromMs: number;
  claimUntilMs: number;
};

type Value = Record<string, bigint>;

/** Throws a plain-English error for terms the contract would refuse. */
export function assertTerms(terms: BatchTerms, now: number): void {
  const whole = (n: number) => Number.isSafeInteger(n);
  if (terms.payoutPerBag <= 0n) throw new Error("The payout per bag must be more than 0");
  if (terms.upfrontPerBag < 0n || terms.upfrontPerBag > terms.payoutPerBag) {
    throw new Error("The upfront part must be between 0 and the payout");
  }
  if (!whole(terms.vestMs) || terms.vestMs <= 0) throw new Error("The vesting time must be more than 0");
  if (!whole(terms.claimFromMs) || !whole(terms.claimUntilMs) || terms.claimFromMs < 0) {
    throw new Error("Claim times must be whole, non-negative milliseconds");
  }
  if (terms.claimFromMs >= terms.claimUntilMs) {
    throw new Error("Claims must open before they close");
  }
  if (!whole(terms.sellBy) || terms.sellBy <= now) throw new Error("The sell-by date must be in the future");
}

/** A batch's value after paying one claim: a stablecoin entry that reaches 0
 * is removed, since an output cannot hold 0 of a token. */
export function valueAfterPayout(value: Value, unit: string, payout: bigint): Value {
  const left = (value[unit] ?? 0n) - payout;
  if (left < 0n) throw new Error("The batch deposit cannot cover this payout");
  const { [unit]: _paid, ...rest } = value;
  return left === 0n ? rest : { ...rest, [unit]: left };
}

function valueOf(utxo: UTxO): Value {
  const value: Value = {};
  for (const { unit, quantity } of utxo.output.amount) {
    value[unit] = (value[unit] ?? 0n) + BigInt(quantity);
  }
  return value;
}

export class FurrowContract {
  readonly scriptCode: string;
  readonly policyId: string;
  readonly address: string;
  /** The CIP-113 view: cover policy, core scripts, Furrow as a script input. */
  readonly covers: Covers;
  private readonly provider: FurrowProvider;
  private readonly wallet: TxWallet;
  private readonly deployment: FurrowDeployment;
  private readonly builder: TxBuilder;
  private readonly networkId: 0 | 1;

  constructor(input: {
    provider: FurrowProvider;
    network: NetworkInput;
    wallet: TxWallet;
    deployment: FurrowDeployment;
  }) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.deployment = input.deployment;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    const script = furrowScriptFor(input.deployment);
    this.covers = covers(input.deployment.core, script, input.deployment.furrowRef);
    this.scriptCode = script.code;
    this.policyId = this.covers.furrowHash;
    this.address = this.builder.scriptAddress(script);
  }

  /** Furrow as a script input: its reference UTxO when there is one. */
  private get script() {
    return this.covers.furrow;
  }

  /** The address of a key hash, without a stake part. */
  keyAddress(keyHash: string): string {
    return serializeAddressObj(pubKeyAddress(keyHash), this.networkId);
  }

  private bech32(address: PlutusAddress): string {
    if (address.payment.kind !== "key" || address.stake?.kind === "script") {
      throw new Error("Only key fee addresses are supported");
    }
    return serializeAddressObj(pubKeyAddress(address.payment.hash, address.stake?.hash), this.networkId);
  }

  private static keyHashOf(changeAddress: string): string {
    const { pubKeyHash } = deserializeAddress(changeAddress);
    if (!pubKeyHash) throw new Error("The wallet's change address has no payment key");
    return pubKeyHash;
  }

  /** The payer for a build: the wallet, or a snapshot of its UTxOs when chaining. */
  private async build(parts: PartEntry[], opts: ChainOptions = {}): Promise<BuiltTx> {
    const payer = opts.payerUtxos
      ? { changeAddress: await this.changeAddress(), utxos: opts.payerUtxos }
      : this.wallet;
    return this.builder.build(parts, { payer, after: opts.after?.length ? opts.after : undefined });
  }

  private changeAddressCache?: string;
  private async changeAddress(): Promise<string> {
    this.changeAddressCache ??= (await this.builder.readPayer(this.wallet)).changeAddress;
    return this.changeAddressCache;
  }

  /** Throws unless the connected wallet holds `keyHash`'s key. */
  private async requireSigner(keyHash: string, who: string): Promise<void> {
    const { changeAddress } = await this.builder.readPayer(this.wallet);
    if (FurrowContract.keyHashOf(changeAddress) !== keyHash) {
      throw new Error(`Only the ${who} can do this: connect the ${who}'s wallet`);
    }
  }

  /** Throws unless the chain's time is past `deadline`. */
  private async requireAfter(deadline: number, what: string): Promise<void> {
    if ((await chainTime(this.provider)) <= deadline) {
      throw new Error(`${what} only after ${new Date(deadline).toISOString()}`);
    }
  }

  /** The Settings UTxO and the protocol params in force now. */
  async settings(): Promise<{ utxo: UTxO; params: FurrowParams }> {
    const state = await readFurrowSettings({ provider: this.provider }, this.deployment.settings);
    return { utxo: state.utxo, params: state.current };
  }

  private async now(): Promise<number> {
    return slotStart(this.builder, await chainTime(this.provider));
  }

  /** The script UTxO holding this policy's token `name`, if any. */
  private async holding(name: string): Promise<UTxO | undefined> {
    const unit = this.policyId + name.toLowerCase();
    const utxos = await this.provider.fetchAddressUTxOs(this.address, unit);
    return utxos.find((u) => u.output.plutusData !== undefined);
  }

  async findBatch(batchName: string, known?: KnownUtxo): Promise<{ utxo: UTxO; datum: BatchDatum }> {
    if (known) {
      const utxo = meshUtxo(known);
      const unit = this.policyId + batchName.toLowerCase();
      if (!utxo.output.plutusData || !utxo.output.amount.some((a) => a.unit === unit)) {
        throw new Error(`That output is not batch ${batchName}`);
      }
      return { utxo, datum: decodeBatchDatum(utxo.output.plutusData) };
    }
    const utxo = await this.holding(batchName);
    if (!utxo) throw new Error(`Batch ${batchName} not found (closed, or not registered yet)`);
    return { utxo, datum: decodeBatchDatum(utxo.output.plutusData!) };
  }

  /** The cover of bag `index`, in `farmer`'s CIP-113 wallet. */
  async findCover(
    batchName: string,
    index: number,
    farmer: string,
    known?: KnownUtxo,
  ): Promise<{ utxo: UTxO; datum: CoverDatum }> {
    assertHex("The farmer's key hash", farmer, 28);
    const unit = this.covers.coverPolicy + coverName(batchName, index);
    if (known) {
      const utxo = meshUtxo(known);
      if (!utxo.output.plutusData || !utxo.output.amount.some((a) => a.unit === unit)) {
        throw new Error(`That output is not the cover of bag ${index}`);
      }
      return { utxo, datum: decodeCoverDatum(utxo.output.plutusData) };
    }
    const wallet = cip113Wallet(this.covers.core, farmer);
    const utxo = (await this.provider.fetchAddressUTxOs(wallet, unit)).find(
      (u) => u.output.plutusData !== undefined,
    );
    if (!utxo) throw new Error(`Bag ${index} has no active cover for this farmer`);
    return { utxo, datum: decodeCoverDatum(utxo.output.plutusData!) };
  }

  /** Every cover in `farmer`'s CIP-113 wallet, for this deployment. */
  async coversOf(
    farmer: string,
  ): Promise<{ utxo: UTxO; datum: CoverDatum; coverName: string }[]> {
    assertHex("The farmer's key hash", farmer, 28);
    const utxos = await this.provider.fetchAddressUTxOs(cip113Wallet(this.covers.core, farmer));
    const found: { utxo: UTxO; datum: CoverDatum; coverName: string }[] = [];
    for (const utxo of utxos) {
      const unit = utxo.output.amount.find((a) => a.unit.startsWith(this.covers.coverPolicy))?.unit;
      if (!unit || !utxo.output.plutusData) continue;
      found.push({
        utxo,
        datum: decodeCoverDatum(utxo.output.plutusData),
        coverName: unit.slice(this.covers.coverPolicy.length),
      });
    }
    return found;
  }

  /** The cover token's registry node, fetched fresh: an insert next to it moves it. */
  private async coverNode(): Promise<UTxO> {
    const utxos = await this.provider.fetchAddressUTxOs(registryAddress(this.covers.core));
    return nodeFor(nodesOf(this.covers.core, utxos), this.covers.coverPolicy).utxo;
  }

  /** The cover policy id: covers are CIP-113 tokens under it. */
  get coverPolicy(): string {
    return this.covers.coverPolicy;
  }

  /**
   * Register a batch of `codes.size` bags (see `buildCodeTree`): lock a deposit
   * that pays every bag and pay the protocol fee. The wallet's key becomes the
   * batch's company.
   */
  async registerBatch(
    codes: CodeTree,
    terms: BatchTerms,
    opts: ChainOptions = {},
  ): Promise<{ built: BuiltTx; batchName: string }> {
    const { utxo: settingsUtxo, params } = await this.settings();
    if (params.paused) throw new Error("The protocol is paused: no new batches");
    assertTerms(terms, await chainTime(this.provider));
    const utxos = opts.payerUtxos ?? (await this.builder.readPayer(this.wallet)).utxos;
    const changeAddress = await this.changeAddress();
    const first = utxos[0];
    if (first === undefined) throw new Error("No UTxOs found in wallet");
    const seed = meshUtxo(first).input;
    const company = FurrowContract.keyHashOf(changeAddress);
    const seedRef = { txHash: seed.txHash, outputIndex: seed.outputIndex };
    const batchName = nftNameFromRef(seedRef);
    const stable = params.stablePolicy + params.stableName;
    const bags = BigInt(codes.size);
    const datum: BatchDatum = {
      ...terms,
      company,
      codesRoot: codes.root,
      bagCount: codes.size,
      used: emptyBitmap(codes.size),
      stablePolicy: params.stablePolicy,
      stableName: params.stableName,
    };
    const until = slotStart(this.builder, Math.min((await this.now()) + TTL_MS, terms.sellBy));
    const fee = params.feePerBag * bags;

    const parts: PartEntry[] = [
      spend.pubKey({ utxo: first, label: "seed" }),
      mint.plutus({
        script: this.script,
        redeemer: { data: registerBatchRedeemer(seedRef) },
        assets: { [batchName]: 1n },
      }),
      output({
        address: this.address,
        value: { [this.policyId + batchName]: 1n, [stable]: terms.payoutPerBag * bags },
        datum: { type: "inline", data: batchDatumData(datum) },
        label: "batch",
      }),
      referenceInput({ utxo: settingsUtxo, label: "settings" }),
      guard.pubKey({ keyHash: company }),
      validity({ until }),
    ];
    if (fee > 0n) {
      parts.push(
        output({
          address: this.bech32(params.feeAddress),
          value: { [stable]: fee },
          // Tagged with this deployment, as the contract requires.
          datum: { type: "inline", data: this.policyId },
          label: "fee",
        }),
      );
    }
    const built = await this.build(parts, opts);
    return { built, batchName };
  }

  /**
   * Activate cover on bag `index` for `farmer` (a 28-byte key hash) with the
   * code printed in the bag. Anyone can submit; the farmer need not sign.
   */
  async activate(input: {
    batchName: string;
    index: number;
    code: string;
    proof: string[];
    farmer: string;
    /** The batch output when it is not on chain yet (chaining). */
    batch?: KnownUtxo;
    /** The farmer's field, written into the activation as public metadata. */
    field?: FieldPin;
  }, opts: ChainOptions = {}): Promise<BuiltTx> {
    const { batchName, index, farmer } = input;
    const { utxo: settingsUtxo, params } = await this.settings();
    if (params.paused) throw new Error("The protocol is paused: no activations");
    const batch = await this.findBatch(batchName, input.batch);
    if (index < 0 || index >= batch.datum.bagCount) throw new Error(`No bag ${index} in this batch`);
    if (isUsed(batch.datum.used, index)) {
      throw new Error("This code was already used: the bag may be fake");
    }
    assertHex("The farmer's key hash", farmer, 28);
    const seed = bagSeed(input.code);
    const bagKey = await publicKeyOf(seed);
    if (!verifyProof(batch.datum.codesRoot, bagKey, index, input.proof)) {
      throw new Error(`That code does not belong to bag ${index} of this batch: the bag may be fake`);
    }
    const signature = await signWith(seed, activationMessage(this.policyId, batchName, farmer));

    const from = await this.now();
    const until = slotStart(this.builder, Math.min(from + ACTIVATE_TTL_MS, batch.datum.sellBy));
    if (until <= from) throw new Error("This batch is past its sell-by date");
    const cover = coverName(batchName, index);
    const covered: CoverDatum = {
      batch: batchName,
      index,
      farmer,
      activatedAt: until,
      claimUntil: until + batch.datum.claimUntilMs,
    };

    const parts: PartEntry[] = [
        spend.plutus({
          utxo: batch.utxo,
          script: this.script,
          redeemer: {
            data: activateRedeemer({ index, bagKey, proof: input.proof, farmer, signature }),
          },
          label: "batch",
        }),
        output({
          address: this.address,
          value: valueOf(batch.utxo),
          datum: {
            type: "inline",
            data: batchDatumData({ ...batch.datum, used: markUsed(batch.datum.used, index) }),
          },
          label: "batchOut",
        }),
        referenceInput({ utxo: settingsUtxo, label: "settings" }),
        validity({ from, until }),
        // The cover, a CIP-113 token, minted into the farmer's CIP-113 wallet.
        ...activateCoverParts(this.covers, {
          node: await this.coverNode(),
          coverName: cover,
          datum: covered,
        }),
    ];
    if (input.field) {
      parts.push(metadata({ metadataLabel: FIELD_METADATA_LABEL, value: fieldMetadata(input.field) }));
    }
    return this.build(parts, opts);
  }

  /**
   * Pay the claim on bag `index` against votes from the verifier committee
   * (at least the Settings quorum, each signing `verdictMessage`): the upfront
   * part to the farmer now, the rest into library vesting. Votes may come in
   * any order. `farmerAddress` is the farmer's wallet address: the upfront
   * part goes there, and its payment key finds the cover. The cover is burned
   * through CIP-113, which needs the owner's consent: the farmer must sign too
   * (`await built.sign({ signers: farmerWallet })`).
   */
  async pay(input: {
    batchName: string;
    index: number;
    evidence: string;
    validUntil: number;
    votes: Vote[];
    farmerAddress: string;
    /** The batch and cover outputs when they are not on chain yet (chaining). */
    batch?: KnownUtxo;
    cover?: KnownUtxo;
  }, opts: ChainOptions = {}): Promise<BuiltTx> {
    const { batchName, index, farmerAddress } = input;
    const { utxo: settingsUtxo, params } = await this.settings();
    const batch = await this.findBatch(batchName, input.batch);
    const farmer = deserializeAddress(farmerAddress).pubKeyHash;
    if (!farmer) throw new Error("The farmer's address has no payment key");
    const cover = await this.findCover(batchName, index, farmer, input.cover);
    const b = batch.datum;
    const name = coverName(batchName, index);
    const message = verdictMessage(this.policyId, name, input.evidence, input.validUntil);
    const votes = byMember(input.votes);
    if (!(await quorumSigned(params.verifiers, params.quorum, votes, () => message))) {
      throw new Error(
        `This claim needs valid votes from ${params.quorum} different members of the verifier committee`,
      );
    }

    const from = await this.now();
    const opens = cover.datum.activatedAt + b.claimFromMs;
    if (from < opens) throw new Error(`Claims open at ${new Date(opens).toISOString()}`);
    if (from >= cover.datum.claimUntil) throw new Error(`Bag ${index}'s claim window has closed`);
    if (from >= input.validUntil) throw new Error("This verdict has expired: ask the verifier for a new one");
    const until = slotStart(
      this.builder,
      Math.min(from + PAY_TTL_MS, input.validUntil, cover.datum.claimUntil),
    );
    if (until <= from) throw new Error("Too little time left to submit: try again with a new verdict");

    const stable = b.stablePolicy + b.stableName;
    const batchValue = valueAfterPayout(valueOf(batch.utxo), stable, b.payoutPerBag);
    const vested = b.payoutPerBag - b.upfrontPerBag;
    const coverAda = valueOf(cover.utxo).lovelace ?? 0n;
    if (cover.datum.farmer !== farmer) {
      throw new Error("That address does not belong to the farmer on this cover");
    }

    const parts: PartEntry[] = [
      spend.plutus({
        utxo: batch.utxo,
        script: this.script,
        redeemer: {
          data: payRedeemer({ index, evidence: input.evidence, validUntil: input.validUntil, votes }),
        },
        label: "batch",
      }),
      output({
        address: this.address,
        value: batchValue,
        datum: { type: "inline", data: batchDatumData(b) },
        label: "batchOut",
      }),
      output({
        address: farmerAddress,
        value: b.upfrontPerBag > 0n ? { lovelace: coverAda, [stable]: b.upfrontPerBag } : { lovelace: coverAda },
        // Tagged with the cover name, as the contract requires.
        datum: { type: "inline", data: name },
        label: "upfront",
      }),
      referenceInput({ utxo: settingsUtxo, label: "settings" }),
      validity({ from, until }),
      // Burn the cover from the farmer's CIP-113 wallet.
      ...payCoverParts(this.covers, {
        node: await this.coverNode(),
        cover: cover.utxo,
        coverName: name,
        farmer,
      }),
    ];
    if (vested > 0n) {
      const terms: VestingDatum = {
        beneficiary: { kind: "key", hash: cover.datum.farmer },
        locker: { kind: "key", hash: b.company },
        vesting: [{ policyId: b.stablePolicy, assetName: b.stableName, total: vested }],
        startTime: until,
        endTime: until + b.vestMs,
        recoveryTime: until + b.vestMs + RECOVERY_MS,
      };
      // 2 ada: the vesting datum needs more than the library's 1.5 ada default.
      parts.push(
        ...lockParts({ datum: terms, networkId: this.networkId, minUtxoLovelace: 2_000_000n }),
      );
    }
    return this.build(parts, opts);
  }

  /**
   * After the claim window, the farmer burns an unclaimed cover and takes
   * back its ada. The connected wallet must be the farmer's.
   */
  async expireCover(
    batchName: string,
    index: number,
    known: { cover?: KnownUtxo } = {},
    opts: ChainOptions = {},
  ): Promise<BuiltTx> {
    const farmer = FurrowContract.keyHashOf(await this.changeAddress());
    const cover = await this.findCover(batchName, index, farmer, known.cover);
    await this.requireAfter(cover.datum.claimUntil, "A cover can be expired");
    return this.build(
      expireCoverParts(this.covers, {
        node: await this.coverNode(),
        cover: cover.utxo,
        coverName: coverName(batchName, index),
        farmer,
        validFrom: cover.datum.claimUntil + 1,
      }),
      opts,
    );
  }

  /** After every claim window, the company takes back what is left. */
  async closeBatch(
    batchName: string,
    known: { batch?: KnownUtxo } = {},
    opts: ChainOptions = {},
  ): Promise<BuiltTx> {
    const batch = await this.findBatch(batchName, known.batch);
    await this.requireSigner(batch.datum.company, "seed company");
    await this.requireAfter(
      batch.datum.sellBy + batch.datum.claimUntilMs,
      "A batch can be closed",
    );
    return this.build(
      [
        spend.plutus({
          utxo: batch.utxo,
          script: this.script,
          redeemer: { data: closeBatchRedeemer() },
          label: "batch",
        }),
        mint.plutus({
          script: this.script,
          redeemer: { data: useTokenRedeemer(batchName) },
          assets: { [batchName]: -1n },
        }),
        guard.pubKey({ keyHash: batch.datum.company }),
        validity({ from: batch.datum.sellBy + batch.datum.claimUntilMs + 1 }),
      ],
      opts,
    );
  }
}

