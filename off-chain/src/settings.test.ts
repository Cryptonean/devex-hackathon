import type { IFetcher, UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { findSettingsUtxo, type SettingsDeployment, settingsRefFor } from "./settings.js";

// Offline: Settings script derivation is pure.
const DEPLOYMENT: SettingsDeployment = {
  seedUtxo: {
    txHash: "0000000000000000000000000000000000000000000000000000000000000000",
    outputIndex: 0,
  },
  authKeyHash: "00000000000000000000000000000000000000000000000000000000",
  applyDelay: 0,
};

describe("Settings instance", () => {
  it("derives the settings NFT and address from a deployment", () => {
    const ref = settingsRefFor(DEPLOYMENT, 0);
    expect(ref.policyId).toMatch(/^[0-9a-f]{56}$/);
    expect(ref.tokenName).toBe("73657474696e6773"); // "settings"
    expect(ref.address.startsWith("addr_test")).toBe(true);
  });

  it("binds the instance to its seed UTxO", () => {
    const other = { ...DEPLOYMENT, seedUtxo: { ...DEPLOYMENT.seedUtxo, outputIndex: 1 } };
    expect(settingsRefFor(other, 0).policyId).not.toBe(
      settingsRefFor(DEPLOYMENT, 0).policyId,
    );
  });

  it("finds the UTxO that holds the settings NFT and a datum", async () => {
    const ref = settingsRefFor(DEPLOYMENT, 0);
    const utxo = (plutusData?: string) => ({ output: { plutusData } }) as UTxO;
    const withDatum = utxo("d87980");
    const asked: string[] = [];
    const fetcher = {
      fetchAddressUTxOs: async (address: string, asset?: string) => {
        asked.push(address, asset ?? "");
        return [utxo(), withDatum];
      },
    } as unknown as IFetcher;

    expect(await findSettingsUtxo(fetcher, ref)).toBe(withDatum);
    expect(asked).toEqual([ref.address, ref.policyId + ref.tokenName]);
  });
});
