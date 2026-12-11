use aiken/builtin
use aiken/cbor
use aiken/collection/dict
use aiken/collection/list
use aiken/collection/pairs
use aiken/crypto.{
  ScriptHash, Signature, VerificationKey, VerificationKeyHash, blake2b_256,
  verify_ed25519_signature,
}
use aiken/interval.{Finite, Interval, IntervalBound}
use cardano/address.{Address, Credential, Inline, Script}
use cardano/assets.{
  AssetName, PolicyId, add, from_asset, from_lovelace, quantity_of,
}
use cardano/transaction.{
  DatumHash, InlineDatum, Input, NoDatum, Output, OutputReference, Transaction,
  placeholder,
}
use contracts_library/event_triggered/registry
use contracts_library/event_triggered/types as cip113
use contracts_library/settings/types.{SettingsDatum}
use contracts_library/settings/utils.{get_settings_datum}
use contracts_library/vesting/types.{VestedAsset, VestingDatum} as vesting
use furrow/codes.{cover_name, in_tree}
use furrow/committee.{Vote, approved, claim_message}
use furrow/state.{
  Activate, Batch, BatchDatum, CloseBatch, CoverDatum, CoverLogic, Datum,
  ExpireCover, FollowBatch, FurrowSettings, MintRedeemer, Params, Pay,
  RegisterBatch, RegisterCovers, SpendRedeemer, UseToken,
}
use furrow/testkit.{
  bag_key_0, bag_key_1, bag_key_8, batch, batch_input, batch_name, batch_output,
  between, cip113_wallet, claim_0_by_0, claim_0_by_1, claim_0_by_2,
  claim_0_by_outsider, claim_0_late_by_0, claim_0_late_by_1, claim_0_long_by_0,
  claim_0_long_by_1, claim_1_by_0, claim_1_by_1, claim_until, closes_at, company,
  cover_node, cover_output, cover_policy, evidence, farmer, fee_output, leaf,
  node_input, node_output, params, policy, programmable_logic_base, proof_of,
  registry_node_cs, root_of, seed, seed_name, sell_by, settings_input,
  settings_input_with, signature_0, signature_0_short_farmer,
  signature_0_without_policy, signature_1, signature_8, sixteen_leaves, treasury,
  untagged_0_by_0, untagged_0_by_1, usd, usd_policy, valid_from, valid_to,
  verdict_valid_until, vesting_hash, votes_0,
}
use helpers.{
  mock_input, mock_output_reference, test_settings_policy,
  test_settings_token_name,
}
use protocol_settings.{ProtocolSettings}

/// Longest validity range for an activation or a payout, so recorded times
/// are close to the real ones.
const max_validity_ms = 3_600_000

/// Keeps the `used` bitmap in the batch datum at 512 bytes or less.
const max_bags = 4_096

/// After vesting ends, the farmer has this long (180 days) to collect before
/// the company may recover what is left.
const recovery_ms = 15_552_000_000

// One script holds batches and mints their tokens. Covers are CIP-113
// programmable tokens: they sit in the farmer's CIP-113 wallet (the
// programmable logic base script, staked to the farmer's key), and this
// script's withdraw handler is their minting, transfer and third-party logic.
//
// Invariant: every spend branch fixes exactly what this policy mints in that
// transaction, and either fixes exactly what the cover policy mints and which
// outputs hold covers, or forbids the withdraw handler. The `UseToken` mint
// branch and the `FollowBatch` withdraw branch rely on it. A new spend branch
// must keep it.
validator furrow(
  settings_policy: PolicyId,
  settings_name: AssetName,
  vesting_hash: ScriptHash,
  // The CIP-113 core deployment: its registry node policy and its
  // programmable logic base script.
  registry_node_cs: PolicyId,
  programmable_logic_base: ScriptHash,
) {
  mint(redeemer: MintRedeemer, policy_id: PolicyId, tx: Transaction) {
    when redeemer is {
      RegisterBatch { seed } ->
        register(
          tx,
          policy_id,
          seed,
          read_params(tx, settings_policy, settings_name),
        )
      UseToken { name } ->
        list.any(tx.inputs, fn(input) { holds(input.output, policy_id, name) })
    }
  }

  spend(
    datum: Option<Datum>,
    redeemer: SpendRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(input) = transaction.find_input(tx.inputs, own_ref)
    expect Script(policy_id) = input.output.address.payment_credential
    // Anyone can send a UTxO with a made-up datum here. Only one holding a
    // token of this policy is a real batch.
    expect [Pair(own_token, 1)] = input.output.value
      |> assets.tokens(policy_id)
      |> dict.to_pairs()
    expect Some(Batch(batch)) = datum
    let params = fn() { read_params(tx, settings_policy, settings_name) }
    when redeemer is {
      Activate { index, bag_key, proof, farmer, signature } ->
        activate(
          tx,
          policy_id,
          cover_policy_of(tx, registry_node_cs, policy_id),
          programmable_logic_base,
          input.output,
          own_token,
          batch,
          params(),
          index,
          bag_key,
          proof,
          farmer,
          signature,
        )
      Pay { index, evidence, valid_until, votes } ->
        pay(
          tx,
          policy_id,
          cover_policy_of(tx, registry_node_cs, policy_id),
          vesting_hash,
          input.output,
          own_token,
          batch,
          params(),
          index,
          evidence,
          valid_until,
          votes,
        )
      CloseBatch -> and {
          list.has(tx.extra_signatories, batch.company),
          interval.is_entirely_after(
            tx.validity_range,
            batch.sell_by + batch.claim_until_ms,
          ),
          only_minted(tx, policy_id, own_token, -1),
          // Closing fixes nothing about covers, so the cover logic must not
          // run: no cover can be minted, burned or moved here.
          !pairs.has_key(tx.withdrawals, Script(policy_id)),
        }
    }
  }

  // The cover token's CIP-113 logic. The core runs it (as a withdraw-0) when
  // the registry node is inserted, when covers are minted or burned, and when
  // a cover UTxO is spent.
  withdraw(redeemer: CoverLogic, account: Credential, tx: Transaction) {
    expect Script(own_hash) = account
    when redeemer is {
      RegisterCovers -> register_covers(tx, registry_node_cs, account)
      // Activate and Pay fix the cover mint and every cover output; CloseBatch
      // refuses to run alongside this handler.
      FollowBatch ->
        list.any(
          tx.inputs,
          fn(input) { input.output.address.payment_credential == account },
        )
      ExpireCover -> expire(tx, cover_policy_of(tx, registry_node_cs, own_hash))
    }
  }

  else(_) {
    fail
  }
}

fn activate(
  tx: Transaction,
  policy_id: PolicyId,
  covers: PolicyId,
  programmable_logic_base: ScriptHash,
  own: Output,
  batch_name: AssetName,
  batch: BatchDatum,
  params: Params,
  index: Int,
  bag_key: VerificationKey,
  proof: List<ByteArray>,
  farmer: VerificationKeyHash,
  signature: Signature,
) -> Bool {
  expect Finite(from) = tx.validity_range.lower_bound.bound_type
  expect Finite(to) = tx.validity_range.upper_bound.bound_type
  let cover = cover_name(batch_name, index)
  expect [batch_out] = holding(tx.outputs, policy_id, batch_name)
  // The new cover is the only output holding a cover, so no existing cover
  // can move in this transaction.
  expect [cover_out] = holding_any(tx.outputs, covers)
  let next: Data = Batch(
    BatchDatum { ..batch, used: builtin.write_bits(batch.used, [index], True) },
  )
  let covered: Data = CoverDatum {
    batch: batch_name,
    index,
    farmer,
    activated_at: to,
    claim_until: to + batch.claim_until_ms,
  }
  and {
    !params.paused,
    index >= 0 && index < batch.bag_count,
    to - from <= max_validity_ms,
    to <= batch.sell_by,
    !builtin.read_bit(batch.used, index),
    in_tree(batch.codes_root, bag_key, index, proof),
    builtin.length_of_bytearray(farmer) == 28,
    // Signing the farmer's key means a copied transaction cannot move the
    // cover to someone else, and naming this script stops a signature being
    // reused on another deployment holding the same codes. No farmer signature
    // is needed, so a seed shop can submit for a farmer who holds no ada.
    verify_ed25519_signature(
      bag_key,
      builtin.append_bytearray(
        policy_id,
        builtin.append_bytearray(batch_name, farmer),
      ),
      signature,
    ),
    batch_out.address == own.address,
    batch_out.value == own.value,
    batch_out.datum == InlineDatum(next),
    batch_out.reference_script == None,
    // The farmer's CIP-113 wallet: the programmable logic base script,
    // staked to the farmer's key.
    cover_out.address == Address {
      payment_credential: Script(programmable_logic_base),
      stake_credential: Some(Inline(address.VerificationKey(farmer))),
    },
    cover_out.datum == InlineDatum(covered),
    cover_out.reference_script == None,
    // Ada and the cover token only, so nobody can stuff the cover.
    list.length(assets.flatten(cover_out.value)) == 2,
    quantity_of(cover_out.value, covers, cover) == 1,
    minted(tx, policy_id) == [],
    only_minted(tx, covers, cover, 1),
  }
}

