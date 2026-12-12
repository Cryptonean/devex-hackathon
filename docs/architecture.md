# How it works and architecture

[← Back to the README](../README.md)

## How it works

```mermaid
sequenceDiagram
    participant C as Seed company
    participant K as Cardano
    participant F as Farmer
    participant V as Verifier committee (3 members)
    C->>K: Register a batch: bag keys, deposit, fee
    F->>K: Activate cover with the code in the bag
    Note over K: One use per code
    F->>V: Claim: the seed did not sprout
    Note over V: Photo AI, Satellite, Weather and records each vote
    V->>F: Signatures of the approving members
    F->>K: Pay, with at least 2 of the 3 signatures
    K->>F: Part paid at once, the rest released over time
```

1. **Register.** The company locks a stablecoin deposit large enough to pay every bag in the batch, and pays the protocol fee.
2. **Activate.** The code in the bag is a one-time signing key. It signs the farmer's address, so the code never appears on-chain and a copied transaction cannot steal the cover. A second use is refused, which is also how a copied or fake bag shows up. The cover is a [CIP-113](https://github.com/cardano-foundation/CIPs/tree/master/CIP-0113) token in the farmer's own wallet that can never be moved: a certificate a lender or cooperative can check. The field's location goes into the same transaction.
3. **Claim.** After the germination period the farmer reports the failure: with a photo in the app or on Telegram, or with no photo from the phone menu. The three [committee](committee.md#the-verifier-committee) members each check their own evidence and vote. Bare soil can also mean birds or poor planting, so a single fooled check is not enough.
4. **Pay.** The contract checks that at least 2 of the 3 members signed, then pays from the company's deposit: part at once to buy new seed, the rest through vesting. The farmer co-signs, and the cover is burned so each bag pays only once. For example, a USD 20 claim could pay 12 now and 8 over four weeks.

Why a smart contract: the farmer does not have to trust the company to set the money aside or to pay. The deposit is locked before the bag is sold, and the rules for paying it out are public.

## Architecture

In the code the contract and its off-chain module are called `furrow`, the project's working name. The project keeps the layout cardano-init generated. The parts only talk through the blueprint and `.env`, never by importing each other.

```
on-chain/                  Aiken
  validators/furrow.ak       the Seedproof validator, and most of its tests
  lib/furrow/                datum types, bag-code checks, the committee rule (committee.ak), test helpers, shared test vectors
  validators/weather.ak      the weather cover validator, and most of its tests
  lib/weather/               its datum types, test helpers, shared test vectors
off-chain/                 TypeScript and MeshJS
  src/furrow/                transaction builders, bag codes, committee votes and member keys, datum encoding, the devnet end-to-end test
  src/weather/               weather policy builders, the signed-reading message, its devnet test
  src/cip113/                CIP-113 core deployment and cover transactions
  src/deploy.ts              the preprod deployment (resumable)
  deployments/preprod.json   every deployed address, policy ID and UTxO
  deployments/preprod-v1.json  the first deployment (single verifier key), kept as history
verifier/                  Node: the three committee members, weather readings and keeper, Seed-Lot Index,
                           satellite images, demo tap, chain proxy (holds every secret)
  src/phone/                 the phone menu: simulator API, Telegram bot, Africa's Talking callback, phone wallets
frontend/                  Vite + React: the one-click demo, seed company, farmer, seed lots and phone screens
deploy/                    VPS (Ubuntu, Caddy, systemd) and Netlify deployment files
devnet/                    Yaci DevKit, started and stopped by `just test`
spec/furrow.md             the full contract rules
spec/weather.md            the weather cover rules
cip113/README.md           the CIP-113 design: scripts, transactions, risks
```

The app chains transactions in the mempool with Mesh's `after` and `utxosAfter`: it builds the next transaction on the outputs of one that is not yet in a block.

### On-chain

One validator, `furrow`, is used for three purposes:

| Purpose | Redeemer | What it allows |
|---|---|---|
| Mint | `RegisterBatch` | Create a batch: one batch token, full deposit, protocol fee, the company signs |
| Spend a batch | `Activate` | Use one bag code: set its bit and mint one cover into the farmer's wallet |
| Spend a batch | `Pay` | Pay a claim with votes from at least 2 of the 3 committee members: upfront to the farmer, the rest into library vesting, burn the cover |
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

The committee rule (`lib/furrow/committee.ak`) is shared by `Pay` and the weather validator. Votes pass when there are at least `quorum` of them, members are in strictly rising order, every member is one of the keys in Settings, and every signature is valid.

A second validator, `weather`, holds weather policies. It has one spend handler with three redeemers: `Payout` (anyone, with dry readings from at least 2 committee members), `Refund` (the company, with wet readings from at least 2 members) and `RefundAfterTimeout` (the company, 60 days after the window). See [Weather cover](weather-cover.md) and [spec/weather.md](../spec/weather.md).

### Verifier

A small service ([verifier/](../verifier/)) that runs the three committee members. For each claim it checks on chain that the cover exists and its claim window is open, reads the field pin, runs the [checks](committee.md#the-checks) and returns each member's vote and reasons, with the approving members' signatures. It also:

- signs the members' weather readings and runs the weather keeper (its own fee wallet);
- works out the Seed-Lot Index and anchors results on chain (label 1864, from a second fee wallet);
- serves the satellite images;
- runs the phone menu, the Telegram bot and the Africa's Talking callback;
- runs the demo tap and forwards only the chain requests the app needs to Demeter, so the API key never reaches a browser.

The tap keeps 30 pre-split funding kits, so taps never wait for each other. It answers right after submitting, with the signed transaction, so the browser can chain on it. It funds each wallet once, with limits per IP and per day.

### Off-chain

`FurrowContract` in [off-chain/src/furrow/contract.ts](../off-chain/src/furrow/contract.ts) builds every transaction: `registerBatch`, `activate`, `pay` (with the committee `votes`), `expireCover`, `closeBatch`. `WeatherContract` builds `issue`, `payout` (with the members' `readings`) and `refund`. They use the ContractsLibrary MeshJS parts for Settings and Vesting. The datum encoders in TypeScript and the decoders in Aiken are checked against the same CBOR test vectors.
