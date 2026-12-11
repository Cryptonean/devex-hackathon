//// Encodings produced by the off-chain code (off-chain/src/furrow/data.ts),
//// decoded here and compared with the contract's own types. If one side
//// changes a field, these tests fail.

use aiken/cbor
use cardano/address.{Address, Inline, VerificationKey}
use furrow/state.{
  Activate, Batch, CloseBatch, CoverDatum, CoverLogic, ExpireCover, FollowBatch,
  FurrowSettings, MintRedeemer, Pay, RegisterBatch, RegisterCovers,
  SpendRedeemer, UseToken,
}
use furrow/testkit.{
  bag_key_0, bag_key_1, batch, batch_name, evidence, farmer, leaf, params, seed,
  signature_0, verdict_0, verdict_valid_until,
}

fn decodes_to(bytes: ByteArray, expected: Data) -> Bool {
  expect Some(decoded) = cbor.deserialise(bytes)
  decoded == expected
}

test settings_encoding() {
  let expected: Data = FurrowSettings { params: params() }
  decodes_to(
    #"d8799fd8799fd8798005d8799fd8799f581cddddddddddddddddddddddddddddddddddddddddddddddddddddddddffd87a80ff581c33333333333333333333333333333333333333333333333333333333445553445458206e7a1cdd29b0b78fd13af4c5598feff4ef2a97166e3ca6f2e4fbfccd80505bf1ffff",
    expected,
  )
}

test staked_address_encoding() {
  let expected: Data = Address {
    payment_credential: VerificationKey(farmer),
    stake_credential: Some(Inline(VerificationKey(farmer))),
  }
  decodes_to(
    #"d8799fd8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbffd8799fd8799fd8799f581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbffffffff",
    expected,
  )
}

test batch_encoding() {
  let expected: Data = Batch(batch())
  decodes_to(
    #"d8799fd8799f581ccccccccccccccccccccccccccccccccccccccccccccccccccccccccc5820b2a6e0aca47983d08cb46a180e9408935bcf76fdd20aa2855511d4e24ff81499024100581c3333333333333333333333333333333333333333333333333333333344555344541907d01904b01a000927c01a001e84801a000186a01a0007a120ffff",
    expected,
  )
}

test cover_encoding() {
  let expected: Data = CoverDatum {
    batch: batch_name,
    index: 0,
    farmer,
    activated_at: 1_060_000,
    claim_until: 1_560_000,
  }
  decodes_to(
    #"d8799f5820aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa00581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb1a00102ca01a0017cdc0ff",
    expected,
  )
}

test register_encoding() {
  let expected: MintRedeemer = RegisterBatch { seed: seed() }
  let as_data: Data = expected
  decodes_to(
    #"d8799fd8799f5820000000000000000000000000000000000000000000000000000000000000000000ffff",
    as_data,
  )
}

test use_token_encoding() {
  let expected: MintRedeemer = UseToken { name: batch_name }
  let as_data: Data = expected
  decodes_to(
    #"d87a9f5820aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaff",
    as_data,
  )
}

test activate_encoding() {
  let expected: SpendRedeemer = Activate {
    index: 0,
    bag_key: bag_key_0,
    proof: [leaf(bag_key_1)],
    farmer,
    signature: signature_0,
  }
  let as_data: Data = expected
  decodes_to(
    #"d8799f0058208a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c9f58207799ea80594c35644321148485238c7a7a1c6549809e1795e6747c6d4da2504cff581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb584049f2a6a6afa311718265547c0d96d88eb8582e681a2735dbca3d2c77276cab7a2f9d364be0a6f4101055ea57bc4ad376f9c106544c6395e8c379e5059e6e3206ff",
    as_data,
  )
}

test pay_encoding() {
  let expected: SpendRedeemer = Pay {
    index: 0,
    evidence,
    valid_until: verdict_valid_until,
    verdict: verdict_0,
  }
  let as_data: Data = expected
  decodes_to(
    #"d87a9f005820eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee1a0013d6205840624d018ddc64f13a6e6ed26c273e7f37ac58fbb3348675a8a35b04ff4dcbae37ae3dad375fd7d570a01dd98f31ab54f7ba7f78072bb0f78690f1f8a229d05303ff",
    as_data,
  )
}

test close_encoding() {
  let close: SpendRedeemer = CloseBatch
  decodes_to(#"d87b80", close)
}

test cover_logic_encodings() {
  let register: CoverLogic = RegisterCovers
  let follow: CoverLogic = FollowBatch
  let expire: CoverLogic = ExpireCover
  and {
    decodes_to(#"d87980", register),
    decodes_to(#"d87a80", follow),
    decodes_to(#"d87b80", expire),
  }
}
