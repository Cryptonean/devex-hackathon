# The demo and the app

[← Back to the README](../README.md)

Run the app (see [Run it](../README.md#run-it)). No wallet extension and no faucet are needed: the app makes test wallets in your browser and funds them from the verifier's tap.

The app is one page. Scroll down and each section slides up over the one before: **Home**, **Demo**, **Try it yourself**, **Phone** and **Check**. The menu at the top jumps to any of them.

The cover is drawn as the tag tied to a seed bag. It is the CIP-113 token, and every section shows the protocol happening to it: the tag is tied to the farmer, refuses to move, is punched by each verifier that signs, and burns when it pays.

## The demo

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
9. **Seed-Lot Index:** the demo seed lot's score from satellite data (see [The Seed-Lot Index](committee.md#the-seed-lot-index)).
10. **Weather payout:** the verifier's keeper pays the farmer with two dry committee readings. The farmer does nothing.
11. **Collect** the vested 8 tUSD.
12. **Expire** bag 2's unused cover after its claim window.
13. **Close** the batch: 140 tUSD goes back to the company.

The first five transactions are chained in the mempool: each one spends outputs of earlier ones that are not yet in a block, so all five are sent within seconds. After that the demo waits only for the contract's own time windows. A demo batch keeps them short: claims open at activation and close after 2 minutes, and vesting takes 1 minute. A real batch keeps its own terms. The weather payout uses the rainfall of a fixed past dry spell, not of the 2-minute demo window (see [Weather cover](weather-cover.md)).

## Other ways in

- **Try it yourself.** Click **Connect wallet** at the top and choose **Use demo wallets**. The tap funds two new test wallets, and you play both roles by hand, switching between **Seed company** and **Farmer**:
  - register a batch, and each bag prints as a tag;
  - activate a bag with its code. The same code used twice is refused: "the bag may be fake". A used bag's tag offers **Try this code again** to show this;
  - claim with a photo, get paid, collect, expire and close.

  It takes about 25 minutes, mostly waiting for time windows.
- **Your own wallet.** **Connect wallet** also lists your CIP-30 wallets (Lace, Eternl) on preprod, for either role. No wallet settings are needed: collateral is taken from the wallet's ordinary ADA. As the seed company your wallet also needs tUSD, which only the demo company wallet gets from the tap.
- **Phone.** In the **Phone** section, a 51-second narrated video plays the menu through first. Then dial `*384*7#` on the simulated phone and activate a bag, see your covers, or report failed seeds with no photo. The same menu runs as a Telegram bot: [t.me/SeedProof_bot](https://t.me/SeedProof_bot). See [Phone access](phone.md).
- **Check.** Four checks you can run without a wallet. A box ticks only when its check passes:
  - **The contract:** read from preprod and compared with the deployment record.
  - **Lender check:** paste a farmer's address to see the farmer's covers.
  - **Prove a payout with Mithril:** paste any payout's tx hash. Your own browser checks the Mithril certificate that Cardano stake pools signed, back to the preprod genesis key, so you trust neither our server, Demeter nor Cardanoscan. Preprod certifies a transaction about 35–45 minutes after it lands, and the check takes about a minute. The same button sits under each payout in the demo and on the farmer's screen.
  - **Seed-Lot Index:** the demo lots, with satellite images of each field.

![The Check section: four checks anyone can run without a wallet](media/check.png)

## CIP-113 in the app

CIP-113 lets a token carry rules that the chain checks on every move. Most CIP-113 work so far is about regulated assets such as stablecoins and securities. Seedproof is one of the first uses of CIP-113 outside regulated finance: its rule is "never moves", so a cover stays with the farmer until it is paid or expires. The app shows this throughout: the cover is drawn as a tag that never leaves the farmer, and **CIP-113** is written large on the first screen. In detail:

- **Refused transfer in the demo:** a buyer tries to take the cover. The animation follows the real check: the transfer passes the logic base and the registry, then the Seedproof script refuses it.
- **Cover certificate:** each cover on the farmer's screen has a **CIP-113 details** section with its token, the CIP-113 wallet it sits in, and its datum.
- **Try to move this cover:** builds a real transfer against preprod and shows the refusal from the Seedproof script. Nothing is signed or sent.
- **Registry view:** reads the cover token's registry node from preprod: Seedproof is its minting and transfer logic.
- **Lender check** in the Check section: paste a farmer's address and see the farmer's covers. No wallet needed.
