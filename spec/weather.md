# Seedproof weather cover

The second feature: if too little rain falls on the farmer's area during the covered window, the farmer is paid automatically, without a claim. Code: `on-chain/validators/weather.ak`, `on-chain/lib/weather/`, `off-chain/src/weather/`.

## Actors
- **Company** (seed company or insurer): issues and funds policies, and takes back the money when it rained enough.
- **Farmer**: the beneficiary, named by payment key hash. Does nothing to get paid.
- **Oracle**: the Furrow verifier committee in the Settings datum (`FurrowSettings.params.verifiers` and `quorum`; 3 keys, quorum 2). Each member signs its own rainfall reading.
- **Keeper**: anyone who submits a payout. The verifier service runs one: it checks the weather address every 30 s and pays every policy past its window when at least `quorum` members' readings are dry, using those readings. It pays only the fee. It reads at most 5 (area, window) groups per scan, newest window first, so a window that just ended is never starved by old ones. A group whose readings pay nobody (it rained enough) is not read again for 24 h; a group whose readings failed waits 5 minutes.

## Assets
- One UTxO per policy at the `weather` script, holding the payout (the Settings stablecoin, e.g. 10 tUSD) and its ada. No minting, no shared pool: every policy is fully funded.
- Datum `WeatherPolicy { area, window_start, window_end, threshold, payout_policy, payout_name, payout_amount, farmer, company }`. `area` is a precision-5 geohash in ASCII (about 5 km × 5 km); times are POSIX ms; `threshold` is in tenths of mm; `farmer` and `company` are 28-byte key hashes.

## Validator
`weather(settings_policy, settings_name)`, spend only. It reads the Settings UTxO (a reference input) for the committee keys and quorum.

### Signed reading
A reading is `Reading { member, rainfall, signature }`. Member `member` (an index into `verifiers`) signs its own rainfall figure, with Ed25519:

`"seedproof-weather-v1" ‖ weather script hash ‖ blake2b_256(area) ‖ window_start ‖ window_end ‖ rainfall`

each number as 8 bytes big-endian, rainfall in tenths of mm over the window. The script hash stops a reading from being used at another deployment.

Members may report different figures; each signature covers only that member's own figure.

### Committee rule for readings
The same rule as claim votes (`on-chain/lib/furrow/committee.ak`, see `spec/furrow.md`): at least `quorum` readings, and `quorum` at least 1; members strictly ascending, so no member counts twice; every member an index into `verifiers`; every signature valid for that member's key over the message above, for this policy's area and window.

### Rules
- **Payout { readings }** (anyone may submit): the readings pass the committee rule; every rainfall < threshold; the validity range starts after `window_end`; one output pays the farmer's payment key (any stake part) at least `payout_amount` of the payout asset and at least the policy UTxO's ada, with inline datum = the policy's own `OutputReference`. The tag stops double satisfaction: a keeper paying two policies of one farmer in one transaction needs two outputs. Pause does not block payouts.
- **Refund { readings }**: the company signs; the readings pass the committee rule; every rainfall ≥ threshold.
- **RefundAfterTimeout**: the company signs; the validity range starts more than 60 days after `window_end`. No reading, and no Settings needed.

## Transactions (off-chain, `WeatherContract`)
- `issue(policies)`: the company's wallet locks one policy UTxO per entry, paid in the Settings stablecoin.
- `findPolicies(filter)`: policies whose datum decodes, by company, farmer or area, with a `funded` flag. Apps list only policies of the connected or known company.
- `payout(policyUtxos, readings)`: same area and window; readings in any order (sorted by member before building), checked against the committee rule and the thresholds first; each farmer gets the whole policy UTxO, tagged with its reference.
- `refund(policyUtxos, readings?)`: with wet readings from a quorum, or without readings after the timeout.

## Phone farmers
- A bag activated through the phone menu or Telegram with a field pin gets one policy from the demo seed company (verifier account 10): 5 tUSD, threshold 200 tenths (20 mm), area = geohash-5 of the pin. Window: 2 minutes on the demo farm (answered with the recorded dry spell), 14 days on a real pin; no pin, no policy. A failed issue never fails the activation.
- After the keeper pays, the verifier sends each paid farmer who uses Telegram one message with the amount, the threshold and the payout tx. It keeps farmer key hash → chat id for Telegram users only (`data/telegram-chats.json`).
- The keeper pays to the farmer key's address without a stake part, as for every policy.
- When a rain-cover policy the verifier itself issued (its refs are kept in `data/phone-rain-covers.json`) had a wet window (a quorum of readings at or above its threshold), the verifier takes the money back for the demo company: `Refund` with those readings, signed by account 10, at most 20 per hour. Other policies, even ones naming the demo company, are only skipped; companies refund their own.

## Known limits
- The committee (the verifier service and its rainfall sources) is trusted. Any `quorum` (2) leaked keys can pay every open policy or refund every one; one leaked key alone cannot. The Settings admin replaces keys with a delayed change. In this deployment all three keys come from one seed held by one verifier service, so that service is still a single point of trust.
- With 3 members and quorum 2, only one side can gather two members, unless a member signs two different figures. If only two members can read and they disagree, neither payout nor refund is possible until a third reading or the timeout.
- The committee signs only the area and window, not the policy: one set of readings settles every policy with that area and window. Policies with different thresholds but the same area and window can settle in opposite directions from one reading; that is intended.
- If a member signs two different totals for one area and window (e.g. after a data correction), whichever transaction lands first wins.
- Before the window ends, readings at or above the threshold already allow a refund (rain only adds up), so members must sign only final or monotone totals.
- Nothing checks that the farmer key belongs to a real farmer or a real bag cover: the app takes it from the bag's cover.
- Anyone can create a UTxO at the script with any datum. Such a UTxO can only pay out its own funds; apps must filter by company and `funded`.
- If the Settings UTxO is closed, payouts and refunds with readings stop; the company can still refund after the timeout, so farmers then depend on the committee being up within 60 days.
- Demo windows are 2 minutes and the demo farm's reading uses a fixed past dry spell; this is said plainly in the UI and README.
