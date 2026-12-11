//// Bag codes. Each bag holds a code that is the seed of a one-time Ed25519
//// key. The batch commits to the public keys in a Merkle tree; the code itself
//// never appears on-chain.

use aiken/builtin
use aiken/crypto.{blake2b_256}
use cardano/assets.{AssetName}

/// Name of the cover token of bag `index` in `batch`.
pub fn cover_name(batch: AssetName, index: Int) -> AssetName {
  blake2b_256(
    builtin.append_bytearray(
      batch,
      builtin.integer_to_bytearray(True, 4, index),
    ),
  )
}

/// True when `key` is the leaf at `index` of the tree with root `root`.
/// Leaves are hashed with a 0x00 prefix and inner nodes with 0x01, so one can
/// never be presented as the other.
pub fn in_tree(
  root: ByteArray,
  key: ByteArray,
  index: Int,
  proof: List<ByteArray>,
) -> Bool {
  let (top, rest) = climb(
    blake2b_256(builtin.append_bytearray(#"00", key)),
    index,
    proof,
  )
  // The proof must account for the whole index. Otherwise several indexes
  // would reach the same leaf, and one bag could activate more than once.
  // A negative index never reaches 0: integer division rounds down.
  rest == 0 && top == root
}

/// Hash up the tree; also return the part of the index the proof did not use.
fn climb(
  node: ByteArray,
  index: Int,
  proof: List<ByteArray>,
) -> (ByteArray, Int) {
  when proof is {
    [] -> (node, index)
    [sibling, ..rest] -> {
      let pair = if index % 2 == 0 {
        builtin.append_bytearray(node, sibling)
      } else {
        builtin.append_bytearray(sibling, node)
      }
      climb(blake2b_256(builtin.append_bytearray(#"01", pair)), index / 2, rest)
    }
  }
}