/// Pay the claim on bag `index`: `upfront_per_bag` to the farmer now and the
/// rest into library vesting, from the batch deposit, against votes from at
/// least `quorum` members of the verifier committee.
fn pay(
  tx: Transaction,
  policy_id: PolicyId,
  covers: PolicyId,
  vesting_hash: ScriptHash,
  own: Output,
  batch_name: AssetName,
  batch: BatchDatum,
  params: Params,
  index: Int,
  evidence: ByteArray,
  valid_until: Int,
  votes: List<Vote>,
) -> Bool {
  expect Finite(from) = tx.validity_range.lower_bound.bound_type
  expect Finite(to) = tx.validity_range.upper_bound.bound_type
  let cover = cover_name(batch_name, index)
  expect Some(cover_in) = list.find(
    tx.inputs,
    fn(input) { quantity_of(input.output.value, covers, cover) == 1 },
  )
  expect InlineDatum(cover_data) = cover_in.output.datum
  expect covered: CoverDatum = cover_data
  expect [batch_out] = holding(tx.outputs, policy_id, batch_name)
  let stable = fn(value) {
    quantity_of(value, batch.stable_policy, batch.stable_name)
  }
  let vested = batch.payout_per_bag - batch.upfront_per_bag
  let terms: Data = VestingDatum {
    beneficiary: address.VerificationKey(covered.farmer),
    locker: address.VerificationKey(batch.company),
    vesting: [
      VestedAsset {
        policy: batch.stable_policy,
        name: batch.stable_name,
        total: vested,
      },
    ],
    start_time: to,
    end_time: to + batch.vest_ms,
    recovery_time: to + batch.vest_ms + recovery_ms,
  }
  let tag: Data = cover
  // What this claim pays the farmer: outputs to the farmer's key tagged with
  // the cover name, so no other payment in the transaction can stand in.
  let (to_farmer, ada_to_farmer) = list.foldl(
    tx.outputs,
    (0, 0),
    fn(output, (paid, ada)) {
      if output.address.payment_credential == address.VerificationKey(
        covered.farmer,
      ) && output.datum == InlineDatum(tag) {
        (paid + stable(output.value), ada + assets.lovelace_of(output.value))
      } else {
        (paid, ada)
      }
    },
  )
  // No pause check: a pause must never let claim windows run out.
  and {
    from >= covered.activated_at + batch.claim_from_ms,
    to <= covered.claim_until,
    to <= valid_until,
    to - from <= max_validity_ms,
    approved(
      params.verifiers,
      params.quorum,
      claim_message(policy_id, cover, evidence, valid_until),
      votes,
    ),
    batch_out.address == own.address,
    batch_out.value == assets.add(
      own.value,
      batch.stable_policy,
      batch.stable_name,
      -batch.payout_per_bag,
    ),
    batch_out.datum == own.datum,
    batch_out.reference_script == None,
    to_farmer >= batch.upfront_per_bag,
    // The cover's ada goes back to the farmer, not to whoever submits.
    ada_to_farmer >= assets.lovelace_of(cover_in.output.value),
    // A vesting UTxO carried forward cannot count as this claim's vesting.
    !list.any(
      tx.inputs,
      fn(input) {
        input.output.address.payment_credential == Script(vesting_hash)
      },
    ),
    vested == 0 || list.any(
      tx.outputs,
      fn(output) {
        and {
          output.address == address.from_script(vesting_hash),
          output.datum == InlineDatum(terms),
          output.reference_script == None,
          stable(output.value) == vested,
          // Ada and the stablecoin only.
          list.length(assets.flatten(output.value)) == 2,
        }
      },
    ),
    // The token proves the datum: covers are only created by Activate.
    cover_name(covered.batch, covered.index) == cover,
    // This cover is burned and no other cover moves.
    holding_any(tx.outputs, covers) == [],
    minted(tx, policy_id) == [],
    only_minted(tx, covers, cover, -1),
  }
}

/// The cover token's policy: the key of the CIP-113 registry node whose
/// minting logic is this script. The registry only accepts that key if it is
/// the policy derived from this script's hash, so the node cannot lie.
fn cover_policy_of(
  tx: Transaction,
  registry_node_cs: PolicyId,
  policy_id: PolicyId,
) -> PolicyId {
  expect [(covers, _)] = registry.governing(
    registry.outputs_of(tx.reference_inputs),
    registry_node_cs,
    Script(policy_id),
  )
  covers
}

/// The registry node for covers, inserted once, pins this script as the
/// transfer and third-party logic and forbids unfracking. Anyone may insert
/// it: there is nothing left to choose.
fn register_covers(
  tx: Transaction,
  registry_node_cs: PolicyId,
  account: Credential,
) -> Bool {
  expect [(covers, node)] = registry.governing(
    tx.outputs,
    registry_node_cs,
    account,
  )
  and {
    node.transfer_logic_script == account,
    node.third_party_logic_script == account,
    // The core's "unset" hook: no transaction can invoke it.
    node.unfracking_logic_script == address.VerificationKey(#""),
    node.global_state_cs == #"",
    minted(tx, covers) == [],
    // Only the one real registration: the insert that mints this node's
    // token. Otherwise this withdrawal would approve re-creating the node
    // (blocking every cover transaction) or, through the core's third-party
    // path, moving a farmer's cover.
    quantity_of(tx.mint, registry_node_cs, covers) == 1,
    holding_any(list.map(tx.inputs, fn(input) { input.output }), covers) == [],
  }
}

/// The farmer burns an unclaimed cover after its claim window.
fn expire(tx: Transaction, covers: PolicyId) -> Bool {
  expect [Pair(cover, -1)] = minted(tx, covers)
  expect Some(cover_in) = list.find(
    tx.inputs,
    fn(input) { quantity_of(input.output.value, covers, cover) == 1 },
  )
  expect InlineDatum(cover_data) = cover_in.output.datum
  expect covered: CoverDatum = cover_data
  and {
    cover_name(covered.batch, covered.index) == cover,
    list.has(tx.extra_signatories, covered.farmer),
    interval.is_entirely_after(tx.validity_range, covered.claim_until),
    holding_any(tx.outputs, covers) == [],
  }
}

/// An output at this script that holds exactly one `name` token.
fn holds(output: Output, policy_id: PolicyId, name: AssetName) -> Bool {
  output.address.payment_credential == Script(policy_id) && quantity_of(
    output.value,
    policy_id,
    name,
  ) == 1
}

fn read_params(
  tx: Transaction,
  settings_policy: PolicyId,
  settings_name: AssetName,
) -> Params {
  let datum = get_settings_datum(tx, settings_policy, settings_name)
  expect settings: FurrowSettings = datum.current
  settings.params
}

/// A new batch: a unique token, the full deposit and the protocol fee.
fn register(
  tx: Transaction,
  policy_id: PolicyId,
  seed: OutputReference,
  params: Params,
) -> Bool {
  let name = blake2b_256(cbor.serialise(seed))
  expect [out] = holding(tx.outputs, policy_id, name)
  expect InlineDatum(data) = out.datum
  expect datum: Datum = data
  let Batch(batch) = datum
  and {
    !params.paused,
    list.any(tx.inputs, fn(input) { input.output_reference == seed }),
    only_minted(tx, policy_id, name, 1),
    out.address == address.from_script(policy_id),
    out.reference_script == None,
    // Ada, the batch token and the stablecoin only.
    list.length(assets.flatten(out.value)) == 3,
    list.has(tx.extra_signatories, batch.company),
    // A batch must still be on sale when it is registered.
    interval.is_entirely_before(tx.validity_range, batch.sell_by),
    valid_terms(batch, params),
    // Fully collateralised: every bag can be paid.
    quantity_of(out.value, batch.stable_policy, batch.stable_name) >= batch.payout_per_bag * batch.bag_count,
    paid_to(tx.outputs, params, policy_id) >= params.fee_per_bag * batch.bag_count,
  }
}

fn valid_terms(batch: BatchDatum, params: Params) -> Bool {
  and {
    batch.bag_count > 0 && batch.bag_count <= max_bags,
    batch.used == builtin.replicate_byte(( batch.bag_count + 7 ) / 8, 0),
    batch.stable_policy == params.stable_policy,
    batch.stable_name == params.stable_name,
    batch.payout_per_bag > 0,
    batch.upfront_per_bag >= 0 && batch.upfront_per_bag <= batch.payout_per_bag,
    batch.vest_ms > 0,
    batch.claim_from_ms >= 0 && batch.claim_from_ms < batch.claim_until_ms,
  }
}

/// Stable tokens sent to the fee address for this policy: only outputs tagged
/// with the policy id count, so one payment cannot serve two deployments.
/// Within one policy, only one batch can be registered per transaction.
fn paid_to(outputs: List<Output>, params: Params, policy_id: PolicyId) -> Int {
  let tag: Data = policy_id
  list.foldl(
    outputs,
    0,
    fn(output, total) {
      if output.address == params.fee_address && output.datum == InlineDatum(
        tag,
      ) {
        total + quantity_of(
          output.value,
          params.stable_policy,
          params.stable_name,
        )
      } else {
        total
      }
    },
  )
}

fn holding(
  outputs: List<Output>,
  policy_id: PolicyId,
  name: AssetName,
) -> List<Output> {
  list.filter(
    outputs,
    fn(output) { quantity_of(output.value, policy_id, name) > 0 },
  )
}

/// Outputs holding any token of `policy_id`.
fn holding_any(outputs: List<Output>, policy_id: PolicyId) -> List<Output> {
  list.filter(
    outputs,
    fn(output) { !dict.is_empty(assets.tokens(output.value, policy_id)) },
  )
}

fn minted(tx: Transaction, policy_id: PolicyId) -> Pairs<AssetName, Int> {
  tx.mint |> assets.tokens(policy_id) |> dict.to_pairs()
}

fn only_minted(
  tx: Transaction,
  policy_id: PolicyId,
  name: AssetName,
  quantity: Int,
) -> Bool {
  minted(tx, policy_id) == [Pair(name, quantity)]
}

// --------------------------------- TESTS --------------------------------------
// Fixtures live in lib/furrow/testkit.ak. Each "fails" test changes one thing
// in a transaction that is otherwise valid.

fn settings_with_pending(now: Params, next: Params) -> Input {
  let current: Data = FurrowSettings { params: now }
  let pending: Data = FurrowSettings { params: next }
  let base = settings_input(now)
  Input {
    ..base,
    output: Output {
      ..base.output,
      datum: InlineDatum(
        SettingsDatum { current, next: Some(pending), next_apply: Some(0) },
      ),
    },
  }
}

fn with_stake(addr: Address) -> Address {
  Address {
    ..addr,
    stake_credential: Some(address.Inline(address.VerificationKey(farmer))),
  }
}

// ---- register

fn register_tx(d: BatchDatum, deposit: Int, fee: Int, p: Params) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [mock_input(seed())],
    reference_inputs: [settings_input(p)],
    outputs: [batch_output(d, seed_name(), deposit), fee_output(fee)],
    mint: from_asset(policy, seed_name(), 1),
    extra_signatories: [company],
    validity_range: between(valid_from, valid_to),
  }
}

fn register_ok() -> Transaction {
  register_tx(batch(), 4_000, 10, params())
}

fn run_register(tx: Transaction) -> Bool {
  furrow.mint(
    test_settings_policy,
    test_settings_token_name,
    vesting_hash,
    registry_node_cs,
    programmable_logic_base,
    RegisterBatch { seed: seed() },
    policy,
    tx,
  )
}

fn register_terms(d: BatchDatum) -> Bool {
  run_register(
    register_tx(d, d.payout_per_bag * d.bag_count, 5 * d.bag_count, params()),
  )
}

fn with_batch_out(tx: Transaction, out: Output) -> Transaction {
  Transaction { ..tx, outputs: [out, fee_output(10)] }
}

fn ok_batch_out() -> Output {
  batch_output(batch(), seed_name(), 4_000)
}

test register_with_exact_deposit_and_fee() {
  run_register(register_ok())
}

test register_with_more_than_enough() {
  run_register(register_tx(batch(), 5_000, 11, params()))
}

test register_with_fee_split_over_two_outputs() {
  let tx = register_ok()
  run_register(
    Transaction {
      ..tx,
      outputs: [ok_batch_out(), fee_output(4), fee_output(6)],
    },
  )
}

