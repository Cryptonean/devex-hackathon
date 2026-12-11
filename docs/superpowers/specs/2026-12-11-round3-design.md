# Seedproof round 3: verifier committee, Seed-Lot Index, satellite images, phone access

Date: 11 Dec 2026. Deadline: 13 Dec 2026 18:00 UTC.

Status: built, and deployed on preprod on 11 Dec 2026 (`off-chain/deployments/preprod.json`; the first, single-verifier deployment is archived in `off-chain/deployments/preprod-v1.json`). Where the build differs from the plan, the text says "As built".

## Why

- **A single verifier key is a single point of trust.** The AlphaGrowth Cardano DeFi audit (18 Sep 2026) lists "a single point of failure with no live alternative" as a red flag for oracles. With three verifiers, a fake photo can fool one AI but not the satellite.
- **Bad seed is a lot-level event.** Satellites can see that one seed lot failed while the same rain made neighbouring fields green. That comparison is the Seed-Lot Index: a public seed-quality score per lot, and a claim path that needs no photo.
- **Judges should see the evidence.** Real Sentinel-2 images of the field, before and after planting, make the satellite check believable.
- **Most smallholder farmers have no smartphone or crypto wallet.** A phone menu (USSD style) and a Telegram bot reach them. All channels must be free.

## Parts and files

The work is split into four parts, each with its own files.

| Part | Files |
|---|---|
| A. Committee on chain and off-chain | `on-chain/**`, `off-chain/**`, `spec/furrow.md`, `spec/weather.md` |
| B. Verifier: committee members, Seed-Lot Index, imagery | `verifier/src/*.ts` (not `phone/`), `verifier/scripts/**`, `verifier/samples/**`, `verifier/.env.example`, `verifier/package.json` |
| C. Phone access | `verifier/src/phone/**`, `frontend/src/screens/Phone.tsx`, `frontend/src/components/phone/**`, `frontend/src/lib/phone.ts` |
| D. Frontend for committee, index and imagery | `frontend/**` except part C's files |

Part C is wired into `verifier/src/app.ts`, `verifier/src/server.ts` and `frontend/src/App.tsx` at integration. Commits, pushes and the preprod deploy come after integration. Building the parts spends nothing on preprod.

## A. 2-of-3 verifier committee (validators and off-chain)

### Settings
- In `lib/furrow/state.ak` `Params`, replace `verifier: VerificationKey` with:
  - `verifiers: List<VerificationKey>`;
  - `quorum: Int`.
- The deployment uses 3 keys and quorum 2.
- Rotating the committee is a normal Settings change with the existing 1-hour notice.

### Shared check
New `lib/furrow/committee.ak`:

```
pub type Vote { member: Int, signature: Signature }
pub fn approved(keys: List<VerificationKey>, quorum: Int, message: ByteArray, votes: List<Vote>) -> Bool
```

- `member` indexes `keys`. Members must be strictly ascending, so the same key cannot count twice.
- Every vote must be in range and carry a valid signature.
- The number of votes must be at least `quorum`, and `quorum` must be at least 1.

### Claim payout (`Pay`)
- The redeemer field `verdict: Signature` becomes `votes: List<Vote>`.
- The signed message gets a domain tag. It becomes the ASCII bytes `seedproof/claim/v1` ‖ script hash ‖ cover name ‖ evidence ‖ valid_until (8 bytes, big-endian).

### Weather
New type:

```
pub type Reading { member: Int, rainfall: Int, signature: Signature }
```

- `Payout { readings: List<Reading> }` and `Refund { readings: List<Reading> }`.
- Each reading is signed by its own member over the existing `reading_message(script, area, window_start, window_end, rainfall)`, using that member's own rainfall figure.
- **Payout** needs at least `quorum` readings, with strictly ascending members, all valid, and every rainfall below the policy threshold, with the same comparison as today.
- **Refund** has the same rule, except every rainfall is at or above the threshold.
- `RefundAfterTimeout` is unchanged.

### Tests
Keep every existing property and add:
- 2 valid votes pass;
- 1 vote fails;
- a duplicate member fails;
- members out of order fail;
- an out-of-range member fails;
- a non-member key fails;
- a signature over the old message without the tag fails;
- weather: 2 dry readings pay out; 1 dry plus 1 wet fails; 2 readings from the same member fail.

Both mutation checks (`cip113/onchain/mutation-check.py` for Furrow, and `on-chain/weather-mutation-check.py`) and the test vectors are updated. As built: the mutation checks catch 113 of 113 Furrow rules and 32 of 32 weather rules.

