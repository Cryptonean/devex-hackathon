# Weather cover

[← Back to the README](../README.md)

The second feature pays the farmer when the rain fails, with no claim at all. It follows ACRE Africa's Replanting Guarantee, which bundled drought cover with seed in East Africa, with about 1.7 million policies from 2014 to 2017 ([GIIF project page](https://globalinclusiveinsuranceforum.org/project/acresyngenta-foundation-sustainable-agriculture-kenya-rwanda-tanzania)). The rules are in [spec/weather.md](../spec/weather.md).

- The company locks one fully funded UTxO per policy at the `weather` validator. Its datum names the area (a precision-5 geohash, about 5 km × 5 km), the time window, the rain threshold, the payout and the farmer.
- After the window, each committee member signs its own rainfall reading for that area and window: member 0 the Open-Meteo total, member 1 the NASA POWER total, member 2 the mean. Member 2 signs only when at least 2 sources are complete.
- A payout needs readings from 2 of the 3 members, each signed over its own figure, and all below the threshold. Then anyone may submit it. The verifier's keeper checks the weather address every 30 seconds and does this from its own wallet, paying only the fee. The contract sends the money only to the farmer's key, tagged with the policy's own UTxO reference, so one output cannot settle two policies.
- If it rained enough, the company takes the money back with 2 wet readings, or without any reading 60 days after the window.

The demo area `s8p3b` (around the demo farm) is real, but a 2-minute demo window has no rainfall of its own. For it the members sign the real rainfall of a fixed past dry spell there, 16 to 29 June 2026, and the reading says so.