test register_without_fee_output_when_fee_is_zero() {
  let tx = register_tx(batch(), 4_000, 0, Params { ..params(), fee_per_bag: 0 })
  run_register(Transaction { ..tx, outputs: [ok_batch_out()] })
}

test register_one_bag() {
  register_terms(BatchDatum { ..batch(), bag_count: 1 })
}

test register_nine_bags_with_a_two_byte_bitmap() {
  register_terms(BatchDatum { ..batch(), bag_count: 9, used: #"0000" })
}

test register_the_maximum_of_4096_bags() {
  register_terms(
    BatchDatum {
      ..batch(),
      bag_count: 4_096,
      used: builtin.replicate_byte(512, 0),
    },
  )
}

test register_with_no_upfront_part() {
  register_terms(BatchDatum { ..batch(), upfront_per_bag: 0 })
}

test register_with_all_paid_upfront() {
  register_terms(BatchDatum { ..batch(), upfront_per_bag: 2_000 })
}

test register_ending_exactly_at_sell_by() {
  let tx = register_ok()
  run_register(
    Transaction { ..tx, validity_range: between(valid_from, sell_by) },
  )
}

test register_while_a_pause_is_only_proposed() {
  let tx = register_ok()
  run_register(
    Transaction {
      ..tx,
      reference_inputs: [
        settings_with_pending(params(), Params { ..params(), paused: True }),
      ],
    },
  )
}

test register_fails_when_fee_is_short() fail {
  run_register(register_tx(batch(), 4_000, 9, params()))
}

test register_fails_when_fee_goes_elsewhere() fail {
  let p = Params {
    ..params(),
    fee_address: address.from_verification_key(farmer),
  }
  run_register(register_tx(batch(), 4_000, 10, p))
}

test register_fails_when_fee_is_paid_in_another_token() fail {
  let tx = register_ok()
  let fee = fee_output(0)
  run_register(
    Transaction {
      ..tx,
      outputs: [
        ok_batch_out(),
        Output { ..fee, value: add(fee.value, usd_policy, "JUNK", 10) },
      ],
    },
  )
}

test register_fails_when_fee_output_is_untagged() fail {
  let tx = register_ok()
  run_register(
    Transaction {
      ..tx,
      outputs: [ok_batch_out(), Output { ..fee_output(10), datum: NoDatum }],
    },
  )
}

test register_fails_when_the_fee_is_tagged_for_another_deployment() fail {
  let tx = register_ok()
  let other: Data = usd_policy
  run_register(
    Transaction {
      ..tx,
      outputs: [
        ok_batch_out(),
        Output { ..fee_output(10), datum: InlineDatum(other) },
      ],
    },
  )
}

test register_fails_when_deposit_does_not_cover_every_bag() fail {
  run_register(register_tx(batch(), 3_999, 10, params()))
}

test register_fails_when_deposit_is_in_another_token() fail {
  let out = batch_output(batch(), seed_name(), 0)
  run_register(
    with_batch_out(
      register_ok(),
      Output { ..out, value: add(out.value, usd_policy, "JUNK", 4_000) },
    ),
  )
}

test register_fails_without_company_signature() fail {
  let tx = register_ok()
  run_register(Transaction { ..tx, extra_signatories: [] })
}

test register_fails_when_signed_by_someone_else() fail {
  let tx = register_ok()
  run_register(Transaction { ..tx, extra_signatories: [farmer] })
}

test register_fails_when_a_bag_is_already_marked_used() fail {
  register_terms(BatchDatum { ..batch(), used: #"01" })
}

test register_fails_when_the_bitmap_is_too_short() fail {
  register_terms(BatchDatum { ..batch(), bag_count: 9, used: #"00" })
}

test register_fails_when_the_bitmap_is_too_long() fail {
  register_terms(BatchDatum { ..batch(), used: #"0000" })
}

test register_fails_with_zero_bags() fail {
  register_terms(BatchDatum { ..batch(), bag_count: 0, used: #"" })
}

test register_fails_with_negative_bags() fail {
  register_terms(BatchDatum { ..batch(), bag_count: -1, used: #"" })
}

test register_fails_above_4096_bags() fail {
  register_terms(
    BatchDatum {
      ..batch(),
      bag_count: 4_097,
      used: builtin.replicate_byte(513, 0),
    },
  )
}

test register_fails_when_paused() fail {
  run_register(
    register_tx(batch(), 4_000, 10, Params { ..params(), paused: True }),
  )
}

test register_fails_while_paused_with_an_unpause_only_proposed() fail {
  let tx = register_ok()
  run_register(
    Transaction {
      ..tx,
      reference_inputs: [
        settings_with_pending(Params { ..params(), paused: True }, params()),
      ],
    },
  )
}

test register_fails_without_settings() fail {
  let tx = register_ok()
  run_register(Transaction { ..tx, reference_inputs: [] })
}

test register_fails_with_settings_of_another_shape() fail {
  let tx = register_ok()
  let other_settings: Data = ProtocolSettings { pause_protocol: False }
  run_register(
    Transaction {
      ..tx,
      reference_inputs: [settings_input_with(other_settings)],
    },
  )
}

test register_fails_with_settings_spent_instead_of_referenced() fail {
  let tx = register_ok()
  run_register(
    Transaction {
      ..tx,
      inputs: [mock_input(seed()), settings_input(params())],
      reference_inputs: [],
    },
  )
}

test register_fails_without_spending_the_seed() fail {
  let tx = register_ok()
  run_register(Transaction { ..tx, inputs: [] })
}

test register_fails_with_the_seed_only_referenced() fail {
  let tx = register_ok()
  run_register(
    Transaction {
      ..tx,
      inputs: [],
      reference_inputs: [settings_input(params()), mock_input(seed())],
    },
  )
}

test register_fails_when_two_tokens_are_minted() fail {
  let tx = register_ok()
  run_register(Transaction { ..tx, mint: add(tx.mint, policy, "second", 1) })
}

test register_fails_when_the_batch_token_is_minted_twice() fail {
  let tx = register_ok()
  run_register(
    Transaction {
      ..tx,
      mint: from_asset(policy, seed_name(), 2),
      outputs: [
        batch_output(batch(), seed_name(), 4_000)
          |> fn(o) {
              Output { ..o, value: add(o.value, policy, seed_name(), 1) }
            },
        fee_output(10),
      ],
    },
  )
}

test register_fails_with_a_chosen_token_name() fail {
  let tx = register_ok()
  run_register(
    Transaction {
      ..tx,
      mint: from_asset(policy, batch_name, 1),
      outputs: [batch_output(batch(), batch_name, 4_000), fee_output(10)],
    },
  )
}

test register_fails_when_upfront_exceeds_payout() fail {
  register_terms(BatchDatum { ..batch(), upfront_per_bag: 2_001 })
}

test register_fails_with_negative_upfront() fail {
  register_terms(BatchDatum { ..batch(), upfront_per_bag: -1 })
}

test register_fails_with_zero_payout() fail {
  register_terms(
    BatchDatum { ..batch(), payout_per_bag: 0, upfront_per_bag: 0 },
  )
}

test register_fails_with_negative_payout() fail {
  register_terms(
    BatchDatum { ..batch(), payout_per_bag: -2_000, upfront_per_bag: -2_000 },
  )
}

test register_fails_with_no_vesting_time() fail {
  register_terms(BatchDatum { ..batch(), vest_ms: 0 })
}

test register_fails_with_an_empty_claim_window() fail {
  register_terms(BatchDatum { ..batch(), claim_from_ms: 500_000 })
}

test register_fails_with_a_claim_window_before_activation() fail {
  register_terms(BatchDatum { ..batch(), claim_from_ms: -1 })
}

test register_fails_with_another_stable_token() fail {
  register_terms(BatchDatum { ..batch(), stable_name: "JUNK" })
}

test register_fails_with_another_stable_policy() fail {
  register_terms(BatchDatum { ..batch(), stable_policy: policy })
}

test register_fails_after_sell_by() fail {
  let tx = register_ok()
  run_register(
    Transaction { ..tx, validity_range: between(valid_from, sell_by + 1) },
  )
}

test register_fails_without_an_end_time() fail {
  let tx = register_ok()
  run_register(Transaction { ..tx, validity_range: interval.after(valid_from) })
}

test register_fails_when_batch_leaves_the_script() fail {
  run_register(
    with_batch_out(
      register_ok(),
      Output {
        ..ok_batch_out(),
        address: address.from_verification_key(company),
      },
    ),
  )
}

test register_fails_when_the_batch_has_a_stake_key() fail {
  run_register(
    with_batch_out(
      register_ok(),
      Output {
        ..ok_batch_out(),
        address: with_stake(address.from_script(policy)),
      },
    ),
  )
}

test register_fails_with_a_reference_script() fail {
  run_register(
    with_batch_out(
      register_ok(),
      Output { ..ok_batch_out(), reference_script: Some(policy) },
    ),
  )
}

test register_fails_with_a_datum_hash() fail {
  run_register(
    with_batch_out(
      register_ok(),
      Output { ..ok_batch_out(), datum: DatumHash(batch_name) },
    ),
  )
}

test register_fails_with_a_cover_datum() fail {
  let cover: Data = CoverDatum {
    batch: batch_name,
    index: 0,
    farmer,
    activated_at: 0,
    claim_until: 0,
  }
  run_register(
    with_batch_out(
      register_ok(),
      Output { ..ok_batch_out(), datum: InlineDatum(cover) },
    ),
  )
}

test register_fails_with_a_malformed_datum() fail {
  let junk: Data = 42
  run_register(
    with_batch_out(
      register_ok(),
      Output { ..ok_batch_out(), datum: InlineDatum(junk) },
    ),
  )
}

/// The stable-token rule on its own: a full deposit in a token that is not
/// the protocol's stablecoin.
test register_fails_with_a_full_deposit_in_an_unapproved_token() fail {
  let junk = BatchDatum { ..batch(), stable_name: "JUNK" }
  let out = batch_output(junk, seed_name(), 0)
  run_register(
    with_batch_out(
      register_ok(),
      Output { ..out, value: add(out.value, usd_policy, "JUNK", 4_000) },
    ),
  )
}

test register_fails_with_a_full_deposit_under_an_unapproved_policy() fail {
  let junk = BatchDatum { ..batch(), stable_policy: policy }
  let out = batch_output(junk, seed_name(), 0)
  run_register(
    with_batch_out(
      register_ok(),
      Output { ..out, value: add(out.value, policy, usd, 4_000) },
    ),
  )
}

// ---- activate

type Case {
  before: BatchDatum,
  after: BatchDatum,
  deposit: Int,
  index: Int,
  bag_key: ByteArray,
  proof: List<ByteArray>,
  signature: ByteArray,
  owner: ByteArray,
  activated_at: Int,
  deposit_after: Int,
  p: Params,
  from: Int,
  to: Int,
}

fn bag_0() -> Case {
  Case {
    before: batch(),
    after: BatchDatum { ..batch(), used: #"01" },
    deposit: 4_000,
    index: 0,
    bag_key: bag_key_0,
    proof: [leaf(bag_key_1)],
    signature: signature_0,
    owner: farmer,
    activated_at: valid_to,
    deposit_after: 4_000,
    p: params(),
    from: valid_from,
    to: valid_to,
  }
}

/// Bag 8 of 9: the tree is padded to 16 leaves and the bitmap is two bytes.
fn bag_8() -> Case {
  let nine = BatchDatum {
    ..batch(),
    bag_count: 9,
    used: #"0000",
    codes_root: root_of(sixteen_leaves()),
  }
  Case {
    ..bag_0(),
    before: nine,
    after: BatchDatum { ..nine, used: #"0100" },
    deposit: 18_000,
    deposit_after: 18_000,
    index: 8,
    bag_key: bag_key_8,
    proof: proof_of(sixteen_leaves(), 8),
    signature: signature_8,
  }
}

fn activate_tx(c: Case) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [batch_input(c.before, c.deposit)],
    reference_inputs: [settings_input(c.p), node_input()],
    outputs: [
      batch_output(c.after, batch_name, c.deposit_after),
      cover_output(c.index, c.owner, c.activated_at),
    ],
    mint: from_asset(cover_policy, cover_name(batch_name, c.index), 1),
    validity_range: between(c.from, c.to),
  }
}

fn spend_batch(d: BatchDatum, redeemer: SpendRedeemer, tx: Transaction) -> Bool {
  furrow.spend(
    test_settings_policy,
    test_settings_token_name,
    vesting_hash,
    registry_node_cs,
    programmable_logic_base,
    Some(Batch(d)),
    redeemer,
    mock_output_reference(1),
    tx,
  )
}

fn activate_redeemer(c: Case) -> SpendRedeemer {
  Activate {
    index: c.index,
    bag_key: c.bag_key,
    proof: c.proof,
    farmer: c.owner,
    signature: c.signature,
  }
}

fn run_activate_tx(c: Case, tx: Transaction) -> Bool {
  spend_batch(c.before, activate_redeemer(c), tx)
}

fn run_activate(c: Case) -> Bool {
  run_activate_tx(c, activate_tx(c))
}

/// Replace the batch output (first) or the cover output (second).
fn with_outputs(c: Case, batch_out: Output, cover_out: Output) -> Bool {
  let tx = activate_tx(c)
  run_activate_tx(c, Transaction { ..tx, outputs: [batch_out, cover_out] })
}

fn ok_batch_after(c: Case) -> Output {
  batch_output(c.after, batch_name, c.deposit_after)
}

fn ok_cover(c: Case) -> Output {
  cover_output(c.index, c.owner, c.activated_at)
}

fn cover_with(c: Case, d: CoverDatum) -> Output {
  let datum: Data = d
  Output { ..ok_cover(c), datum: InlineDatum(datum) }
}

fn cover_datum(c: Case) -> CoverDatum {
  CoverDatum {
    batch: batch_name,
    index: c.index,
    farmer: c.owner,
    activated_at: c.activated_at,
    claim_until: c.activated_at + claim_until,
  }
}

test activate_first_bag() {
  run_activate(bag_0())
}

test activate_second_bag_after_the_first() {
  run_activate(
    Case {
      ..bag_0(),
      before: BatchDatum { ..batch(), used: #"01" },
      after: BatchDatum { ..batch(), used: #"03" },
      index: 1,
      bag_key: bag_key_1,
      proof: [leaf(bag_key_0)],
      signature: signature_1,
    },
  )
}

test activate_bag_8_of_9() {
  run_activate(bag_8())
}

test activate_the_only_bag_of_a_one_bag_batch() {
  let one = BatchDatum { ..batch(), bag_count: 1, codes_root: leaf(bag_key_0) }
  run_activate(
    Case {
      ..bag_0(),
      before: one,
      after: BatchDatum { ..one, used: #"01" },
      proof: [],
    },
  )
}

test activate_with_a_validity_range_of_exactly_one_hour() {
  run_activate(Case { ..bag_0(), from: valid_to - 3_600_000 })
}

test activate_ending_exactly_at_sell_by() {
  run_activate(
    Case {
      ..bag_0(),
      from: sell_by - 1_000,
      to: sell_by,
      activated_at: sell_by,
    },
  )
}

test activate_while_a_pause_is_only_proposed() {
  let c = bag_0()
  let tx = activate_tx(c)
  run_activate_tx(
    c,
    Transaction {
      ..tx,
      reference_inputs: [
        settings_with_pending(params(), Params { ..params(), paused: True }),
        node_input(),
      ],
    },
  )
}

/// Off-chain code must set bits the same way: bit i is bit i % 8 of the
/// byte counted from the right.
test bitmap_layout() {
  and {
    builtin.write_bits(#"0000", [0], True) == #"0001",
    builtin.write_bits(#"0000", [7], True) == #"0080",
    builtin.write_bits(#"0000", [8], True) == #"0100",
  }
}

/// If padding leaves hold real keys, bags past `bag_count` must still be
/// refused: the deposit only covers `bag_count` bags. Here leaf 9 of the
/// padded tree is a real key.
test activate_fails_for_a_real_code_past_bag_count() fail {
  let c = bag_8()
  let leaves = list.map(
    list.range(0, 15),
    fn(i) {
      if i == 9 {
        leaf(bag_key_8)
      } else {
        leaf(testkit.dummy_key(i))
      }
    },
  )
  let padded = BatchDatum { ..c.before, codes_root: root_of(leaves) }
  run_activate(
    Case {
      ..c,
      before: padded,
      after: BatchDatum { ..padded, used: #"0200" },
      index: 9,
      proof: proof_of(leaves, 9),
    },
  )
}

test activate_fails_for_a_used_code() fail {
  run_activate(
    Case { ..bag_0(), before: BatchDatum { ..batch(), used: #"01" } },
  )
}

test activate_fails_for_bag_8_when_used() fail {
  let c = bag_8()
  run_activate(Case { ..c, before: BatchDatum { ..c.before, used: #"0100" } })
}

test activate_fails_for_another_farmer() fail {
  run_activate(Case { ..bag_0(), owner: company })
}

test activate_fails_with_another_bags_signature() fail {
  run_activate(Case { ..bag_0(), signature: signature_1 })
}

test activate_fails_with_a_signature_that_does_not_name_this_contract() fail {
  run_activate(Case { ..bag_0(), signature: signature_0_without_policy })
}

test activate_fails_for_a_farmer_key_hash_that_is_not_28_bytes() fail {
  run_activate(
    Case {
      ..bag_0(),
      owner: builtin.slice_bytearray(0, 27, farmer),
      signature: signature_0_short_farmer,
    },
  )
}

test activate_fails_for_an_unknown_code() fail {
  run_activate(Case { ..bag_0(), proof: [leaf(bag_key_0)] })
}

test activate_fails_for_a_real_code_at_the_wrong_index() fail {
  run_activate(
    Case {
      ..bag_0(),
      bag_key: bag_key_1,
      proof: [leaf(bag_key_0)],
      signature: signature_1,
    },
  )
}

test activate_fails_with_a_proof_that_is_too_short() fail {
  run_activate(Case { ..bag_0(), proof: [] })
}

test activate_fails_with_a_proof_that_is_too_long() fail {
  run_activate(Case { ..bag_0(), proof: [leaf(bag_key_1), leaf(bag_key_1)] })
}

test activate_fails_for_an_aliased_index() fail {
  let three = BatchDatum { ..batch(), bag_count: 3 }
  run_activate(
    Case {
      ..bag_0(),
      before: three,
      after: BatchDatum { ..three, used: #"04" },
      index: 2,
    },
  )
}

test activate_fails_for_an_index_equal_to_bag_count() fail {
  run_activate(
    Case { ..bag_0(), index: 2, after: BatchDatum { ..batch(), used: #"04" } },
  )
}

test activate_fails_for_a_negative_index() fail {
  run_activate(Case { ..bag_0(), index: -1 })
}

test activate_fails_after_sell_by() fail {
  run_activate(
    Case {
      ..bag_0(),
      from: sell_by,
      to: sell_by + 1,
      activated_at: sell_by + 1,
    },
  )
}

test activate_fails_with_a_validity_range_over_one_hour() fail {
  run_activate(Case { ..bag_0(), from: valid_to - 3_600_001 })
}

test activate_fails_without_an_end_time() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  run_activate_tx(
    c,
    Transaction { ..tx, validity_range: interval.after(valid_from) },
  )
}

test activate_fails_without_a_start_time() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  run_activate_tx(
    c,
    Transaction { ..tx, validity_range: interval.before(valid_to) },
  )
}

test activate_fails_when_paused() fail {
  run_activate(Case { ..bag_0(), p: Params { ..params(), paused: True } })
}

test activate_fails_without_settings() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  run_activate_tx(c, Transaction { ..tx, reference_inputs: [node_input()] })
}

test activate_fails_when_deposit_is_taken() fail {
  run_activate(Case { ..bag_0(), deposit_after: 3_999 })
}

test activate_fails_when_ada_is_taken_from_the_batch() fail {
  let c = bag_0()
  let out = ok_batch_after(c)
  with_outputs(
    c,
    Output { ..out, value: add(out.value, "", "", -1) },
    ok_cover(c),
  )
}

test activate_fails_when_the_code_is_not_marked_used() fail {
  run_activate(Case { ..bag_0(), after: batch() })
}

test activate_fails_when_another_bag_is_marked_too() fail {
  run_activate(Case { ..bag_0(), after: BatchDatum { ..batch(), used: #"03" } })
}

test activate_fails_when_batch_terms_change() fail {
  run_activate(
    Case {
      ..bag_0(),
      after: BatchDatum { ..batch(), used: #"01", payout_per_bag: 1 },
    },
  )
}

test activate_fails_when_the_batch_moves() fail {
  let c = bag_0()
  with_outputs(
    c,
    Output {
      ..ok_batch_after(c),
      address: with_stake(address.from_script(policy)),
    },
    ok_cover(c),
  )
}

test activate_fails_when_the_batch_gets_a_reference_script() fail {
  let c = bag_0()
  with_outputs(
    c,
    Output { ..ok_batch_after(c), reference_script: Some(policy) },
    ok_cover(c),
  )
}

test activate_fails_when_cover_goes_to_the_farmers_wallet() fail {
  let c = bag_0()
  with_outputs(
    c,
    ok_batch_after(c),
    Output { ..ok_cover(c), address: address.from_verification_key(farmer) },
  )
}

test activate_fails_when_cover_stays_at_this_script() fail {
  let c = bag_0()
  with_outputs(
    c,
    ok_batch_after(c),
    Output { ..ok_cover(c), address: address.from_script(policy) },
  )
}

test activate_fails_when_cover_goes_to_another_cip113_wallet() fail {
  let c = bag_0()
  with_outputs(
    c,
    ok_batch_after(c),
    Output { ..ok_cover(c), address: cip113_wallet(company) },
  )
}

test activate_fails_without_the_cover_tokens_registry_node() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  run_activate_tx(
    c,
    Transaction { ..tx, reference_inputs: [settings_input(c.p)] },
  )
}

/// A registered token whose minting logic is another script is not the cover.
test activate_fails_with_the_registry_node_of_another_token() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  let other = Input {
    ..node_input(),
    output: node_output(
      cip113.RegistryNode {
        ..cover_node(),
        minting_logic_script: address.Script(usd_policy),
      },
    ),
  }
  run_activate_tx(
    c,
    Transaction { ..tx, reference_inputs: [settings_input(c.p), other] },
  )
}

/// An existing cover cannot move while a new one is activated.
test activate_fails_when_another_cover_moves_in_the_same_transaction() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  let old = cover_output(1, farmer, valid_from)
  run_activate_tx(
    c,
    Transaction {
      ..tx,
      inputs: [
        batch_input(c.before, c.deposit),
        Input { output_reference: mock_output_reference(3), output: old },
      ],
      outputs: [
        ok_batch_after(c),
        ok_cover(c),
        Output { ..old, address: cip113_wallet(company) },
      ],
    },
  )
}

test activate_fails_when_the_cover_output_holds_another_cover() fail {
  let c = bag_0()
  let cover = ok_cover(c)
  with_outputs(
    c,
    ok_batch_after(c),
    Output {
      ..cover,
      value: from_lovelace(1_500_000)
        |> add(cover_policy, cover_name(batch_name, 1), 1),
    },
  )
}

test activate_fails_when_a_second_cover_is_minted() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  run_activate_tx(
    c,
    Transaction {
      ..tx,
      mint: add(tx.mint, cover_policy, cover_name(batch_name, 1), 1),
    },
  )
}

test activate_fails_when_cover_names_another_farmer() fail {
  let c = bag_0()
  with_outputs(
    c,
    ok_batch_after(c),
    cover_with(c, CoverDatum { ..cover_datum(c), farmer: company }),
  )
}

test activate_fails_when_cover_names_another_index() fail {
  let c = bag_0()
  with_outputs(
    c,
    ok_batch_after(c),
    cover_with(c, CoverDatum { ..cover_datum(c), index: 1 }),
  )
}

test activate_fails_when_cover_names_another_batch() fail {
  let c = bag_0()
  with_outputs(
    c,
    ok_batch_after(c),
    cover_with(c, CoverDatum { ..cover_datum(c), batch: seed_name() }),
  )
}

test activate_fails_when_cover_is_backdated() fail {
  run_activate(Case { ..bag_0(), activated_at: valid_from - 1 })
}

test activate_fails_when_cover_is_postdated() fail {
  run_activate(Case { ..bag_0(), activated_at: valid_to + 1 })
}

test activate_fails_when_cover_has_a_reference_script() fail {
  let c = bag_0()
  with_outputs(
    c,
    ok_batch_after(c),
    Output { ..ok_cover(c), reference_script: Some(policy) },
  )
}

test activate_fails_when_junk_is_added_to_the_cover() fail {
  let c = bag_0()
  let cover = ok_cover(c)
  with_outputs(
    c,
    ok_batch_after(c),
    Output { ..cover, value: add(cover.value, usd_policy, "JUNK", 1) },
  )
}

test activate_fails_without_a_cover_output() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  run_activate_tx(c, Transaction { ..tx, outputs: [ok_batch_after(c)] })
}

test activate_fails_when_two_cover_tokens_are_minted() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  let cover = ok_cover(c)
  run_activate_tx(
    c,
    Transaction {
      ..tx,
      mint: from_asset(cover_policy, cover_name(batch_name, 0), 2),
      outputs: [
        ok_batch_after(c),
        Output {
          ..cover,
          value: add(cover.value, cover_policy, cover_name(batch_name, 0), 1),
        },
      ],
    },
  )
}

test activate_fails_when_another_bags_cover_is_minted() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  run_activate_tx(
    c,
    Transaction {
      ..tx,
      mint: from_asset(cover_policy, cover_name(batch_name, 1), 1),
    },
  )
}

test activate_fails_when_more_is_minted() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  run_activate_tx(
    c,
    Transaction { ..tx, mint: add(tx.mint, policy, "extra", 1) },
  )
}

test activate_fails_when_the_batch_is_closed_in_the_same_transaction() fail {
  let c = bag_0()
  let tx = activate_tx(c)
  run_activate_tx(
    c,
    Transaction { ..tx, mint: add(tx.mint, policy, batch_name, -1) },
  )
}

// ---- what counts as a batch

fn fake_input(value: assets.Assets) -> Input {
  let real = batch_input(batch(), 4_000)
  Input { ..real, output: Output { ..real.output, value } }
}

fn activate_from(input: Input, datum: Option<Datum>) -> Bool {
  let c = bag_0()
  let tx = activate_tx(c)
  furrow.spend(
    test_settings_policy,
    test_settings_token_name,
    vesting_hash,
    registry_node_cs,
    programmable_logic_base,
    datum,
    activate_redeemer(c),
    mock_output_reference(1),
    Transaction { ..tx, inputs: [input] },
  )
}

test spend_fails_for_a_batch_datum_without_the_batch_token() fail {
  activate_from(
    fake_input(from_lovelace(2_000_000) |> add(usd_policy, usd, 4_000)),
    Some(Batch(batch())),
  )
}

test spend_fails_for_a_batch_holding_two_tokens_of_this_policy() fail {
  let real = batch_input(batch(), 4_000)
  activate_from(
    fake_input(add(real.output.value, policy, "extra", 1)),
    Some(Batch(batch())),
  )
}

test spend_fails_for_a_batch_holding_its_token_twice() fail {
  let real = batch_input(batch(), 4_000)
  activate_from(
    fake_input(add(real.output.value, policy, batch_name, 1)),
    Some(Batch(batch())),
  )
}

test spend_fails_for_a_batch_holding_a_second_token_named_after_it() fail {
  let real = batch_input(batch(), 4_000)
  activate_from(
    fake_input(add(real.output.value, policy, #"ff", 1)),
    Some(Batch(batch())),
  )
}

/// The one-token rule on its own: everything else in the transaction is
/// consistent with a batch that holds a second token of this policy.
test activate_fails_for_a_batch_holding_a_second_token_even_if_kept() fail {
  let c = bag_0()
  let extra = fn(o: Output) {
    Output { ..o, value: add(o.value, policy, #"ff", 1) }
  }
  let real = batch_input(c.before, c.deposit)
  let tx = activate_tx(c)
  run_activate_tx(
    c,
    Transaction {
      ..tx,
      inputs: [Input { ..real, output: extra(real.output) }],
      outputs: [extra(ok_batch_after(c)), ok_cover(c)],
    },
  )
}

test spend_fails_without_a_datum() fail {
  activate_from(batch_input(batch(), 4_000), None)
}

// ---- close

fn close_tx(from: Int) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [batch_input(batch(), 4_000)],
    mint: from_asset(policy, batch_name, -1),
    extra_signatories: [company],
    validity_range: between(from, from + 1_000),
  }
}

fn run_close(tx: Transaction) -> Bool {
  spend_batch(batch(), CloseBatch, tx)
}

/// No Settings input: the company can always leave, even when paused or
/// when Settings is gone.
test close_after_every_claim_window() {
  run_close(close_tx(closes_at + 1))
}

test close_fails_exactly_when_the_last_claim_window_ends() fail {
  run_close(close_tx(closes_at))
}

test close_fails_while_claims_are_possible() fail {
  run_close(close_tx(closes_at - 1))
}

test close_fails_without_a_start_time() fail {
  let tx = close_tx(closes_at + 1)
  run_close(
    Transaction { ..tx, validity_range: interval.before(closes_at + 1_000) },
  )
}

test close_fails_for_anyone_but_the_company() fail {
  let tx = close_tx(closes_at + 1)
  run_close(Transaction { ..tx, extra_signatories: [farmer] })
}

test close_fails_without_burning_the_batch_token() fail {
  let tx = close_tx(closes_at + 1)
  run_close(Transaction { ..tx, mint: assets.zero })
}

test close_fails_when_another_token_is_burned() fail {
  let tx = close_tx(closes_at + 1)
  run_close(
    Transaction {
      ..tx,
      mint: from_asset(policy, cover_name(batch_name, 0), -1),
    },
  )
}

test close_fails_when_the_cover_logic_runs_too() fail {
  let tx = close_tx(closes_at + 1)
  run_close(
    Transaction { ..tx, withdrawals: [Pair(address.Script(policy), 0)] },
  )
}

test close_fails_when_something_is_minted_too() fail {
  let tx = close_tx(closes_at + 1)
  run_close(
    Transaction {
      ..tx,
      mint: add(tx.mint, policy, cover_name(batch_name, 0), 1),
    },
  )
}

// ---- mint on behalf of a batch

fn run_use_batch(name: AssetName, tx: Transaction) -> Bool {
  furrow.mint(
    test_settings_policy,
    test_settings_token_name,
    vesting_hash,
    registry_node_cs,
    programmable_logic_base,
    UseToken { name },
    policy,
    tx,
  )
}

test mint_follows_a_spent_batch() {
  run_use_batch(batch_name, activate_tx(bag_0()))
}

test mint_fails_without_a_spent_batch() fail {
  let tx = activate_tx(bag_0())
  run_use_batch(batch_name, Transaction { ..tx, inputs: [] })
}

test mint_fails_with_the_batch_only_referenced() fail {
  let tx = activate_tx(bag_0())
  run_use_batch(
    batch_name,
    Transaction {
      ..tx,
      inputs: [],
      reference_inputs: [batch_input(batch(), 4_000)],
    },
  )
}

test mint_fails_when_the_token_is_outside_the_script() fail {
  let real = batch_input(batch(), 4_000)
  let tx = activate_tx(bag_0())
  run_use_batch(
    batch_name,
    Transaction {
      ..tx,
      inputs: [
        Input {
          ..real,
          output: Output {
            ..real.output,
            address: address.from_verification_key(company),
          },
        },
      ],
    },
  )
}

test mint_fails_for_another_batch_name() fail {
  run_use_batch(seed_name(), activate_tx(bag_0()))
}

// ---- pay a claim
// Bag 0 was activated at valid_to (1_060_000), so claims run from 1_160_000
// to 1_560_000. The payout of 2_000 is 1_200 now and 800 vested.

const pay_from = 1_200_000

const pay_to = 1_260_000

fn claimed_batch() -> BatchDatum {
  BatchDatum { ..batch(), used: #"01" }
}

fn cover_input(index: Int) -> Input {
  Input {
    output_reference: mock_output_reference(2 + index),
    output: cover_output(index, farmer, valid_to),
  }
}

/// A plain payment, e.g. a wallet's change.
fn change_output(to: ByteArray, amount: Int) -> Output {
  Output {
    address: address.from_verification_key(to),
    value: from_lovelace(1_200_000) |> add(usd_policy, usd, amount),
    datum: NoDatum,
    reference_script: None,
  }
}

/// The payout to a farmer for bag `index`: tagged with its cover name and
/// carrying the cover's ada back.
fn payout_for(index: Int, to: ByteArray, amount: Int) -> Output {
  let tag: Data = cover_name(batch_name, index)
  Output {
    address: address.from_verification_key(to),
    value: from_lovelace(1_500_000) |> add(usd_policy, usd, amount),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

fn upfront_output(to: ByteArray, amount: Int) -> Output {
  payout_for(0, to, amount)
}

fn vesting_terms(total: Int, start: Int) -> VestingDatum {
  VestingDatum {
    beneficiary: address.VerificationKey(farmer),
    locker: address.VerificationKey(company),
    vesting: [VestedAsset { policy: usd_policy, name: usd, total }],
    start_time: start,
    end_time: start + 600_000,
    recovery_time: start + 600_000 + 15_552_000_000,
  }
}

fn vesting_output(d: VestingDatum, amount: Int) -> Output {
  let datum: Data = d
  Output {
    address: address.from_script(vesting_hash),
    value: from_lovelace(1_500_000) |> add(usd_policy, usd, amount),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn pay_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [batch_input(claimed_batch(), 4_000), cover_input(0)],
    reference_inputs: [settings_input(params()), node_input()],
    outputs: [
      batch_output(claimed_batch(), batch_name, 2_000),
      upfront_output(farmer, 1_200),
      vesting_output(vesting_terms(800, pay_to), 800),
    ],
    mint: from_asset(cover_policy, cover_name(batch_name, 0), -1),
    validity_range: between(pay_from, pay_to),
  }
}

fn pay_0() -> SpendRedeemer {
  Pay { index: 0, evidence, valid_until: verdict_valid_until, votes: votes_0() }
}

/// Members 0 and 1 voting with signatures `a` and `b`.
fn two_votes(a: ByteArray, b: ByteArray) -> List<Vote> {
  [Vote { member: 0, signature: a }, Vote { member: 1, signature: b }]
}

fn run_pay_with(d: BatchDatum, redeemer: SpendRedeemer, tx: Transaction) -> Bool {
  spend_batch(d, redeemer, tx)
}

fn run_pay(tx: Transaction) -> Bool {
  run_pay_with(claimed_batch(), pay_0(), tx)
}

fn pay_outputs(outputs: List<Output>) -> Bool {
  let tx = pay_tx()
  run_pay(Transaction { ..tx, outputs })
}

fn pay_between(from: Int, to: Int, redeemer: SpendRedeemer) -> Bool {
  let tx = pay_tx()
  run_pay_with(
    claimed_batch(),
    redeemer,
    Transaction {
      ..tx,
      validity_range: between(from, to),
      outputs: [
        batch_output(claimed_batch(), batch_name, 2_000),
        upfront_output(farmer, 1_200),
        vesting_output(vesting_terms(800, to), 800),
      ],
    },
  )
}

fn late_verdict() -> SpendRedeemer {
  Pay {
    index: 0,
    evidence,
    valid_until: 2_000_000,
    votes: two_votes(claim_0_late_by_0, claim_0_late_by_1),
  }
}

/// Pay a batch whose payout is split as `upfront` now and the rest vested.
fn pay_split(upfront: Int, outputs: List<Output>) -> Bool {
  let d = BatchDatum { ..claimed_batch(), upfront_per_bag: upfront }
  let tx = pay_tx()
  run_pay_with(
    d,
    pay_0(),
    Transaction {
      ..tx,
      inputs: [batch_input(d, 4_000), cover_input(0)],
      outputs: [batch_output(d, batch_name, 2_000), ..outputs],
    },
  )
}

fn ok_batch_paid() -> Output {
  batch_output(claimed_batch(), batch_name, 2_000)
}

fn ok_vesting() -> Output {
  vesting_output(vesting_terms(800, pay_to), 800)
}

test pay_a_claim() {
  run_pay(pay_tx())
}

test pay_with_everything_upfront() {
  pay_split(2_000, [upfront_output(farmer, 2_000)])
}

test pay_with_everything_vested() {
  pay_split(
    0,
    [
      Output { ..upfront_output(farmer, 0), value: from_lovelace(1_500_000) },
      vesting_output(vesting_terms(2_000, pay_to), 2_000),
    ],
  )
}

test pay_with_everything_vested_fails_without_returning_the_covers_ada() fail {
  pay_split(0, [vesting_output(vesting_terms(2_000, pay_to), 2_000)])
}

test pay_at_the_first_moment_claims_open() {
  pay_between(1_160_000, 1_220_000, pay_0())
}

test pay_ending_exactly_when_the_verdict_expires() {
  pay_between(1_240_000, verdict_valid_until, pay_0())
}

test pay_ending_exactly_when_the_claim_window_closes() {
  pay_between(1_500_000, 1_560_000, late_verdict())
}

test pay_the_second_bag_after_the_first() {
  let both = BatchDatum { ..batch(), used: #"03" }
  let tx = pay_tx()
  run_pay_with(
    both,
    Pay {
      index: 1,
      evidence,
      valid_until: verdict_valid_until,
      votes: two_votes(claim_1_by_0, claim_1_by_1),
    },
    Transaction {
      ..tx,
      inputs: [batch_input(both, 2_000), cover_input(1)],
      outputs: [
        batch_output(both, batch_name, 0),
        payout_for(1, farmer, 1_200),
        ok_vesting(),
      ],
      mint: from_asset(cover_policy, cover_name(batch_name, 1), -1),
    },
  )
}

/// A farmer who submits the claim and spends their own stablecoin gets it
/// back as change on top of the upfront part.
test pay_when_the_farmer_also_spends_their_own_stablecoin() {
  let tx = pay_tx()
  let own = Input {
    output_reference: mock_output_reference(7),
    output: change_output(farmer, 500),
  }
  run_pay(
    Transaction {
      ..tx,
      inputs: [batch_input(claimed_batch(), 4_000), cover_input(0), own],
      outputs: [ok_batch_paid(), upfront_output(farmer, 1_700), ok_vesting()],
    },
  )
}

test pay_with_the_upfront_part_split_over_two_outputs() {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 700),
      upfront_output(farmer, 500),
      ok_vesting(),
    ],
  )
}

test pay_while_a_pause_is_only_proposed() {
  let tx = pay_tx()
  run_pay(
    Transaction {
      ..tx,
      reference_inputs: [
        settings_with_pending(params(), Params { ..params(), paused: True }),
        node_input(),
      ],
    },
  )
}

/// A cover with a 10_000 s claim window and a verdict valid until its end,
/// so only the one-hour limit decides.
fn pay_long(from: Int, to: Int) -> Bool {
  let long = BatchDatum { ..claimed_batch(), claim_until_ms: 8_940_000 }
  let cover = Input {
    output_reference: mock_output_reference(2),
    output: Output {
      ..cover_output(0, farmer, valid_to),
      datum: InlineDatum(
        cover_data(CoverDatum { ..cover_0(), claim_until: 10_000_000 }),
      ),
    },
  }
  let tx = pay_tx()
  run_pay_with(
    long,
    Pay {
      index: 0,
      evidence,
      valid_until: 10_000_000,
      votes: two_votes(claim_0_long_by_0, claim_0_long_by_1),
    },
    Transaction {
      ..tx,
      inputs: [batch_input(long, 4_000), cover],
      outputs: [
        batch_output(long, batch_name, 2_000),
        upfront_output(farmer, 1_200),
        vesting_output(vesting_terms(800, to), 800),
      ],
      validity_range: between(from, to),
    },
  )
}

test pay_with_a_validity_range_of_exactly_one_hour() {
  pay_long(1_200_000, 4_800_000)
}

test pay_fails_with_a_validity_range_just_over_one_hour() fail {
  pay_long(1_200_000, 4_800_001)
}

test pay_fails_when_vesting_carries_a_reference_script() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      Output { ..ok_vesting(), reference_script: Some(policy) },
    ],
  )
}

/// A pause stops new batches and activations but never a claim: otherwise
/// an admin could hold claims until their windows end.
test pay_while_paused() {
  let tx = pay_tx()
  run_pay(
    Transaction {
      ..tx,
      reference_inputs: [
        settings_input(Params { ..params(), paused: True }),
        node_input(),
      ],
    },
  )
}

test pay_fails_without_settings() fail {
  let tx = pay_tx()
  run_pay(Transaction { ..tx, reference_inputs: [node_input()] })
}

test pay_fails_when_other_keys_are_the_committee() fail {
  pay_with_params(
    Params { ..params(), verifiers: [bag_key_0, bag_key_1, bag_key_8] },
  )
}

fn pay_with_votes(votes: List<Vote>) -> Bool {
  run_pay_with(
    claimed_batch(),
    Pay { index: 0, evidence, valid_until: verdict_valid_until, votes },
    pay_tx(),
  )
}

fn pay_with_params(p: Params) -> Bool {
  let tx = pay_tx()
  run_pay(
    Transaction { ..tx, reference_inputs: [settings_input(p), node_input()] },
  )
}

// ---- the committee rule for claims (pay_a_claim: members 0 and 1)

test pay_with_votes_from_members_1_and_2() {
  pay_with_votes(
    [
      Vote { member: 1, signature: claim_0_by_1 },
      Vote { member: 2, signature: claim_0_by_2 },
    ],
  )
}

test pay_with_votes_from_all_three_members() {
  pay_with_votes(
    [
      Vote { member: 0, signature: claim_0_by_0 },
      Vote { member: 1, signature: claim_0_by_1 },
      Vote { member: 2, signature: claim_0_by_2 },
    ],
  )
}

test pay_fails_with_one_vote() fail {
  pay_with_votes([Vote { member: 0, signature: claim_0_by_0 }])
}

test pay_fails_when_a_member_votes_twice() fail {
  pay_with_votes(
    [
      Vote { member: 0, signature: claim_0_by_0 },
      Vote { member: 0, signature: claim_0_by_0 },
    ],
  )
}

test pay_fails_with_votes_out_of_order() fail {
  pay_with_votes(
    [
      Vote { member: 1, signature: claim_0_by_1 },
      Vote { member: 0, signature: claim_0_by_0 },
    ],
  )
}

test pay_fails_with_a_member_past_the_committee() fail {
  pay_with_votes(
    [
      Vote { member: 0, signature: claim_0_by_0 },
      Vote { member: 1, signature: claim_0_by_1 },
      Vote { member: 3, signature: claim_0_by_2 },
    ],
  )
}

test pay_fails_with_a_negative_member() fail {
  pay_with_votes(
    [
      Vote { member: -1, signature: claim_0_by_2 },
      Vote { member: 0, signature: claim_0_by_0 },
      Vote { member: 1, signature: claim_0_by_1 },
    ],
  )
}

test pay_fails_with_a_vote_from_a_key_outside_the_committee() fail {
  pay_with_votes(two_votes(claim_0_by_0, claim_0_by_outsider))
}

/// A member's index picks the key: member 1's signature does not count as
/// member 2's vote.
test pay_fails_with_a_signature_under_another_members_index() fail {
  pay_with_votes(
    [
      Vote { member: 0, signature: claim_0_by_0 },
      Vote { member: 2, signature: claim_0_by_1 },
    ],
  )
}

/// Signatures over the message without the "seedproof/claim/v1" tag.
test pay_fails_with_votes_over_the_untagged_message() fail {
  pay_with_votes(two_votes(untagged_0_by_0, untagged_0_by_1))
}

/// The quorum comes from Settings.
test pay_with_one_vote_when_settings_ask_for_one() {
  let tx = pay_tx()
  run_pay_with(
    claimed_batch(),
    Pay {
      index: 0,
      evidence,
      valid_until: verdict_valid_until,
      votes: [Vote { member: 2, signature: claim_0_by_2 }],
    },
    Transaction {
      ..tx,
      reference_inputs: [
        settings_input(Params { ..params(), quorum: 1 }),
        node_input(),
      ],
    },
  )
}

test pay_fails_when_settings_ask_for_three_votes() fail {
  pay_with_params(Params { ..params(), quorum: 3 })
}

test pay_fails_without_votes_when_settings_ask_for_none() fail {
  let tx = pay_tx()
  run_pay_with(
    claimed_batch(),
    Pay { index: 0, evidence, valid_until: verdict_valid_until, votes: [] },
    Transaction {
      ..tx,
      reference_inputs: [
        settings_input(Params { ..params(), quorum: 0 }),
        node_input(),
      ],
    },
  )
}

test pay_fails_with_a_verdict_for_another_bag() fail {
  let both = BatchDatum { ..batch(), used: #"03" }
  let tx = pay_tx()
  run_pay_with(
    both,
    Pay {
      index: 1,
      evidence,
      valid_until: verdict_valid_until,
      votes: votes_0(),
    },
    Transaction {
      ..tx,
      inputs: [batch_input(both, 4_000), cover_input(1)],
      outputs: [
        batch_output(both, batch_name, 2_000),
        upfront_output(farmer, 1_200),
        ok_vesting(),
      ],
      mint: from_asset(cover_policy, cover_name(batch_name, 1), -1),
    },
  )
}

test pay_fails_with_changed_evidence() fail {
  run_pay_with(
    claimed_batch(),
    Pay {
      index: 0,
      evidence: bag_key_0,
      valid_until: verdict_valid_until,
      votes: votes_0(),
    },
    pay_tx(),
  )
}

test pay_fails_with_a_stretched_verdict_deadline() fail {
  run_pay_with(
    claimed_batch(),
    Pay { index: 0, evidence, valid_until: 1_300_001, votes: votes_0() },
    pay_tx(),
  )
}

test pay_fails_with_a_negative_verdict_deadline() fail {
  run_pay_with(
    claimed_batch(),
    Pay { index: 0, evidence, valid_until: -1, votes: votes_0() },
    pay_tx(),
  )
}

test pay_fails_before_claims_open() fail {
  pay_between(1_159_999, 1_220_000, pay_0())
}

test pay_fails_after_the_verdict_expires() fail {
  pay_between(1_250_000, verdict_valid_until + 1, pay_0())
}

test pay_fails_after_the_claim_window_closes() fail {
  pay_between(1_500_001, 1_560_001, late_verdict())
}

test pay_fails_with_a_validity_range_over_one_hour() fail {
  pay_between(1_500_000 - 3_600_001 + 60_000, 1_560_000, late_verdict())
}

test pay_fails_without_a_start_time() fail {
  let tx = pay_tx()
  run_pay(Transaction { ..tx, validity_range: interval.before(pay_to) })
}

test pay_fails_without_an_end_time() fail {
  let tx = pay_tx()
  run_pay(Transaction { ..tx, validity_range: interval.after(pay_from) })
}

test pay_fails_when_the_batch_gives_more_than_the_payout() fail {
  pay_outputs(
    [
      batch_output(claimed_batch(), batch_name, 1_999),
      upfront_output(farmer, 1_201),
      ok_vesting(),
    ],
  )
}

test pay_fails_when_the_batch_keeps_part_of_the_payout() fail {
  pay_outputs(
    [
      batch_output(claimed_batch(), batch_name, 2_001),
      upfront_output(farmer, 1_199),
      ok_vesting(),
    ],
  )
}

test pay_fails_when_ada_is_taken_from_the_batch() fail {
  let out = ok_batch_paid()
  pay_outputs(
    [
      Output { ..out, value: add(out.value, "", "", -1) },
      upfront_output(farmer, 1_200),
      ok_vesting(),
    ],
  )
}

test pay_fails_when_batch_terms_change() fail {
  pay_outputs(
    [
      batch_output(batch(), batch_name, 2_000),
      upfront_output(farmer, 1_200),
      ok_vesting(),
    ],
  )
}

test pay_fails_when_the_batch_moves() fail {
  pay_outputs(
    [
      Output {
        ..ok_batch_paid(),
        address: with_stake(address.from_script(policy)),
      },
      upfront_output(farmer, 1_200),
      ok_vesting(),
    ],
  )
}

test pay_fails_when_the_batch_gets_a_reference_script() fail {
  pay_outputs(
    [
      Output { ..ok_batch_paid(), reference_script: Some(policy) },
      upfront_output(farmer, 1_200),
      ok_vesting(),
    ],
  )
}

test pay_fails_when_the_upfront_part_is_plain_change() fail {
  pay_outputs([ok_batch_paid(), change_output(farmer, 1_200), ok_vesting()])
}

/// Someone else's payment to the farmer in the same transaction cannot stand
/// in for this claim's upfront part.
test pay_fails_when_the_upfront_part_is_tagged_for_another_bag() fail {
  pay_outputs([ok_batch_paid(), payout_for(1, farmer, 1_200), ok_vesting()])
}

test pay_fails_when_the_farmer_does_not_get_the_covers_ada_back() fail {
  let out = upfront_output(farmer, 1_200)
  pay_outputs(
    [
      ok_batch_paid(),
      Output { ..out, value: add(out.value, "", "", -1) },
      ok_vesting(),
    ],
  )
}

/// An existing vesting UTxO carried forward must not count as this claim's
/// vesting.
test pay_fails_when_a_vesting_utxo_is_spent_too() fail {
  let tx = pay_tx()
  let old = Input {
    output_reference: mock_output_reference(8),
    output: ok_vesting(),
  }
  run_pay(
    Transaction {
      ..tx,
      inputs: [batch_input(claimed_batch(), 4_000), cover_input(0), old],
    },
  )
}

test pay_fails_when_the_upfront_part_is_short() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_199),
      upfront_output(company, 1),
      ok_vesting(),
    ],
  )
}

test pay_fails_when_the_upfront_part_goes_to_someone_else() fail {
  pay_outputs([ok_batch_paid(), upfront_output(company, 1_200), ok_vesting()])
}

/// The farmer's own change must not count as the upfront part.
test pay_fails_when_the_farmers_change_stands_in_for_the_payout() fail {
  let tx = pay_tx()
  let own = Input {
    output_reference: mock_output_reference(7),
    output: change_output(farmer, 1_200),
  }
  run_pay(
    Transaction {
      ..tx,
      inputs: [batch_input(claimed_batch(), 4_000), cover_input(0), own],
      outputs: [
        ok_batch_paid(),
        change_output(farmer, 1_200),
        upfront_output(company, 1_200),
        ok_vesting(),
      ],
    },
  )
}

test pay_fails_without_the_vesting_output() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      upfront_output(company, 800),
    ],
  )
}

test pay_fails_when_vesting_is_short() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_201),
      vesting_output(vesting_terms(800, pay_to), 799),
    ],
  )
}

test pay_fails_when_vesting_names_a_smaller_total() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      vesting_output(vesting_terms(799, pay_to), 800),
    ],
  )
}

test pay_fails_when_vesting_pays_someone_else() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      vesting_output(
        VestingDatum {
          ..vesting_terms(800, pay_to),
          beneficiary: address.VerificationKey(company),
        },
        800,
      ),
    ],
  )
}

test pay_fails_when_vesting_can_be_recovered_by_someone_else() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      vesting_output(
        VestingDatum {
          ..vesting_terms(800, pay_to),
          locker: address.VerificationKey(treasury),
        },
        800,
      ),
    ],
  )
}

test pay_fails_when_vesting_starts_late() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      vesting_output(vesting_terms(800, pay_to + 1), 800),
    ],
  )
}

