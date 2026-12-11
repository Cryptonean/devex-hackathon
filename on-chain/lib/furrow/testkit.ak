//// Test fixtures for the furrow validator. Nothing here is used on-chain.
////
//// Bag keys come from Node's Ed25519 with the 32-byte seeds 0x01.., 0x02..
//// and 0x03... Each signs policy ‖ batch_name ‖ farmer.

use aiken/builtin
use aiken/cbor
use aiken/collection/list
use aiken/crypto.{blake2b_256}
use aiken/interval.{Finite, Interval, IntervalBound}
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/assets.{AssetName, add, from_lovelace}
use cardano/transaction.{InlineDatum, Input, Output, OutputReference}
use contracts_library/event_triggered/types.{RegistryNode} as cip113
use contracts_library/settings/types.{SettingsDatum}
use furrow/codes.{cover_name}
use furrow/committee.{Vote}
use furrow/state.{Batch, BatchDatum, CoverDatum, FurrowSettings, Params}
use helpers.{
  mock_output_reference, test_settings_policy, test_settings_token_name,
}

pub const policy = #"22222222222222222222222222222222222222222222222222222222"

pub const usd_policy =
  #"33333333333333333333333333333333333333333333333333333333"

pub const usd = "USDT"

pub const company = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

pub const farmer = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

pub const treasury = #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

pub const batch_name =
  #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

pub const bag_key_0 =
  #"8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c"

pub const signature_0 =
  #"49f2a6a6afa311718265547c0d96d88eb8582e681a2735dbca3d2c77276cab7a2f9d364be0a6f4101055ea57bc4ad376f9c106544c6395e8c379e5059e6e3206"

pub const bag_key_1 =
  #"8139770ea87d175f56a35466c34c7ecccb8d8a91b4ee37a25df60f5b8fc9b394"

pub const signature_1 =
  #"0a567e4d745c384fa0e9afd885f091995bd3ca3c42135005d88977554d930334090ad848b7ccb88a9f56e2b8db75e926f66912bade1412daf2325b057593cc03"

/// Bag key 0 signing batch_name ‖ farmer without the policy: the message
/// format before the policy was added. Must no longer be accepted.
pub const signature_0_without_policy =
  #"6e5e3a20540a02803d077ed6cb1f5e0bfaf9b70144912804e8acc37d1f0c0a1c1f00af3d839dfe56bd288280657dd9a4e0a6dc93a057b909f1b47b0b2ee7ac01"

/// Bag key 0 signing a 27-byte farmer (the first 27 bytes of `farmer`).
pub const signature_0_short_farmer =
  #"3f588608f709d7b37936743b930f7b139c303542484a0107433f19e7b672342f4130e4739cc1a3a0693969d1080d5e127bcde94a53b8f4e61963090e0185dc02"

pub const bag_key_8 =
  #"ed4928c628d1c2c6eae90338905995612959273a5c63f93636c14614ac8737d1"

pub const signature_8 =
  #"ec4544a337f9dcc1ab742da854ce87d23ac0fdcaf9f28a9f0546bbe804f03c4cb3431bca26bcfd376634f81b1fa88fcade2c8bfe00abba715dae6387ae5d320a"

// ---- the verifier committee: members 0, 1 and 2 are the Ed25519 seeds
// 0x05.., 0x06.. and 0x07..

pub const verifier_0 =
  #"6e7a1cdd29b0b78fd13af4c5598feff4ef2a97166e3ca6f2e4fbfccd80505bf1"

pub const verifier_1 =
  #"8a875fff1eb38451577acd5afee405456568dd7c89e090863a0557bc7af49f17"

pub const verifier_2 =
  #"ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c"

/// Library vesting script hash used in tests.
pub const vesting_hash =
  #"44444444444444444444444444444444444444444444444444444444"

/// Claim evidence hash used in tests.
pub const evidence =
  #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

pub const verdict_valid_until = 1_300_000

/// Members 0, 1 and 2 each signing `claim_message(policy, cover of bag 0,
/// evidence, verdict_valid_until)`.
pub const claim_0_by_0 =
  #"dce99671687661d3d32570d296728f1e5b822b565a810a28ac46a06b563ef92e58f2ecf4a4c5bbba3ee54423779c33968266b0777d81588f7eb2bb1e6d90690c"

pub const claim_0_by_1 =
  #"cafd6e2135d37b5078ae05624eae436963d538060ecfd04568fc1d76b2b115c9cff617c5c3fb2cff490c599bfe2711b30604cc2f3f4b0d58f64ecd0446a8aa09"

pub const claim_0_by_2 =
  #"ea122f41f8aa99dac9751e602c5837ef6f0b88e0751ff105bb5d08995e6cc2f4257c0b0fefa7fa1c08899e01a2396aaa048fa4f01ffc488588b00425224dc609"

