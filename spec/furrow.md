# Seedproof: crop cover that comes with the seed bag

In the code the contract is called `furrow`, the working name, and this spec uses that name for it.

## Problem
Smallholders lose a season to fake or failed seed and to weather, and get nothing, or get paid late with no explanation.

## Main feature: Seed Shield
1. A seed company registers a batch: a Merkle root of one-time bag keys, a deposit in test stablecoin that covers every bag, a payout per bag and a germination window. It pays the protocol fee per bag.
2. The farmer enters the bag code. First use activates cover (a cover token). A used or unknown code is rejected: the bag is likely fake.
3. After 2-3 weeks, if the seed did not sprout, the farmer photographs the rows. (A one-time challenge code in the photo is left for later: it would rule out demo sample photos. The verdict is bound to the photo by its hash.)
4. A committee of three verifiers checks the claim, each with its own evidence. Each member that approves signs.
5. The contract checks that at least 2 of the 3 members signed, then pays from the company's deposit. Part is paid at once, to buy new seed. The rest is locked in library vesting and released to the farmer over time.

Payout split, example: a 20 USD claim pays 12 at once and 8 vests over 4 weeks. The upfront share and the vesting period are set per batch (minutes on devnet, weeks in real use).

Vesting terms: beneficiary is the farmer's key, locker is the seed company's key. The company can recover unclaimed money only after a recovery time months later. The claim validator must check that the vesting output carries the right beneficiary, locker, amount and dates, so a transaction builder cannot redirect it.

Safeguard: bare soil can also mean pests, birds or poor planting. Automatic payout needs good rainfall AND at least N failed claims from the same batch; otherwise the claim goes to manual review.

## Second feature: weather and local-damage cover (reuses the same claim engine)
- Rainfall below the threshold pays the area without a claim.
- Hail or flood on one field: photo claim, same committee verdict (not built yet).
- As built: no shared pool. Each policy is its own fully funded UTxO at the `weather` validator, paid automatically from one signed area reading. Full rules: `spec/weather.md`.

## Contracts
- Own: `furrow` (batch UTxOs and their tokens, the committee vote check, and the cover token's CIP-113 logic).
- CIP-113 core (cardano-foundation/cip113-programmable-tokens, deployed by us): covers are programmable tokens held in the farmer's CIP-113 wallet (the programmable logic base script, staked to the farmer's key).
- Library: Settings (verifier committee keys and quorum, parameters, pause, delayed changes), vesting (part of every claim payout). Weather cover has its own validator (`spec/weather.md`) and uses the same Settings committee.

### Bag codes
The code in a bag is the seed of a one-time Ed25519 key. The batch commits to the public keys: leaf = blake2b_256(0x00 || key), node = blake2b_256(0x01 || left || right). The tree is padded to a power of two; a proof must have exactly as many steps as the tree has levels. Used bits follow the Plutus bitwise layout: bag i is bit i % 8 of the byte counted from the right. Activation signs script hash || batch name || farmer key hash (28 bytes) with the bag key, so the code never appears on-chain and a copied transaction cannot move the cover. The farmer does not sign, so a seed shop can submit for them.

### Settings
One Settings instance, datum `FurrowSettings { params }`: `paused`, `fee_per_bag`, `fee_address`, `stable_policy`, `stable_name`, `verifiers` (list of Ed25519 public keys, the verifier committee), `quorum` (how many members must sign). The deployment uses 3 keys and quorum 2. Changing the committee or the quorum is a normal Settings change, with the same 1-hour notice. Validator parameters: Settings policy and token name, the library vesting script hash (fixed at deploy, so payouts cannot be redirected by a settings change), and the CIP-113 core's registry node policy and programmable logic base hash.

### Verifier committee
Shared by Pay and the weather validator (`on-chain/lib/furrow/committee.ak`). A vote is `Vote { member, signature }`; `member` is an index into `verifiers`. Votes pass when:
- there are at least `quorum` of them, and `quorum` is at least 1;
- members are strictly ascending, so no member (and no key) counts twice;
- every member is an index into `verifiers` (not negative, not past the end);
- every signature is valid for that member's key.

Off-chain, Settings with no keys, a key listed twice, or a quorum outside 1 to the number of keys are refused before anything is built. The contract does not check the Settings content.

Member keys in the deployment: `publicKeyOf(memberSeed(VERIFIER_SEED, i))` for i = 0, 1, 2, where `memberSeed(seed, i)` = blake2b-256(seed ‖ i as 1 byte). Deploy and the verifier service share this derivation.