test pay_fails_when_vesting_ends_late() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      vesting_output(
        VestingDatum {
          ..vesting_terms(800, pay_to),
          end_time: pay_to + 600_001,
        },
        800,
      ),
    ],
  )
}

test pay_fails_when_vesting_can_be_recovered_early() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      vesting_output(
        VestingDatum {
          ..vesting_terms(800, pay_to),
          recovery_time: pay_to + 600_001,
        },
        800,
      ),
    ],
  )
}

test pay_fails_when_vesting_goes_to_another_script() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      Output { ..ok_vesting(), address: address.from_script(policy) },
    ],
  )
}

test pay_fails_when_vesting_has_a_stake_key() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      Output {
        ..ok_vesting(),
        address: with_stake(address.from_script(vesting_hash)),
      },
    ],
  )
}

test pay_fails_when_junk_is_added_to_vesting() fail {
  let v = ok_vesting()
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      Output { ..v, value: add(v.value, usd_policy, "JUNK", 1) },
    ],
  )
}

test pay_fails_when_vesting_has_a_datum_hash() fail {
  pay_outputs(
    [
      ok_batch_paid(),
      upfront_output(farmer, 1_200),
      Output { ..ok_vesting(), datum: DatumHash(batch_name) },
    ],
  )
}

test pay_fails_without_burning_the_cover() fail {
  let tx = pay_tx()
  run_pay(Transaction { ..tx, mint: assets.zero })
}

