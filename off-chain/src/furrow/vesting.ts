import { claimParts, vestingScriptAddress, type VestingDatum } from "@contracts-library/meshjs";
import type { IFetcher, PartEntry, UTxO } from "@meshsdk/core";

import { decodeVestingDatum } from "./data.js";

// The later part of a claim payout sits in the contracts-library vesting
// script. These helpers find a farmer's vesting UTxOs and collect them.

export type Vesting = {
  utxo: UTxO;
  datum: VestingDatum;
  /** The total locked when the claim was paid (one asset, the stablecoin). */
  amount: bigint;
};

/** Every vesting UTxO whose beneficiary is the key hash `beneficiary`. */
export async function findVestings(
  fetcher: IFetcher,
  networkId: 0 | 1,
  beneficiary: string,
): Promise<Vesting[]> {
  const utxos = await fetcher.fetchAddressUTxOs(vestingScriptAddress(networkId));
  const found: Vesting[] = [];
  for (const utxo of utxos) {
    if (!utxo.output.plutusData) continue;
    let datum: VestingDatum;
    try {
      datum = decodeVestingDatum(utxo.output.plutusData);
    } catch {
      continue; // someone else's vesting UTxO with another shape
    }
    if (datum.beneficiary.kind !== "key" || datum.beneficiary.hash !== beneficiary) continue;
    const amount = datum.vesting.reduce((sum, a) => sum + a.total, 0n);
    found.push({ utxo, datum, amount });
  }
  return found;
}

/** Collect what has vested by `validFrom` (POSIX ms); the rest stays locked. */
export function collectVestingParts(v: Vesting, validFrom: number): PartEntry[] {
  return claimParts({ vestingUtxo: v.utxo, datum: v.datum, validFrom });
}
