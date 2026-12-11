//// Encodings produced by the off-chain code (off-chain/src/furrow/data.ts),
//// decoded here and compared with the contract's own types. If one side
//// changes a field, these tests fail.

use aiken/cbor
use cardano/address.{Address, Inline, VerificationKey}
use furrow/codes.{cover_name}
use furrow/committee.{claim_message}
use furrow/state.{
  Activate, Batch, CloseBatch, CoverDatum, CoverLogic, ExpireCover, FollowBatch,
  FurrowSettings, MintRedeemer, Pay, RegisterBatch, RegisterCovers,
  SpendRedeemer, UseToken,
}
use furrow/testkit.{
  bag_key_0, bag_key_1, batch, batch_name, evidence, farmer, leaf, params,
  policy, seed, signature_0, verdict_valid_until, votes_0,
}

fn decodes_to(bytes: ByteArray, expected: Data) -> Bool {
  expect Some(decoded) = cbor.deserialise(bytes)
  decoded == expected
}

test settings_encoding() {
  let expected: Data = FurrowSettings { params: params() }
  decodes_to(
    #"d8799fd8799fd8798005d8799fd8799f581cddddddddddddddddddddddddddddddddddddddddddddddddddddddddffd87a80ff581c3333333333333333333333333333333333333333333333333333333344555344549f58206e7a1cdd29b0b78fd13af4c5598feff4ef2a97166e3ca6f2e4fbfccd80505bf158208a875fff1eb38451577acd5afee405456568dd7c89e090863a0557bc7af49f175820ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22cff02ffff",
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
    votes: votes_0(),
  }
  let as_data: Data = expected
  decodes_to(
    #"d87a9f005820eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee1a0013d6209fd8799f005840dce99671687661d3d32570d296728f1e5b822b565a810a28ac46a06b563ef92e58f2ecf4a4c5bbba3ee54423779c33968266b0777d81588f7eb2bb1e6d90690cffd8799f015840cafd6e2135d37b5078ae05624eae436963d538060ecfd04568fc1d76b2b115c9cff617c5c3fb2cff490c599bfe2711b30604cc2f3f4b0d58f64ecd0446a8aa09ffffff",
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

test claim_message_matches_off_chain() {
  claim_message(
    policy,
    cover_name(batch_name, 0),
    evidence,
    verdict_valid_until,
  ) == #"7365656470726f6f662f636c61696d2f7631222222222222222222222222222222222222222222222222222222221ffd861eb47b262cd839ec3269fec050a906bd91c66ea25a7eb07a6303a212beeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee000000000013d620"
}