test pay_fails_when_another_cover_is_burned() fail {
  let tx = pay_tx()
  run_pay(
    Transaction {
      ..tx,
      mint: from_asset(cover_policy, cover_name(batch_name, 1), -1),
    },
  )
}

test pay_fails_when_something_is_minted_too() fail {
  let tx = pay_tx()
  run_pay(Transaction { ..tx, mint: add(tx.mint, policy, "extra", 1) })
}

test pay_fails_without_the_cover() fail {
  let tx = pay_tx()
  run_pay(Transaction { ..tx, inputs: [batch_input(claimed_batch(), 4_000)] })
}

test pay_fails_for_a_bag_index_without_a_cover() fail {
  run_pay_with(
    claimed_batch(),
    Pay {
      index: 1,
      evidence,
      valid_until: verdict_valid_until,
      votes: votes_0(),
    },
    pay_tx(),
  )
}

test pay_fails_without_the_cover_tokens_registry_node() fail {
  let tx = pay_tx()
  run_pay(Transaction { ..tx, reference_inputs: [settings_input(params())] })
}

test pay_fails_when_a_cover_is_minted_too() fail {
  let tx = pay_tx()
  run_pay(
    Transaction {
      ..tx,
      mint: add(tx.mint, cover_policy, cover_name(batch_name, 1), 1),
    },
  )
}

