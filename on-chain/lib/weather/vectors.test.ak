//// Encodings produced by the off-chain code (off-chain/src/weather/data.ts and
//// message.ts), checked here against the contract's own types and message.
//// If one side changes, these tests fail. Change both sides together.

use aiken/cbor
use helpers.{mock_output_reference}
use weather/testkit.{
  area, dry, dry_readings, policy, weather_hash, wet_readings, window_end,
  window_start,
}
use weather/types.{
  Payout, Refund, RefundAfterTimeout, WeatherRedeemer, reading_message,
}

fn decodes_to(bytes: ByteArray, expected: Data) -> Bool {
  expect Some(decoded) = cbor.deserialise(bytes)
  decoded == expected
}

test policy_encoding() {
  let expected: Data = policy()
  decodes_to(
    #"d8799f4573387036311a000f42401a001e848019012c581c3333333333333333333333333333333333333333333333333333333344555344541a00989680581cbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb581cccccccccccccccccccccccccccccccccccccccccccccccccccccccccff",
    expected,
  )
}

test output_reference_encoding() {
  let expected: Data = mock_output_reference(1)
  decodes_to(
    #"d8799f5820000000000000000000000000000000000000000000000000000000000000000001ff",
    expected,
  )
}

test redeemer_encodings() {
  let payout: WeatherRedeemer = Payout { readings: dry_readings() }
  let refund: WeatherRedeemer = Refund { readings: wet_readings() }
  let timeout: WeatherRedeemer = RefundAfterTimeout
  and {
    decodes_to(
      #"d8799f9fd8799f001878584001e36b728399b3195ed657baaa6b08375c9b3455102743d9713c566424faae281b09c64ea404a46a785ed41f02a1a9aefac3f5328f179b8da9fb9e7d9287160fffd8799f01185f584094097bd00f301f5ee973e66127fbaf059d95e6dbe48820e4bba2745924394b83d5984694e570c33d96053e086d176c1879ab79b40b0da266735367e86050120effffff",
      payout,
    ),
    decodes_to(
      #"d87a9f9fd8799f001901c25840dc490aaaba574b328900d5ee51e45a6582c70153eaa98fb1ebc8e793a496dec7aecb192d5041e04e88bacdf10573cbe35d1c72588825543ee608307354b95605ffd8799f011901e05840061a3d51b015232c9ee666a792a3546c58cc939b9390021cb943aea231c16a9aff21e8b57491556fbc03b1fbc960be3e2c2a40222d9891100c55e7f0e8689f03ffffff",
      refund,
    ),
    decodes_to(#"d87b80", timeout),
  }
}

test reading_message_matches_off_chain() {
  reading_message(weather_hash, area, window_start, window_end, dry) == #"7365656470726f6f662d776561746865722d7631888888888888888888888888888888888888888888888888888888887a0120f9afef8fc2ca17567a6e7a87f42bc04115741da41d6f3d6f27042683ae00000000000f424000000000001e84800000000000000078"
}
