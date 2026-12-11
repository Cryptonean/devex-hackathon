import { applyScript, scriptHashOf, slotStart } from "@contracts-library/meshjs";
import {
  type BuiltTx,
  deserializeAddress,
  guard,
  type IFetcher,
  type ISubmitter,
  type NetworkInput,
  networkConfig,
  output,
  type PartEntry,
  type PlutusScript,
  type PlutusScriptInput,
  pubKeyAddress,
  referenceInput,
  serializeAddressObj,
  spend,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";

import { findValidator } from "../blueprint.js";
import { bundledBlueprint } from "../blueprint.generated.js";
import { assertHex, byMember, quorumSigned } from "../furrow/codes.js";
import type { ChainOptions } from "../furrow/contract.js";
import { readFurrowSettings } from "../furrow/settings.js";
import { chainTime, type SettingsRef } from "../settings.js";
import {
  decodeWeatherPolicy,
  outputReferenceData,
  payoutRedeemer,
  type Reading,
  refundAfterTimeoutRedeemer,
  refundRedeemer,
  type WeatherPolicy,
  weatherPolicyData,
} from "./data.js";
import { weatherMessage } from "./message.js";

// Transaction builders for the `weather` validator (on-chain/validators/weather.ak).
// Each returns a built, UNSIGNED transaction: `await built.sign()`, then
// `await built.submit()`. No Node-only imports, so a frontend can use it.
//
// A policy is one UTxO at the weather script holding its payout. After the
// window, readings from at least the Settings quorum of the verifier
// committee, each member signing its own rainfall figure, pay the farmer
// (every figure below the threshold; anyone may submit, e.g. a keeper) or let
// the company take it back (every figure at or above the threshold). 60 days
// after the window, the company can take it back without readings.

/** Without a reading, the company can take a policy back this long after its window. */
export const REFUND_TIMEOUT_MS = 5_184_000_000;
const TTL_MS = 5 * 60_000;

export type WeatherProvider = IFetcher & ISubmitter;

export type WeatherDeployment = {
  /** The Settings instance holding `FurrowSettings`; its verifier committee signs readings. */
  settings: SettingsRef;
  /** A UTxO holding the weather script as a reference script (optional: the
   * script is small enough to attach). */
  weatherRef?: UTxO;
};

/** The weather part of a saved deployment record (deployments/<network>.json). */
export type WeatherRecord = {
  scriptHash: string;
  address: string;
  ref: { txHash: string; outputIndex: number };
};

/** One policy to issue. The payout is in the Settings stablecoin. */
export type PolicyTerms = {
  /** 28-byte payment key hash of the covered farmer. */
  farmer: string;
  /** Precision-5 geohash (`areaOf(lat, lon)`). */
  area: string;
  windowStart: number;
  windowEnd: number;
  /** Tenths of mm. */
  threshold: number;
  payout: bigint;
};

export type FoundPolicy = {
  utxo: UTxO;
  datum: WeatherPolicy;
  /** The UTxO holds at least the payout, so a payout can be built from it alone. */
  funded: boolean;
};

/** The weather script applied to its parameters (Settings policy and token name). */
export function weatherScriptFor(settings: SettingsRef): PlutusScript {
  if (bundledBlueprint === null) {
    throw new Error("No blueprint was bundled: build the on-chain component, then the off-chain one");
  }
  return applyScript(findValidator(bundledBlueprint, "weather.spend"), [
    settings.policyId,
    settings.tokenName,
  ]);
}

/** Restore a deployment from a saved record: fetches the reference script UTxO. */
export async function weatherDeploymentFrom(
  fetcher: IFetcher,
  settings: SettingsRef,
  record: WeatherRecord,
): Promise<WeatherDeployment> {
  const [weatherRef] = await fetcher.fetchUTxOs(record.ref.txHash, record.ref.outputIndex);
  if (!weatherRef) throw new Error(`Weather reference script ${record.ref.txHash}#${record.ref.outputIndex} not found`);
  return { settings, weatherRef };
}

type Value = Record<string, bigint>;

function valueOf(utxo: UTxO): Value {
  const value: Value = {};
  for (const { unit, quantity } of utxo.output.amount) {
    value[unit] = (value[unit] ?? 0n) + BigInt(quantity);
  }
  return value;
}

const unitOf = (p: WeatherPolicy) => (p.payoutPolicy === "" ? "lovelace" : p.payoutPolicy + p.payoutName);

function decoded(utxo: UTxO): FoundPolicy {
  if (!utxo.output.plutusData) throw new Error(`${utxo.input.txHash}#${utxo.input.outputIndex} has no inline datum`);
  const datum = decodeWeatherPolicy(utxo.output.plutusData);
  return { utxo, datum, funded: (valueOf(utxo)[unitOf(datum)] ?? 0n) >= datum.payoutAmount };
}

/** Throws unless every policy covers the same area and window: one reading signs one. */
function sameReading(policies: FoundPolicy[]): WeatherPolicy {
  const [first] = policies;
  if (!first) throw new Error("No policies given");
  for (const { datum } of policies) {
    if (
      datum.area !== first.datum.area ||
      datum.windowStart !== first.datum.windowStart ||
      datum.windowEnd !== first.datum.windowEnd
    ) {
      throw new Error("One reading covers one area and window: split the policies");
    }
  }
  return first.datum;
}

export class WeatherContract {
  readonly scriptHash: string;
  readonly address: string;
  private readonly script: PlutusScriptInput;
  private readonly provider: WeatherProvider;
  private readonly wallet: TxWallet;
  private readonly deployment: WeatherDeployment;
  private readonly builder: TxBuilder;
  private readonly networkId: 0 | 1;

  constructor(input: {
    provider: WeatherProvider;
    network: NetworkInput;
    wallet: TxWallet;
    deployment: WeatherDeployment;
  }) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.deployment = input.deployment;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.networkId = networkConfig(input.network).networkId === 1 ? 1 : 0;
    const script = weatherScriptFor(input.deployment.settings);
    this.scriptHash = scriptHashOf(script);
    this.address = this.builder.scriptAddress(script);
    this.script = input.deployment.weatherRef ? { reference: input.deployment.weatherRef } : script;
  }

  /** The hex message the oracle signs for `rainfall` (tenths of mm) over a policy's area and window. */
  readingMessage(policy: Pick<WeatherPolicy, "area" | "windowStart" | "windowEnd">, rainfall: number): string {
    return weatherMessage(this.scriptHash, policy.area, policy.windowStart, policy.windowEnd, rainfall);
  }

  private async now(): Promise<number> {
    return slotStart(this.builder, await chainTime(this.provider));
  }

  private async walletKeyHash(): Promise<string> {
    const { changeAddress } = await this.builder.readPayer(this.wallet);
    const { pubKeyHash } = deserializeAddress(changeAddress);
    if (!pubKeyHash) throw new Error("The wallet's change address has no payment key");
    return pubKeyHash;
  }

  /** The Settings UTxO and the oracle (the Furrow verifier committee) in force now. */
  private async oracle(): Promise<{
    utxo: UTxO;
    verifiers: string[];
    quorum: number;
    stable: { policy: string; name: string };
  }> {
    const state = await readFurrowSettings({ provider: this.provider }, this.deployment.settings);
    return {
      utxo: state.utxo,
      verifiers: state.current.verifiers,
      quorum: state.current.quorum,
      stable: { policy: state.current.stablePolicy, name: state.current.stableName },
    };
  }

  /** Throws unless `readings` (in member order) meet the committee rule for `policy`'s area and window. */
  private async checkReadings(
    policy: WeatherPolicy,
    readings: Reading[],
    oracle: { verifiers: string[]; quorum: number },
  ): Promise<void> {
    const ok = await quorumSigned(oracle.verifiers, oracle.quorum, readings, (r) =>
      this.readingMessage(policy, r.rainfall),
    );
    if (!ok) {
      throw new Error(
        `These readings need valid signatures from ${oracle.quorum} different members of the verifier committee for this area and window`,
      );
    }
  }

  /**
   * Issue one policy per entry, funded from the wallet in the Settings
   * stablecoin. The wallet's key becomes each policy's company.
   */
  async issue(policies: PolicyTerms[], opts: ChainOptions = {}): Promise<BuiltTx> {
    if (policies.length === 0) throw new Error("No policies to issue");
    const company = await this.walletKeyHash();
    const { stable } = await this.oracle();
    const unit = stable.policy + stable.name;
    const parts: PartEntry[] = policies.map((p, i) => {
      const datum: WeatherPolicy = {
        area: p.area,
        windowStart: p.windowStart,
        windowEnd: p.windowEnd,
        threshold: p.threshold,
        payoutPolicy: stable.policy,
        payoutName: stable.name,
        payoutAmount: p.payout,
        farmer: p.farmer,
        company,
      };
      return output({
        address: this.address,
        value: { [unit]: p.payout },
        datum: { type: "inline", data: weatherPolicyData(datum) },
        label: `policy${i}`,
      });
    });
    // Chaining (see ChainOptions): pay from the given UTxOs, after unconfirmed transactions.
    const payer = opts.payerUtxos
      ? { changeAddress: (await this.builder.readPayer(this.wallet)).changeAddress, utxos: opts.payerUtxos }
      : this.wallet;
    return this.builder.build(parts, { payer, after: opts.after?.length ? opts.after : undefined });
  }

  /** Policies at the script whose datum decodes, optionally filtered. */
  async findPolicies(filter: { company?: string; farmer?: string; area?: string } = {}): Promise<FoundPolicy[]> {
    const found: FoundPolicy[] = [];
    for (const utxo of await this.provider.fetchAddressUTxOs(this.address)) {
      let policy: FoundPolicy;
      try {
        policy = decoded(utxo);
      } catch {
        continue; // anyone can send junk to a script address
      }
      const d = policy.datum;
      if (filter.company !== undefined && d.company !== filter.company) continue;
      if (filter.farmer !== undefined && d.farmer !== filter.farmer) continue;
      if (filter.area !== undefined && d.area !== filter.area) continue;
      found.push(policy);
    }
    return found;
  }

  /**
   * Pay every policy in `policyUtxos` (same area and window) to its farmer
   * against committee readings that are all below each threshold (at least
   * the Settings quorum of them, any order). Any wallet may submit: it pays
   * only the fee, and each farmer gets the whole policy UTxO. A farmer's
   * payout goes to `farmerAddresses[farmer]` when given (it must carry that
   * payment key), else to the farmer's key with no stake part.
   */
  async payout(
    policyUtxos: UTxO[],
    readings: Reading[],
    farmerAddresses: Record<string, string> = {},
  ): Promise<BuiltTx> {
    const policies = policyUtxos.map(decoded);
    const shared = sameReading(policies);
    const sorted = byMember(readings);
    const oracle = await this.oracle();
    await this.checkReadings(shared, sorted, oracle);
    for (const { datum, funded } of policies) {
      if (sorted.some((r) => r.rainfall >= datum.threshold)) {
        throw new Error("A reading reached the threshold: no payout");
      }
      if (!funded) throw new Error("A policy UTxO holds less than its payout");
    }
    const from = await this.now();
    if (from <= shared.windowEnd) {
      throw new Error(`Payouts open after ${new Date(shared.windowEnd).toISOString()}`);
    }
    const parts: PartEntry[] = [
      referenceInput({ utxo: oracle.utxo, label: "settings" }),
      validity({ from, until: slotStart(this.builder, from + TTL_MS) }),
    ];
    for (const { utxo, datum } of policies) {
      parts.push(
        spend.plutus({ utxo, script: this.script, redeemer: { data: payoutRedeemer(sorted) } }),
        output({
          address: this.farmerAddress(datum.farmer, farmerAddresses[datum.farmer]),
          value: valueOf(utxo),
          // Names the policy it pays, as the contract requires.
          datum: { type: "inline", data: outputReferenceData(utxo.input) },
        }),
      );
    }
    return this.builder.build(parts, { payer: this.wallet });
  }

  private farmerAddress(farmer: string, given?: string): string {
    assertHex("The farmer's key hash", farmer, 28);
    if (given === undefined) return serializeAddressObj(pubKeyAddress(farmer), this.networkId);
    if (deserializeAddress(given).pubKeyHash !== farmer) {
      throw new Error("That address does not belong to the farmer on this policy");
    }
    return given;
  }

  /**
   * The company takes back its policies (the wallet must be the company):
   * with committee readings all at or above every threshold (at least the
   * Settings quorum of them, any order), or without readings 60 days after
   * the window.
   */
  async refund(policyUtxos: UTxO[], readings?: Reading[]): Promise<BuiltTx> {
    const policies = policyUtxos.map(decoded);
    const company = await this.walletKeyHash();
    if (policies.length === 0) throw new Error("No policies given");
    if (policies.some((p) => p.datum.company !== company)) {
      throw new Error("Only the company that issued a policy can take it back: connect its wallet");
    }
    const sorted = readings ? byMember(readings) : undefined;
    const parts: PartEntry[] = [guard.pubKey({ keyHash: company })];
    if (sorted) {
      const shared = sameReading(policies);
      const oracle = await this.oracle();
      await this.checkReadings(shared, sorted, oracle);
      if (policies.some((p) => sorted.some((r) => r.rainfall < p.datum.threshold))) {
        throw new Error("A reading was below the threshold: the farmer is owed this payout");
      }
      parts.push(referenceInput({ utxo: oracle.utxo, label: "settings" }));
    } else {
      const from = await this.now();
      const opens = Math.max(...policies.map((p) => p.datum.windowEnd)) + REFUND_TIMEOUT_MS;
      if (from <= opens) {
        throw new Error(`Without a reading, a refund only after ${new Date(opens).toISOString()}`);
      }
      parts.push(validity({ from }));
    }
    const redeemer = sorted ? refundRedeemer(sorted) : refundAfterTimeoutRedeemer();
    for (const { utxo } of policies) {
      parts.push(spend.plutus({ utxo, script: this.script, redeemer: { data: redeemer } }));
    }
    return this.builder.build(parts, { payer: this.wallet });
  }
}
