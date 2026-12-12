# Phone access

[← Back to the README](../README.md)

<img src="media/phone.gif" alt="The phone menu, played through: dial, cover a seed bag with its code, then report failed seeds and get paid" width="280" align="right">

Many smallholders have a basic phone, not a smartphone with a crypto wallet. Seedproof reaches them through free channels only. All three use the same menu:

1. **An in-app phone simulator** (the **Phone** section). A 51-second video with a spoken line per scene plays the menu through; the phone beside it works for real. Dial `*384*7#` and use the menu:
   1. cover my seed bag (type the bag code);
   2. my covers;
   3. my seeds failed (no photo needed: the Satellite member and the Seed-Lot Index carry the claim);
   4. set my field;
   5. how it works.
2. **A Telegram bot, [t.me/SeedProof_bot](https://t.me/SeedProof_bot).** It works on any phone, anywhere. The same menu as buttons in words: 🌱 Cover my seed bag, 📋 My covers, 💸 My seeds failed, 📍 Share my field. "🎁 Use a demo bag" covers a bag in one tap, on the demo farm unless a field is set, so its rain cover pays a few minutes later. The farmer can also send a photo with a claim.
3. **The Africa's Talking USSD callback** (`/api/phone/at`). It is free in their sandbox simulator and needs the hosted verifier's URL.

- **Phone wallets** are custodial demo wallets that the service holds for the farmer, the way mobile money holds funds. Phone numbers are stored only as salted hashes.
- **Rain cover by phone.** A bag activated by phone or Telegram with a field location also gets rain cover from the demo seed company: 5 tUSD if under 20 mm of rain falls in the field's area. On the demo farm the window is 2 minutes and uses the recorded past dry spell, so the keeper pays it about 3–4 minutes after activation; on a real field the window is 14 days.
- **Payout message.** When the keeper pays a Telegram farmer's rain cover, the bot messages them: "Rain cover paid: 5 tUSD sent to your Seedproof wallet automatically, because rain in your area was under 20 mm. Tx …". Phone-menu farmers see it in the activation reply and their wallet: USSD has no free way to send a message later.
- **What is simulated.** Cash-out to mobile money is simulated. A phone claim at the demo farm uses the stored 2026 season data. No paid SMS or WhatsApp is used.
