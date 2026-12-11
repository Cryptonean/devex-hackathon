# CIP-113 covers

Furrow is the code name of the Seedproof contract.

Furrow's cover is a CIP-113 programmable token. After activation it sits in
the farmer's own CIP-113 wallet, not at the Furrow script. It cannot be moved.
Only Activate can create it, and only Pay or Expire can destroy it. The batch
token stays a native token.

This folder is the design note for that feature. The code lives with the rest
of the project:

- On-chain: `on-chain/validators/furrow.ak` (the `withdraw` handler is the
  cover token's logic) and its tests.
- Off-chain: `off-chain/src/cip113/` deploys the CIP-113 core
  (`deploy.ts`), sets up Furrow's cover token (`setup.ts`) and builds the
  CIP-113 parts of activate, pay and expire (`covers.ts`), which
  `off-chain/src/furrow/contract.ts` uses.
- Devnet test: `off-chain/src/furrow/furrow.integration.test.ts` deploys the
  core and runs the whole lifecycle, including a refused attempt to move a
  cover. It runs in `just test`.
- `onchain/mutation-check.py`: removes each contract rule in turn and checks
  that a test fails (94 rules, all caught).

## Design

### Scripts

| Script | Who | Role |
|---|---|---|
| `furrow` | Furrow | Batch UTxOs and batch tokens, as before. New: a `withdraw` handler that is the cover token's minting logic, transfer logic and third-party logic. |
| `issuance_mint` applied to Furrow's hash | CIP-113 core | The cover token's minting policy. Its hash is the cover policy id. |
| `programmable_logic_base` (PLB) | CIP-113 core | Holds every programmable token. A farmer's CIP-113 wallet is the PLB script with the farmer's key as stake credential. |
| `programmable_logic_global`, `transfer`, `third_party`, `unfracking`, `issuance_logic` | CIP-113 core | Dispatcher and delegates. They run the token's own logic (Furrow) and enforce custody. |
| `registry` | CIP-113 core | Sorted list of registered tokens. The cover token has one node. |
| `protocol_params`, `issuance_cbor_hex_mint`, `upgrade_multisig`, `always_fail` | CIP-113 core | One-time setup and the core's upgrade authority. |

There is no separate cover Aiken project. The minting logic has to be Furrow
itself: a separate minting-logic script would need Furrow's hash, and Furrow
would need the cover policy, which is a hash of that script, so neither could
be fixed first. With Furrow as the minting logic, the cover policy is derived
from Furrow's hash, and Furrow finds it on-chain (next section). The transfer
and third-party logic are Furrow too: every path through Furrow already fixes
what happens to covers, so a separate "deny all" script would add a script,
a stake registration and a withdrawal per claim without adding a rule.

### How Furrow learns the cover policy

By registry lookup. Every cover transaction must include the cover token's
registry node as a reference input anyway (the core needs it). Furrow looks
among the reference inputs for the registry node whose minting logic is
Furrow, and reads its key. The registry only accepts a key that it derives
from the minting-logic hash itself (`blake2b_224(0x03 ‖ prefix ‖ hash ‖
postfix)`), so the node cannot name another policy. Furrow takes two new
parameters, both from the core deployment: the registry node policy and the
PLB hash.

### Where the cover data lives

In the cover UTxO's inline datum: `CoverDatum { batch, index, farmer,
activated_at, claim_until }`, the same fields as before, no longer wrapped in
`Cover(...)`. This keeps one UTxO per cover. The datum cannot change: the
cover can never be moved (every path burns it), the third-party path only
allows what Furrow allows, and unfracking is off. Pay and Expire still check
that the datum belongs to the token (`cover_name(batch, index)`).

The alternative, a Furrow-held record UTxO next to a bare token, would keep the
data safe even from the core's upgrade authority, at the cost of a second
UTxO and its ada per cover. Not done; see Risks.

### Contract rules for covers

- `CoverLogic` withdraw redeemer: `RegisterCovers`, `FollowBatch`, `ExpireCover`.
  - `RegisterCovers`: only in the transaction that inserts the cover
    token's node (it mints the node's token); the node pins Furrow as transfer
    and third-party logic, unfracking off (`VerificationKey(#"")`, the core's
    "unset"), no global state; no cover is minted or spent. Anyone may submit
    it; nothing is left to choose. Before a security review added the mint
    check, this approval could be reused to re-create the node or, through the
    core's third-party path, move a farmer's cover.
  - `FollowBatch`: a Furrow input is spent. Activate and Pay then decide.
  - `ExpireCover`: exactly one cover burned, after its `claim_until`, the
    farmer signs, its datum names that cover, no output holds a cover.
