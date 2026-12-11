use aiken/collection/list
use aiken/crypto.{
  ScriptHash, Signature, VerificationKey, verify_ed25519_signature,
}
use aiken/interval
use cardano/address.{Script}
use cardano/assets.{
  AssetName, PolicyId, add, from_lovelace, lovelace_of, quantity_of,
}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/settings/utils.{get_settings_datum}
use furrow/state.{FurrowSettings, Params}
use furrow/testkit.{between, params, settings_input} as furrow_testkit
use helpers.{
  mock_output_reference, test_settings_policy, test_settings_token_name,
}
use weather/testkit.{
  company, dry, dry_other_script_signature, dry_signature, exact_signature,
  farmer, other_hash, payout, policy, sixty_days, stranger, threshold, usd,
  usd_policy, weather_hash, wet, wet_signature, window_end,
}
use weather/types.{
  Payout, Refund, RefundAfterTimeout, WeatherPolicy, WeatherRedeemer,
  reading_message,
}

/// Without a reading, the company can take a policy back this long (60 days)
/// after its window ends.
const refund_timeout_ms = 5_184_000_000

// Weather cover. Each policy is its own fully funded UTxO at this script. The
// rainfall oracle is the Furrow verifier key in Settings (a reference input).
// Pause does not apply: a pause must not stop a farmer's payout.
validator weather(settings_policy: PolicyId, settings_name: AssetName) {
  spend(
    datum: Option<WeatherPolicy>,
    redeemer: WeatherRedeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(policy) = datum
    expect Some(input) = transaction.find_input(tx.inputs, own_ref)
    expect Script(own_hash) = input.output.address.payment_credential
    when redeemer is {
      Payout { rainfall, signature } -> {
        // Each payout output names the policy it pays, so one output cannot
        // pay two policies spent in the same transaction.
        let tag: Data = own_ref
        and {
          rainfall < policy.threshold,
          interval.is_entirely_after(tx.validity_range, policy.window_end),
          signed(
            oracle(tx, settings_policy, settings_name),
            own_hash,
            policy,
            rainfall,
            signature,
          ),
          list.any(
            tx.outputs,
            fn(output) {
              and {
                output.address.payment_credential == address.VerificationKey(
                  policy.farmer,
                ),
                output.datum == InlineDatum(tag),
                quantity_of(
                  output.value,
                  policy.payout_policy,
                  policy.payout_name,
                ) >= policy.payout_amount,
                // The policy's ada goes to the farmer too, not to whoever submits.
                lovelace_of(output.value) >= lovelace_of(input.output.value),
              }
            },
          ),
        }
      }
      Refund { rainfall, signature } -> and {
          list.has(tx.extra_signatories, policy.company),
          rainfall >= policy.threshold,
          signed(
            oracle(tx, settings_policy, settings_name),
            own_hash,
            policy,
            rainfall,
            signature,
          ),
        }
      RefundAfterTimeout -> and {
          list.has(tx.extra_signatories, policy.company),
          interval.is_entirely_after(
            tx.validity_range,
            policy.window_end + refund_timeout_ms,
          ),
        }
    }
  }

  else(_) {
    fail
  }
}

/// The oracle's key: the verifier in the Furrow Settings datum.
fn oracle(
  tx: Transaction,
  settings_policy: PolicyId,
  settings_name: AssetName,
) -> VerificationKey {
  let datum = get_settings_datum(tx, settings_policy, settings_name)
  expect settings: FurrowSettings = datum.current
  settings.params.verifier
}

fn signed(
  key: VerificationKey,
  script_hash: ScriptHash,
  policy: WeatherPolicy,
  rainfall: Int,
  signature: Signature,
) -> Bool {
  verify_ed25519_signature(
    key,
    reading_message(
      script_hash,
      policy.area,
      policy.window_start,
      policy.window_end,
      rainfall,
    ),
    signature,
  )
}

// --------------------------------- TESTS --------------------------------------
// Fixtures live in lib/weather/testkit.ak. Each "fails" test changes one thing
// in a passing transaction.

fn own_ref() -> OutputReference {
  mock_output_reference(1)
}

