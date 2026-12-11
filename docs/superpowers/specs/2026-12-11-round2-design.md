# Seedproof round 2: one-click demo, weather cover, satellite checks

Date: 11 Dec 2026, approved by the user ("all 3 in parallel"). Deadline: 13 Dec 2026 18:00 UTC.
Builds on `2026-12-11-frontend-verifier-design.md` (still valid). Secrets, commit and deploy rules are unchanged: nothing secret in git or browsers, no commits, no pushes, no deploys without the user.

## Why

Judges will not click through 8 steps that each wait 20-60 s. Photos can be faked, so the verifier must check the farmer's actual land. And the product needs its second feature: automatic weather cover (as ACRE Africa's Replanting Guarantee does off-chain for about 1.7M policies; nothing like it is live on Cardano mainnet).

## Part 1: one click, fast (owner: main session; files: `frontend/`, `off-chain/src/furrow/contract.ts`, `off-chain/src/cip113/covers.ts`, `off-chain/src/chainProxy.ts`)

- "Start demo" runs the whole journey by itself with a narration line, countdown and Cardanoscan link per step; a "step by step" toggle keeps manual mode.
- Mempool chaining with Mesh 2.0.1 `BuildOptions.after` / `knownUtxos` / `utxosAfter` / `outputOf`: send each next tx without waiting for the indexer; show Sent / In block / Confirmed. Resubmit the same bytes every 3 s until accepted. Verify with a smoke test first; fall back to waiting one block per step if Demeter refuses chained txs.
- `FurrowContract` gains optional known UTxOs (`batch`, `cover`), an `after` passthrough, an explicit `from`, and the activation can carry field metadata (below). Off-chain TTLs: activation and pay 90 s.
- Demo batch terms: claims open at activation, claim window 120 s, vesting 60 s, sell-by now + 120 s. Real batches keep their own terms.
- Tap: about 30 pre-split funding kits at the deployer address; each tap spends one kit at once (no queue) and returns `{txHash, cbor}` so the browser can chain on it.
- Field location: the farmer's field pin (or the demo farm) is written into the activation tx as metadata label `1863`: `{ "seedproof": { "field": [lat, lon] } }` (numbers as strings with 5 decimals). It is public and on-chain before any claim.

## Part 2: weather cover (owner: weather agent; files: `on-chain/validators/weather.ak`, `on-chain/lib/weather/`, `off-chain/src/weather/`, `off-chain/src/deploy.ts` additions, `spec/weather.md`)

- One validator `weather` with parameters (settings_policy, settings_name). It reads the Furrow Settings datum (reference input) for the oracle key: `FurrowSettings.params.verifier`. No minting, no shared pool: each policy is its own fully funded UTxO.
- Datum `WeatherPolicy { area: ByteArray (geohash precision 5, ASCII), window_start: Int, window_end: Int (POSIX ms), threshold: Int (tenths of mm), payout_policy, payout_name, payout_amount: Int, farmer: ByteArray (28-byte key hash), company: ByteArray (28-byte key hash) }`.
- Signed message (Ed25519, by the Settings verifier key): `hex("seedproof-weather-v1") ‖ weather_script_hash ‖ blake2b_256(area) ‖ window_start (8 bytes BE) ‖ window_end (8 bytes BE) ‖ rainfall (8 bytes BE, tenths of mm)`.
- `Payout { rainfall, signature }`: signature valid; rainfall < threshold; validity range starts after window_end; an output whose payment credential is the farmer's key holds at least payout_amount of the asset and carries inline datum = this input's OutputReference (stops double satisfaction when a keeper batches). Anyone may submit (keeper). Pause does not block payouts.
- `Refund { rainfall, signature }` or `Refund` after timeout: the company signs and either shows a signed reading with rainfall ≥ threshold, or the range starts after window_end + 60 days.
- Issuing: the company locks one policy UTxO per covered bag (beneficiary = the farmer key hash from the bag's cover), payout e.g. 10 tUSD. The app lists only policies whose company is the connected/known company and whose datum decodes.
- Keeper: the verifier scans the weather address every 30 s; for each policy past window_end it signs the area reading and submits the payout from its own wallet (fees only; the money can only go to the farmer). Demo windows are 2 minutes; the demo farm's reading uses a fixed past dry spell, said plainly in the UI and README.

## Part 3: location and satellite checks (owner: verifier agent; files: `verifier/` only)

- Field location for a claim: read the activation tx's metadata label 1863 (the cover UTxO's tx hash is the activation tx); none → the demo farm (move it from Mukono town to a real cropland point; check with ESA WorldCover class 40).
- Rainfall: Open-Meteo + NASA POWER `PRECTOTCORR` (no key); adequate only if both agree; `-999` = missing.
- Vegetation: Sentinel-2 L2A via Element84 Earth Search STAC + geotiff.js COG reads, SCL cloud mask (classes 4-7 clear), reflectance = DN×0.0001 − 0.1; NDVI before vs 3-8 weeks after planting; "green" contradicts the claim → manual review; no clear scene → "inconclusive" (noted, not blocking). Scenes in parallel, stop after 3-4 clear ones, hard timeout. Demo farm results precomputed and cached like the sample photos.
- Land cover: ESA WorldCover 2021 COG at the field; not cropland → manual review.
- Photo EXIF GPS (if present): more than 200 m from the field → manual review; missing EXIF → no effect.
- Weather endpoint and keeper (Part 2's message format), using the same rainfall sources.
- A claim answer must come back within 25 s (sample photo + demo farm: about 1 s).

## Order and cuts

Priority 1 > 2 > 3. If time runs short, cut NDVI first; keep NASA POWER, WorldCover and EXIF.
