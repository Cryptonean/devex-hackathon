# Tests

[← Back to the README](../README.md)

| What | Where | Count |
|---|---|---|
| Contract tests for Seedproof and weather: one or more for each rule and for each way to break it, including the committee rule (2 votes pass, 1 fails, a repeated, out-of-order, unknown or out-of-range member fails, a signature without the tag fails) | [on-chain/validators/](../on-chain/validators/), [on-chain/lib/](../on-chain/lib/) | 312 |
| Shared CBOR vectors, so TypeScript and Aiken encode datums the same way | `data.test.ts` and `vectors.test.ak` | part of the counts above and below |
| Off-chain unit tests: bag codes, Merkle proofs, signatures, committee votes and member keys, datums, builder checks, CIP-113, vesting lookup, weather readings and builders, chain proxy allow-list | `off-chain/src/**/*.test.ts` | 84 (plus the 2 devnet tests below, skipped when no devnet runs) |
| Verifier: committee votes and decision rule, verdict signatures, chain checks, field pin, photo, rain, NDVI, land cover and EXIF checks, Seed-Lot Index, satellite images, weather readings, keeper, phone menu, phone wallets, Telegram and Africa's Talking, tap kits and limits, HTTP API | `verifier/src/**/*.test.ts` | 243 |
| App: bag labels, saved sessions, wallet network check, claim requests, committee votes, seed lots, satellite images, phone simulator, one-click demo steps, the recorded-run replay, the demo chapters' timing and evidence, Mithril payout proof, CIP-113 transfer check | `frontend/src/**/*.test.ts` | 133 |
| Devnet end-to-end: CIP-113 core, settings, register, activate, refused reuse, refused cover transfer, pay with committee votes and vesting, farmer collects, expire, close | [off-chain/src/furrow/furrow.integration.test.ts](../off-chain/src/furrow/furrow.integration.test.ts) | 1 full lifecycle |
| Devnet weather test: issue policies, pay a dry one, refund a wet one | [off-chain/src/weather/weather.integration.test.ts](../off-chain/src/weather/weather.integration.test.ts) | 1 |
| Preprod end-to-end: the whole journey against the current deployment through the verifier (tap, register, activate, committee claim, pay, collect, expire, close) | [verifier/scripts/e2e-preprod.ts](../verifier/scripts/e2e-preprod.ts) | run by hand, 12.5 minutes; links in [Preprod deployment](../README.md#preprod-deployment) |
| Preprod one-click demo: the 13 steps in [Try it](demo.md), including the weather payout by the keeper | [frontend/src/lib/autoplay.ts](../frontend/src/lib/autoplay.ts) | run in the app |
| Mutation check: removes each Seedproof contract rule one at a time and confirms a test fails | [cip113/onchain/mutation-check.py](../cip113/onchain/mutation-check.py) | 113 of 113 caught |
| Mutation check for the weather validator, the same way | [on-chain/weather-mutation-check.py](../on-chain/weather-mutation-check.py) | 32 of 32 caught |

`just test` runs the contract tests, the off-chain, verifier and app tests, and then the two devnet tests on a fresh Yaci devnet. Without a devnet those two are skipped.