/// Another cover of the same farmer cannot move while this one pays.
test pay_fails_when_another_cover_moves_in_the_same_transaction() fail {
  let tx = pay_tx()
  let other = cover_input(1)
  run_pay(
    Transaction {
      ..tx,
      inputs: [batch_input(claimed_batch(), 4_000), cover_input(0), other],
      outputs: [
        ok_batch_paid(),
        upfront_output(farmer, 1_200),
        ok_vesting(),
        Output { ..other.output, address: cip113_wallet(company) },
      ],
    },
  )
}

/// The datum must belong to the token the cover UTxO holds.
test pay_fails_when_the_covers_datum_names_another_bag() fail {
  let tx = pay_tx()
  let cover = cover_input(0)
  run_pay(
    Transaction {
      ..tx,
      inputs: [
        batch_input(claimed_batch(), 4_000),
        Input {
          ..cover,
          output: Output {
            ..cover.output,
            datum: InlineDatum(cover_data(CoverDatum { ..cover_0(), index: 1 })),
          },
        },
      ],
    },
  )
}

// ---- the cover token's CIP-113 logic (withdraw handler)

fn cover_0() -> CoverDatum {
  CoverDatum {
    batch: batch_name,
    index: 0,
    farmer,
    activated_at: valid_to,
    claim_until: valid_to + claim_until,
  }
}