### Off-chain changes
- `verdictMessage(policyId, coverName, evidence, validUntil)` keeps its signature and adds the tag.
- Add `export function memberSeed(seed: string, member: number): string`, which is blake2b-256(seed ‖ member as 1 byte), hex. Deploy and verifier share it.
- Add `export type Vote = { member: number; signature: string }`.
- `FurrowContract.pay({ …, votes: Vote[] })` replaces `verdict`.
- Settings params: `verifiers: string[]; quorum: number`. Update `readFurrowSettings` and the launch code.
- Weather:
  - add `export type Reading = { member: number; rainfall: number; signature: string }`;
  - `payout(policyUtxos, readings: Reading[], …)`;
  - `refund(policyUtxos, readings?: Reading[])`.
- `deploy.ts`:
  - Archive the live record as `deployments/preprod-v1.json`.
  - Then deploy fresh, keeping the CIP-113 core and the tUSD policy from the old record.
  - Settings, Furrow, the cover registration and weather are new.
  - The verifier keys are `publicKeyOf(memberSeed(VERIFIER_SEED, i))` for i = 0, 1, 2, with quorum 2.
  - The summary lists all three keys.
  - The preprod deploy runs once, after integration.

## B. Verifier: committee members, Seed-Lot Index, satellite imagery

### Three members
Each member has its own key, `memberSeed(VERIFIER_SEED, i)`, and its own evidence:

| # | Name | Evidence |
|---|---|---|
| 0 | Photo AI | Gemini photo check (OpenRouter), photo EXIF GPS |
| 1 | Satellite | Sentinel-2 green-up, ESA WorldCover, Seed-Lot Index |
| 2 | Weather and records | Rainfall (Open-Meteo, NASA POWER), claims per batch; the human review desk votes as this member |

**How a member votes:**
- **reject:** any of its checks fails.
- **approve:** none of its checks fails and at least one gives positive evidence of failed seed. Examples:
  - the photo shows unsprouted seed;
  - no green-up;
  - the lot is flagged;
  - rain was adequate and the batch has enough claims.
- **abstain:** otherwise, for example when the photo was skipped or no satellite scene was found.

Only an approving member signs.

**Outcome:**
- A claim is approved when at least 2 members sign and no member rejects. A reject is a veto: the claim goes to manual review, as does a claim with fewer than 2 signatures.
- Admin approval in `/review` signs as member 2 only. A second approving member is still needed. If none exists, the review page says so.

### API shapes (part D reads these)
- **Claim response:** keep the existing fields and add:
  - `committee: { quorum: number; members: MemberVote[] }`;
  - `votes: Vote[]`;
  - `MemberVote = { member: 0|1|2; name: string; vote: "approve"|"reject"|"abstain"; reasons: string[] }`;
  - `decision` stays `"approved"` when `votes.length >= quorum` and no member rejects, else `"manual_review"`.
- **`GET /api/committee`:** `{ quorum, members: [{ member, name, publicKey, evidence: string[] }] }`.
- **`GET /api/weather/reading`:** returns `readings: Reading[]`, one per member that could read:
  - member 0 uses Open-Meteo;
  - member 1 uses NASA POWER;
  - member 2 uses the mean of the sources, and signs only when at least 2 sources are complete.
  - The demo reading keeps its recorded values per source.
- **Keeper:** collects readings, then pays with the readings below the threshold when there are at least `quorum` of them, using the new `payout(…, readings)`.

### Seed-Lot Index
- **The question:** did this lot's fields fail to green up while nearby fields planted in the same season did?
- **Inputs:**
  - Lot fields are the field pins in the activation metadata (label 1863) of the lot's covers.
  - Controls are pins from other lots, plus sample cropland points within 5 km (ESA WorldCover class 40).
- **Per-field green-up** uses the existing NDVI code (`ndvi.ts`).
- **Statuses:**
  - `flagged` when at least 60% of lot fields show no green-up and at least 60% of controls did;
  - `healthy` when most lot fields greened;
  - `too_early` before 3 weeks after activation;
  - `not_enough_fields` below 3 fields with a result;
  - as built, `unclear` otherwise.
