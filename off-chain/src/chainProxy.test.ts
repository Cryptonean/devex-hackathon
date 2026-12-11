import { describe, expect, it } from "vitest";

import { isAllowedChainPath } from "./chainProxy.js";

const ADDR = "addr_test1wpqmwgknh0zcrhw4agjx9nyv4094avnxfsdk0z8ndn3rrdsdyxsc7";
const TX = "2886b6622e63af7137b677c21a23c908ed6db20b09c2415f1b743dd639a7f203";
const SCRIPT = "41b722d3bbc581ddd5ea2462cc8cabcb5eb2664c1b6788f36ce231b6";

describe("the chain proxy allow-list", () => {
  it("allows the paths Mesh uses", () => {
    for (const path of [
      `addresses/${ADDR}/utxos`,
      `addresses/${ADDR}/utxos/${SCRIPT}74555344`,
      `txs/${TX}`,
      `txs/${TX}/utxos`,
      `txs/${TX}/cbor`,
      `txs/${TX}/redeemers`,
      "epochs/latest/parameters",
      "blocks/latest",
      `scripts/${SCRIPT}`,
      `scripts/${SCRIPT}/cbor`,
      `scripts/${SCRIPT}/json`,
      "genesis",
    ]) {
      expect(isAllowedChainPath("GET", path), path).toBe(true);
    }
    expect(isAllowedChainPath("POST", "tx/submit")).toBe(true);
    expect(isAllowedChainPath("POST", "utils/txs/evaluate")).toBe(true);
    expect(isAllowedChainPath("POST", "utils/txs/evaluate/utxos")).toBe(true);
  });

  it("refuses everything else", () => {
    expect(isAllowedChainPath("POST", `addresses/${ADDR}/utxos`)).toBe(false);
    expect(isAllowedChainPath("GET", "accounts/stake_test1abc")).toBe(false);
    expect(isAllowedChainPath("GET", "../admin")).toBe(false);
    expect(isAllowedChainPath("GET", "txs/zz")).toBe(false);
    expect(isAllowedChainPath("GET", "tx/submit")).toBe(false);
    expect(isAllowedChainPath("DELETE", "blocks/latest")).toBe(false);
    expect(isAllowedChainPath("GET", `addresses/${ADDR}/utxos?x=1`)).toBe(false);
  });
});
