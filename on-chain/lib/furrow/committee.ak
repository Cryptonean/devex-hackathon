//// The verifier committee: Ed25519 keys in Settings, any `quorum` of which
//// must sign. Claim payouts and weather readings both need it.

use aiken/builtin
use aiken/collection/list
use aiken/crypto.{
  ScriptHash, Signature, VerificationKey, verify_ed25519_signature,
}
use cardano/assets.{AssetName}

/// One member's signature. `member` indexes the Settings `verifiers`.
pub type Vote {
  member: Int,
  signature: Signature,
}

/// Tag that makes a committee signature mean "pay this claim, version 1".
pub const claim_domain = "seedproof/claim/v1"

/// What each member signs to approve a claim: claim_domain ‖ script hash ‖
/// cover name ‖ evidence ‖ valid_until (8 bytes, big-endian). The script hash
/// stops a vote being used at another deployment.
pub fn claim_message(
  script_hash: ScriptHash,
  cover: AssetName,
  evidence: ByteArray,
  valid_until: Int,
) -> ByteArray {
  builtin.append_bytearray(
    claim_domain,
    builtin.append_bytearray(
      script_hash,
      builtin.append_bytearray(
        cover,
        builtin.append_bytearray(
          evidence,
          builtin.integer_to_bytearray(True, 8, valid_until),
        ),
      ),
    ),
  )
}

/// True when at least `quorum` members each signed `message`.
pub fn approved(
  keys: List<VerificationKey>,
  quorum: Int,
  message: ByteArray,
  votes: List<Vote>,
) -> Bool {
  signed_by_quorum(
    keys,
    quorum,
    votes,
    fn(vote) { vote.member },
    fn(key, vote: Vote) {
      verify_ed25519_signature(key, message, vote.signature)
    },
  )
}

/// The committee rule for any signed items: at least `quorum` of them, and
/// `quorum` at least 1; members strictly ascending, so no key counts twice;
/// each member an index into `keys`, and `valid` with that member's key.
pub fn signed_by_quorum(
  keys: List<VerificationKey>,
  quorum: Int,
  items: List<a>,
  member: fn(a) -> Int,
  valid: fn(VerificationKey, a) -> Bool,
) -> Bool {
  quorum >= 1 && list.length(items) >= quorum && each_signed(
    keys,
    -1,
    items,
    member,
    valid,
  )
}

fn each_signed(
  keys: List<VerificationKey>,
  previous: Int,
  items: List<a>,
  member: fn(a) -> Int,
  valid: fn(VerificationKey, a) -> Bool,
) -> Bool {
  when items is {
    [] -> True
    [item, ..rest] -> {
      let m = member(item)
      // `list.at` gives None past the end and for a negative index.
      when list.at(keys, m) is {
        Some(key) -> and {
            m > previous,
            valid(key, item),
            each_signed(keys, m, rest, member, valid),
          }
        None -> False
      }
    }
  }
}
