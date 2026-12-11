# Seedproof

**Crop cover that comes with the seed bag.**

A farmer buys a bag of seed, types the code printed inside it, and is covered. If the seed does not sprout, the farmer sends a photo of the field and is paid from money the seed company locked on Cardano before the bag was sold.

Cardano DevX Hackathon 2026 · Team **Cryptonean** · Contracts live on **preprod**

| | |
|---|---|
| **Team** | Cryptonean (solo), [github.com/Cryptonean](https://github.com/Cryptonean) |
| **Who pays** | Seed companies, per bag sold |
| **How it earns** | A fixed protocol fee per bag, enforced on-chain |
| **Built with** | cardano-init (Aiken, MeshJS, Yaci DevKit), ContractsLibrary Settings and Vesting, CIP-113 programmable tokens |
| **Tests** | 234 contract tests, 53 off-chain tests, a devnet end-to-end test, and a check that each of 97 contract rules is caught by a test |

**Contents:** [Problem](#the-problem) · [How it works](#how-it-works) · [Business](#the-business) · [Architecture](#architecture) · [Tools](#how-we-use-cardano-init-and-contractslibrary) · [Tests](#tests) · [Security](#security) · [Preprod](#preprod-deployment) · [Run it](#run-it) · [Third-party code](#third-party-code)

## The problem

A smallholder who plants fake or failed seed loses the whole season and usually gets nothing back.

- In Uganda, hybrid maize seed bought from local shops was on average less than 50% authentic ([Bold et al., *Quarterly Journal of Economics*, 2017](https://ideas.repec.org/a/oup/qjecon/v132y2017i3p1055-1100..html)).
- About 55% of insurable crop value worldwide has no cover, a gap of about USD 76 billion ([Swiss Re Institute, 2024 data](https://www.swissre.com/institute/research/topics-and-risk-dialogues/climate-and-natural-catastrophe-risk/growing-exposure/global-crop-insurance.html)).
- Farmers rarely pay for insurance up front. In a Kenyan trial, 5% bought cover when they paid in advance, and 72% when the premium came out of the harvest ([Casaburi and Willis, *American Economic Review*, 2018](https://www.aeaweb.org/doi/10.1257/aer.20171526)).

Seedproof removes the up-front payment altogether. The seed company pays, and the cover comes with the bag.

## How it works

```mermaid
sequenceDiagram
    participant C as Seed company
    participant K as Cardano
    participant F as Farmer
    participant V as Verifier
    C->>K: Register a batch: bag keys, deposit, fee
    F->>K: Activate cover with the code in the bag
    Note over K: One use per code
    F->>V: Photo of a field that did not sprout
    V->>K: Signed verdict
    K->>F: Part paid at once, the rest released over time
```

1. **Register.** The company locks a stablecoin deposit large enough to pay every bag in the batch, and pays the protocol fee.
2. **Activate.** The code in the bag is a one-time signing key. It signs the farmer's address, so the code never appears on-chain and a copied transaction cannot steal the cover. A second use is refused, which is also how a copied or fake bag shows up. The cover is a [CIP-113](https://github.com/cardano-foundation/CIPs/tree/master/CIP-0113) token in the farmer's own wallet that can never be moved: a certificate a lender or cooperative can check.
3. **Claim.** After the germination period the farmer sends a photo. A verifier checks it against rainfall data and signs a verdict. Bare soil can also mean birds or poor planting, so automatic approval needs good rainfall and several failed claims from the same batch; anything else goes to manual review.
4. **Pay.** The contract checks the signature and pays from the company's deposit: part at once to buy new seed, the rest through vesting. The farmer co-signs, and the cover is burned so each bag pays only once. For example, a USD 20 claim could pay 12 now and 8 over four weeks.

Why a smart contract: the farmer does not have to trust the company to set the money aside or to pay. The deposit is locked before the bag is sold, and the rules for paying it out are public.

## The business

**Who pays.** The seed company, per bag. Counterfeits take its sales and damage its name. A bag with a code the farmer can check, and a payout behind it, is a reason to buy the genuine one.

**How it earns.** A fixed protocol fee per bag, paid in the stablecoin when a batch is registered. The contract refuses a registration that does not pay it. The amount is a protocol setting (0.05 tUSD per bag on preprod).

**When it covers its costs.** Assumed numbers, not measured ones: at USD 0.05 per bag, one million bags a year earns USD 50,000. If running the verifier and the app costs USD 2,000 a month, the protocol covers its costs at 480,000 bags a year.

**Why now.** Phone cameras and vision models make a field photo cheap to check, and Cardano can hold the payout money in the open for a small fee. We have not found crop cover anywhere in Cardano DeFi.

**Regulation.** In most countries a licensed insurer would have to front this product. Seedproof is the protocol underneath, not the insurer.

## Architecture

In the code the contract and its off-chain module are called `furrow`, the project's working name. The project keeps the layout cardano-init generated. The parts only talk through the blueprint and `.env`, never by importing each other.

```
on-chain/                  Aiken
  validators/furrow.ak       the Seedproof validator, and most of its tests
  lib/furrow/                datum types, bag-code checks, test helpers, shared test vectors
off-chain/                 TypeScript and MeshJS
  src/furrow/                transaction builders, bag codes, datum encoding, the devnet end-to-end test
  src/cip113/                CIP-113 core deployment and cover transactions
  src/deploy.ts              the preprod deployment (resumable)
  deployments/preprod.json   every deployed address, policy ID and UTxO
devnet/                    Yaci DevKit, started and stopped by `just test`
spec/furrow.md             the full contract rules
cip113/README.md           the CIP-113 design: scripts, transactions, risks
```

### On-chain

One validator, `furrow`, is used for three purposes:

| Purpose | Redeemer | What it allows |
|---|---|---|
| Mint | `RegisterBatch` | Create a batch: one batch token, full deposit, protocol fee, the company signs |
| Spend a batch | `Activate` | Use one bag code: set its bit and mint one cover into the farmer's wallet |
| Spend a batch | `Pay` | Pay a claim with a valid verdict: upfront to the farmer, the rest into library vesting, burn the cover |
| Spend a batch | `CloseBatch` | The company takes back what is left, after the last claim window has closed |
| Withdraw | `RegisterCovers` | Approve the one-time registration of the cover token with the CIP-113 core |
| Withdraw | `FollowBatch` | Cover logic: approve cover mints and burns only alongside a batch spend |
| Withdraw | `ExpireCover` | Burn an unclaimed cover after its claim window; the farmer keeps its ada |

A **batch** is one UTxO at the Seedproof address. It holds the batch token, the stablecoin deposit, and a datum with the Merkle root of the bag keys, the payout terms and a bitmap of used bags. A **cover** is a CIP-113 token in the farmer's CIP-113 wallet. Its datum records the batch, the bag, the farmer and the claim window.

```mermaid
stateDiagram-v2
    direction LR
    state "Batch" as B {
        [*] --> Open: RegisterBatch
        Open --> Open: Activate / Pay
        Open --> [*]: CloseBatch, after sell-by + claim window
    }
    state "Cover" as C {
        [*] --> Active: minted by Activate
        Active --> [*]: burned by Pay (claim paid)
        Active --> [*]: burned by ExpireCover (window passed)
    }
```

Bag codes: code → blake2b-256 → Ed25519 seed. The batch stores the Merkle root of the public keys, with separate leaf and node prefixes and the tree padded to a power of two. Activation proves that the key is in the tree and checks its signature over the script hash, the batch and the farmer.

### Off-chain

`FurrowContract` in [off-chain/src/furrow/contract.ts](off-chain/src/furrow/contract.ts) builds every transaction: `registerBatch`, `activate`, `pay`, `expireCover`, `closeBatch`. It uses the ContractsLibrary MeshJS parts for Settings and Vesting. The datum encoders in TypeScript and the decoders in Aiken are checked against the same CBOR test vectors.

## How we use cardano-init and ContractsLibrary

**cardano-init.** The repository's first commit is the generated project (Aiken, MeshJS, Yaci DevKit, with `--contracts-library`). We kept its rules: the blueprint and `.env` are the only links between parts, every part has `build`, `test` and `clean`, and `just test` starts a throwaway devnet and runs the end-to-end test against it. The generated gift-card example was removed once Seedproof replaced it.

**ContractsLibrary** (`contracts-library-aiken` and `@contracts-library/meshjs`, both pinned at v0.2.0):

| Block | How Seedproof uses it |
|---|---|
| **Settings** | Holds the protocol fee, the fee address, the stablecoin, the verifier's public key and the pause switch. Seedproof reads it as a reference input when a batch is registered, a bag is activated and a claim is paid. Changes take effect only 1 hour after they are proposed, so nobody can change the fee or the verifier key without notice. |
| **Vesting** | The later part of every payout goes into a library vesting contract. Seedproof checks the vesting output exactly: the farmer as beneficiary, the company as locker, start and end times, and a recovery date. The vesting script hash is fixed when Seedproof is deployed, so a settings change cannot redirect payouts. |
| **CIP-113** (from the library's test suite) | Covers are CIP-113 programmable tokens. We deploy the CIP-113 core ourselves, and Seedproof is the cover token's minting and transfer logic. Details in [cip113/README.md](cip113/README.md). |

## Tests

| What | Where | Count |
|---|---|---|
| Contract tests: one or more for each rule, and for each way to break it | [on-chain/validators/furrow.ak](on-chain/validators/furrow.ak), [on-chain/lib/furrow/](on-chain/lib/furrow/) | 234 |
| Shared CBOR vectors, so TypeScript and Aiken encode datums the same way | `data.test.ts` and `vectors.test.ak` | part of the counts above and below |
| Off-chain unit tests: bag codes, Merkle proofs, signatures, datums, builder checks, CIP-113 | `off-chain/src/**/*.test.ts` | 53 |
| Devnet end-to-end: CIP-113 core, settings, register, activate, refused reuse, refused cover transfer, pay with vesting, farmer collects, expire, close | [off-chain/src/furrow/furrow.integration.test.ts](off-chain/src/furrow/furrow.integration.test.ts) | 1 full lifecycle |
| Mutation check: removes each of 97 contract rules one at a time and confirms a test fails | [cip113/onchain/mutation-check.py](cip113/onchain/mutation-check.py) | 97 of 97 caught |

`just test` runs the contract tests, the off-chain tests, and then the off-chain tests again on a fresh Yaci devnet, which also runs the end-to-end lifecycle (about 10 minutes in all).

## Security

What the contracts guarantee:

- **Every bag is paid for in advance.** Registration fails unless the deposit covers every bag in the batch.
- **One payout per bag.** A bag code works once (a bit in the batch), and paying a claim burns the cover.
- **Covers cannot move.** Every path either mints a cover into the farmer's wallet or burns it, and a transfer is refused (tested on the devnet).
- **Payouts go only to the farmer.** The upfront part goes to the farmer's key, tagged with the cover name. The rest goes to library vesting with the farmer as beneficiary, and the vesting script is fixed when Seedproof is deployed.
- **A pause stops new batches and activations, never claims**, so a pause cannot make farmers miss their claim window.
- **The company cannot leave early.** A batch can only be closed after the last possible claim window has passed.
- **Each transaction is pinned down.** Every branch fixes exactly what is minted, and a batch may hold only ada, its batch token and the stablecoin, so extra tokens cannot be slipped in.

Found in our own review and fixed before deployment: the cover-registration approval could be reused. Anyone could re-create the cover's registry node, which blocks every cover transaction, or move a farmer's cover through CIP-113's third-party path. It now requires the real registration mint and refuses to run when any cover is minted or spent. Tests cover both attacks.

Known limits:

- The verifier and the rainfall data are trusted off-chain services. A leaked verifier key could approve false claims, at most one payout per activated bag, until the key is rotated through Settings.
- The company prints the codes, so it could use one before the farmer does. The farmer would see "already used" and can report it, but the contract cannot prevent it.
- Anyone can register a batch under their own key. The app must take the batch ID from the bag and show which company it belongs to.
- Activations and claims of one batch share one UTxO, so only one can happen per block per batch.
- The CIP-113 core has an upgrade key. We deploy the core ourselves, so that key is ours, trusted like the Settings admin.
- On preprod one deployer key is the Settings admin, the fee receiver, the test stablecoin issuer and the CIP-113 upgrade key. Before mainnet these must be separate keys or multisigs.
- Neither the Seedproof contracts nor ContractsLibrary and the CIP-113 core (both pre-release) have been audited.

The full list is in [spec/furrow.md](spec/furrow.md#known-limits).

## Preprod deployment

Deployed on 11 December 2026 with `just -f off-chain/Justfile deploy`. Every UTxO reference is in [off-chain/deployments/preprod.json](off-chain/deployments/preprod.json).

| What | Kind | Value |
|---|---|---|
| Seedproof (batches, their tokens, cover logic) | Policy ID / script hash | `41b722d3bbc581ddd5ea2462cc8cabcb5eb2664c1b6788f36ce231b6` |
| Seedproof | Script address | [`addr_test1wpqmwgknh0zcrhw4agjx9nyv4094avnxfsdk0z8ndn3rrdsdyxsc7`](https://preprod.cardanoscan.io/address/addr_test1wpqmwgknh0zcrhw4agjx9nyv4094avnxfsdk0z8ndn3rrdsdyxsc7) |
| Seedproof reference script | UTxO | [`2886b662…a7f203#0`](https://preprod.cardanoscan.io/transaction/2886b6622e63af7137b677c21a23c908ed6db20b09c2415f1b743dd639a7f203) |
| Cover token (CIP-113) | Policy ID | `d9c83afd7a3dbc616a4161f8c85565441cb866286262eb616fdaf81e` |
| Settings (ContractsLibrary) | Policy ID | `aac42b4aa9f80a542249f11286ca20dd56266c2b0c523bee45e06668` |
| Settings | Script address | [`addr_test1wz4vg26248uq54pzf8c39pk2yrw4vfnv9vx9ywlwghsxv6qyxuzcj`](https://preprod.cardanoscan.io/address/addr_test1wz4vg26248uq54pzf8c39pk2yrw4vfnv9vx9ywlwghsxv6qyxuzcj) |
| Vesting (ContractsLibrary) | Script hash | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` |
| CIP-113 programmable logic base | Script hash | `21eae4e98a24bb6eb826e3f33830c37a7d090bca38610bf6b8fe774d` |
| CIP-113 registry | Policy ID | `4fe32baabf03912a4781316789cb3a2ff9369d8996d6fba78ffe2770` |
| Test stablecoin tUSD (6 decimals) | Policy ID | `5d935634b8d2bc83277a3b09490d103d400227e5b860e1e7766a5a3b` |
| Claim verifier | Ed25519 public key | `0b5713c7a40737167052f933a95cdd43e08b429400603503c59dfa2d7f4d60e4` |

Settings on preprod: fee 0.05 tUSD per bag, and changes take effect 1 hour after they are proposed. tUSD is a test token that only the deployer can mint, not a real stablecoin.

## Run it

You need Node 22+, [Aiken](https://aiken-lang.org) 1.1.24, [just](https://just.systems) and, for the devnet test, [Yaci DevKit](https://devkit.yaci.xyz) 0.12.0 (`npm install -g @bloxbean/yaci-devkit`).

```bash
just build   # compile the contracts and the off-chain code
just test    # contract tests, off-chain tests, then the devnet end-to-end test
```

To use preprod, copy [off-chain/.env.example](off-chain/.env.example) to `off-chain/.env.local` and fill in a [Demeter](https://demeter.run) preprod API key and a test wallet's mnemonic. `CARDANO_NETWORK` in [.env](.env) chooses the network. `just -f off-chain/Justfile deploy` deploys a fresh copy of everything, and resumes from where it stopped if a step fails.

## Third-party code

Only the Seedproof code was written for this hackathon. These parts come from others:

- The project skeleton, generated by [cardano-init](https://github.com/input-output-hk/cardano-init). Its gift-card example has been removed.
- [ContractsLibrary](https://github.com/input-output-hk/contracts-library) (`contracts-library-aiken` and `@contracts-library/meshjs`, v0.2.0): Settings and Vesting, used as dependencies.
- `off-chain/src/cip113/blueprint.ts`, `scripts.ts`, `template.ts` and `data.ts` are copied from ContractsLibrary v0.2.0's test suite (Apache-2.0). They include the compiled [cip113-programmable-tokens](https://github.com/cardano-foundation/cip113-programmable-tokens) core. `deploy.ts` in the same folder is adapted from the library's deploy script; `covers.ts`, `setup.ts` and `chain.ts` are ours. Details in [cip113/README.md](cip113/README.md#third-party-code).

## Team

**Cryptonean** (solo): [github.com/Cryptonean](https://github.com/Cryptonean)