/// The same claim for bag 0, valid until 2_000_000.
pub const claim_0_late_by_0 =
  #"6d1c61b55f7949f2e74e7bb34b33dde8c5363eb2936eca9c45b46369d723e539fe30383c121deb841c261f706b9a8211c1939d7350b80caea2c232c67a5b7d09"

pub const claim_0_late_by_1 =
  #"e3d751806843fff96fb342d6c37e27c5e86587cf6c5d453cd64f0115169ac27ab2f376204b2bf4256889f3b09cb9cf2525924065087b8d72364692b545aeac04"

/// The same claim for bag 0, valid until 10_000_000.
pub const claim_0_long_by_0 =
  #"cc6cb8dfbf96d8e318ab46225c8f8a83b2d386282f01b6ade09a14d47cfefde4b3f2ec9d3605c8b621170b32eedf0481bd0001a4714a16dc80ade5ed90c6c008"

pub const claim_0_long_by_1 =
  #"764d645e82e5e94cabfd5cc78470d624059677176c0d34e37f426045876b1206d56dd4cda02147933bdc3045084dfbd5a3aac332703b02b422894bfee80a1e02"

/// The claim for bag 1, valid until `verdict_valid_until`.
pub const claim_1_by_0 =
  #"9b6776d21884ac3acc6cddf414104f56dbb9d4a124412367b1fbf7f001dc5d05412ff2ff39e0fe1f41288055e1c692b5ac40e44ad6ada62b002f89bbfb0db209"

pub const claim_1_by_1 =
  #"17c252e627da437b5c7f0e3784f03f5097614d1a2ebd2fde00f7de65961db3ee1a121d55b4fef01eaee434f10a738df842b5f1f9342efee4b5efa0c59107570f"

/// Members 0 and 1 signing the message format before the domain tag:
/// policy ‖ cover of bag 0 ‖ evidence ‖ verdict_valid_until. Must no longer
/// be accepted.
pub const untagged_0_by_0 =
  #"624d018ddc64f13a6e6ed26c273e7f37ac58fbb3348675a8a35b04ff4dcbae37ae3dad375fd7d570a01dd98f31ab54f7ba7f78072bb0f78690f1f8a229d05303"

pub const untagged_0_by_1 =
  #"3bd232960ba593e6f1478a28a14c13aa4cdf379e349e2afce6b64644157454f39d341893ca1b9bdc5eb2b0c4c49112d8e28a526a86ba331e76fa98d9c7e96306"

/// Bag key 0 (not a committee member) signing the claim for bag 0.
pub const claim_0_by_outsider =
  #"db010e7aaa34c9b9aef4645e374f2f1c4212132d235e01e90e0c4171eae1ca6294e89df5f34a94536b02e2ecad3ad458ce79fc3578b5c217375f83521314fa0b"

/// Members 0 and 1 approving the claim on bag 0.
pub fn votes_0() -> List<Vote> {
  [
    Vote { member: 0, signature: claim_0_by_0 },
    Vote { member: 1, signature: claim_0_by_1 },
  ]
}

/// The CIP-113 core: its registry node policy and programmable logic base.
pub const registry_node_cs =
  #"55555555555555555555555555555555555555555555555555555555"

pub const programmable_logic_base =
  #"66666666666666666666666666666666666666666666666666666666"

/// The cover token's policy, as the registry node for this script names it.
pub const cover_policy =
  #"77777777777777777777777777777777777777777777777777777777"

pub const sell_by = 2_000_000

pub const claim_until = 500_000

/// First moment a batch can be closed: sell_by + claim_until.
pub const closes_at = 2_500_000

pub const valid_from = 1_000_000

pub const valid_to = 1_060_000

// ---- code tree, built the way the off-chain side must build it