fn cover_data(d: CoverDatum) -> Data {
  let data: Data = d
  data
}

fn run_logic(redeemer: CoverLogic, tx: Transaction) -> Bool {
  furrow.withdraw(
    test_settings_policy,
    test_settings_token_name,
    vesting_hash,
    registry_node_cs,
    programmable_logic_base,
    redeemer,
    address.Script(policy),
    tx,
  )
}

// Register: the registry inserts the cover token's node. The registry itself
// checks the linked list; this script pins the node's logic fields.

fn register_covers_tx(node: cip113.RegistryNode) -> Transaction {
  Transaction {
    ..placeholder,
    outputs: [node_output(node)],
    mint: from_asset(registry_node_cs, cover_policy, 1),
  }
}

fn register_with(node: cip113.RegistryNode) -> Bool {
  run_logic(RegisterCovers, register_covers_tx(node))
}

test register_the_cover_token() {
  register_with(cover_node())
}

test register_covers_fails_with_another_transfer_logic() fail {
  register_with(
    cip113.RegistryNode {
      ..cover_node(),
      transfer_logic_script: address.Script(usd_policy),
    },
  )
}

test register_covers_fails_with_another_third_party_logic() fail {
  register_with(
    cip113.RegistryNode {
      ..cover_node(),
      third_party_logic_script: address.Script(usd_policy),
    },
  )
}

