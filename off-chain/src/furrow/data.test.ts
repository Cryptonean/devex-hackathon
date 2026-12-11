import { deserializeDatum, serializeData, stringToHex } from "@meshsdk/core";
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
  verifiers: [
    "6e7a1cdd29b0b78fd13af4c5598feff4ef2a97166e3ca6f2e4fbfccd80505bf1",
    "8a875fff1eb38451577acd5afee405456568dd7c89e090863a0557bc7af49f17",
    "ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c",
  ],
  quorum: 2,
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
  it("encodes and decodes settings with the verifier committee", () => {
    const bytes = cbor(d.furrowSettingsData(PARAMS));
    expect(bytes).toBe("d8799fd8799fd8798005d8799fd8799f581cddddddddddddddddddddddddddddddddddddddddddddddddddddddddffd87a80ff581c3333333333333333333333333333333333333333333333333333333344555344549f58206e7a1cdd29b0b78fd13af4c5598feff4ef2a97166e3ca6f2e4fbfccd80505bf158208a875fff1eb38451577acd5afee405456568dd7c89e090863a0557bc7af49f175820ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22cff02ffff");
    expect(d.decodeFurrowParams(deserializeDatum(bytes))).toEqual(PARAMS);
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
          votes: [
            {
              member: 0,
              signature:
                "dce99671687661d3d32570d296728f1e5b822b565a810a28ac46a06b563ef92e58f2ecf4a4c5bbba3ee54423779c33968266b0777d81588f7eb2bb1e6d90690c",
            },
            {
              member: 1,
              signature:
                "cafd6e2135d37b5078ae05624eae436963d538060ecfd04568fc1d76b2b115c9cff617c5c3fb2cff490c599bfe2711b30604cc2f3f4b0d58f64ecd0446a8aa09",
            },
          ],
        }),
      ),
    ).toBe("d87a9f005820eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee1a0013d6209fd8799f005840dce99671687661d3d32570d296728f1e5b822b565a810a28ac46a06b563ef92e58f2ecf4a4c5bbba3ee54423779c33968266b0777d81588f7eb2bb1e6d90690cffd8799f015840cafd6e2135d37b5078ae05624eae436963d538060ecfd04568fc1d76b2b115c9cff617c5c3fb2cff490c599bfe2711b30604cc2f3f4b0d58f64ecd0446a8aa09ffffff");
    expect(cbor(d.closeBatchRedeemer())).toBe("d87b80");
    expect(cbor(coverLogic.registerCovers())).toBe("d87980");
    expect(cbor(coverLogic.followBatch())).toBe("d87a80");
    expect(cbor(coverLogic.expireCover())).toBe("d87b80");
  });
});
