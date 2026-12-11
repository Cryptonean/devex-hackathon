import { serializeData, type UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "../blueprint.js";
import { WeatherContract, type WeatherProvider } from "./contract.js";
import { type WeatherPolicy, weatherPolicyData } from "./data.js";

const UNIT = "33".repeat(28) + "55534454";
const POLICY: WeatherPolicy = {
  area: "s8p61",
  windowStart: 1_000_000,
  windowEnd: 2_000_000,
  threshold: 300,
  payoutPolicy: "33".repeat(28),
  payoutName: "55534454",
  payoutAmount: 10n,
  farmer: "bb".repeat(28),
  company: "cc".repeat(28),
};
const SETTINGS = { policyId: "11".repeat(28), tokenName: "73657474696e6773", address: "" };

function utxo(index: number, datum: string | undefined, amount: bigint): UTxO {
  return {
    input: { txHash: "ab".repeat(32), outputIndex: index },
    output: {
      address: "",
      amount: [
        { unit: "lovelace", quantity: "2000000" },
        { unit: UNIT, quantity: String(amount) },
      ],
      plutusData: datum,
    },
  };
}
const datum = (p: WeatherPolicy) => serializeData(weatherPolicyData(p) as never);

function contractWith(utxos: UTxO[]): WeatherContract {
  const provider = { fetchAddressUTxOs: async () => utxos } as unknown as WeatherProvider;
  return new WeatherContract({ provider, network: "preview", wallet: {} as never, deployment: { settings: SETTINGS } });
}

(hasBundledBlueprint() ? describe : describe.skip)("WeatherContract", () => {
  it("lists policies whose datum decodes, with the filter and the funded flag", async () => {
    const other = { ...POLICY, company: "dd".repeat(28) };
    const c = contractWith([
      utxo(0, datum(POLICY), 10n),
      utxo(1, datum(POLICY), 9n),
      utxo(2, datum(other), 10n),
      utxo(3, "d87980", 10n),
      utxo(4, undefined, 10n),
    ]);
    const mine = await c.findPolicies({ company: POLICY.company });
    expect(mine.map((p) => [p.utxo.input.outputIndex, p.funded])).toEqual([
      [0, true],
      [1, false],
    ]);
    expect(mine[0].datum).toEqual(POLICY);
    expect(await c.findPolicies()).toHaveLength(3);
  });

  it("refuses to pay policies of different areas with one reading", async () => {
    const c = contractWith([]);
    await expect(
      c.payout(
        [utxo(0, datum(POLICY), 10n), utxo(1, datum({ ...POLICY, area: "s8p62" }), 10n)],
        [{ member: 0, rainfall: 1, signature: "00".repeat(64) }],
      ),
    ).rejects.toThrow(/one area and window/);
  });

  it("builds the reading message for its own script hash", () => {
    const c = contractWith([]);
    expect(c.scriptHash).toMatch(/^[0-9a-f]{56}$/);
    expect(c.readingMessage(POLICY, 120)).toContain(c.scriptHash);
  });
});
