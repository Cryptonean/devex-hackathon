import { vestingDatumToData, vestingScriptAddress, type VestingDatum } from "@contracts-library/meshjs";
import { serializeData, type IFetcher, type UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { decodeVestingDatum } from "./data.js";
import { findVestings } from "./vesting.js";

const FARMER = "aa".repeat(28);
const OTHER = "bb".repeat(28);
const COMPANY = "cc".repeat(28);
const POLICY = "dd".repeat(28);
const NAME = "74555344";

const datumFor = (beneficiary: string, total: bigint): VestingDatum => ({
  beneficiary: { kind: "key", hash: beneficiary },
  locker: { kind: "key", hash: COMPANY },
  vesting: [{ policyId: POLICY, assetName: NAME, total }],
  startTime: 1_000,
  endTime: 301_000,
  recoveryTime: 999_000,
});

const cbor = (d: VestingDatum) => serializeData(vestingDatumToData(d) as never);

const utxo = (n: number, d: VestingDatum | undefined): UTxO => ({
  input: { txHash: n.toString(16).padStart(64, "0"), outputIndex: 0 },
  output: {
    address: vestingScriptAddress(0),
    amount: [{ unit: "lovelace", quantity: "2000000" }],
    plutusData: d && cbor(d),
  },
});

describe("vesting payouts", () => {
  it("decodes the vesting datum lockParts writes", () => {
    const d = datumFor(FARMER, 800n);
    expect(decodeVestingDatum(cbor(d))).toEqual(d);
  });

  it("findVestings keeps only the beneficiary's", async () => {
    const fetcher = {
      fetchAddressUTxOs: async (address: string) => {
        expect(address).toBe(vestingScriptAddress(0));
        return [utxo(1, datumFor(FARMER, 800n)), utxo(2, datumFor(OTHER, 500n)), utxo(3, undefined)];
      },
    } as unknown as IFetcher;
    const found = await findVestings(fetcher, 0, FARMER);
    expect(found).toHaveLength(1);
    expect(found[0]!.amount).toBe(800n);
    expect(found[0]!.datum.beneficiary.hash).toBe(FARMER);
  });
});