### Covers (CIP-113)
The cover policy is the core's `issuance_mint` applied to Furrow's hash. Furrow learns it from the cover token's registry node (a reference input): the node whose minting logic is Furrow. The registry only accepts that node's key if it is derived from Furrow's hash. Furrow's withdraw handler is the cover token's minting, transfer and third-party logic; unfracking is off. The cover datum (batch, index, farmer, activation time, `claim_until`) is the inline datum of the cover UTxO.

### Rules
- Register (mint): one batch token named blake2b_256(spent seed UTxO); company signs; deposit >= payout x bags; fee >= fee per bag x bags paid to the fee address, in outputs whose datum is this policy id; stablecoin is the one in Settings; used bitmap all zero; at most 4096 bags; the batch output holds only ada, the batch token and the stablecoin; validity range ends by `sell_by`; not paused.
- Activate (spend batch): validity range at most 1 hour and ending by `sell_by`; unused bit; index below `bag_count` (also for real keys in padding leaves); bag key in the tree at that index; farmer key hash is 28 bytes; signature over script hash, batch and farmer; batch returned unchanged except that bit; one cover token minted under the cover policy into the farmer's CIP-113 wallet (ada and that token only, no other output holds a cover) recording batch, index, farmer, activation time (the range's end) and `claim_until` = activation + `claim_until_ms`; nothing minted under Furrow's policy; not paused.
- Close (spend batch): after `sell_by` + `claim_until_ms`; company signs; batch token burned.
- Pay (spend batch, with the cover spent from the farmer's CIP-113 wallet; the farmer signs, as CIP-113 requires the owner's consent): `votes` from the Settings committee that pass the committee rule over the claim message, the ASCII bytes `seedproof/claim/v1` ‖ script hash ‖ cover name ‖ evidence hash ‖ valid_until (8 bytes, big-endian); the tag means a signature made for anything else cannot pay a claim; range at most 1 hour, starting at or after activation + `claim_from_ms`, ending by the cover's `claim_until` and by `valid_until`; batch returned with exactly `payout_per_bag` stablecoin less and nothing else changed; outputs to the farmer's key whose inline datum is the cover name receive at least `upfront_per_bag` stablecoin and at least the cover's ada; no vesting UTxO is spent; if anything is vested, one output at the vesting script (no stake key) holds exactly that amount, ada and nothing else, with datum beneficiary = farmer, locker = company, start = range end, end = start + `vest_ms`, recovery = end + 180 days; the cover's datum names this bag; the cover token is burned, no output holds a cover, and nothing else is minted. Pause does not apply: a pause must not let claim windows run out.
- Cover logic (withdraw, run by the CIP-113 core whenever a cover is minted, burned or spent): RegisterCovers approves only the one real registration: the transaction mints the registry node's token (the insert), the node pins Furrow as transfer and third-party logic with unfracking off and no global state, no cover is minted, and no cover is spent. Without the mint check, anyone could reuse this approval to re-create the node (blocking every cover transaction) or, through the core's third-party path, move a farmer's cover (found by security review, fixed before the first deployment). FollowBatch needs a Furrow input spent: Activate or Pay fix the cover mint and every cover output. ExpireCover: exactly one cover burned, after its `claim_until`, the farmer signs, its datum names that cover, no output holds a cover; the farmer keeps the cover's ada. A cover can never move: every path burns it.
- Close also requires that the cover logic does not run in the same transaction.
- Field pin (off-chain, not checked by the contract): the app writes the field's location into the activation transaction as metadata label 1863, `{ "seedproof": { "field": ["<lat>", "<lon>"] } }`, numbers as strings with 5 decimals. It is public and on chain before any claim; the verifier reads it from the cover's activation transaction.
- Mint `UseToken`: allowed while a script input holding that token is spent.
- Every spend branch fixes exactly what the policy mints in that transaction, and either fixes the cover mint and every cover output or forbids the cover logic.

