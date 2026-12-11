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
| **Tests** | 284 contract tests (234 Seedproof, 50 weather), 174 off-chain, verifier and app tests, two devnet end-to-end tests, a preprod end-to-end run and the one-click demo on preprod, and checks that each of 97 Seedproof and 26 weather contract rules is caught by a test |

**Contents:** [Problem](#the-problem) · [How it works](#how-it-works) · [Weather cover](#weather-cover) · [Business](#the-business) · [Try it](#try-it) · [Architecture](#architecture) · [Tools](#how-we-use-cardano-init-and-contractslibrary) · [Tests](#tests) · [Security](#security) · [Preprod](#preprod-deployment) · [Run it](#run-it) · [Third-party code](#third-party-code)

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
3. **Claim.** After the germination period the farmer sends a photo. A verifier checks it against rainfall data, satellite images and a land-cover map of the field, and signs a verdict. Bare soil can also mean birds or poor planting, so automatic approval needs good rainfall and several failed claims from the same batch; anything else goes to manual review.
4. **Pay.** The contract checks the signature and pays from the company's deposit: part at once to buy new seed, the rest through vesting. The farmer co-signs, and the cover is burned so each bag pays only once. For example, a USD 20 claim could pay 12 now and 8 over four weeks.

Why a smart contract: the farmer does not have to trust the company to set the money aside or to pay. The deposit is locked before the bag is sold, and the rules for paying it out are public.

### Weather cover

The second feature pays the farmer when the rain fails, with no claim at all. It follows ACRE Africa's Replanting Guarantee, which bundled drought cover with seed in East Africa, with about 1.7 million policies from 2014 to 2017 ([GIIF project page](https://globalinclusiveinsuranceforum.org/project/acresyngenta-foundation-sustainable-agriculture-kenya-rwanda-tanzania)). The rules are in [spec/weather.md](spec/weather.md).

- The company locks one fully funded UTxO per policy at the `weather` validator. Its datum names the area (a precision-5 geohash, about 5 km × 5 km), the time window, the rain threshold, the payout and the farmer.
- After the window, the verifier signs the rainfall for that area and window with the key in Settings, the same key that signs claim verdicts. The total is the mean of Open-Meteo and NASA POWER.
- If the rain was below the threshold, anyone may submit the payout. The verifier's keeper checks the weather address every 30 seconds and does this from its own wallet, paying only the fee. The contract sends the money only to the farmer's key, tagged with the policy's own UTxO reference, so one output cannot settle two policies.
- If it rained enough, the company takes the money back with a signed wet reading, or without any reading 60 days after the window.

The demo area `s8p3b` (around the demo farm) is real, but a 2-minute demo window has no rainfall of its own. For it the verifier signs the real rainfall of a fixed past dry spell there, 16 to 29 June 2026, and its reading says so.

## The business

**Who pays.** The seed company, per bag. Counterfeits take its sales and damage its name. A bag with a code the farmer can check, and a payout behind it, is a reason to buy the genuine one.

**How it earns.** A fixed protocol fee per bag, paid in the stablecoin when a batch is registered. The contract refuses a registration that does not pay it. The amount is a protocol setting (0.05 tUSD per bag on preprod).

**When it covers its costs.** Assumed numbers, not measured ones: at USD 0.05 per bag, one million bags a year earns USD 50,000. If running the verifier and the app costs USD 2,000 a month, the protocol covers its costs at 480,000 bags a year.

**Why now.** Phone cameras and vision models make a field photo cheap to check, and Cardano can hold the payout money in the open for a small fee. We have not found crop cover anywhere in Cardano DeFi.

**Regulation.** In most countries a licensed insurer would have to front this product. Seedproof is the protocol underneath, not the insurer.

## Try it

Run the app (see [Run it](#run-it)), open the **Watch the demo** tab and click **Run the demo**. The app makes two test wallets in your browser, one for a seed company and one for a farmer, and runs the whole journey by itself. Every step is a real preprod transaction or a real check, with a Cardanoscan link. A live run finished in about 6.5 minutes.

1. **Fund** both wallets from the verifier's tap: test ADA, and 1,000 tUSD for the company.
2. **Lock the deposit:** the company registers a batch of 8 bags, 20 tUSD each, and pays the 0.05 tUSD fee per bag.
3. **Activate bag 1.** A CIP-113 cover lands in the farmer's wallet, and the field's pin is written into the transaction as metadata (label 1863).
4. **Activate bag 2.**
5. **Add weather cover** for both bags: 5 tUSD each if less than 20 mm of rain falls in the farm's area.
6. **Try to move the cover.** The app builds a real transfer. CIP-113 asks the Seedproof script (`41b722d3…31b6`), which refuses. Nothing is signed or sent.
7. **Claim** with the sample photo. The verifier approves and lists its six reasons.
8. **Get paid:** 12 tUSD now, 8 tUSD into vesting, and the cover is burned.
9. **Weather payout:** the verifier's keeper pays the farmer by itself. The farmer does nothing.
10. **Collect** the vested 8 tUSD.
11. **Expire** bag 2's unused cover after its claim window.
12. **Close** the batch: 140 tUSD goes back to the company.

The first five transactions are chained in the mempool: each one spends outputs of earlier ones that are not yet in a block, so all five are sent within about 20 seconds. After that the demo waits only for the contract's own time windows. A demo batch keeps them short: claims open at activation and close after 2 minutes, and vesting takes 1 minute. A real batch keeps its own terms. The weather payout uses the rainfall of a fixed past dry spell, not of the 2-minute demo window (see [Weather cover](#weather-cover)).

**Step by step.** On the **Start** tab, click **Start demo**: the tap funds two new test wallets, and you play both roles by hand on the **Seed company** and **Farmer** tabs, about 25 minutes from start to end:

1. **Seed company:** register a batch of 8 bags (20 tUSD each, 12 paid at once) and print the bag labels.
2. **Farmer:** paste a label (or click "Give to the farmer") and activate cover. Using the same label again is refused: "the bag may be fake".
3. **Claim** a minute later with a photo. The verifier answers with its reasons and a signed verdict.
4. **Get paid:** 12 tUSD at once; 8 tUSD vests over 5 minutes, then **Collect** it.
5. After the claim window, **expire** an unclaimed cover, and the company **closes** the batch to take back what is left.

You can connect your own CIP-30 wallet (Lace, Eternl) on preprod for either role instead of the demo wallets. No wallet settings are needed: collateral is taken from the wallet's ordinary ADA.

## Architecture

In the code the contract and its off-chain module are called `furrow`, the project's working name. The project keeps the layout cardano-init generated. The parts only talk through the blueprint and `.env`, never by importing each other.

```
on-chain/                  Aiken
  validators/furrow.ak       the Seedproof validator, and most of its tests
  lib/furrow/                datum types, bag-code checks, test helpers, shared test vectors
  validators/weather.ak      the weather cover validator, and most of its tests
  lib/weather/               its datum types, test helpers, shared test vectors
off-chain/                 TypeScript and MeshJS
  src/furrow/                transaction builders, bag codes, datum encoding, the devnet end-to-end test
  src/weather/               weather policy builders, the signed-reading message, its devnet test
  src/cip113/                CIP-113 core deployment and cover transactions
  src/deploy.ts              the preprod deployment (resumable)
  deployments/preprod.json   every deployed address, policy ID and UTxO
verifier/                  Node: claim checks and verdicts, weather readings and keeper, demo tap, chain proxy (holds every secret)
frontend/                  Vite + React: the one-click demo, and the seed company and farmer screens
deploy/                    VPS (Ubuntu, Caddy, systemd) and Netlify deployment files
devnet/                    Yaci DevKit, started and stopped by `just test`
spec/furrow.md             the full contract rules
spec/weather.md            the weather cover rules
cip113/README.md           the CIP-113 design: scripts, transactions, risks
```

The verifier also runs the weather keeper, which pays dry-area policies by itself. The app chains transactions in the mempool with Mesh's `after` and `utxosAfter`: it builds the next transaction on the outputs of one that is not yet in a block.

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

A second validator, `weather`, holds weather policies. It has one spend handler with three redeemers: `Payout` (anyone, with a dry reading signed by the Settings verifier key), `Refund` (the company, with a wet reading) and `RefundAfterTimeout` (the company, 60 days after the window). See [Weather cover](#weather-cover) and [spec/weather.md](spec/weather.md).

### Verifier

A small service ([verifier/](verifier/)) that decides claims and signs verdicts with the verifier key in Settings. For each claim it checks on chain that the cover exists and its claim window is open. It reads the field pin from the activation transaction (metadata label 1863). It was on chain before the claim, so it cannot be moved to suit one. With no pin it uses a demo farm at 0.34496, 32.71154, cropland west of Mukono, Uganda. Then it makes six checks:

1. **Photo:** a vision model (Gemini Flash through OpenRouter) says whether the field shows seed that did not sprout.
2. **Rainfall:** total rain over the 14 days before the claim, from [Open-Meteo](https://open-meteo.com) and [NASA POWER](https://power.larc.nasa.gov). It counts as adequate only if both agree; if one source is down, the other decides.
3. **Satellite green-up:** Sentinel-2 images from [Element84 Earth Search](https://earth-search.aws.element84.com/v1) (no key), with clouds masked pixel by pixel. NDVI before planting is compared with the highest value 3 to 8 weeks after. A field that turned green contradicts the claim.
4. **Land cover:** the [ESA WorldCover 2021](https://esa-worldcover.org) map must show cropland (class 40) at the pin.
5. **Photo location:** if the photo has an EXIF GPS tag, it must be within 200 m of the pin. A photo without one is not checked, since many phones and messaging apps remove it.
6. **Claims per batch:** several bags of one batch failing is stronger evidence than one.

The answer gives one plain sentence per check. A claim is approved unless the photo clearly shows sprouts, the rain was too low, the field turned green, the pin is not cropland, the photo was taken far away, or the batch has fewer claims than `MIN_BATCH_CLAIMS` (3 by default; **1 on the demo server**, so one person can finish the journey). A check that cannot run (model down, no rain data, no clear satellite image) says so and does not block. Anything else goes to manual review on a token-protected page. The verdict is valid for 30 minutes and is bound to the photo by its hash. The demo farm's checks are for a fixed past planting, computed once and cached, so a claim with the sample photo answers in about 1 second.

The same service signs weather readings and runs the weather keeper. It also runs the demo tap and forwards only the chain requests the app needs to Demeter, so the API key never reaches a browser. The tap keeps 30 pre-split funding kits, so taps never wait for each other. It answers right after submitting, with the signed transaction, so the browser can chain on it. It funds each wallet once, with limits per IP and per day.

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

### CIP-113 in the app

CIP-113 lets a token carry rules that the chain checks on every move. Most CIP-113 work so far is about regulated assets such as stablecoins and securities. Seedproof is one of the first uses of CIP-113 outside regulated finance: its rule is "never moves", so a cover stays with the farmer until it is paid or expires. The app shows this in four places:

- **Cover certificate:** each cover in the Farmer tab shows its token, the CIP-113 wallet it sits in, and its datum.
- **Try to move this cover:** builds a real transfer against preprod and shows the refusal from the Seedproof script. Nothing is signed or sent.
- **Registry view:** reads the cover token's registry node from preprod: Seedproof is its minting and transfer logic.
- **Lender check** on the Start page: paste a farmer's address and see the farmer's covers. No wallet needed.

## Tests

| What | Where | Count |
|---|---|---|
| Seedproof contract tests: one or more for each rule, and for each way to break it | [on-chain/validators/furrow.ak](on-chain/validators/furrow.ak), [on-chain/lib/furrow/](on-chain/lib/furrow/) | 234 |
| Weather contract tests: each rule of the payout and both refunds, and each way to break it | [on-chain/validators/weather.ak](on-chain/validators/weather.ak), [on-chain/lib/weather/](on-chain/lib/weather/) | 50 |
| Shared CBOR vectors, so TypeScript and Aiken encode datums the same way | `data.test.ts` and `vectors.test.ak` | part of the counts above and below |
| Off-chain unit tests: bag codes, Merkle proofs, signatures, datums, builder checks, CIP-113, vesting lookup, weather datums and builders, chain proxy allow-list | `off-chain/src/**/*.test.ts` | 68 |
| Verifier: decision rule, verdict signatures, chain checks, field pin, photo, two rain sources, NDVI, land cover and EXIF checks with timeouts, weather readings, keeper, tap kits and limits, HTTP API | `verifier/src/*.test.ts` | 82 |
| App: bag labels, saved sessions, wallet network check, step timing, claim requests, one-click demo steps, CIP-113 transfer check | `frontend/src/**/*.test.ts` | 24 |
| Devnet end-to-end: CIP-113 core, settings, register, activate, refused reuse, refused cover transfer, pay with vesting, farmer collects, expire, close | [off-chain/src/furrow/furrow.integration.test.ts](off-chain/src/furrow/furrow.integration.test.ts) | 1 full lifecycle |
| Devnet weather test: issue policies, pay a dry one, refund a wet one | [off-chain/src/weather/weather.integration.test.ts](off-chain/src/weather/weather.integration.test.ts) | 1 |
| Preprod end-to-end: the whole journey against the live contracts through the verifier (tap, register, activate, claim, pay, collect, expire, close) | [verifier/scripts/e2e-preprod.ts](verifier/scripts/e2e-preprod.ts) | run by hand, about 13 minutes |
| Preprod one-click demo: the 12 steps in [Try it](#try-it), including the weather payout by the keeper | [frontend/src/lib/autoplay.ts](frontend/src/lib/autoplay.ts) | run in the app, about 6.5 minutes |
| Mutation check: removes each of 97 Seedproof contract rules one at a time and confirms a test fails | [cip113/onchain/mutation-check.py](cip113/onchain/mutation-check.py) | 97 of 97 caught |
| Mutation check for the weather validator, the same way | [on-chain/weather-mutation-check.py](on-chain/weather-mutation-check.py) | 26 of 26 caught |

`just test` runs the contract tests, the off-chain, verifier and app tests, and then the off-chain tests again on a fresh Yaci devnet, which also runs the two devnet tests. Without a devnet those two are skipped.

## Security

What the contracts guarantee:

- **Every bag is paid for in advance.** Registration fails unless the deposit covers every bag in the batch.
- **One payout per bag.** A bag code works once (a bit in the batch), and paying a claim burns the cover.
- **Covers cannot move.** Every path either mints a cover into the farmer's wallet or burns it, and a transfer is refused (tested on the devnet).
- **Payouts go only to the farmer.** The upfront part goes to the farmer's key, tagged with the cover name. The rest goes to library vesting with the farmer as beneficiary, and the vesting script is fixed when Seedproof is deployed.
- **A pause stops new batches and activations, never claims**, so a pause cannot make farmers miss their claim window.
- **The company cannot leave early.** A batch can only be closed after the last possible claim window has passed.
- **Weather money goes only to the farmer.** A weather policy is fully funded when it is issued. A payout must pay the farmer's key at least the policy's amount, tagged with the policy's own UTxO reference, so one output cannot settle two policies. A pause does not block payouts.
- **Each transaction is pinned down.** Every branch fixes exactly what is minted, and a batch may hold only ada, its batch token and the stablecoin, so extra tokens cannot be slipped in.

Found in our own review and fixed before deployment: the cover-registration approval could be reused. Anyone could re-create the cover's registry node, which blocks every cover transaction, or move a farmer's cover through CIP-113's third-party path. It now requires the real registration mint and refuses to run when any cover is minted or spent. Tests cover both attacks.

Known limits:

- The verifier and the rainfall data are trusted off-chain services. A leaked verifier key could approve false claims, at most one payout per activated bag, until the key is rotated through Settings.
- The company prints the codes, so it could use one before the farmer does. The farmer would see "already used" and can report it, but the contract cannot prevent it.
- Anyone can register a batch under their own key. The app must take the batch ID from the bag and show which company it belongs to.
- Activations and claims of one batch share one UTxO, so only one can happen per block per batch.
- The CIP-113 core has an upgrade key. We deploy the core ourselves, so that key is ours, trusted like the Settings admin.
- On preprod one deployer key is the Settings admin, the fee receiver, the test stablecoin issuer and the CIP-113 upgrade key. Before mainnet these must be separate keys or multisigs.
- Weather readings come from the same trusted verifier. A leaked verifier key could pay out or refund every open weather policy. One reading settles every policy with the same area and window, so the verifier must sign only final totals.
- Nothing on chain checks that a weather policy's farmer holds a real cover: the app takes the farmer's key from the bag's cover. Anyone can create a UTxO at the weather address with any datum, but it can only pay out its own money; the app lists only funded policies of a known company.
- The satellite and land-cover checks look at the field pin the farmer gave at activation. A false pin on real cropland could pass them; the photo's GPS tag, when present, must match the pin.
- Some demo data is fixed, not live. The demo farm's claim checks are for a fixed past planting, and its weather reading is the rainfall of a fixed past dry spell (16 to 29 June 2026), not of the 2-minute demo window. The verifier's claim reasons and its signed reading say so. The sample photos are AI-generated (see [Third-party code](#third-party-code)). Because of this, the demo server is easy to game on purpose: any claim pinned at the demo farm, and any weather policy in the demo area with a window of 10 minutes or less, gets these fixed answers. A production verifier would turn demo mode off and use only live data.
- Neither the Seedproof contracts nor ContractsLibrary and the CIP-113 core (both pre-release) have been audited.

The full lists are in [spec/furrow.md](spec/furrow.md#known-limits) and [spec/weather.md](spec/weather.md#known-limits).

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
| Weather cover | Script hash | `559a8ac0675a038ca9f5e76fdc1f5824f40b706435de057b7682e512` |
| Weather cover | Script address | [`addr_test1wp2e4zkqvadq8r9f7hnklhqltqj0gzmsvs6auptmw6pw2yszlyh9e`](https://preprod.cardanoscan.io/address/addr_test1wp2e4zkqvadq8r9f7hnklhqltqj0gzmsvs6auptmw6pw2yszlyh9e) |
| Weather reference script | UTxO | [`d028807d…21ec2c7e#0`](https://preprod.cardanoscan.io/transaction/d028807d916fe67f550a7b9d0b9ea7761cc23a2aa046dd9315cdde7721ec2c7e) |

The claim verifier key also signs weather readings.

Settings on preprod: fee 0.05 tUSD per bag, and changes take effect 1 hour after they are proposed. tUSD is a test token that only the deployer can mint, not a real stablecoin.

## Run it

You need Node 22+, [Aiken](https://aiken-lang.org) 1.1.24, [just](https://just.systems) and, for the devnet test, [Yaci DevKit](https://devkit.yaci.xyz) 0.12.0 (`npm install -g @bloxbean/yaci-devkit`).

```bash
just build   # compile the contracts and the off-chain code
just test    # contract tests, off-chain tests, then the devnet end-to-end test
```

**The app.** Copy [frontend/.env.example](frontend/.env.example) to `frontend/.env.local` and put in your [Demeter](https://demeter.run) preprod API key, then:

```bash
just frontend   # http://localhost:5173, against preprod
```

The key stays in the local dev server, which forwards only the chain requests the app needs. `VITE_VERIFIER_URL` says which verifier to use (claims and the demo tap).

**Your own verifier** (optional): copy [verifier/.env.example](verifier/.env.example) to `verifier/.env.local`, fill it in, and run `just verifier` (port 8787). It only signs verdicts that the contract accepts if its `VERIFIER_SEED` is the key in Settings. For weather readings and the keeper, set `WEATHER_SCRIPT_HASH` to the weather script hash above; blank turns both off. The keeper has its own wallet (account 1 of the same `MNEMONIC`) and, when it holds less than 30 test ADA, sends it 100 test ADA for fees from the deployer's plain coins, never from the tap's kits.

**Deploying** the verifier and the app: see [deploy/README.md](deploy/README.md).

**The contracts.** To use preprod, copy [off-chain/.env.example](off-chain/.env.example) to `off-chain/.env.local` and fill in a [Demeter](https://demeter.run) preprod API key and a test wallet's mnemonic. `CARDANO_NETWORK` in [.env](.env) chooses the network. `just -f off-chain/Justfile deploy` deploys a fresh copy of everything, and resumes from where it stopped if a step fails.

## Third-party code

Only the Seedproof code was written for this hackathon. These parts come from others:

- The project skeleton, generated by [cardano-init](https://github.com/input-output-hk/cardano-init). Its gift-card example has been removed.
- [ContractsLibrary](https://github.com/input-output-hk/contracts-library) (`contracts-library-aiken` and `@contracts-library/meshjs`, v0.2.0): Settings and Vesting, used as dependencies.
- `off-chain/src/cip113/blueprint.ts`, `scripts.ts`, `template.ts` and `data.ts` are copied from ContractsLibrary v0.2.0's test suite (Apache-2.0). They include the compiled [cip113-programmable-tokens](https://github.com/cardano-foundation/cip113-programmable-tokens) core. `deploy.ts` in the same folder is adapted from the library's deploy script; `covers.ts`, `setup.ts` and `chain.ts` are ours. Details in [cip113/README.md](cip113/README.md#third-party-code).
- Libraries used as dependencies: [MeshJS](https://meshjs.dev), [React](https://react.dev), [Vite](https://vite.dev), [Hono](https://hono.dev), and in the verifier [geotiff](https://geotiffjs.github.io), [proj4](https://github.com/proj4js/proj4js) and [exifr](https://github.com/MikeKovarik/exifr).
- Fonts: [Fraunces](https://github.com/undercasetype/Fraunces) and [IBM Plex Mono](https://github.com/IBM/plex) (SIL Open Font License), bundled through Fontsource.
- Rainfall data: [Open-Meteo](https://open-meteo.com) historical weather API (CC BY 4.0) and [NASA POWER](https://power.larc.nasa.gov).
- Satellite images: Copernicus Sentinel-2 L2A through [Element84 Earth Search](https://earth-search.aws.element84.com/v1). The NDVI check contains modified Copernicus Sentinel data 2026.
- Land cover: [ESA WorldCover 2021](https://esa-worldcover.org) (CC BY 4.0).
- The photo check calls a Gemini model through [OpenRouter](https://openrouter.ai).
- The two sample field photos (`frontend/public/samples/`, `verifier/samples/`) are AI-generated with a Gemini image model, for the demo only. They are not real fields.

## Team

**Cryptonean** (solo): [github.com/Cryptonean](https://github.com/Cryptonean)
