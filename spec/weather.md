# Seedproof weather cover

The second feature: if too little rain falls on the farmer's area during the covered window, the farmer is paid automatically, without a claim. Code: `on-chain/validators/weather.ak`, `on-chain/lib/weather/`, `off-chain/src/weather/`.

## Actors
- **Company** (seed company or insurer): issues and funds policies, and takes back the money when it rained enough.
- **Farmer**: the beneficiary, named by payment key hash. Does nothing to get paid.
- **Oracle**: the Furrow verifier key in the Settings datum (`FurrowSettings.params.verifier`). It signs rainfall readings.
- **Keeper**: anyone who submits a payout. The verifier service runs one: it checks the weather address every 30 s and pays every policy past its window when the reading is dry. It pays only the fee.

## Assets
- One UTxO per policy at the `weather` script, holding the payout (the Settings stablecoin, e.g. 10 tUSD) and its ada. No minting, no shared pool: every policy is fully funded.
- Datum `WeatherPolicy { area, window_start, window_end, threshold, payout_policy, payout_name, payout_amount, farmer, company }`. `area` is a precision-5 geohash in ASCII (about 5 km × 5 km); times are POSIX ms; `threshold` is in tenths of mm; `farmer` and `company` are 28-byte key hashes.

## Validator
`weather(settings_policy, settings_name)`, spend only. It reads the Settings UTxO (a reference input) for the oracle key.

### Signed reading
The oracle signs, with Ed25519:

`"seedproof-weather-v1" ‖ weather script hash ‖ blake2b_256(area) ‖ window_start ‖ window_end ‖ rainfall`

each number as 8 bytes big-endian, rainfall in tenths of mm over the window. The script hash stops a reading from being used at another deployment.

### Rules
- **Payout { rainfall, signature }** (anyone may submit): the reading is signed by the oracle for this policy's area and window; rainfall < threshold; the validity range starts after `window_end`; one output pays the farmer's payment key (any stake part) at least `payout_amount` of the payout asset and at least the policy UTxO's ada, with inline datum = the policy's own `OutputReference`. The tag stops double satisfaction: a keeper paying two policies of one farmer in one transaction needs two outputs. Pause does not block payouts.
- **Refund { rainfall, signature }**: the company signs; the reading is signed by the oracle for this area and window; rainfall ≥ threshold.
- **RefundAfterTimeout**: the company signs; the validity range starts more than 60 days after `window_end`. No reading, and no Settings needed.

## Transactions (off-chain, `WeatherContract`)
- `issue(policies)`: the company's wallet locks one policy UTxO per entry, paid in the Settings stablecoin.
- `findPolicies(filter)`: policies whose datum decodes, by company, farmer or area, with a `funded` flag. Apps list only policies of the connected or known company.
- `payout(policyUtxos, reading)`: same area and window; each farmer gets the whole policy UTxO, tagged with its reference.
- `refund(policyUtxos, reading?)`: with a wet reading, or without one after the timeout.

## Known limits
- The oracle (the verifier service and its rainfall sources) is trusted. A leaked verifier key can pay every open policy or refund every one; the Settings admin rotates it with a delayed change.
- The oracle signs only the area and window, not the policy: one reading settles every policy with that area and window. Policies with different thresholds but the same area and window can settle in opposite directions from one reading; that is intended.
- If the oracle signs two different totals for one area and window (e.g. after a data correction), whichever transaction lands first wins.
- Before the window ends, a reading at or above the threshold already allows a refund (rain only adds up), so the oracle must sign only final or monotone totals.
- Nothing checks that the farmer key belongs to a real farmer or a real bag cover: the app takes it from the bag's cover.
- Anyone can create a UTxO at the script with any datum. Such a UTxO can only pay out its own funds; apps must filter by company and `funded`.
- If the Settings UTxO is closed, payouts and refunds with a reading stop; the company can still refund after the timeout, so farmers then depend on the oracle being up within 60 days.
- Demo windows are 2 minutes and the demo farm's reading uses a fixed past dry spell; this is said plainly in the UI and README.