fn policy_input_at(
  p: WeatherPolicy,
  ref: OutputReference,
  hash: ScriptHash,
) -> Input {
  let datum: Data = p
  Input {
    output_reference: ref,
    output: Output {
      address: address.from_script(hash),
      value: from_lovelace(2_000_000) |> add(usd_policy, usd, payout),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn policy_input(p: WeatherPolicy, ref: OutputReference) -> Input {
  policy_input_at(p, ref, weather_hash)
}

/// What a keeper sends the farmer for the policy at `ref`.
fn paid(to: ByteArray, ref: OutputReference, amount: Int, ada: Int) -> Output {
  let tag: Data = ref
  Output {
    address: address.from_verification_key(to),
    value: from_lovelace(ada) |> add(usd_policy, usd, amount),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

fn farmer_output() -> Output {
  paid(farmer, own_ref(), payout, 2_000_000)
}

fn after_window() -> interval.Interval {
  between(window_end + 1, window_end + 60_000)
}

fn tx_with(
  inputs: List<Input>,
  outputs: List<Output>,
  range: interval.Interval,
  signers: List<ByteArray>,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs,
    reference_inputs: [settings_input(params())],
    outputs,
    validity_range: range,
    extra_signatories: signers,
  }
}

fn payout_tx(outputs: List<Output>) -> Transaction {
  tx_with([policy_input(policy(), own_ref())], outputs, after_window(), [])
}

fn run(p: WeatherPolicy, redeemer: WeatherRedeemer, tx: Transaction) -> Bool {
  weather.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(p),
    redeemer,
    own_ref(),
    tx,
  )
}

fn dry_payout() -> WeatherRedeemer {
  Payout { rainfall: dry, signature: dry_signature }
}

fn wet_refund() -> WeatherRedeemer {
  Refund { rainfall: wet, signature: wet_signature }
}

fn refund_tx() -> Transaction {
  tx_with([policy_input(policy(), own_ref())], [], after_window(), [company])
}

fn timeout_tx(from: Int) -> Transaction {
  tx_with(
    [policy_input(policy(), own_ref())],
    [],
    between(from, from + 60_000),
    [company],
  )
}

// ---- payout

test payout_on_a_dry_window() {
  run(policy(), dry_payout(), payout_tx([farmer_output()]))
}

test payout_submitted_by_anyone_with_more_than_owed() {
  run(
    policy(),
    dry_payout(),
    payout_tx([paid(farmer, own_ref(), payout + 1, 3_000_000)]),
  )
}

test payout_to_a_staked_farmer_address() {
  let out = farmer_output()
  let staked = Output {
    ..out,
    address: address.from_verification_key(farmer)
      |> address.with_delegation_key(stranger),
  }
  run(policy(), dry_payout(), payout_tx([staked]))
}

test payout_while_paused() {
  let tx = payout_tx([farmer_output()])
  run(
    policy(),
    dry_payout(),
    Transaction {
      ..tx,
      reference_inputs: [settings_input(Params { ..params(), paused: True })],
    },
  )
}

test payout_two_policies_for_one_farmer_with_two_tagged_outputs() {
  let second = mock_output_reference(2)
  let tx = tx_with(
    [policy_input(policy(), own_ref()), policy_input(policy(), second)],
    [farmer_output(), paid(farmer, second, payout, 2_000_000)],
    after_window(),
    [],
  )
  and {
    run(policy(), dry_payout(), tx),
    weather.spend(
      test_settings_policy,
      test_settings_token_name,
      Some(policy()),
      dry_payout(),
      second,
      tx,
    ),
  }
}

test payout_fails_with_a_bad_signature() fail {
  run(
    policy(),
    Payout { rainfall: dry, signature: wet_signature },
    payout_tx([farmer_output()]),
  )
}

test payout_fails_when_rainfall_is_changed() fail {
  run(
    policy(),
    Payout { rainfall: dry - 1, signature: dry_signature },
    payout_tx([farmer_output()]),
  )
}

test payout_fails_for_another_area() fail {
  run(
    WeatherPolicy { ..policy(), area: "s8p62" },
    dry_payout(),
    payout_tx([farmer_output()]),
  )
}

test payout_fails_for_another_window_start() fail {
  run(
    WeatherPolicy { ..policy(), window_start: 1_000_001 },
    dry_payout(),
    payout_tx([farmer_output()]),
  )
}

test payout_fails_for_another_window_end() fail {
  run(
    WeatherPolicy { ..policy(), window_end: window_end - 1 },
    dry_payout(),
    payout_tx([farmer_output()]),
  )
}

test payout_fails_at_the_threshold() fail {
  run(
    policy(),
    Payout { rainfall: threshold, signature: exact_signature },
    payout_tx([farmer_output()]),
  )
}

test payout_fails_above_the_threshold() fail {
  run(
    policy(),
    Payout { rainfall: wet, signature: wet_signature },
    payout_tx([farmer_output()]),
  )
}

test payout_fails_when_the_range_starts_at_window_end() fail {
  let tx = payout_tx([farmer_output()])
  run(
    policy(),
    dry_payout(),
    Transaction {
      ..tx,
      validity_range: between(window_end, window_end + 60_000),
    },
  )
}

test payout_fails_during_the_window() fail {
  let tx = payout_tx([farmer_output()])
  run(
    policy(),
    dry_payout(),
    Transaction { ..tx, validity_range: between(1_500_000, 2_500_000) },
  )
}

test payout_fails_without_a_start_time() fail {
  let tx = payout_tx([farmer_output()])
  run(
    policy(),
    dry_payout(),
    Transaction { ..tx, validity_range: interval.before(window_end + 60_000) },
  )
}

test payout_fails_without_a_farmer_output() fail {
  run(policy(), dry_payout(), payout_tx([]))
}

test payout_fails_when_the_farmer_gets_less() fail {
  run(
    policy(),
    dry_payout(),
    payout_tx([paid(farmer, own_ref(), payout - 1, 2_000_000)]),
  )
}

test payout_fails_when_the_policy_ada_is_kept_back() fail {
  run(
    policy(),
    dry_payout(),
    payout_tx([paid(farmer, own_ref(), payout, 1_999_999)]),
  )
}

test payout_fails_when_paid_in_another_token() fail {
  let out = farmer_output()
  run(
    policy(),
    dry_payout(),
    payout_tx(
      [
        Output {
          ..out,
          value: from_lovelace(2_000_000) |> add(usd_policy, "USDC", payout),
        },
      ],
    ),
  )
}

test payout_in_ada() {
  let p = WeatherPolicy { ..policy(), payout_policy: "", payout_name: "" }
  let tx = tx_with(
    [policy_input(p, own_ref())],
    [paid(farmer, own_ref(), 0, 2_000_000 + payout)],
    after_window(),
    [],
  )
  run(p, dry_payout(), tx)
}

test payout_fails_when_paid_in_the_wrong_token_name() fail {
  run(
    WeatherPolicy { ..policy(), payout_name: "USDC" },
    dry_payout(),
    payout_tx([farmer_output()]),
  )
}

test payout_fails_when_paid_under_the_wrong_policy() fail {
  run(
    WeatherPolicy { ..policy(), payout_policy: farmer },
    dry_payout(),
    payout_tx([farmer_output()]),
  )
}

test payout_fails_when_paid_to_another_key() fail {
  run(
    policy(),
    dry_payout(),
    payout_tx([paid(stranger, own_ref(), payout, 2_000_000)]),
  )
}

test payout_fails_when_paid_to_a_script_staked_to_the_farmer() fail {
  let out = farmer_output()
  run(
    policy(),
    dry_payout(),
    payout_tx(
      [
        Output {
          ..out,
          address: address.from_script(farmer)
            |> address.with_delegation_key(farmer),
        },
      ],
    ),
  )
}

test payout_fails_without_the_output_reference_tag() fail {
  let out = farmer_output()
  run(policy(), dry_payout(), payout_tx([Output { ..out, datum: NoDatum }]))
}

test payout_fails_when_tagged_for_another_policy() fail {
  run(
    policy(),
    dry_payout(),
    payout_tx([paid(farmer, mock_output_reference(2), payout, 2_000_000)]),
  )
}

test payout_fails_with_one_output_for_two_policies() fail {
  // Double satisfaction: two policies for the same farmer, one payment. The
  // second policy's spend finds no output naming it.
  let second = mock_output_reference(2)
  let tx = tx_with(
    [policy_input(policy(), own_ref()), policy_input(policy(), second)],
    [farmer_output()],
    after_window(),
    [],
  )
  weather.spend(
    test_settings_policy,
    test_settings_token_name,
    Some(policy()),
    dry_payout(),
    second,
    tx,
  )
}

test payout_fails_with_a_reading_for_another_script() fail {
  run(
    policy(),
    Payout { rainfall: dry, signature: dry_other_script_signature },
    payout_tx([farmer_output()]),
  )
}

test payout_fails_for_the_same_policy_at_another_script() fail {
  // The dry reading names weather_hash, so a copy of the policy at another
  // script cannot use it.
  let tx = tx_with(
    [policy_input_at(policy(), own_ref(), other_hash)],
    [farmer_output()],
    after_window(),
    [],
  )
  run(policy(), dry_payout(), tx)
}

test payout_fails_with_a_reading_signed_by_another_key() fail {
  let tx = payout_tx([farmer_output()])
  run(
    policy(),
    dry_payout(),
    Transaction {
      ..tx,
      reference_inputs: [
        settings_input(
          Params {
            ..params(),
            verifier: #"8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c",
          },
        ),
      ],
    },
  )
}

test payout_fails_without_settings() fail {
  let tx = payout_tx([farmer_output()])
  run(policy(), dry_payout(), Transaction { ..tx, reference_inputs: [] })
}

test payout_fails_without_a_datum() fail {
  weather.spend(
    test_settings_policy,
    test_settings_token_name,
    None,
    dry_payout(),
    own_ref(),
    payout_tx([farmer_output()]),
  )
}

// ---- refund with a reading

test refund_on_a_wet_window() {
  run(policy(), wet_refund(), refund_tx())
}

test refund_at_exactly_the_threshold() {
  run(
    policy(),
    Refund { rainfall: threshold, signature: exact_signature },
    refund_tx(),
  )
}

test refund_fails_without_the_company_signature() fail {
  let tx = refund_tx()
  run(policy(), wet_refund(), Transaction { ..tx, extra_signatories: [] })
}

test refund_fails_when_signed_by_the_farmer() fail {
  let tx = refund_tx()
  run(policy(), wet_refund(), Transaction { ..tx, extra_signatories: [farmer] })
}

test refund_fails_on_a_dry_window() fail {
  run(policy(), Refund { rainfall: dry, signature: dry_signature }, refund_tx())
}

test refund_fails_with_a_bad_signature() fail {
  run(
    policy(),
    Refund { rainfall: wet, signature: exact_signature },
    refund_tx(),
  )
}

test refund_fails_for_another_area() fail {
  run(WeatherPolicy { ..policy(), area: "s8p62" }, wet_refund(), refund_tx())
}

test refund_fails_without_settings() fail {
  let tx = refund_tx()
  run(policy(), wet_refund(), Transaction { ..tx, reference_inputs: [] })
}

// ---- refund after the timeout

test refund_after_timeout() {
  run(policy(), RefundAfterTimeout, timeout_tx(window_end + sixty_days + 1))
}

test refund_after_timeout_without_settings() {
  let tx = timeout_tx(window_end + sixty_days + 1)
  run(policy(), RefundAfterTimeout, Transaction { ..tx, reference_inputs: [] })
}

test refund_fails_before_timeout_without_a_reading() fail {
  run(policy(), RefundAfterTimeout, timeout_tx(window_end + sixty_days))
}

test refund_fails_right_after_the_window_without_a_reading() fail {
  run(policy(), RefundAfterTimeout, timeout_tx(window_end + 1))
}

test refund_after_timeout_fails_without_the_company_signature() fail {
  let tx = timeout_tx(window_end + sixty_days + 1)
  run(policy(), RefundAfterTimeout, Transaction { ..tx, extra_signatories: [] })
}

test refund_after_timeout_fails_without_a_start_time() fail {
  let tx = timeout_tx(window_end + sixty_days + 1)
  run(
    policy(),
    RefundAfterTimeout,
    Transaction {
      ..tx,
      validity_range: interval.before(window_end + sixty_days + 60_000),
    },
  )
}