- **Score:** 0–100 = 100 × (share of lot fields that greened ÷ share of controls that greened), capped at 100.
- **Pins** are self-declared, so only one field per farmer key counts.
- **Demo lot:** a script (`scripts/make-demo-lots.ts`) precomputes `samples/demo-lots.json` from real Sentinel-2 history of real cropland fields near the demo farm in the 2026 season. The pins are split into lots; the split is simulated and labelled. The demo answers instantly.
  - As built: 18 real cropland fields within 5 km of the demo farm (Mukono, Uganda), with real Sentinel-2 NDVI for a 1 Sep 2026 planting. Demo lot A is flagged (score 0): 0 of its 5 fields greened, while 75% of nearby fields did. Demo lot B is healthy (score 100).
- **`GET /api/lots`:** list. **`GET /api/lots/:batchName`:**
  - `{ batchName, status, score: number|null, fields: FieldResult[], controls: FieldResult[], method: string, demo: boolean, anchorTx: string|null }`;
  - `FieldResult = { lat, lon, greenUp: number|null, before: number|null, after: number|null, status }`.
- **On-chain anchor:** when a lot's status is first computed, the verifier posts a metadata-only tx with label 1864:
  - `{ seedproof: { lot: <batchName>, status, score, fields: n, signer: <member-1 public key>, signature: <member-1 signature over the ASCII tag `seedproof/lot/v1` ‖ lot ‖ status ‖ score (1 byte) ‖ field count (2 bytes)> } }`;
  - rate limit: one per lot per 24 h;
  - its hash is in `anchorTx`. This is the public seed-quality register.
- **Validators:** no change. A flagged lot is positive evidence for member 1, so claims in that lot need no photo. Phone farmers rely on this.

### Satellite imagery
- **`GET /api/imagery?lat=&lon=&plantedAt=`** returns `{ before: Scene|null, after: Scene|null, credit }`:
  - Scenes are picked like the NDVI check picks them.
  - `Scene = { date, sceneId, cloudFree: number, width: 64, height: 64, metresPerPixel: 10, pin: {x, y}, rgb: base64 (width×height×3 bytes, true colour), ndvi: base64 (width×height Int8, NDVI×100, -128 = masked) }`;
  - `credit = "Contains modified Copernicus Sentinel data 2026, processed by Seedproof"`.
- **Sources:** the Sentinel-2 L2A `visual` (TCI) or B04/B08 COGs from Element84 Earth Search, read with the installed `geotiff`. No new dependency.
- **Speed:** precompute images for the demo farm and demo lot fields into `samples/imagery/`, so the demo is instant. Cache live results on disk.

## C. Phone access (free channels only)

**One menu engine** speaks USSD text: replies start with `CON ` (more input) or `END ` (finished). The same engine serves:
1. the in-app phone simulator (frontend), the main demo, which works in every country;
2. a Telegram bot over long polling. It runs only when `TELEGRAM_BOT_TOKEN` is set and needs no public URL. Telegram also lets farmers share a location (field pin) and a photo;
3. the Africa's Talking USSD callback: `POST` form fields `sessionId`, `phoneNumber`, `text`, answered with text/plain. The free sandbox works once the VPS URL exists.

**Menu** (dial `*384*7#`):
1. activate cover (enter the bag code);
2. my covers;
3. report failed seeds (no photo needed; it relies on the satellite member and the Seed-Lot Index);
4. set my field location;
5. help.

Replies are short, with a Cardanoscan link to the transaction.

**Phone wallets:**
- Custodial demo wallets, one per phone number. The verifier signs for the farmer, the way mobile money holds funds.
- The key is derived from the verifier mnemonic, in an account range not used by the tap, keeper or deployer, indexed by a salted hash of the phone number.
- Phone numbers are stored only as salted hashes.
- A phone wallet gets a tap kit on first use.

**Demo bag codes:**
- The verifier keeps a small pool of unused codes from a demo batch it registers itself, from its own company account.
- It tops the pool up when low and shows a code on a "seed bag" card in the simulator.

**Payout reply:** "Paid N tUSD. Cash-out to mobile money: simulated in this demo. Tx …". On the demo field it also says "Demo field: stored past season data."

**Code:**
- `verifier/src/phone/*` exports `mountPhone(app, deps)` and `startTelegram(deps)`, with tests using fakes.
- The frontend part is `screens/Phone.tsx`, which draws a phone with a keypad and a screen.
- Rate limits use the existing `RateLimit`.

## Done means
- `aiken check`, then the off-chain, verifier and frontend tests, and `tsc` in each package, all pass.
- After integration, a fresh preprod deploy, the e2e script and the one-click demo pass.
- The demo should still take about 7 minutes or less.
- README and spec describe exactly what is built, and what is simulated is labelled as simulated.