pub fn leaf(key: ByteArray) -> ByteArray {
  blake2b_256(builtin.append_bytearray(#"00", key))
}

pub fn node(left: ByteArray, right: ByteArray) -> ByteArray {
  blake2b_256(
    builtin.append_bytearray(#"01", builtin.append_bytearray(left, right)),
  )
}

fn level_up(nodes: List<ByteArray>) -> List<ByteArray> {
  when nodes is {
    [left, right, ..rest] -> [node(left, right), ..level_up(rest)]
    _ -> []
  }
}

/// Root of a tree whose leaf count is a power of two.
pub fn root_of(leaves: List<ByteArray>) -> ByteArray {
  when leaves is {
    [root] -> root
    _ -> root_of(level_up(leaves))
  }
}

/// Siblings from leaf `index` up to the root.
pub fn proof_of(leaves: List<ByteArray>, index: Int) -> List<ByteArray> {
  when leaves is {
    [_] -> []
    _ -> {
      let sibling_index = if index % 2 == 0 {
        index + 1
      } else {
        index - 1
      }
      expect Some(sibling) = list.at(leaves, sibling_index)
      [sibling, ..proof_of(level_up(leaves), index / 2)]
    }
  }
}

/// A 32-byte stand-in key for tree tests that need no signature.
pub fn dummy_key(i: Int) -> ByteArray {
  builtin.integer_to_bytearray(True, 32, i)
}

/// 16 leaves: bag 8 is `bag_key_8`, the rest are stand-ins.
pub fn sixteen_leaves() -> List<ByteArray> {
  list.map(
    list.range(0, 15),
    fn(i) {
      if i == 8 {
        leaf(bag_key_8)
      } else {
        leaf(dummy_key(i))
      }
    },
  )
}

// ---- settings and batch

pub fn params() -> Params {
  Params {
    paused: False,
    fee_per_bag: 5,
    fee_address: address.from_verification_key(treasury),
    stable_policy: usd_policy,
    stable_name: usd,
    verifiers: [verifier_0, verifier_1, verifier_2],
    quorum: 2,
  }
}

pub fn batch() -> BatchDatum {
  BatchDatum {
    company,
    codes_root: node(leaf(bag_key_0), leaf(bag_key_1)),
    bag_count: 2,
    used: #"00",
    stable_policy: usd_policy,
    stable_name: usd,
    payout_per_bag: 2_000,
    upfront_per_bag: 1_200,
    vest_ms: 600_000,
    sell_by,
    claim_from_ms: 100_000,
    claim_until_ms: claim_until,
  }
}

/// The Settings UTxO with any `current` value.
pub fn settings_input_with(current: Data) -> Input {
  Input {
    output_reference: mock_output_reference(9),
    output: Output {
      address: address.from_script(test_settings_policy),
      value: from_lovelace(2_000_000)
        |> add(test_settings_policy, test_settings_token_name, 1),
      datum: InlineDatum(
        SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

pub fn settings_input(p: Params) -> Input {
  settings_input_with(FurrowSettings { params: p })
}

pub fn batch_output(d: BatchDatum, name: AssetName, deposit: Int) -> Output {
  let datum: Data = Batch(d)
  Output {
    address: address.from_script(policy),
    value: from_lovelace(2_000_000)
      |> add(policy, name, 1)
      |> add(usd_policy, usd, deposit),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

/// A fee payment tagged for this deployment.
pub fn fee_output(amount: Int) -> Output {
  let tag: Data = policy
  Output {
    address: address.from_verification_key(treasury),
    value: from_lovelace(1_200_000) |> add(usd_policy, usd, amount),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

pub fn seed() -> OutputReference {
  mock_output_reference(0)
}

pub fn seed_name() -> AssetName {
  blake2b_256(cbor.serialise(seed()))
}

pub fn between(from: Int, to: Int) -> Interval {
  Interval {
    lower_bound: IntervalBound { bound_type: Finite(from), is_inclusive: True },
    upper_bound: IntervalBound { bound_type: Finite(to), is_inclusive: False },
  }
}

pub fn batch_input(d: BatchDatum, deposit: Int) -> Input {
  Input {
    output_reference: mock_output_reference(1),
    output: batch_output(d, batch_name, deposit),
  }
}

/// The registry node of the cover token, pinned the way `RegisterCovers`
/// requires.
pub fn cover_node() -> cip113.RegistryNode {
  cip113.RegistryNode {
    key: cover_policy,
    next: #"ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
    minting_logic_script: Script(policy),
    transfer_logic_script: Script(policy),
    third_party_logic_script: Script(policy),
    unfracking_logic_script: VerificationKey(#""),
    global_state_cs: #"",
  }
}

pub fn node_output(node: cip113.RegistryNode) -> Output {
  let datum: Data = node
  Output {
    address: address.from_script(registry_node_cs),
    value: from_lovelace(2_000_000) |> add(registry_node_cs, node.key, 1),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

/// The cover token's registry node, as a reference input.
pub fn node_input() -> Input {
  Input {
    output_reference: mock_output_reference(10),
    output: node_output(cover_node()),
  }
}

/// A CIP-113 wallet: the programmable logic base, staked to `owner`'s key.
pub fn cip113_wallet(owner: ByteArray) -> Address {
  Address {
    payment_credential: Script(programmable_logic_base),
    stake_credential: Some(Inline(VerificationKey(owner))),
  }
}

pub fn cover_output(index: Int, owner: ByteArray, at: Int) -> Output {
  let datum: Data = CoverDatum {
    batch: batch_name,
    index,
    farmer: owner,
    activated_at: at,
    claim_until: at + claim_until,
  }
  Output {
    address: cip113_wallet(owner),
    value: from_lovelace(1_500_000)
      |> add(cover_policy, cover_name(batch_name, index), 1),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}