## Verifier
The verdict is a set of committee votes, at least `quorum` (2) of the 3 members; the AI never approves alone. The verifier service runs the three members, each with its own key and its own evidence: 0 photo AI (vision model, photo GPS), 1 satellite (Sentinel-2 green-up, land cover, Seed-Lot Index), 2 weather and records (rainfall, claims per batch). A member signs only when it approves. With fewer than 2 approving members the claim goes to manual review. The "good rainfall and several failed claims from one batch" safeguard is the verifier's rule, off-chain: it decides when to sign. As built (`verifier/`): the evidence is blake2b-256(blake2b-256(photo) ‖ batch ‖ bag index ‖ farmer key hash); the verdict is valid for 30 minutes. The field is the pin in the activation's metadata (label 1863); with none, the demo farm (0.34496, 32.71154, cropland west of Mukono), whose results are precomputed for a fixed past planting. Six checks, each given to the farmer as one sentence:
1. Photo (vision model through OpenRouter): blocks if it says sprouted with confidence ≥ 0.7.
2. Rain over the 14 days before the claim, from Open-Meteo and NASA POWER: blocks if the lower of the two is below `MIN_RAIN_MM` (20); one source down, the other decides.
3. Sentinel-2 NDVI (Element84 Earth Search, per-pixel cloud mask): the mean before planting against the highest 3-8 weeks after; a rise of 0.15 or more, or 0.35 or more after, means the field turned green, which blocks.
4. ESA WorldCover 2021 at the pin: anything but cropland (class 40) blocks.
5. Photo EXIF GPS, if present: more than 200 m from the pin blocks.
6. Claims per batch: fewer distinct claimed bags than `MIN_BATCH_CLAIMS` (3; set to 1 on the demo server so one person can finish) blocks.

A check that cannot run (photo model down, no rain data, no clear satellite image, map unreadable, no GPS tag) says so and does not block. A blocked claim is not refused: it goes to manual review, where an admin can approve by hand, but only as member 2; a second approving member is still needed. Pausing Settings stops new batches and activations, never claims. If a member key leaks, the admin replaces it (a delayed Settings change).

## Build order (cut from the bottom)
1. Batch registration and bag activation, with tests.
2. Signed germination claim and split payout (upfront plus vesting), devnet end-to-end test.
3. Preprod deploy, verifier service, camera frontend.
4. README, pitch PDF, demo video.
5. Weather and local-damage cover.
6. Investor shares.

## Known limits
- The verifier committee and weather data are trusted off-chain services.
- GPS can be spoofed; photos are checked by a model with limited accuracy.
- Whoever prints the codes can use one before the farmer does.
- Anyone can register a batch; the app must show whose batch a bag belongs to.
- One batch UTxO means one activation per block per batch.
- Every bag is fully collateralised, which ties up capital.
- The app must take the batch ID from the bag itself. Searching for a batch by Merkle proof would let someone copy a real root into a worthless decoy batch.
- The code tree must be padded to a power of two, or two bags can end up sharing one used-bit.
- Someone watching the mempool can resubmit an activation and shift its recorded time by up to an hour. The farmer cannot be changed.
- The Settings admin can pause activations past `sell_by`. Settings changes take effect 1 hour after they are proposed (fixed at deployment).
- On testnet one deployer key is the stablecoin issuer, the Settings admin, the fee receiver and the CIP-113 upgrade key. Before mainnet these must be separate keys or multisigs.
- Inserting other tokens next to the cover token in the CIP-113 registry re-creates its node; builders must fetch it fresh. Someone paying about 2 ada per insert could make pending cover transactions fail repeatedly.
- Vesting length (`vest_ms`) has no upper bound: the app must show a batch's terms before a farmer relies on them.
- The committee is trusted, and so is the Settings admin who sets its keys and quorum: any `quorum` (2) leaked or replaced keys can approve false claims, up to one payout per activated bag, until the keys are rotated. One leaked key alone cannot.
- In this deployment all three member keys are derived from one seed (`VERIFIER_SEED`) held by one verifier service, so that service is still a single point of trust. Before mainnet each member key must be held by a separate party.
- The contract does not check the Settings content: an admin who lists one key twice, or sets the quorum to 1, lets one key approve alone. The off-chain code refuses a key listed twice; a quorum of 1 is a valid setting and is allowed.
- If the Settings UTxO is closed, no claim can be paid (the committee keys are read from it).
- Claims and activations of one batch share one UTxO: one per block per batch.
- Cover data lives in the cover UTxO, which the CIP-113 core guards. Whoever controls the core's upgrade key can change what the core allows and so redirect payouts. We deploy the core ourselves; that key is as trusted as the Settings admin.
- A registry insert next to the cover token's node re-creates that node UTxO; transactions must fetch it fresh.
- Pay as built spends the cover through the core's transfer path, so the farmer signs. The core's third-party path (Furrow is the third-party logic too) would allow Pay without the farmer, leaving an empty UTxO with the cover's ada in their wallet; not built or tested.

## CIP-113
Covers are non-transferable CIP-113 programmable tokens in the farmer's own CIP-113 wallet. Setup, transactions and risks: `cip113/README.md`.
