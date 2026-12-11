# CIP-113 showcase: wiring notes

For the main session. Four new components show that a Seedproof cover is a
CIP-113 programmable token. They are not wired in yet. No existing file was
changed.

## Files

| File | What it shows |
|---|---|
| `frontend/src/components/cip113/CoverCertificate.tsx` | One cover as a certificate: the token (policy . asset name, linked to Cardanoscan), the CIP-113 wallet it lives in and why ("your key controls it, the contract decides how it moves"), its datum (batch, bag, activated, claims until), three rule badges, and the "Try to move this cover" button. Reads the cover fresh with `findCover`. |
| `frontend/src/components/cip113/TryTransfer.tsx` | Builds a real transfer of the cover to a buyer's CIP-113 wallet through the core's transfer path, with the farmer's wallet as payer. Mesh's local evaluator runs the scripts. Never signed, never submitted. Shows "Blocked by the Seedproof contract: covers can't be moved." with the evaluator's line and the script hash that said no. |
| `frontend/src/components/cip113/RegistryView.tsx` | The cover token's registry node read from preprod (key = cover policy; minting, transfer and third-party logic = Seedproof; unfracking off) and a four-step diagram: farmer's wallet, programmable logic base, asks Seedproof, allowed or refused. Needs no wallet. |
| `frontend/src/components/cip113/VerifyCover.tsx` | "Lender check": paste a farmer's address, CIP-113 wallet address or key hash; lists the farmer's covers with `coversOf`. Needs no wallet. |
| `frontend/src/components/cip113/cip113.css` | Styles, using the existing tokens. Each component imports it. |
| `frontend/src/lib/cip113Proof.ts` | The transfer parts (mirroring `furrow.integration.test.ts`), `tryMoveCover`, error reading, address parsing, the lender sentence, a read-only wallet stand-in. |
| `frontend/src/lib/cip113Proof.test.ts` | Unit tests, no network. |

## Where each goes

All paths are under `frontend/src/`.

### 1. `CoverCertificate` in each cover card (Farmer screen, step 2)

`components/CoverCard.tsx`:

```tsx
import { CoverCertificate } from "./cip113/CoverCertificate";
```

Insert right after the closing `</dl>` of `<dl className="cover__facts">` and
before `{!pastWindow && (`:

```tsx
<CoverCertificate farmer={farmer} batchName={cover.batchName} index={cover.index} />
```

It includes `TryTransfer`. Pass `tryTransfer={false}` to hide the button.
It fetches the cover once more on mount (one `addresses/.../utxos` call). It
does not refetch when the card's `onChanged` runs; after Pay or Expire the card
is removed anyway.

### 2. `RegistryView` under the covers (Farmer screen, step 2)

`screens/Farmer.tsx`:

```tsx
import { RegistryView } from "../components/cip113/RegistryView";
```

Inside `<Step n={2} …>`, right after the closing `</div>` of
`<div className="covers">`:

```tsx
{list.length > 0 && <RegistryView />}
```

It also works on its own (no props), so it can go on the Start screen next to
the deployment card instead.

### 3. `VerifyCover` on the Start screen

`screens/Start.tsx`:

```tsx
import { VerifyCover } from "../components/cip113/VerifyCover";
```

Insert after the closing `</ol>` of `<ol className="journey" …>`, before the
last `</div>`:

```tsx
<VerifyCover />
```

Optional pre-fill with the demo farmer, where the farmer wallet is in scope:
`<VerifyCover initial={wallets.farmer?.address} />`. A farmer's ordinary
address works: the lender check reads its payment key.

### 4. `TryTransfer` alone (optional)

If the certificate is too big for the card, use the button alone in
`CoverCard.tsx`. It needs the cover UTxO and the contract:

```tsx
<TryTransfer farmer={farmer} contract={contract} cover={utxo} />
```

The certificate is the simpler route, since it fetches both.

### Note on the farmer's ADA

The test transfer needs a little ADA in the farmer's wallet for the fee and
collateral, as any script transaction does (nothing is spent; it is never
sent). Without it, the button says so instead of showing the refusal.

## README text (plain English)

