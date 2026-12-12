# Security

[← Back to the README](../README.md)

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
- Some demo data is fixed, not live. The demo farm's claim checks are for a fixed past planting, its weather reading is the rainfall of a fixed past dry spell (16 to 29 June 2026), the split of demo fields into seed lots is simulated, and cash-out to mobile money is simulated. The verifier's reasons, its signed readings and the app say so. The sample photos are AI-generated (see [Third-party code](../README.md#third-party-code)). Because of this, the demo server is easy to game on purpose: any claim pinned at the demo farm, and any weather policy in the demo area with a window of 10 minutes or less, gets these fixed answers. A production verifier would turn demo mode off and use only live data.
- Neither the Seedproof contracts nor ContractsLibrary and the CIP-113 core (both pre-release) have been audited.

The full lists are in [spec/furrow.md](../spec/furrow.md#known-limits) and [spec/weather.md](../spec/weather.md#known-limits).

## If something goes wrong

- **Who can pause.** The Settings admin key. A pause is a Settings change.
- **What a pause does.** It stops new batches and new bag activations. It never blocks paying a claim, expiring a cover, closing a batch, or weather payouts and refunds, so no farmer misses a claim window because of a pause.
- **The 1-hour notice.** Every Settings change, a pause included, takes effect 1 hour after it is proposed (`proposeFurrowParams`, then `applyFurrowParams`, in [off-chain/src/furrow/settings.ts](../off-chain/src/furrow/settings.ts)). Farmers and companies can see a change coming, and nobody can change the fee or the committee overnight. It also means a pause is not instant.
- **A leaked committee key.** One key alone cannot pay a claim. The admin proposes new committee keys (and, if needed, a new quorum) in Settings; 1 hour later they replace the old ones, and the verifier signs with the new keys.
- **A wrong vote.** A single reject sends the claim to a person on the review desk, and nothing is paid without 2 signatures.
- **One key, several roles.** On preprod the deployer key is the Settings admin, the fee receiver, the tUSD issuer and the CIP-113 upgrade key. Before mainnet these must be split into separate keys or multisigs.
