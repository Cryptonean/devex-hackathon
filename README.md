# Seedproof

**Crop cover that comes with the seed bag.**

A farmer buys a bag of seed, types the code printed inside it, and is covered. If the seed does not sprout, the farmer reports it and is paid from money the seed company locked on Cardano before the bag was sold. Three verifiers check each claim, each with its own evidence: a photo AI, satellite images, and weather and records. The contract pays only when two of them sign.

Cardano DevX Hackathon 2026 · Team **Cryptonean** · Contracts deployed on **preprod** (a test network, not mainnet)

| | |
|---|---|
| **Team** | Cryptonean (solo), [github.com/Cryptonean](https://github.com/Cryptonean) |
| **Who pays** | Seed companies, per bag sold |
| **How it earns** | A fixed protocol fee per bag, enforced on-chain |
| **Built with** | cardano-init (Aiken, MeshJS, Yaci DevKit), ContractsLibrary Settings and Vesting, CIP-113 programmable tokens |
| **Tests** | 312 contract tests, 84 off-chain, 238 verifier and 133 app tests, two devnet end-to-end tests, a preprod end-to-end run, and checks that each of 113 Seedproof and 32 weather contract rules is caught by a test |

**Contents:** [Try it](#try-it) · [Problem](#the-problem) · [How it works](#how-it-works) · [Committee](#the-verifier-committee) · [Seed-Lot Index](#the-seed-lot-index) · [Weather cover](#weather-cover) · [Phone access](#phone-access) · [Business](#the-business) · [Architecture](#architecture) · [Tools](#how-we-use-cardano-init-and-contractslibrary) · [Tests](#tests) · [Security](#security) · [If something goes wrong](#if-something-goes-wrong) · [Preprod](#preprod-deployment) · [Run it](#run-it) · [Third-party code](#third-party-code)

## Try it

Run the app (see [Run it](#run-it)). No wallet extension and no faucet are needed: the app makes test wallets in your browser and funds them from the verifier's tap.

The app is one page. Scroll down and each section slides up over the one before: **Home**, **Demo**, **Try it yourself**, **Phone** and **Check**. The menu at the top jumps to any of them.

The cover is drawn as the tag tied to a seed bag. It is the CIP-113 token, and every section shows the protocol happening to it: the tag is tied to the farmer, refuses to move, is punched by each verifier that signs, and burns when it pays.

### The demo

On **Home**, click **Watch a real run**. The Demo section tells one recorded live run on preprod in 5 chapters, in about 1½ minutes: lock the money, tie the cover, try to take it (CIP-113 refuses), seed fails and the farmer is paid, season ends. Each chapter is an animation with a short caption and a spoken line (press **Sound**; voice by ElevenLabs). The satellite pictures, rain numbers, photo and seed lot are the run's real evidence, and every chip opens that run's real transaction on Cardanoscan.

To make new transactions yourself, click **Run it live** instead. The app runs the whole journey by itself in about 6½ minutes (our last run: 6 min 29 s, all 13 steps). Every step is a real preprod transaction or a real check, with a Cardanoscan link.

1. **Fund** a seed company wallet and a farmer wallet from the tap: test ADA, and 1,000 tUSD for the company.
2. **Lock the money first:** the company registers a batch of 8 bags, 20 tUSD each, and pays the 0.05 tUSD fee per bag.
3. **Activate bag 1** with its secret code. A CIP-113 cover token lands in the farmer's wallet, and the field's location is written into the transaction as metadata (label 1863).
4. **Activate bag 2.**
5. **Add weather cover** for both bags: 5 tUSD each if less than 20 mm of rain falls in the farm's area.
6. **Try to move the cover.** The app builds a real transfer. CIP-113 asks the Seedproof script (`f762c832…48b5`), which refuses. Nothing is signed or sent.
7. **Claim:** the three committee members vote on the sample photo. Each shows its vote and its reasons.
8. **Get paid:** the contract checks two committee signatures and pays 12 tUSD now and 8 tUSD into vesting. The cover is burned.
9. **Seed-Lot Index:** the demo seed lot's score from satellite data (see [The Seed-Lot Index](#the-seed-lot-index)).
10. **Weather payout:** the verifier's keeper pays the farmer with two dry committee readings. The farmer does nothing.
11. **Collect** the vested 8 tUSD.
12. **Expire** bag 2's unused cover after its claim window.
13. **Close** the batch: 140 tUSD goes back to the company.

The first five transactions are chained in the mempool: each one spends outputs of earlier ones that are not yet in a block, so all five are sent within seconds. After that the demo waits only for the contract's own time windows. A demo batch keeps them short: claims open at activation and close after 2 minutes, and vesting takes 1 minute. A real batch keeps its own terms. The weather payout uses the rainfall of a fixed past dry spell, not of the 2-minute demo window (see [Weather cover](#weather-cover)).

### Other ways in

- **Try it yourself.** Click **Connect wallet** at the top and choose **Use demo wallets**. The tap funds two new test wallets, and you play both roles by hand, switching between **Seed company** and **Farmer**:
  - register a batch, and each bag prints as a tag;
  - activate a bag with its code. The same code used twice is refused: "the bag may be fake". A used bag's tag offers **Try this code again** to show this;
  - claim with a photo, get paid, collect, expire and close.

  It takes about 25 minutes, mostly waiting for time windows.
- **Your own wallet.** **Connect wallet** also lists your CIP-30 wallets (Lace, Eternl) on preprod, for either role. No wallet settings are needed: collateral is taken from the wallet's ordinary ADA. As the seed company your wallet also needs tUSD, which only the demo company wallet gets from the tap.
- **Phone.** In the **Phone** section, dial `*384*7#` on the simulated phone and activate a bag, see your covers, or report failed seeds with no photo. The same menu runs as a Telegram bot: [t.me/SeedProof_bot](https://t.me/SeedProof_bot). See [Phone access](#phone-access).
- **Check.** Four checks you can run without a wallet. A box ticks only when its check passes:
  - **The contract:** read from preprod and compared with the deployment record.
  - **Lender check:** paste a farmer's address to see the farmer's covers.
  - **Prove a payout with Mithril:** paste any payout's tx hash. Your own browser checks the Mithril certificate that Cardano stake pools signed, back to the preprod genesis key, so you trust neither our server, Demeter nor Cardanoscan. Preprod certifies a transaction about 35–45 minutes after it lands, and the check takes about a minute. The same button sits under each payout in the demo and on the farmer's screen.
  - **Seed-Lot Index:** the demo lots, with satellite images of each field.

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
3. **Claim.** After the germination period the farmer reports the failure: with a photo in the app or on Telegram, or with no photo from the phone menu. The three [committee](#the-verifier-committee) members each check their own evidence and vote. Bare soil can also mean birds or poor planting, so a single fooled check is not enough.
4. **Pay.** The contract checks that at least 2 of the 3 members signed, then pays from the company's deposit: part at once to buy new seed, the rest through vesting. The farmer co-signs, and the cover is burned so each bag pays only once. For example, a USD 20 claim could pay 12 now and 8 over four weeks.

Why a smart contract: the farmer does not have to trust the company to set the money aside or to pay. The deposit is locked before the bag is sold, and the rules for paying it out are public.

## The verifier committee

A claim is judged by a committee of three members. Each has its own key and looks at its own evidence:

| # | Member | Its evidence |
|---|---|---|
| 0 | **Photo AI** | The field photo, checked by a Gemini vision model through [OpenRouter](https://openrouter.ai); the photo's EXIF GPS tag against the field pin |
| 1 | **Satellite** | Sentinel-2 green-up of the field, the [ESA WorldCover](https://esa-worldcover.org) land-cover map, and the [Seed-Lot Index](#the-seed-lot-index) |
| 2 | **Weather and records** | Rainfall from [Open-Meteo](https://open-meteo.com) and [NASA POWER](https://power.larc.nasa.gov); the number of claims in the batch |

- **Voting.** Each member votes approve, reject or abstain. It rejects when one of its checks fails, approves when none fails and one shows the seed failed, and abstains otherwise (for example, no photo, or no clear satellite image). Only approving members sign.
- **Payout rule.** A claim is paid only when at least 2 members approve **and** no member rejects. A reject is a veto: the claim goes to manual review.
- **Review desk.** A person can approve a held claim on a token-protected page, but signs only as member 2. Another member must also approve.
- **On chain.** The contract checks the signatures against the three keys and the quorum (2) in Settings. Members must be listed in rising order, so one key cannot count twice. The signed message starts with the tag `seedproof/claim/v1` and covers the script hash, the cover, the evidence hash and an expiry time, so a signature made for anything else cannot pay a claim.
- **Rotation.** The committee keys and the quorum are Settings fields. Changing them is a Settings change with the 1-hour notice.
- **Honest limit.** In this demo one service holds all three member keys, derived from one `VERIFIER_SEED`. That service is still a single point of trust. In production the three members are run by independent parties.

**A real vote.** In the preprod end-to-end run on the current deployment, all three members approved and signed ([pay transaction](https://preprod.cardanoscan.io/transaction/72ec964b7c0f4a94fe1fb0373c6f539cb9761d0fe181263215ee04caf7997c18)). Their reasons:

- **Photo AI:** "seed did not sprout (95% sure)".
- **Satellite:** "no green-up, NDVI 0.10 → 0.08, Sentinel-2", and "cropland on ESA WorldCover".
- **Weather and records:** "enough rain: Open-Meteo 70.7 mm, NASA POWER 176.2 mm".

### The checks

The field is the pin in the activation transaction (metadata label 1863). It was on chain before the claim, so it cannot be moved to suit one. With no pin, the verifier uses a demo farm at 0.34496, 32.71154, cropland west of Mukono, Uganda.

1. **Photo (member 0):** the model says whether the field shows seed that did not sprout. "Sprouted" with 70% confidence or more is a reject.
2. **Photo location (member 0):** if the photo has an EXIF GPS tag, it must be within 200 m of the pin. A photo without one is not checked, since many phones and messaging apps remove it.
3. **Satellite green-up (member 1):** Sentinel-2 images from [Element84 Earth Search](https://earth-search.aws.element84.com/v1) (no key), with clouds masked pixel by pixel. NDVI before planting is compared with the highest value 3 to 8 weeks after. A field that turned green is a reject.
4. **Land cover (member 1):** the ESA WorldCover 2021 map must show cropland (class 40) at the pin.
5. **Rainfall (member 2):** total rain over the 14 days before the claim, from both sources. If the lower total is under 20 mm, the dry weather, not the seed, may be to blame: a reject.
6. **Claims per batch (member 2):** several bags of one batch failing is stronger evidence than one. It counts from `MIN_BATCH_CLAIMS` claims (3 by default; **1 on the demo server**, so one person can finish the journey).

A check that cannot run (model down, no rain data, no clear satellite image) says so and does not block. The verdict is valid for 30 minutes and is bound to the photo by its hash. The demo farm's checks are for a fixed past planting, computed once and cached, so a claim with the sample photo answers in about a second.

## The Seed-Lot Index

One failed bag can be bad luck. A failed lot is bad seed. The Seed-Lot Index compares the fields sown from one seed lot with nearby fields from the same season, after the same rain.

- **The rule.** A lot is **flagged** when at least 60% of its fields did not green up while at least 60% of nearby fields did. The score is 0 to 100: the share of the lot's fields that greened, against the share of nearby fields that did.
- **What it is for.** A flagged lot counts as evidence for the Satellite member, so a claim in that lot needs no photo. This is what lets a farmer claim from a basic phone.
- **A public register.** Results are anchored on preprod as metadata label 1864, signed by the Satellite member's key: a public seed-quality register.
- **Real batches** (not the demo lots) show "too early" until 3 weeks after planting.
- **Field pins are self-declared.** Only one field per farmer key counts.

**Demo data.** 18 real cropland fields within 5 km of the demo farm (Mukono, Uganda), with real Sentinel-2 NDVI for a planting on 1 September 2026.

- Demo lot A is **flagged** (score 0 of 100): 0 of its 5 fields greened, while 75% of nearby fields did.
- Demo lot B is **healthy** (score 100 of 100).
- The green-up values are real. The split of the fields into lots is simulated, and the app and the data say so.

### Satellite images

The app shows real Sentinel-2 true-colour images of the field before and after planting: a 64 × 64 pixel crop at 10 m per pixel, with a green-up (NDVI) heat map, the field pin and the date of each scene. They appear with the claim in the demo, on the farmer's cover card, and for each field of the Seed-Lot Index in the **Check** section. Contains modified Copernicus Sentinel data 2026.

## Weather cover

The second feature pays the farmer when the rain fails, with no claim at all. It follows ACRE Africa's Replanting Guarantee, which bundled drought cover with seed in East Africa, with about 1.7 million policies from 2014 to 2017 ([GIIF project page](https://globalinclusiveinsuranceforum.org/project/acresyngenta-foundation-sustainable-agriculture-kenya-rwanda-tanzania)). The rules are in [spec/weather.md](spec/weather.md).

- The company locks one fully funded UTxO per policy at the `weather` validator. Its datum names the area (a precision-5 geohash, about 5 km × 5 km), the time window, the rain threshold, the payout and the farmer.
- After the window, each committee member signs its own rainfall reading for that area and window: member 0 the Open-Meteo total, member 1 the NASA POWER total, member 2 the mean. Member 2 signs only when at least 2 sources are complete.
- A payout needs readings from 2 of the 3 members, each signed over its own figure, and all below the threshold. Then anyone may submit it. The verifier's keeper checks the weather address every 30 seconds and does this from its own wallet, paying only the fee. The contract sends the money only to the farmer's key, tagged with the policy's own UTxO reference, so one output cannot settle two policies.
- If it rained enough, the company takes the money back with 2 wet readings, or without any reading 60 days after the window.

The demo area `s8p3b` (around the demo farm) is real, but a 2-minute demo window has no rainfall of its own. For it the members sign the real rainfall of a fixed past dry spell there, 16 to 29 June 2026, and the reading says so.

## Phone access

Many smallholders have a basic phone, not a smartphone with a crypto wallet. Seedproof reaches them through free channels only. All three use the same menu:

1. **An in-app phone simulator** (the **Phone** section). Dial `*384*7#` and use the menu:
   1. cover my seed bag (type the bag code);
   2. my covers;
   3. my seeds failed (no photo needed: the Satellite member and the Seed-Lot Index carry the claim);
   4. set my field;
   5. how it works.
2. **A Telegram bot, [t.me/SeedProof_bot](https://t.me/SeedProof_bot).** It works on any phone, anywhere. The same menu as buttons in words: 🌱 Cover my seed bag, 📋 My covers, 💸 My seeds failed, 📍 Share my field. "🎁 Use a demo bag" covers a bag in one tap, on the demo farm unless a field is set, so its rain cover pays a few minutes later. The farmer can also send a photo with a claim.
3. **The Africa's Talking USSD callback** (`/api/phone/at`). It is free in their sandbox simulator and needs the hosted verifier's URL.

- **Phone wallets** are custodial demo wallets that the service holds for the farmer, the way mobile money holds funds. Phone numbers are stored only as salted hashes.
- **Rain cover by phone.** A bag activated by phone or Telegram with a field location also gets rain cover from the demo seed company: 5 tUSD if under 20 mm of rain falls in the field's area. On the demo farm the window is 2 minutes and uses the recorded past dry spell, so the keeper pays it about 3–4 minutes after activation; on a real field the window is 14 days.
- **Payout message.** When the keeper pays a Telegram farmer's rain cover, the bot messages them: "Rain cover paid: 5 tUSD sent to your Seedproof wallet automatically, because rain in your area was under 20 mm. Tx …". Phone-menu farmers see it in the activation reply and their wallet: USSD has no free way to send a message later.
- **What is simulated.** Cash-out to mobile money is simulated. A phone claim at the demo farm uses the stored 2026 season data. No paid SMS or WhatsApp is used.

## The business

**Who pays.** The seed company, per bag. Counterfeits take its sales and damage its name. A bag with a code the farmer can check, and a payout behind it, is a reason to buy the genuine one.

**How it earns.** A fixed protocol fee per bag, paid in the stablecoin when a batch is registered. The contract refuses a registration that does not pay it. The amount is a protocol setting (0.05 tUSD per bag on preprod).

**The stablecoin.** It is a Settings field, so for mainnet tUSD becomes a real stablecoin such as USDCx or USDM with a Settings change, not a code change.

**When it covers its costs.** Assumed numbers, not measured ones: at USD 0.05 per bag, one million bags a year earns USD 50,000. If running the verifier and the app costs USD 2,000 a month, the protocol covers its costs at 480,000 bags a year.

**Why now.** Phone cameras, vision models and free satellite data make a failed field cheap to check, and Cardano can hold the payout money in the open for a small fee. The AlphaGrowth "Cardano DeFi Ecosystem Audit" (18 September 2026) scores Cardano's risk-management and insurance category 45 out of 100. It found one early-stage parametric insurance provider and says "risk transfer capacity is not yet material". Seedproof adds risk transfer to one of the weakest categories in the audit.

**Regulation.** In most countries a licensed insurer would have to front this product. Seedproof is the protocol underneath, not the insurer.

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

A second validator, `weather`, holds weather policies. It has one spend handler with three redeemers: `Payout` (anyone, with dry readings from at least 2 committee members), `Refund` (the company, with wet readings from at least 2 members) and `RefundAfterTimeout` (the company, 60 days after the window). See [Weather cover](#weather-cover) and [spec/weather.md](spec/weather.md).

### Verifier

A small service ([verifier/](verifier/)) that runs the three committee members. For each claim it checks on chain that the cover exists and its claim window is open, reads the field pin, runs the [checks](#the-checks) and returns each member's vote and reasons, with the approving members' signatures. It also:

- signs the members' weather readings and runs the weather keeper (its own fee wallet);
- works out the Seed-Lot Index and anchors results on chain (label 1864, from a second fee wallet);
- serves the satellite images;
- runs the phone menu, the Telegram bot and the Africa's Talking callback;
- runs the demo tap and forwards only the chain requests the app needs to Demeter, so the API key never reaches a browser.

The tap keeps 30 pre-split funding kits, so taps never wait for each other. It answers right after submitting, with the signed transaction, so the browser can chain on it. It funds each wallet once, with limits per IP and per day.

### Off-chain

`FurrowContract` in [off-chain/src/furrow/contract.ts](off-chain/src/furrow/contract.ts) builds every transaction: `registerBatch`, `activate`, `pay` (with the committee `votes`), `expireCover`, `closeBatch`. `WeatherContract` builds `issue`, `payout` (with the members' `readings`) and `refund`. They use the ContractsLibrary MeshJS parts for Settings and Vesting. The datum encoders in TypeScript and the decoders in Aiken are checked against the same CBOR test vectors.

## How we use cardano-init and ContractsLibrary

**cardano-init.** The repository's first commit is the generated project (Aiken, MeshJS, Yaci DevKit, with `--contracts-library`). We kept its rules: the blueprint and `.env` are the only links between parts, every part has `build`, `test` and `clean`, and `just test` starts a throwaway devnet and runs the end-to-end tests against it. The generated gift-card example was removed once Seedproof replaced it.

**ContractsLibrary** (`contracts-library-aiken` and `@contracts-library/meshjs`, both pinned at v0.2.0):

| Block | How Seedproof uses it |
|---|---|
| **Settings** | Holds the protocol fee, the fee address, the stablecoin, the three committee keys and the quorum, and the pause switch. Seedproof reads it as a reference input when a batch is registered, a bag is activated and a claim is paid; the weather validator reads it for payouts and refunds with readings. Changes take effect only 1 hour after they are proposed, so nobody can change the fee or the committee without notice. |
| **Vesting** | The later part of every payout goes into a library vesting contract. Seedproof checks the vesting output exactly: the farmer as beneficiary, the company as locker, start and end times, and a recovery date. The vesting script hash is fixed when Seedproof is deployed, so a settings change cannot redirect payouts. |
| **CIP-113** (from the library's test suite) | Covers are CIP-113 programmable tokens. We deploy the CIP-113 core ourselves, and Seedproof is the cover token's minting and transfer logic. Details in [cip113/README.md](cip113/README.md). |

### CIP-113 in the app

CIP-113 lets a token carry rules that the chain checks on every move. Most CIP-113 work so far is about regulated assets such as stablecoins and securities. Seedproof is one of the first uses of CIP-113 outside regulated finance: its rule is "never moves", so a cover stays with the farmer until it is paid or expires. The app shows this throughout: the cover is drawn as a tag that never leaves the farmer, and **CIP-113** is written large on the first screen. In detail:

- **Refused transfer in the demo:** a buyer tries to take the cover. The animation follows the real check: the transfer passes the logic base and the registry, then the Seedproof script refuses it.
- **Cover certificate:** each cover on the farmer's screen has a **CIP-113 details** section with its token, the CIP-113 wallet it sits in, and its datum.
- **Try to move this cover:** builds a real transfer against preprod and shows the refusal from the Seedproof script. Nothing is signed or sent.
- **Registry view:** reads the cover token's registry node from preprod: Seedproof is its minting and transfer logic.
- **Lender check** in the Check section: paste a farmer's address and see the farmer's covers. No wallet needed.

## Tests

| What | Where | Count |
|---|---|---|
| Contract tests for Seedproof and weather: one or more for each rule and for each way to break it, including the committee rule (2 votes pass, 1 fails, a repeated, out-of-order, unknown or out-of-range member fails, a signature without the tag fails) | [on-chain/validators/](on-chain/validators/), [on-chain/lib/](on-chain/lib/) | 312 |
| Shared CBOR vectors, so TypeScript and Aiken encode datums the same way | `data.test.ts` and `vectors.test.ak` | part of the counts above and below |
| Off-chain unit tests: bag codes, Merkle proofs, signatures, committee votes and member keys, datums, builder checks, CIP-113, vesting lookup, weather readings and builders, chain proxy allow-list | `off-chain/src/**/*.test.ts` | 84 (plus the 2 devnet tests below, skipped when no devnet runs) |
| Verifier: committee votes and decision rule, verdict signatures, chain checks, field pin, photo, rain, NDVI, land cover and EXIF checks, Seed-Lot Index, satellite images, weather readings, keeper, phone menu, phone wallets, Telegram and Africa's Talking, tap kits and limits, HTTP API | `verifier/src/**/*.test.ts` | 238 |
| App: bag labels, saved sessions, wallet network check, claim requests, committee votes, seed lots, satellite images, phone simulator, one-click demo steps, the recorded-run replay, the demo chapters' timing and evidence, Mithril payout proof, CIP-113 transfer check | `frontend/src/**/*.test.ts` | 133 |
| Devnet end-to-end: CIP-113 core, settings, register, activate, refused reuse, refused cover transfer, pay with committee votes and vesting, farmer collects, expire, close | [off-chain/src/furrow/furrow.integration.test.ts](off-chain/src/furrow/furrow.integration.test.ts) | 1 full lifecycle |
| Devnet weather test: issue policies, pay a dry one, refund a wet one | [off-chain/src/weather/weather.integration.test.ts](off-chain/src/weather/weather.integration.test.ts) | 1 |
| Preprod end-to-end: the whole journey against the current deployment through the verifier (tap, register, activate, committee claim, pay, collect, expire, close) | [verifier/scripts/e2e-preprod.ts](verifier/scripts/e2e-preprod.ts) | run by hand, 12.5 minutes; links in [Preprod deployment](#preprod-deployment) |
| Preprod one-click demo: the 13 steps in [Try it](#try-it), including the weather payout by the keeper | [frontend/src/lib/autoplay.ts](frontend/src/lib/autoplay.ts) | run in the app |
| Mutation check: removes each Seedproof contract rule one at a time and confirms a test fails | [cip113/onchain/mutation-check.py](cip113/onchain/mutation-check.py) | 113 of 113 caught |
| Mutation check for the weather validator, the same way | [on-chain/weather-mutation-check.py](on-chain/weather-mutation-check.py) | 32 of 32 caught |

`just test` runs the contract tests, the off-chain, verifier and app tests, and then the two devnet tests on a fresh Yaci devnet. Without a devnet those two are skipped.

## Security

What the contracts guarantee:

- **Every bag is paid for in advance.** Registration fails unless the deposit covers every bag in the batch.
- **One payout per bag.** A bag code works once (a bit in the batch), and paying a claim burns the cover.
- **No payout without 2 of 3 committee signatures.** Each signature must come from a different committee member in Settings and cover this claim's tagged message, which names the script, the cover, the evidence and an expiry time.
- **Covers cannot move.** Every path either mints a cover into the farmer's wallet or burns it, and a transfer is refused (tested on the devnet, and shown against preprod in the app).
- **Payouts go only to the farmer.** The upfront part goes to the farmer's key, tagged with the cover name. The rest goes to library vesting with the farmer as beneficiary, and the vesting script is fixed when Seedproof is deployed.
- **A pause stops new batches and activations, never claims**, so a pause cannot make farmers miss their claim window.
- **The company cannot leave early.** A batch can only be closed after the last possible claim window has passed.
- **Weather money goes only to the farmer.** A weather policy is fully funded when it is issued. A payout needs dry readings from 2 members and must pay the farmer's key at least the policy's amount, tagged with the policy's own UTxO reference, so one output cannot settle two policies. A pause does not block payouts.
- **Each transaction is pinned down.** Every branch fixes exactly what is minted, and a batch may hold only ada, its batch token and the stablecoin, so extra tokens cannot be slipped in.

Found in our own review and fixed before the first deployment: the cover-registration approval could be reused. Anyone could re-create the cover's registry node, which blocks every cover transaction, or move a farmer's cover through CIP-113's third-party path. It now requires the real registration mint and refuses to run when any cover is minted or spent. Tests cover both attacks.

Known limits:

- **The committee is trusted.** Any 2 leaked or replaced member keys could approve false claims, at most one payout per activated bag, or pay out or refund every open weather policy, until the keys are rotated through Settings. One leaked key alone cannot.
- **In this demo one service holds all three member keys**, derived from one `VERIFIER_SEED`, so it is still a single point of trust. In production each member is run by an independent party.
- The contract does not check the Settings content: an admin who lists one key twice, or sets the quorum to 1, lets one key approve alone. The off-chain code refuses a key listed twice.
- The company prints the codes, so it could use one before the farmer does. The farmer would see "already used" and can report it, but the contract cannot prevent it.
- Anyone can register a batch under their own key. The app must take the batch ID from the bag and show which company it belongs to.
- Activations and claims of one batch share one UTxO, so only one can happen per block per batch.
- The CIP-113 core has an upgrade key. We deploy the core ourselves, so that key is ours, trusted like the Settings admin.
- One weather reading settles every policy with the same area and window, so members must sign only final totals. If only two members can read and they disagree, a policy waits for the third reading or the 60-day timeout.
- Nothing on chain checks that a weather policy's farmer holds a real cover: the app takes the farmer's key from the bag's cover. Anyone can create a UTxO at the weather address with any datum, but it can only pay out its own money; the app lists only funded policies of a known company.
- The satellite and land-cover checks look at the field pin the farmer gave at activation. Pins are self-declared. A false pin on real cropland could pass them; the photo's GPS tag, when present, must match the pin.
- Phone wallets are custodial: the verifier holds their keys, like mobile money.
- Some demo data is fixed, not live. The demo farm's claim checks are for a fixed past planting, its weather reading is the rainfall of a fixed past dry spell (16 to 29 June 2026), the split of demo fields into seed lots is simulated, and cash-out to mobile money is simulated. The verifier's reasons, its signed readings and the app say so. The sample photos are AI-generated (see [Third-party code](#third-party-code)). Because of this, the demo server is easy to game on purpose: any claim pinned at the demo farm, and any weather policy in the demo area with a window of 10 minutes or less, gets these fixed answers. A production verifier would turn demo mode off and use only live data.
- Neither the Seedproof contracts nor ContractsLibrary and the CIP-113 core (both pre-release) have been audited.

The full lists are in [spec/furrow.md](spec/furrow.md#known-limits) and [spec/weather.md](spec/weather.md#known-limits).

## If something goes wrong

- **Who can pause.** The Settings admin key. A pause is a Settings change.
- **What a pause does.** It stops new batches and new bag activations. It never blocks paying a claim, expiring a cover, closing a batch, or weather payouts and refunds, so no farmer misses a claim window because of a pause.
- **The 1-hour notice.** Every Settings change, a pause included, takes effect 1 hour after it is proposed (`proposeFurrowParams`, then `applyFurrowParams`, in [off-chain/src/furrow/settings.ts](off-chain/src/furrow/settings.ts)). Farmers and companies can see a change coming, and nobody can change the fee or the committee overnight. It also means a pause is not instant.
- **A leaked committee key.** One key alone cannot pay a claim. The admin proposes new committee keys (and, if needed, a new quorum) in Settings; 1 hour later they replace the old ones, and the verifier signs with the new keys.
- **A wrong vote.** A single reject sends the claim to a person on the review desk, and nothing is paid without 2 signatures.
- **One key, several roles.** On preprod the deployer key is the Settings admin, the fee receiver, the tUSD issuer and the CIP-113 upgrade key. Before mainnet these must be split into separate keys or multisigs.

## Preprod deployment

The current deployment is the committee version, deployed on 11 December 2026 with `just -f off-chain/Justfile deploy`. Every UTxO reference is in [off-chain/deployments/preprod.json](off-chain/deployments/preprod.json). The CIP-113 core, the Vesting script and tUSD are the same as in the first deployment; Settings, Seedproof, the cover token and the weather validator are new.

| What | Kind | Value |
|---|---|---|
| Seedproof (batches, their tokens, cover logic) | Policy ID / script hash | `f762c8325aa4ef5ead343aa3d401c0d5e186c6e1e0f0c5cdd90b48b5` |
| Seedproof | Script address | [`addr_test1wrmk9jpjt2jw7h4dxsa284qpcr27rpkxu8s0p3wdmy953dgkh6hy5`](https://preprod.cardanoscan.io/address/addr_test1wrmk9jpjt2jw7h4dxsa284qpcr27rpkxu8s0p3wdmy953dgkh6hy5) |
| Seedproof reference script | UTxO | [`f79bc32d…e9a4a2#0`](https://preprod.cardanoscan.io/transaction/f79bc32d0d588ccce226ad394d0f48db0f97283d492ac867fe0f3df0a7e9a4a2) |
| Cover token (CIP-113) | Policy ID | `affb40a126e3f3c0cac31b312e973268dffe39c58d4279ea159cc84e` |
| Settings (ContractsLibrary) | Policy ID | `393d0caf4ebfea798eb3c10c00759d057db1588c7662142b0290862b` |
| Settings | Script address | [`addr_test1wqun6r90f6l757vwk0qscqr4n5zhmv2c33mxy9ptq2ggv2cp5zmmn`](https://preprod.cardanoscan.io/address/addr_test1wqun6r90f6l757vwk0qscqr4n5zhmv2c33mxy9ptq2ggv2cp5zmmn) |
| Vesting (ContractsLibrary) | Script hash | `22de5b9b3db7c2e9f7cef943d5c8a6e667193114328c9676276a8bb1` |
| CIP-113 programmable logic base | Script hash | `21eae4e98a24bb6eb826e3f33830c37a7d090bca38610bf6b8fe774d` |
| CIP-113 registry | Policy ID | `4fe32baabf03912a4781316789cb3a2ff9369d8996d6fba78ffe2770` |
| Test stablecoin tUSD (6 decimals) | Policy ID | `5d935634b8d2bc83277a3b09490d103d400227e5b860e1e7766a5a3b` |
| Committee member 0, Photo AI | Ed25519 public key | `0fa1e5ab9f4c9060d0a75103533346e92aa27d220ab71d9c7938176264db91a5` |
| Committee member 1, Satellite | Ed25519 public key | `d7b6ddff5882f2e405daa5ab9f23b2cf7e4b3a303446102be26b42ca1bf60bcc` |
| Committee member 2, Weather and records | Ed25519 public key | `5e298148d777e34713347a2cb808742291d5940a0c3af0d434ba5e7df7a02d40` |
| Committee quorum | | 2 of 3 |
| Weather cover | Script hash | `cd8e9f79c27dce86ccb467650cee6cc35dc69f16d4847914c5f639ed` |
| Weather cover | Script address | [`addr_test1wrxca8mecf7uapkvk3nk2r8wdnp4m35lzm2gg7g5chmrnmg5h55hu`](https://preprod.cardanoscan.io/address/addr_test1wrxca8mecf7uapkvk3nk2r8wdnp4m35lzm2gg7g5chmrnmg5h55hu) |
| Weather reference script | UTxO | [`da9e7556…945d5b#0`](https://preprod.cardanoscan.io/transaction/da9e7556ba80bb04b3cec13aae5286e4a567e657e0738021e6c8c2633e945d5b) |

The committee keys sign claim votes, weather readings and Seed-Lot Index anchors. Settings on preprod: fee 0.05 tUSD per bag, and changes take effect 1 hour after they are proposed. tUSD is a test token that only the deployer can mint, not a real stablecoin.

**End-to-end run on this deployment** ([verifier/scripts/e2e-preprod.ts](verifier/scripts/e2e-preprod.ts), 12.5 minutes):

| Step | Transaction |
|---|---|
| Tap: fund the two wallets | [`17e4f979…94a8`](https://preprod.cardanoscan.io/transaction/17e4f979477497c22532fb1e16be94676743c516137226522e03d95bdda094a8) |
| Register a batch | [`20df1a1a…db10`](https://preprod.cardanoscan.io/transaction/20df1a1a27620ce71b2d07220af4e1d61b52b7ae83b44a215fbcd7821d26db10) |
| Activate bag 0 | [`a63a7290…79cc`](https://preprod.cardanoscan.io/transaction/a63a7290eabdc970c1cc2203aba5b0a785d931c30758e7828d7fb32be32379cc) |
| Activate bag 1 | [`1f8e455b…f996`](https://preprod.cardanoscan.io/transaction/1f8e455b5e83117df4a37adfc3db6360ba0d0590174edaa5f097f16e3ebaf996) |
| Pay the claim with committee votes (3 of 3 signed) | [`72ec964b…7c18`](https://preprod.cardanoscan.io/transaction/72ec964b7c0f4a94fe1fb0373c6f539cb9761d0fe181263215ee04caf7997c18) |
| Collect the vested part | [`c99c1b07…7cfc`](https://preprod.cardanoscan.io/transaction/c99c1b071a8ff2a48f1c5dcb467ef2e2964306a8f2539e495d2a380a08477cfc) |
| Expire bag 1 | [`e4c4a8ae…c7cf`](https://preprod.cardanoscan.io/transaction/e4c4a8ae0ac9b197aaccae4f8a5c98a1b10dd35aee27483027ce2c018155c7cf) |
| Close the batch | [`c7fb24b6…8434`](https://preprod.cardanoscan.io/transaction/c7fb24b64bca8c4c6e55a34637be035f354a2e4a81378db6d5864f40f57a8434) |

**First deployment.** The first version, with a single verifier key, is archived in [off-chain/deployments/preprod-v1.json](off-chain/deployments/preprod-v1.json) (Seedproof `41b722d3bbc581ddd5ea2462cc8cabcb5eb2664c1b6788f36ce231b6`). Its transactions stay on preprod as history.

## Run it

You need Node 22+, [Aiken](https://aiken-lang.org) 1.1.24, [just](https://just.systems) and, for the devnet tests, [Yaci DevKit](https://devkit.yaci.xyz) 0.12.0 (`npm install -g @bloxbean/yaci-devkit`).

```bash
just build   # compile the contracts, the off-chain code, the verifier and the app
just test    # contract, off-chain, verifier and app tests, then the devnet tests
```

**The app.** Copy [frontend/.env.example](frontend/.env.example) to `frontend/.env.local` and put in your [Demeter](https://demeter.run) preprod API key, then:

```bash
just frontend   # http://localhost:5173, against preprod
```

The key stays in the local dev server, which forwards only the chain requests the app needs. `VITE_VERIFIER_URL` says which verifier to use (claims, the demo tap, seed lots, images and the phone menu).

**Your own verifier** (optional): copy [verifier/.env.example](verifier/.env.example) to `verifier/.env.local`, fill it in, and run `just verifier` (port 8787). Its votes and readings count on chain only if the three member keys derived from its `VERIFIER_SEED` are the committee keys in Settings. For weather readings and the keeper, set `WEATHER_SCRIPT_HASH` to the weather script hash above; blank turns both off. The keeper (account 1 of the same `MNEMONIC`) and the Seed-Lot Index anchors (account 2) have their own fee wallets, topped up from the deployer's plain coins, never from the tap's kits. For phone access set `PHONE_SALT`; `TELEGRAM_BOT_TOKEN` and `AT_CALLBACK_KEY` turn on the Telegram bot and the Africa's Talking callback.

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
- Satellite images: Copernicus Sentinel-2 L2A through [Element84 Earth Search](https://earth-search.aws.element84.com/v1). The NDVI check, the Seed-Lot Index and the field images contain modified Copernicus Sentinel data 2026.
- Land cover: [ESA WorldCover 2021](https://esa-worldcover.org) (CC BY 4.0).
- The photo check calls a Gemini model through [OpenRouter](https://openrouter.ai).
- Phone channels: the Telegram Bot API and the Africa's Talking USSD sandbox.
- The two sample field photos (`frontend/public/samples/`, `verifier/samples/`) are AI-generated with a Gemini image model, for the demo only. They are not real fields.

## Team

**Cryptonean** (solo): [github.com/Cryptonean](https://github.com/Cryptonean)