- Activate: mints the cover under the cover policy into
  `PLB + stake(farmer)`; it is the only output holding a cover; nothing is
  minted under Furrow's own policy.
- Pay: finds the cover by its token, checks the datum names this bag, burns
  it, no output holds a cover, nothing minted under Furrow's policy.
- CloseBatch: refuses to run alongside the cover logic, so a close cannot be
  used to approve a cover mint or move.
- Removed: the `Cover` datum variant and the `ClaimCover` / `ExpireCover`
  spend redeemers (covers are no longer at Furrow).

Invariant (in the validator's header comment): every spend branch fixes what
Furrow's policy mints, and either fixes the cover mint and every cover output
or forbids the cover logic.

A registry node can be updated in place only with its minting logic's
withdrawal. Every Furrow path either mints or burns a cover (which the
registry forbids next to a node update), forbids the cover logic, or pins the
node's fields to the same values. So the node is frozen.

## Transactions

Indexes in redeemers are filled from the final transaction by Mesh's
redeemer functions (`tx.referenceInput(...)`); see `off-chain/src/cip113/covers.ts`.

### Register the cover token (once)

`registerCoversParts`. Spends the covering registry node (the node with
`key < cover policy < next`). Mints the registry NFT named by the cover
policy (registry `RegistryInsert`). Withdraws 0 from Furrow (`RegisterCovers`).
Outputs the updated covering node and the new node. Reference input: the
`IssuanceCborHex` template. Before it: register Furrow's stake credential
(legacy certificate; Furrow has no `publish` handler).

### Activate (adds to the Furrow builder)

`activateCoverParts`. Adds: mint +1 cover (cover policy, `IssuanceMintRedeemer
{ params_idx }`); withdraw 0 from Furrow (`FollowBatch`); withdraw 0 from
`issuance_logic` (`[cover policy → RefInput { node index }]`); the cover output
at `PLB + stake(farmer)` with the inline `CoverDatum`; reference inputs:
protocol params, cover token node. The Furrow builder keeps: the batch spend
(`Activate`), batch output, Settings reference, validity range. No farmer
signature, as before.

### Pay (adds to the Furrow builder)

`payCoverParts`. Adds: spend the cover from the farmer's wallet with PLB
(`BaseSpendRedeemer { params_idx, wdrl_idx }`); withdraw 0 from
`programmable_logic_global` (`TransferAct`), from the core `transfer`
(`TransferRedeemer [TokenExists { node index }]`), from Furrow (`FollowBatch`,
one withdrawal serves as transfer and minting logic), and from
`issuance_logic`; burn -1 cover; the farmer as required signer; reference
inputs: protocol params, cover token node. `wdrl_idx` is the dispatcher's
place in the ledger order of these four withdrawals (`plgIndex`); it is only
right if the transaction has no other withdrawals.

Changes for the Furrow builder: the cover is now spent by PLB, not by
`ClaimCover`; the farmer must sign (CIP-113 owner consent); the cover's ada
still has to reach the farmer's tagged upfront output. Furrow is about 7.6 KB,
so use it as a reference script, or Pay goes over the 16 KB limit
(`covers(core, furrow, furrowRef)`).

### Expire

`expireCoverParts`. Same as Pay's parts, but Furrow's redeemer is
`ExpireCover`, there is no batch, and the range starts after `claim_until`.
The farmer signs and keeps the cover's ada (change).

### Close

Unchanged, except it must not include a Furrow withdrawal.

## One-time setup per network

1. Deploy the CIP-113 core: `deployCore` in `off-chain/src/cip113/deploy.ts`.
   The deployer's key becomes the core's upgrade authority.
2. Launch Settings with `FurrowSettings` (`off-chain/src/furrow/settings.ts`).
3. `setupFurrowCovers` in `off-chain/src/cip113/setup.ts`: stores Furrow as a
   reference script at the core's always-fail address, registers Furrow's
   stake credential, and inserts the cover token into the registry.

The devnet test runs exactly these steps. A command for preprod is the next
piece of work.

Cost, estimated, not measured: 7 script stake registrations at 2 ada each
(14 ada, not refundable: the scripts refuse deregistration), the template
output 15 ada (locked for good), 3 core outputs and 2 registry nodes at about
2 ada each (10 ada, locked), the Furrow reference script about 33 ada, and
roughly 12 transactions at 0.2 to 1 ada fees. About 75 ada in total, most of
it locked. Per cover: its output's min ada (about 1.3 ada, back to the farmer
at Pay or Expire), and higher fees for Pay (six scripts run).

