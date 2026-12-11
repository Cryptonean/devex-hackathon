//// Weather cover: one fully funded policy UTxO per covered farmer and area.
//// The rainfall oracle is the Furrow verifier committee held in Settings.

use aiken/builtin
use aiken/crypto.{ScriptHash, Signature, VerificationKeyHash, blake2b_256}
use cardano/assets.{AssetName, PolicyId}

/// Inline datum of a policy UTxO at the weather script.
pub type WeatherPolicy {
  /// Geohash of the covered area, precision 5, ASCII.
  area: ByteArray,
  /// The covered rainfall window (POSIX ms).
  window_start: Int,
  window_end: Int,
  /// Rainfall over the window below this (tenths of mm) pays the farmer.
  threshold: Int,
  payout_policy: PolicyId,
  payout_name: AssetName,
  payout_amount: Int,
  farmer: VerificationKeyHash,
  company: VerificationKeyHash,
}

/// One committee member's rainfall over a policy's window (tenths of mm),
/// signed with that member's key over `reading_message`.
pub type Reading {
  member: Int,
  rainfall: Int,
  signature: Signature,
}

pub type WeatherRedeemer {
  /// At least `quorum` readings, all below the threshold: pay the farmer.
  /// Anyone may submit.
  Payout { readings: List<Reading> }
  /// At least `quorum` readings, all at or above the threshold: the company
  /// takes it back.
  Refund { readings: List<Reading> }
  /// No reading needed long after the window: the company takes it back.
  RefundAfterTimeout
}

/// Tag that makes the oracle's signatures mean "weather reading, version 1".
pub const domain = "seedproof-weather-v1"

/// What the oracle signs for a reading of `rainfall` (tenths of mm) over an
/// area and window: domain ‖ script hash ‖ blake2b_256(area) ‖ window_start ‖
/// window_end ‖ rainfall, each number 8 bytes big-endian.
pub fn reading_message(
  script_hash: ScriptHash,
  area: ByteArray,
  window_start: Int,
  window_end: Int,
  rainfall: Int,
) -> ByteArray {
  builtin.append_bytearray(
    domain,
    builtin.append_bytearray(
      script_hash,
      builtin.append_bytearray(
        blake2b_256(area),
        builtin.append_bytearray(
          builtin.integer_to_bytearray(True, 8, window_start),
          builtin.append_bytearray(
            builtin.integer_to_bytearray(True, 8, window_end),
            builtin.integer_to_bytearray(True, 8, rainfall),
          ),
        ),
      ),
    ),
  )
}
