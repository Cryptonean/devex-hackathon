import {
  applyScript,
  registryNodeToData,
  scriptHashOf,
  withdrawalIndexOf,
} from "@contracts-library/meshjs";
import { core as cst, deserializeAddress, serializeData, type UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { coverDatumData } from "../furrow/data.js";
import { alwaysFailCompiledCode, issuanceMintCompiledCode } from "./blueprint.js";
import { type Core, coreScripts, SENTINEL_NEXT } from "./deploy.js";
import { issuanceTemplate } from "./template.js";
import {
  cip113Wallet,
  coverLogic,
  coverNode,
  coveringNode,
  covers,
  decodeRegistryNode,
  nodeFor,
  type NodeUtxo,
  plgIndex,
} from "./covers.js";

const ref = (i: number) => ({ txHash: String(i).repeat(64), outputIndex: i });
const utxo = (i: number): UTxO => ({
  input: ref(i),
  output: { address: "", amount: [{ unit: "lovelace", quantity: "2000000" }] },
});

const config = {
  networkId: 0 as const,
  maxInlineDatumBytes: 1024,
  alwaysFailNonce: "ab".repeat(32),
  protocolParamsRef: ref(1),
  registryRef: ref(2),
  cborHexRef: ref(3),
  upgradeConfigRef: ref(4),
};
const scripts = coreScripts(config);
const core: Core = {
  config,
  core: scripts,
  refs: { protocolParams: utxo(5), cborHex: utxo(6), originNode: utxo(7) },
  issuanceMintCode: issuanceMintCompiledCode,
  plbHash: scripts.plbHash,
};
// Any script stands in for Furrow: only its hash matters here.
const furrow = applyScript(alwaysFailCompiledCode, ["cd".repeat(32)]);
const c = covers(core, furrow);
const farmer = "bb".repeat(28);

describe("cover policy", () => {
  // The registry accepts a key only if it is blake2b_224(0x03 ‖ prefix ‖
  // minting logic hash ‖ postfix), with prefix/postfix from the template the
  // core deployment saved (made with a placeholder hash).
  it("is the policy the registry derives from Furrow's hash", () => {
    const t = issuanceTemplate(issuanceMintCompiledCode, "00".repeat(28), scripts.paramsPolicy);
    const derived = cst.blake2b.hash(cst.HexBlob(`03${t.prefix}${c.furrowHash}${t.postfix}`), 28);
    expect(c.coverPolicy).toBe(derived);
  });

  it("differs for another Furrow deployment", () => {
    const other = covers(core, applyScript(alwaysFailCompiledCode, ["ef".repeat(32)]));
    expect(other.coverPolicy).not.toBe(c.coverPolicy);
  });
});

describe("registry node", () => {
  it("pins Furrow as minting, transfer and third-party logic, no unfracking", () => {
    const node = coverNode(c, SENTINEL_NEXT);
    const furrowCred = { kind: "script", hash: scriptHashOf(furrow) };
    expect(node).toEqual({
      key: c.coverPolicy,
      next: SENTINEL_NEXT,
      mintingLogic: furrowCred,
      transferLogic: furrowCred,
      thirdPartyLogic: furrowCred,
      unfrackingLogic: { kind: "key", hash: "" },
      globalStateCs: "",
    });
  });

  it("decodes what it encodes", () => {
    const node = coverNode(c, SENTINEL_NEXT);
    expect(decodeRegistryNode(serializeData(registryNodeToData(node)))).toEqual(node);
  });

  const at = (key: string, next: string): NodeUtxo => ({
    utxo: utxo(key.length),
    node: { ...coverNode(c, next), key },
  });
  const nodes = [at("", "33".repeat(28)), at("33".repeat(28), SENTINEL_NEXT)];

  it("finds the node an insert must spend", () => {
    expect(coveringNode(nodes, "22".repeat(28)).node.key).toBe("");
    expect(coveringNode(nodes, "44".repeat(28)).node.key).toBe("33".repeat(28));
  });

  it("refuses a key that is already registered", () => {
    expect(() => coveringNode(nodes, "33".repeat(28))).toThrow(/already registered/);
    expect(nodeFor(nodes, "33".repeat(28)).node.key).toBe("33".repeat(28));
  });
});

describe("cover data", () => {
  it("puts the cover in a wallet staked to the farmer", () => {
    const a = deserializeAddress(cip113Wallet(core, farmer));
    expect(a.scriptHash).toBe(scripts.plbHash);
    expect(a.stakeCredentialHash).toBe(farmer);
  });

  // Same bytes as cover_encoding in on-chain/lib/furrow/vectors.test.ak.
  it("encodes CoverDatum like the contract", () => {
    const data = coverDatumData({
      batch: "aa".repeat(32),
      index: 0,
      farmer,
      activatedAt: 1_060_000,
      claimUntil: 1_560_000,
    });
    expect(serializeData(data)).toBe(
      `d8799f5820${"aa".repeat(32)}00581c${farmer}1a00102ca01a0017cdc0ff`,
    );
  });

  // Same bytes as cover_logic_encodings in vectors.test.ak.
  it("encodes the withdraw redeemers like the contract", () => {
    expect(serializeData(coverLogic.registerCovers())).toBe("d87980");
    expect(serializeData(coverLogic.followBatch())).toBe("d87a80");
    expect(serializeData(coverLogic.expireCover())).toBe("d87b80");
  });

  it("names the dispatcher's place among the four withdrawals", () => {
    const sorted = [
      scripts.programmableLogicGlobalHash,
      scripts.transferHash,
      c.furrowHash,
      scripts.issuanceLogicHash,
    ].sort();
    expect(plgIndex(c)).toBe(sorted.indexOf(scripts.programmableLogicGlobalHash));
    expect(plgIndex(c)).toBe(
      withdrawalIndexOf(
        sorted.map((hash) => ({ hash, isScript: true })),
        { hash: scripts.programmableLogicGlobalHash, isScript: true },
      ),
    );
  });
});