## Checks run

- On-chain: the Furrow tests, code-tree tests and encoding vectors pass with
  `aiken check`. The rule-by-rule check (`onchain/mutation-check.py`) removes
  each of 94 rules in turn; every removal makes a test fail.
- Devnet (`just test`): core deployment, cover registration, activation into
  the farmer's CIP-113 wallet, a refused transfer, Pay with the farmer's
  co-signature, the farmer collecting vesting, Expire, Close.
- Not measured yet on preprod: fees and execution budgets there.

## Risks and limits

- Trust in the core's upgrade authority. Whoever controls it can change the
  dispatcher, then move covers and rewrite their datums, which would redirect
  payouts. On our own deployment it is the deployer's key, as trusted as the
  Settings admin (who already sets the verifier key). Before mainnet: a
  multisig, or the Furrow-held record design.
- The core and the contracts library are pre-release. The compiled core in
  `off-chain/src/cip113/blueprint.ts` is the one the library's v0.2.0 e2e
  suite deploys; the core repository's current source may differ slightly.
- Pay now needs the farmer's signature. The core's third-party path would
  allow Pay without it (Furrow is also the third-party logic), leaving an
  empty UTxO with the cover's ada in the farmer's wallet. Not built or tested.
- A registry insert next to the cover token's node re-creates that node's
  UTxO. Builders must fetch it fresh; someone inserting tokens next to it
  could make Furrow transactions fail until rebuilt (costs them 2 ada each).
- Wallets do not show CIP-113 balances yet; the cover is visible as a UTxO at
  the farmer's PLB address.
- The farmer's stake key is now visible on every cover; it was already in the
  cover datum.
- Pay stays under the 16 KB limit because Furrow is a reference script; its
  fees and budgets on preprod are not measured yet.

## Third-party code

- `off-chain/src/cip113/blueprint.ts`, `scripts.ts`, `template.ts`, `data.ts`: copied
  unchanged from input-output-hk/contracts-library v0.2.0,
  `offchain/meshjs/e2e/src/cip113/` (Apache-2.0). `blueprint.ts` holds the
  compiled CIP-113 core from cardano-foundation/cip113-programmable-tokens
  (Apache-2.0), which builds on input-output-hk/wsc-poc (CIP-143).
- `off-chain/src/cip113/deploy.ts`: adapted from the same library's `deploy.ts`
  (Apache-2.0): same genesis order, rewritten with Mesh transaction parts.
- `off-chain/src/cip113/chain.ts`: follows the library's `e2e/src/devnet.ts` and this
  project's `off-chain/src/node.ts`.
- `onchain/mutation-check.py`: extends the project's existing mutation script.
- No new npm packages: the code uses `@contracts-library/meshjs` 0.2.0 and
  `@meshsdk/core` 2.0.1, which `off-chain/` already pins.
