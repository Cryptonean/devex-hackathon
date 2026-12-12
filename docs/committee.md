# The verifier committee and the Seed-Lot Index

[← Back to the README](../README.md)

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