> A Seedproof cover is a [CIP-113](https://github.com/cardano-foundation/CIPs/tree/master/CIP-0113)
> programmable token. CIP-113 is Cardano's standard for tokens with rules: every
> programmable token sits at one shared script, the programmable logic base,
> under its owner's stake key, and an on-chain registry names the script that
> must approve each transfer. Most CIP-113 work so far is about regulated
> assets such as stablecoins and securities with freeze and seize. Seedproof
> uses it for an insurance cover: the registry names the Seedproof contract as
> the cover's minting and transfer logic, and it refuses every transfer, so a
> cover stays with the farmer who activated the bag, can't be sold, and is
> burned only when it is paid or expires. That makes it a certificate a lender
> or a cooperative can check on-chain, with no account and no trust in us.

Shorter, 2 sentences, for the top table or the pitch:

> CIP-113 lets a token carry rules that the chain checks on every move.
> Seedproof covers are CIP-113 tokens whose rule is "never moves": they sit in
> the farmer's own wallet until paid or expired.

## Pitch bullets

- **The cover is a real token in the farmer's wallet, not a row in our
  database.** It is a CIP-113 programmable token: the farmer's key holds it,
  the Seedproof contract decides how it moves.
- **It can't be moved, sold or faked.** The CIP-113 registry names Seedproof
  as the cover's transfer logic, and Seedproof refuses every transfer. Only
  Activate can mint a cover; only Pay or Expire can burn one.
- **Lenders and cooperatives can check it themselves.** Paste a farmer's
  address and the chain answers: "This farmer holds 1 active Seedproof cover:
  bag 3 of batch …". Proof of insured inputs, without trusting Seedproof.
- **A new use of a new standard.** CIP-113 is mostly used for regulated assets
  (stablecoins, securities, freeze and seize). We use it for something
  different: a non-transferable insurance certificate. We deploy the
  CIP-113 core ourselves (the build ContractsLibrary v0.2.0 tests against),
  live on preprod today. Do not call our deployed core "audited": the README
  says it is pre-release and not audited.
- **Tested both ways.** The devnet test runs the whole lifecycle including a
  refused transfer; the app builds the same transfer against live preprod and
  shows the refusal.

## Demo script line

> "This cover is a CIP-113 token in the farmer's wallet. Now try to move the
> cover. [click] The chain refuses: the registry sends the transfer to the
> Seedproof contract, and Seedproof says no. Nothing was signed or sent."

## What CIP-113 is (for answering judges)

- CIP-113, "Programmable token-like assets", defines tokens that need a script
  to approve every change of owner. It needs no hard fork: it uses native
  tokens, stake credentials and withdraw-zero scripts. It absorbed CIP-143.
- Every programmable token lives at the **programmable logic base** script.
  A user's "smart wallet" is that script with the user's key as stake
  credential. The base defers to a dispatcher (`programmable_logic_global`),
  which runs the delegate for the action (transfer, third party, unfracking).
  The delegate looks up the token in the **registry** (a sorted on-chain
  list keyed by policy id) and requires the token's own transfer logic to run.
- Seedproof's registry node on preprod (read live): key
  `d9c83afd…af81e` (cover policy); minting, transfer and third-party logic all
  `41b722d3…31b6` (Seedproof); unfracking off; no global state.

### Others using CIP-113 (do not claim "the only one")

- The Cardano Foundation's reference implementation
  (`cardano-foundation/cip113-programmable-tokens`); it reports professional
  security audits. Example modules: Dummy, Freeze and Seize.
- FluidTokens: a CIP-113 DEX (Minswap, dev deployment) and a CIP-113 Policy
  Manager (dev deployment), both listed in the CIP; a "BaFin" substandard.
- CMTA: a reference module for tokenized shares, listed on
  developers.cardano.org.
- The Cardano Foundation held a developer session on a CIP-113 KYC substandard
  (July 2026). News sites report a mainnet launch of the implementation; we did
  not confirm the date.

So: say "one of the first apps to use CIP-113 outside regulated finance" or
"one of the first non-transferable uses of CIP-113". Do not say "the first" or
"the only".

Sources: [CIP-0113](https://github.com/cardano-foundation/CIPs/tree/master/CIP-0113),
[cip113-programmable-tokens](https://github.com/cardano-foundation/cip113-programmable-tokens),
[Cardano developer portal: programmable tokens](https://developers.cardano.org/docs/developers/curriculum/native-tokens/programmable-tokens/).

## How the refusal was checked on preprod

On 11 Dec, `tryMoveCover` was run in Node against preprod through the dev
server's chain proxy, on the one active cover there (policy `d9c83afd…`,
asset `211913ed…6aaa`, holder
`addr_test1zqs74e8f3gjtkm4cym3lxwpscda86zgteguxzzlkhrl8wng4uwr9klkzqyt8pzqh37ye3xhq4hx70s0turtqh79rumfqf3lxvj`).
The deployer's address paid (read only; nothing was signed). Result:

```
refused
withdrawal: script evaluation failed: Reward[1] failed: Error evaluated
script: 41b722d3bbc581ddd5ea2462cc8cabcb5eb2664c1b6788f36ce231b6   (Seedproof)
```

The evaluator stops at the first failing script, so this shows that Seedproof
refused; it does not show on its own that the core scripts before it passed.
The Seedproof script is compiled without traces, so there is no custom error
text, only the script hash.

## Edits needed elsewhere (optional)

- `off-chain/src/index.ts` could re-export `baseSpendRedeemer`, `transferAct`,
  `transferRedeemer` and `withdrawalIndexOf` from `@contracts-library/meshjs`
  (or a `transferAttemptParts` helper in `off-chain/src/cip113/covers.ts`).
  Then `cip113Proof.ts` would not need its own three-line copies. The copies
  are tested against the library, so this is not urgent.
