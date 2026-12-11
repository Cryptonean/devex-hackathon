# Furrow

**Crop cover that comes with the seed bag.**

A farmer buys a bag of seed, types the code inside it, and is covered. If the seed does not sprout, the farmer photographs the field and is paid from money the seed company locked on Cardano before the bag was sold.

Built for the Cardano DevX Hackathon 2026.

## The problem

A smallholder who plants fake or failed seed loses the whole season, and usually gets nothing back.

- In Uganda, hybrid maize seed bought from local shops contained less than 50% authentic seed on average ([Bold et al., *Quarterly Journal of Economics*, 2017](https://ideas.repec.org/a/oup/qjecon/v132y2017i3p1055-1100..html)).
- About 55% of insurable crop value worldwide has no cover, a gap of about USD 76 billion ([Swiss Re Institute, 2024 data](https://www.swissre.com/institute/research/topics-and-risk-dialogues/climate-and-natural-catastrophe-risk/growing-exposure/global-crop-insurance.html)).
- Farmers rarely pay for insurance up front. In a Kenyan trial, 5% bought cover when paying in advance and 72% when the premium came out of the harvest ([Casaburi and Willis, *American Economic Review*, 2018](https://www.aeaweb.org/doi/10.1257/aer.20171526)).

Furrow removes the up-front payment altogether: the seed company pays, and the farmer gets the cover with the bag.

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

1. **Register.** The company locks a stablecoin deposit that can pay every bag in the batch, and pays the protocol fee.
2. **Activate.** The code in the bag is a one-time signing key. It signs the farmer's address and the contract's ID, so the code never appears on-chain and a copied transaction cannot take the cover. A second use is rejected, which is also how a copied or fake bag shows up. The cover is a [CIP-113](https://github.com/cardano-foundation/CIPs/tree/master/CIP-0113) programmable token that lands in the farmer's own wallet and can never be moved: a certificate a lender or cooperative can check.
3. **Claim.** After a germination period the farmer sends a photo. A verifier checks it against rainfall data and signs a verdict. Bare soil can also mean birds or poor planting, so automatic payment needs good rainfall and several failed claims from the same batch; anything else goes to manual review.
4. **Pay.** The contract checks the signature and pays from the company's deposit: part immediately to buy new seed, the rest through vesting. The farmer co-signs, and the cover is burned so each bag pays once. For example, a USD 20 claim could pay 12 now and 8 over four weeks.

A smart contract is useful here because the farmer does not have to trust the company to keep the money aside or to pay: the deposit is locked before the bag is sold.

## Status

| Part | State |
|---|---|
| Batch registration with full deposit and protocol fee | Contract and tests done |
| Bag activation (one use per code) | Contract and tests done |
| Claim, verdict check and payout (upfront plus vesting) | Contract and tests done |
| Expiring an unclaimed cover, closing a batch | Contract and tests done |
| Covers as CIP-113 tokens in the farmer's wallet | Contract and tests done |
| Transaction builders and devnet end-to-end test | Done |
| Verifier service | Not built yet |
| Frontend | Not built yet |
| Preprod deployment | Done (addresses below) |

## The business

**Who pays.** The seed company, per bag. Counterfeits take its sales and damage its name. A bag that carries a code a farmer can check, with a payout behind it, is a reason to buy the genuine one.

**How it earns.** A flat protocol fee per bag, paid in the stablecoin when a batch is registered. The contract enforces it, and the amount is a protocol setting.

Illustration with assumed numbers, not measured ones: at USD 0.05 per bag, one million bags a year earns USD 50,000. If running the verifier and the app cost USD 2,000 a month, the protocol covers its costs from 480,000 bags a year.

**Why now.** Phone cameras and vision models make a field photo cheap to check, and Cardano can lock the payout money in the open for a small fee per transaction. Crop cover is a part of DeFi we have not found on Cardano.

**Regulation.** In most countries a licensed insurer would have to front this product. Furrow is the protocol underneath, not an insurer.

## Contracts

| Contract | Source | What it does |
|---|---|---|
| `furrow` | [on-chain/validators/furrow.ak](on-chain/validators/furrow.ak) | Holds batches and covers, mints their tokens |
| Settings | [contracts-library](https://github.com/input-output-hk/contracts-library) | Fee, fee address, stablecoin and pause switch, with delayed changes |
| Vesting | contracts-library | Releases the later part of a payout to the farmer |
| CIP-113 core | [cip113-programmable-tokens](https://github.com/cardano-foundation/cip113-programmable-tokens), deployed by us | Holds covers in farmers' wallets; Furrow is the cover token's logic. Design: [cip113/README.md](cip113/README.md) |

The full rules are in [spec/furrow.md](spec/furrow.md).

### Preprod deployment

Deployed on 11 December 2026 with `just -f off-chain/Justfile deploy`. The full record, including every UTxO reference, is [off-chain/deployments/preprod.json](off-chain/deployments/preprod.json).

| What | Kind | Value |
|---|---|---|
| Furrow script (batches and their tokens) | Policy ID / script hash | `41b722d3bbc581ddd5ea2462cc8cabcb5eb2664c1b6788f36ce231b6` |
| Furrow script address | Address | `addr_test1wpqmwgknh0zcrhw4agjx9nyv4094avnxfsdk0z8ndn3rrdsdyxsc7` |
| Cover token (CIP-113) | Policy ID | `d9c83afd7a3dbc616a4161f8c85565441cb866286262eb616fdaf81e` |
| Furrow reference script | UTxO | `2886b6622e63af7137b677c21a23c908ed6db20b09c2415f1b743dd639a7f203#0` |
| Settings (contracts-library) | Policy ID | `aac42b4aa9f80a542249f11286ca20dd56266c2b0c523bee45e06668` |
| Settings | Address | `addr_test1wz4vg26248uq54pzf8c39pk2yrw4vfnv9vx9ywlwghsxv6qyxuzcj` |
| Vesting (contracts-library) | Script hash | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` |
| CIP-113 programmable logic base | Script hash | `21eae4e98a24bb6eb826e3f33830c37a7d090bca38610bf6b8fe774d` |
| CIP-113 registry | Policy ID | `4fe32baabf03912a4781316789cb3a2ff9369d8996d6fba78ffe2770` |
| Test stablecoin tUSD (6 decimals) | Policy ID | `5d935634b8d2bc83277a3b09490d103d400227e5b860e1e7766a5a3b` |
| Claim verifier | Ed25519 public key | `0b5713c7a40737167052f933a95cdd43e08b429400603503c59dfa2d7f4d60e4` |

Settings: fee 0.05 tUSD per bag, changes take effect 1 hour after they are proposed. tUSD is a test token only the deployer can mint, not a real stablecoin. On preprod one deployer key holds every admin role; see Security.

## Run it

You need Node 22+, [Aiken](https://aiken-lang.org) 1.1.24, [just](https://just.systems) and, for the devnet test, [Yaci DevKit](https://devkit.yaci.xyz) 0.12.0 (`npm install -g @bloxbean/yaci-devkit`).

```bash
just build   # compile the contracts and the off-chain code
just test    # contract tests, off-chain tests and the devnet test (about 10 minutes)
```

To submit transactions on a public network, copy `off-chain/.env.example` to `off-chain/.env.local` and add a [Demeter](https://demeter.run) key and a test wallet mnemonic. The network is set by `CARDANO_NETWORK` in [.env](.env).

## Security and known limits

- Registration requires a deposit that covers every bag. This protects farmers and ties up the company's money.
- A batch cannot be closed until the last possible claim window has passed.
- The seed company prints the codes, so it could use one before the farmer does. The farmer would see "already used" and can report it, but the contract cannot prevent it.
- Anyone can register a batch under their own key. The app has to take the batch ID from the bag and show which company it belongs to.
- The verifier and the rainfall data are trusted off-chain services. A leaked verifier key could approve false claims, at most one payout per activated bag, until the key is rotated. A pause stops new batches and activations, never claims.
- Activations of one batch share one UTxO, so they happen one per block.
- The CIP-113 core has an upgrade key. We deploy the core ourselves, so that key is ours and as trusted as the settings admin.
- On preprod a single deployer key is the settings admin, the fee receiver, the test stablecoin issuer and the CIP-113 upgrade key. Before mainnet these must be separate keys or multisigs.
- The contracts are not audited, and neither are contracts-library and the CIP-113 core, which are pre-release.

## Built with

- Generated with [cardano-init](https://github.com/input-output-hk/cardano-init) (Aiken, MeshJS, Yaci DevKit). The gift-card example it ships has been removed; Furrow replaces it.
- [contracts-library](https://github.com/input-output-hk/contracts-library) for Settings and, for payouts, vesting.
- CIP-113: `off-chain/src/cip113/` holds third-party code from contracts-library v0.2.0's test suite (Apache-2.0), including the compiled [cip113-programmable-tokens](https://github.com/cardano-foundation/cip113-programmable-tokens) core. Details in [cip113/README.md](cip113/README.md).

## Team

**Cryptonean** (solo): [github.com/Cryptonean](https://github.com/Cryptonean)
