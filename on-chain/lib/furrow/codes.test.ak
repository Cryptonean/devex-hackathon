//// Exhaustive checks of the bag-code tree and cover token names.

use aiken/builtin
use aiken/collection/list
use furrow/codes.{cover_name, in_tree}
use furrow/testkit.{batch_name, dummy_key, leaf, proof_of, root_of, seed_name}

fn keys(n: Int) -> List<ByteArray> {
  list.map(list.range(0, n - 1), dummy_key)
}

/// Every key verifies at its own index and at no other index below twice the
/// tree size, for trees of 1, 2, 4, 8 and 16 leaves.
test each_code_verifies_only_at_its_own_index() {
  list.all(
    [1, 2, 4, 8, 16],
    fn(size) {
      let leaves = list.map(keys(size), leaf)
      let root = root_of(leaves)
      list.all(
        list.range(0, size - 1),
        fn(i) {
          let proof = proof_of(leaves, i)
          list.all(
            list.range(0, 2 * size - 1),
            fn(j) { in_tree(root, dummy_key(i), j, proof) == ( i == j ) },
          )
        },
      )
    },
  )
}

test a_proof_one_level_short_or_long_never_verifies() {
  let leaves = list.map(keys(8), leaf)
  let root = root_of(leaves)
  list.all(
    list.range(0, 7),
    fn(i) {
      let proof = proof_of(leaves, i)
      expect Some(short) = list.init(proof)
      and {
        !in_tree(root, dummy_key(i), i, short),
        !in_tree(root, dummy_key(i), i, list.push(proof, root)),
        !in_tree(root, dummy_key(i), i, list.concat(proof, [root])),
      }
    },
  )
}

test a_key_outside_the_tree_never_verifies() {
  let leaves = list.map(keys(8), leaf)
  let root = root_of(leaves)
  list.all(
    list.range(0, 7),
    fn(i) { !in_tree(root, dummy_key(100 + i), i, proof_of(leaves, i)) },
  )
}

/// An inner node cannot pass for a leaf: a leaf is hashed with 0x00 and a
/// node with 0x01.
test an_inner_node_is_not_a_leaf() {
  let leaves = list.map(keys(4), leaf)
  let root = root_of(leaves)
  expect [left_pair, right_pair] = {
    expect [a, b, c, d] = leaves
    [builtin.append_bytearray(a, b), builtin.append_bytearray(c, d)]
  }
  and {
    !in_tree(
      root,
      left_pair,
      0,
      [
        testkit.node(
          builtin.slice_bytearray(0, 32, right_pair),
          builtin.slice_bytearray(32, 32, right_pair),
        ),
      ],
    ),
    !in_tree(
      root,
      right_pair,
      1,
      [
        testkit.node(
          builtin.slice_bytearray(0, 32, left_pair),
          builtin.slice_bytearray(32, 32, left_pair),
        ),
      ],
    ),
  }
}

test cover_names_are_32_bytes_and_unique() {
  let names = list.map(list.range(0, 255), fn(i) { cover_name(batch_name, i) })
  and {
    list.all(names, fn(n) { builtin.length_of_bytearray(n) == 32 }),
    list.length(list.unique(names)) == 256,
    cover_name(batch_name, 0) != cover_name(seed_name(), 0),
  }
}

test cover_name_rejects_an_index_that_does_not_fit_in_4_bytes() fail {
  cover_name(batch_name, 4_294_967_296) != #""
}

test cover_name_rejects_a_negative_index() fail {
  cover_name(batch_name, -1) != #""
}

test a_negative_index_never_verifies() {
  let leaves = list.map(keys(8), leaf)
  let root = root_of(leaves)
  list.all(
    list.range(1, 64),
    fn(n) {
      list.all(
        list.range(0, 7),
        fn(i) { !in_tree(root, dummy_key(i), -n, proof_of(leaves, i)) },
      )
    },
  )
}