test register_covers_fails_when_unfracking_is_allowed() fail {
  register_with(
    cip113.RegistryNode {
      ..cover_node(),
      unfracking_logic_script: address.Script(policy),
    },
  )
}

test register_covers_fails_with_a_global_state() fail {
  register_with(
    cip113.RegistryNode { ..cover_node(), global_state_cs: usd_policy },
  )
}

test register_covers_fails_without_a_node_for_this_script() fail {
  register_with(
    cip113.RegistryNode {
      ..cover_node(),
      minting_logic_script: address.Script(usd_policy),
    },
  )
}

test register_covers_fails_when_a_cover_is_minted_too() fail {
  let tx = register_covers_tx(cover_node())
  run_logic(
    RegisterCovers,
    Transaction {
      ..tx,
      mint: add(tx.mint, cover_policy, cover_name(batch_name, 0), 1),
    },
  )
}

// Follow a batch: Activate and Pay decide.

test cover_logic_follows_a_spent_batch() {
  run_logic(FollowBatch, pay_tx())
}

test cover_logic_fails_without_a_spent_batch() fail {
  let tx = pay_tx()
  run_logic(FollowBatch, Transaction { ..tx, inputs: [cover_input(0)] })
}

test cover_logic_fails_with_the_batch_only_referenced() fail {
  let tx = pay_tx()
  run_logic(
    FollowBatch,
    Transaction {
      ..tx,
      inputs: [cover_input(0)],
      reference_inputs: [
        settings_input(params()),
        node_input(),
        batch_input(claimed_batch(), 4_000),
      ],
    },
  )
}

// ---- expire an unclaimed cover

fn expire_tx(from: Int) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [cover_input(0)],
    reference_inputs: [node_input()],
    mint: from_asset(cover_policy, cover_name(batch_name, 0), -1),
    extra_signatories: [farmer],
    validity_range: between(from, from + 1_000),
  }
}

const cover_ends = 1_560_000

fn run_expire(tx: Transaction) -> Bool {
  run_logic(ExpireCover, tx)
}

test expire_a_cover_after_its_claim_window() {
  run_expire(expire_tx(cover_ends + 1))
}

test expire_fails_exactly_when_the_claim_window_ends() fail {
  run_expire(expire_tx(cover_ends))
}

test expire_fails_without_a_start_time() fail {
  let tx = expire_tx(cover_ends + 1)
  run_expire(
    Transaction { ..tx, validity_range: interval.before(cover_ends + 1_000) },
  )
}

test expire_fails_for_anyone_but_the_farmer() fail {
  let tx = expire_tx(cover_ends + 1)
  run_expire(Transaction { ..tx, extra_signatories: [company] })
}

test expire_fails_without_burning_the_cover() fail {
  let tx = expire_tx(cover_ends + 1)
  run_expire(Transaction { ..tx, mint: assets.zero })
}

/// "ffff" sorts after the cover's name, so the burn is still listed first.
test expire_fails_when_a_cover_is_minted_too() fail {
  let tx = expire_tx(cover_ends + 1)
  run_expire(Transaction { ..tx, mint: add(tx.mint, cover_policy, #"ffff", 1) })
}

test expire_fails_when_the_cover_is_minted_instead_of_burned() fail {
  let tx = expire_tx(cover_ends + 1)
  run_expire(
    Transaction {
      ..tx,
      mint: from_asset(cover_policy, cover_name(batch_name, 0), 1),
    },
  )
}

test expire_fails_without_the_cover_tokens_registry_node() fail {
  let tx = expire_tx(cover_ends + 1)
  run_expire(Transaction { ..tx, reference_inputs: [] })
}

/// Another cover of the same farmer cannot move while one expires.
test expire_fails_when_another_cover_moves_in_the_same_transaction() fail {
  let tx = expire_tx(cover_ends + 1)
  let other = cover_input(1)
  run_expire(
    Transaction {
      ..tx,
      inputs: [cover_input(0), other],
      outputs: [Output { ..other.output, address: cip113_wallet(company) }],
    },
  )
}

/// The datum must belong to the token the cover UTxO holds.
test expire_fails_when_the_covers_datum_names_another_bag() fail {
  let tx = expire_tx(cover_ends + 1)
  let cover = cover_input(0)
  run_expire(
    Transaction {
      ..tx,
      inputs: [
        Input {
          ..cover,
          output: Output {
            ..cover.output,
            datum: InlineDatum(cover_data(CoverDatum { ..cover_0(), index: 1 })),
          },
        },
      ],
    },
  )
}

// ---- RegisterCovers is only the one real registration (security review 3)

/// Anyone could re-create the cover node unchanged (the registry's in-place
/// update) with RegisterCovers as the approving withdrawal, and so make every
/// cover transaction fail.
test register_covers_fails_when_the_node_is_only_recreated() fail {
  let node_spent = Input {
    output_reference: mock_output_reference(10),
    output: node_output(cover_node()),
  }
  run_logic(
    RegisterCovers,
    Transaction {
      ..placeholder,
      inputs: [node_spent],
      outputs: [node_output(cover_node())],
    },
  )
}

/// The same, while moving a farmer's cover to another wallet with a datum
/// naming someone else (the core's third-party path needs only Furrow's
/// withdrawal).
test register_covers_fails_when_a_cover_moves() fail {
  let node_spent = Input {
    output_reference: mock_output_reference(10),
    output: node_output(cover_node()),
  }
  let emptied = Output {
    ..cover_output(0, farmer, valid_to),
    value: from_lovelace(1_500_000),
  }
  let stolen = Output {
    ..cover_output(0, farmer, valid_to),
    address: cip113_wallet(company),
    datum: InlineDatum(cover_data(CoverDatum { ..cover_0(), farmer: company })),
  }
  run_logic(
    RegisterCovers,
    Transaction {
      ..placeholder,
      inputs: [cover_input(0), node_spent],
      reference_inputs: [node_input()],
      outputs: [emptied, stolen, node_output(cover_node())],
      extra_signatories: [company],
    },
  )
}

/// Even inside a real registration, no cover may be spent.
test register_covers_fails_when_it_spends_a_cover() fail {
  let tx = register_covers_tx(cover_node())
  run_logic(RegisterCovers, Transaction { ..tx, inputs: [cover_input(0)] })
}

/// A new batch holds ada, its batch token and the stablecoin, nothing else,
/// so later transactions are not slowed by junk tokens.
test register_fails_with_junk_tokens_in_the_batch() fail {
  let out = ok_batch_out()
  run_register(
    with_batch_out(
      register_ok(),
      Output { ..out, value: add(out.value, usd_policy, "JUNK", 1) },
    ),
  )
}

/// The payout rule on its own: a zero payout with some stablecoin deposited
/// anyway (so the batch output still holds the stablecoin).
test register_fails_with_zero_payout_even_with_a_deposit() fail {
  run_register(
    register_tx(
      BatchDatum { ..batch(), payout_per_bag: 0, upfront_per_bag: 0 },
      100,
      10,
      params(),
    ),
  )
}
