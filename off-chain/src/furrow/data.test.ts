import { serializeData, stringToHex } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { leafHash, nodeHash } from "./codes.js";
import { coverLogic } from "../cip113/covers.js";
import * as d from "./data.js";

// These bytes are also decoded on-chain and compared with the contract's types
// (on-chain/lib/furrow/vectors.test.ak). Change both sides together.
// The cover is a plain record now that covers are CIP-113 tokens.

const K0 = "8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c";
const K1 = "8139770ea87d175f56a35466c34c7ecccb8d8a91b4ee37a25df60f5b8fc9b394";
const USDT = stringToHex("USDT");
const PARAMS: d.FurrowParams = {
  paused: false,
  feePerBag: 5n,
  feeAddress: { payment: { kind: "key", hash: "dd".repeat(28) } },
  stablePolicy: "33".repeat(28),
  stableName: USDT,
  verifier: "6e7a1cdd29b0b78fd13af4c5598feff4ef2a97166e3ca6f2e4fbfccd80505bf1",
};
const BATCH: d.BatchDatum = {
  company: "cc".repeat(28),
  codesRoot: nodeHash(leafHash(K0), leafHash(K1)),
  bagCount: 2,
  used: "00",
  stablePolicy: "33".repeat(28),
  stableName: USDT,
  payoutPerBag: 2000n,
  upfrontPerBag: 1200n,
  vestMs: 600_000,
  sellBy: 2_000_000,
  claimFromMs: 100_000,
  claimUntilMs: 500_000,
};
const COVER: d.CoverDatum = {
  batch: "aa".repeat(32),
  index: 0,
  farmer: "bb".repeat(28),
  activatedAt: 1_060_000,
  claimUntil: 1_560_000,
};
const cbor = (data: unknown) => serializeData(data as never);

describe("Plutus data matches the on-chain vectors", () => {
  it("encodes settings", () => {
    expect(cbor(d.furrowSettingsData(PARAMS))).toBe("d8799fd8799fd8798005d8799fd8799f581cddddddddddddddddddddddddddddddddddddddddddddddddddddddddffd87a80ff581c33333333333333333333333333333333333333333333333333333333445553445458206e7a1cdd29b0b78fd13af4c5598feff4ef2a97166e3ca6f2e4fbfccd80505bf1ffff");
  });

  it("encodes an address with a stake key", () => {
    const key = { kind: "key", hash: "bb".repeat(28) } as const;
    expect(cbor(d.addressData({ payment: key, stake: key }))).toBe("d8799fd8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbffd8799fd8799fd8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbffffffff");
  });

  it("encodes and decodes a batch", () => {
    const bytes = cbor(d.batchDatumData(BATCH));
    expect(bytes).toBe("d8799fd8799f581ccccccccccccccccccccccccccccccccccccccccccccccccccccccccc5820b2a6e0aca47983d08cb46a180e9408935bcf76fdd20aa2855511d4e24ff81499024100581c3333333333333333333333333333333333333333333333333333333344555344541907d01904b01a000927c01a001e84801a000186a01a0007a120ffff");
    expect(d.decodeBatchDatum(bytes)).toEqual(BATCH);
  });

  it("encodes and decodes a cover", () => {
    const bytes = cbor(d.coverDatumData(COVER));
    expect(bytes).toBe("d8799f5820aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa00581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb1a00102ca01a0017cdc0ff");
    expect(d.decodeCoverDatum(bytes)).toEqual(COVER);
  });

  it("refuses to decode a cover as a batch and the other way round", () => {
    expect(() => d.decodeBatchDatum(cbor(d.coverDatumData(COVER)))).toThrow();
    expect(() => d.decodeCoverDatum(cbor(d.batchDatumData(BATCH)))).toThrow();
  });

  it("encodes the redeemers", () => {
    expect(cbor(d.registerBatchRedeemer({ txHash: "00".repeat(32), outputIndex: 0 }))).toBe(
      "d8799fd8799f5820000000000000000000000000000000000000000000000000000000000000000000ffff",
    );
    expect(cbor(d.useTokenRedeemer("aa".repeat(32)))).toBe("d87a9f5820aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaff");
    expect(
      cbor(
        d.activateRedeemer({
          index: 0,
          bagKey: K0,
          proof: [leafHash(K1)],
          farmer: "bb".repeat(28),
          signature:
            "49f2a6a6afa311718265547c0d96d88eb8582e681a2735dbca3d2c77276cab7a2f9d364be0a6f4101055ea57bc4ad376f9c106544c6395e8c379e5059e6e3206",
        }),
      ),
    ).toBe("d8799f0058208a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c9f58207799ea80594c35644321148485238c7a7a1c6549809e1795e6747c6d4da2504cff581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb584049f2a6a6afa311718265547c0d96d88eb8582e681a2735dbca3d2c77276cab7a2f9d364be0a6f4101055ea57bc4ad376f9c106544c6395e8c379e5059e6e3206ff");
    expect(
      cbor(
        d.payRedeemer({
          index: 0,
          evidence: "ee".repeat(32),
          validUntil: 1_300_000,
          verdict:
            "624d018ddc64f13a6e6ed26c273e7f37ac58fbb3348675a8a35b04ff4dcbae37ae3dad375fd7d570a01dd98f31ab54f7ba7f78072bb0f78690f1f8a229d05303",
        }),
      ),
    ).toBe("d87a9f005820eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee1a0013d6205840624d018ddc64f13a6e6ed26c273e7f37ac58fbb3348675a8a35b04ff4dcbae37ae3dad375fd7d570a01dd98f31ab54f7ba7f78072bb0f78690f1f8a229d05303ff");
    expect(cbor(d.closeBatchRedeemer())).toBe("d87b80");
    expect(cbor(coverLogic.registerCovers())).toBe("d87980");
    expect(cbor(coverLogic.followBatch())).toBe("d87a80");
    expect(cbor(coverLogic.expireCover())).toBe("d87b80");
  });
});
