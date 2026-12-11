//// Test fixtures for the weather validator. Nothing here is used on-chain.
////
//// Readings are signed by the Furrow test committee (Node Ed25519; member 0
//// is seed 0x05.., member 1 is 0x06.., member 2 is 0x07..; their keys are
//// in `furrow/testkit`) over
//// `reading_message(weather_hash, area, 1_000_000, 2_000_000, rainfall)`.
//// Each member signs its own rainfall figure.

use weather/types.{Reading, WeatherPolicy}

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

/// Member 0: 12.0 mm, a dry window.
pub const dry = 120

pub const dry_signature =
  #"01e36b728399b3195ed657baaa6b08375c9b3455102743d9713c566424faae281b09c64ea404a46a785ed41f02a1a9aefac3f5328f179b8da9fb9e7d9287160f"

/// Member 1: 9.5 mm.
pub const dry_1 = 95

pub const dry_signature_1 =
  #"94097bd00f301f5ee973e66127fbaf059d95e6dbe48820e4bba2745924394b83d5984694e570c33d96053e086d176c1879ab79b40b0da266735367e86050120e"

/// Member 2: 14.0 mm.
pub const dry_2 = 140

pub const dry_signature_2 =
  #"2a32b14e28f7aba0d021d7de3f66274426ec490da2a992cc2bcebb429421e098cca6cd02eef988c33bd5e5376944404068bebc5c117be3a2a8052a2346943c07"

/// Member 0: 45.0 mm, enough rain.
pub const wet = 450

pub const wet_signature =
  #"dc490aaaba574b328900d5ee51e45a6582c70153eaa98fb1ebc8e793a496dec7aecb192d5041e04e88bacdf10573cbe35d1c72588825543ee608307354b95605"

/// Member 1: 48.0 mm.
pub const wet_1 = 480

pub const wet_signature_1 =
  #"061a3d51b015232c9ee666a792a3546c58cc939b9390021cb943aea231c16a9aff21e8b57491556fbc03b1fbc960be3e2c2a40222d9891100c55e7f0e8689f03"

/// Members 0 and 1: exactly the threshold.
pub const exact_signature =
  #"96f011a0e757d90e67c874b86aa537d8424e7f2b8796d4b4054094dd038c08ea1a575c392df053ebb01bf768a4c69c7ac39bd1d297a4d5bfe0376e256ef22504"

pub const exact_signature_1 =
  #"78c4adf435437f5dd264fa67274028a90ffbfe4f7ac76b0be3136f62fc5327e436f88fdf437920b6fac24717f2b209a8842f57a85a8620917bbd9a5b68e1b205"

/// The dry readings of members 0 and 1, signed for `other_hash`.
pub const dry_other_script_signature =
  #"2633ce064763aa18d80353018cc6f5e6118d40acbd00a983199636b4e04f409a57a2d084a8cc9489cdcf95e9cf32296e267e949963acef5e95289861ed39bc03"

pub const dry_other_script_signature_1 =
  #"547ca29b4b96b581ed38cff18f8b4e5fdefe0a0cda38946db56d5c9f5c2ec0a77846281b847e124fde1b9973705c78ec8dae3fa0e47912dd7f6b676ce610c30d"

pub fn dry_by_0() -> Reading {
  Reading { member: 0, rainfall: dry, signature: dry_signature }
}

pub fn dry_by_1() -> Reading {
  Reading { member: 1, rainfall: dry_1, signature: dry_signature_1 }
}

pub fn dry_by_2() -> Reading {
  Reading { member: 2, rainfall: dry_2, signature: dry_signature_2 }
}

pub fn wet_by_0() -> Reading {
  Reading { member: 0, rainfall: wet, signature: wet_signature }
}

pub fn wet_by_1() -> Reading {
  Reading { member: 1, rainfall: wet_1, signature: wet_signature_1 }
}

/// Members 0 and 1 both read a dry window.
pub fn dry_readings() -> List<Reading> {
  [dry_by_0(), dry_by_1()]
}

/// Members 0 and 1 both read a wet window.
pub fn wet_readings() -> List<Reading> {
  [wet_by_0(), wet_by_1()]
}

/// Members 0 and 1 both read exactly the threshold.
pub fn exact_readings() -> List<Reading> {
  [
    Reading { member: 0, rainfall: threshold, signature: exact_signature },
    Reading { member: 1, rainfall: threshold, signature: exact_signature_1 },
  ]
}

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
