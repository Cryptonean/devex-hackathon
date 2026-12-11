//// Test fixtures for the weather validator. Nothing here is used on-chain.
////
//// Readings are signed by the Furrow test verifier (Node Ed25519, seed
//// 0x05..; its key is `furrow/testkit.verifier`) over
//// `reading_message(weather_hash, area, 1_000_000, 2_000_000, rainfall)`.

use weather/types.{WeatherPolicy}

/// The weather script's hash in tests.
pub const weather_hash =
  #"88888888888888888888888888888888888888888888888888888888"

/// Another weather deployment.
pub const other_hash =
  #"99999999999999999999999999999999999999999999999999999999"

/// Geohash of the demo area (precision 5).
pub const area = "s8p61"

pub const window_start = 1_000_000

pub const window_end = 2_000_000

/// 60 days in ms, written out so tests do not share the validator's constant.
pub const sixty_days = 5_184_000_000

/// 30.0 mm.
pub const threshold = 300

pub const usd_policy =
  #"33333333333333333333333333333333333333333333333333333333"

pub const usd = "USDT"

pub const payout = 10_000_000

pub const farmer = #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

pub const company = #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

pub const stranger = #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

/// 12.0 mm: a dry window.
pub const dry = 120

pub const dry_signature =
  #"01e36b728399b3195ed657baaa6b08375c9b3455102743d9713c566424faae281b09c64ea404a46a785ed41f02a1a9aefac3f5328f179b8da9fb9e7d9287160f"

/// 45.0 mm: enough rain.
pub const wet = 450

pub const wet_signature =
  #"dc490aaaba574b328900d5ee51e45a6582c70153eaa98fb1ebc8e793a496dec7aecb192d5041e04e88bacdf10573cbe35d1c72588825543ee608307354b95605"

/// Exactly the threshold.
pub const exact_signature =
  #"96f011a0e757d90e67c874b86aa537d8424e7f2b8796d4b4054094dd038c08ea1a575c392df053ebb01bf768a4c69c7ac39bd1d297a4d5bfe0376e256ef22504"

/// The dry reading signed for `other_hash`.
pub const dry_other_script_signature =
  #"2633ce064763aa18d80353018cc6f5e6118d40acbd00a983199636b4e04f409a57a2d084a8cc9489cdcf95e9cf32296e267e949963acef5e95289861ed39bc03"

pub fn policy() -> WeatherPolicy {
  WeatherPolicy {
    area,
    window_start,
    window_end,
    threshold,
    payout_policy: usd_policy,
    payout_name: usd,
    payout_amount: payout,
    farmer,
    company,
  }
}
