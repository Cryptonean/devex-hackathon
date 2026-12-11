# Seedproof frontend and verifier: design

Date: 11 Dec 2026. Deadline: 13 Dec 2026, 18:00 UTC.

## Why

The hackathon requires a frontend that runs against preprod with one documented command, ships a `.env.example`, and takes a preprod provider key supplied by whoever runs it. The user wants more than that: **a judge must be able to go through the whole Seedproof journey alone, end to end, and it must work every time.** Completion and security are judging criteria.

Today the contracts are deployed on preprod and the off-chain package (`off-chain/`) builds every transaction (`FurrowContract`). It has no Node-only imports in its root export and takes any `TxWallet` (a CIP-30 api or a Mesh wallet), so a browser app can import it. Nothing signs verdicts yet, so no claim can be paid.

## Goals

- A judge opens the hosted app (static site on Netlify, backend on the user's VPS), clicks "Start demo", and with no wallet extension and no faucet does every step: register a batch as a seed company, activate a bag as a farmer, claim with a photo, get paid upfront, see the vesting part, collect it; with short demo windows also expire a cover and close the batch.
- A judge can instead connect a browser wallet (Lace, Eternl, any CIP-30 wallet on preprod) for either role.
- `just frontend` runs the same app locally against preprod with the judge's own Demeter key; the verifier and tap it uses are the hosted ones.
- The verifier signs verdicts with the key in Settings, and shows the judge why a claim was approved or refused.

## Non-goals

- Mainnet, real money, real farmers. Phone camera scanning of bag QR codes (paste or upload is enough). Multiple languages. Accounts or logins for judges.
- The second feature (weather cover) and investor shares.

## Anti-goals (a failure even if it works)

- A judge gets stuck: a step fails because of wallet setup, collateral, an empty wallet, another judge's transaction, a slow indexer, or an unclear message.
- Any secret (Demeter key, deployer mnemonic, verifier seed, OpenRouter key) reaches a browser or the repository.
- The server signs transactions for users (custodial). Users' wallets sign their own transactions.

## Constraints

- Every script transaction needs collateral (a Cardano rule). Mesh 2 takes it from the payer's ordinary ADA UTxOs, with a collateral return, and only asks CIP-30 `getCollateral` when that is not enough. Every transaction is evaluated before it is sent, so collateral is never actually spent. Demo wallets get a separate 5 ADA UTxO from the tap.
- Only the deployer key mints tUSD, and only the verifier seed signs verdicts: both live on the VPS only.
- Activations and claims of one batch share one UTxO: one per block. So every judge works on their own batch.
- `codes.ts` uses Web Crypto Ed25519: needs a secure context (HTTPS, or localhost) and a recent browser (Chrome 137+, Firefox 129+, Safari 17+).
- Preprod blocks come about every 20 s; each step takes 20-60 s to confirm. The whole journey is about 8 transactions.
- cardano-init rules: components talk through `blueprint/` and `.env`; each component has a Justfile with `build`, `test`, `clean`; no top-level `dev`. The rules themselves name `just frontend` as the command, so a top-level `frontend` target is allowed. The off-chain package is meant to be imported by a frontend.
- Commits carry only the user's name. Secrets only in git-ignored env files.

## Approaches

1. **Hosted app with built-in demo wallets, browser wallets optional (chosen by the user).** A small server on the VPS keeps the keys and runs the verifier and a tap; the browser builds and signs every transaction with its own wallets. Each judge gets two funded demo wallets and their own batch.
2. Browser wallets only. Closer to a real dApp, but each judge needs an extension on preprod, tADA and possibly collateral settings: many ways to fail. Kept as an option inside 1.
3. The server does every transaction. Most predictable, but custodial and not a real dApp; judges would mark it down on security.

## Design

### Components

- `verifier/` (new, runs on the VPS only): Node 22 + TypeScript + Hono. Imports the off-chain package (`file:../off-chain`). Holds `MNEMONIC` (deployer, for the tap), `VERIFIER_SEED`, `DEMETER_API_KEY`, `OPENROUTER_API_KEY`, in `verifier/.env.local` (git-ignored), with a `.env.example`.
  - `POST /api/tap {company, farmer}`: once per address pair, one transaction funds both demo wallets: each gets 15 tADA plus a separate 5 tADA UTxO (collateral), and the company 1,000 tUSD. About 45 tADA per judge with fees; the deployer holds about 9,900 tADA, enough for 200 judges. Rate limit per IP (for example 5 per hour) and a daily cap. Taps run one at a time through a queue from the deployer wallet, waiting for each to confirm; the app shows the queue position.
  - `POST /api/claims {batchName, index, farmerAddress, photo, lat?, lon?}`: checks on chain that the cover exists in that farmer's CIP-113 wallet and its claim window is open; evidence = blake2b-256 of the photo bytes and the claim fields; runs the checks below; returns `{decision, reasons[], verdict?, evidence, validUntil}`. `validUntil` = now + 30 min. The verdict is the Ed25519 signature over `verdictMessage(policyId, coverName, evidence, validUntil)`.
  - Checks: (1) photo: a Gemini Flash vision model through OpenRouter (model id configurable, `PHOTO_MODEL`) answers in JSON whether the photo shows a planted field where seed failed to sprout, with a confidence; if OpenRouter is unreachable or has no key, this check is skipped and says so. (2) rainfall: Open-Meteo (no key) total rain at the location over the 14 days before the claim; a default demo farm location is used when the browser gives none. (3) the number of claims from the same batch. Approve when the photo check does not say "sprouted" with high confidence, and rainfall was adequate or unknown, and the batch has at least `MIN_BATCH_CLAIMS` claims (default 1 on the demo). Otherwise "manual review". Every reason is shown to the judge.
  - Claims are stored in a small JSON file (or SQLite) for the count and a review page: `GET /review` lists claims and lets the admin (bearer `ADMIN_TOKEN`) approve one by hand, which signs its verdict.
  - Sample photos ship with the app ("use a sample photo"): failed rows. Their photo results are assessed once and stored with the verifier by photo hash, so a sample never depends on the model's mood. Rainfall for the demo farm (a fixed location, used when the browser gives none) is read for a fixed past growing window known to be wet and cached. So the demo path (sample photo, demo farm) is always approved; a judge's own photo and location get the live checks and may honestly go to manual review. (Builder's call, from the user's "it must work every time".)
  - `MIN_BATCH_CLAIMS` is 3 in the code's default, as the spec says, and set to 1 on the demo VPS so a judge alone can finish; the README says so. (Builder's call.)
  - The spec's one-time challenge code in the photo is left out of this version: it would make sample photos impossible. The evidence hash still binds the photo and the claim. The spec is updated in the same change. (Builder's call.)
  - `/api/chain/*`: the same allow-listed Demeter proxy as below, with the VPS's key, used by the Netlify site.
  - CORS open to any origin (the Netlify site and local `just frontend` runs); no cookies.
- Blueprint: the app gets every script hash by applying parameters to the blueprint, which is a build artifact (needs Aiken 1.1.24). At start the app compares its Furrow hash with `off-chain/deployments/preprod.json` and shows a clear error if they differ, instead of silently finding nothing. The Netlify site is built on the user's machine and uploaded as finished files (`netlify deploy --dir`), so Netlify never needs Aiken. (Builder's call.)
- Chain reads: polling every 5 s, and only while a step waits for confirmation, to stay within the Demeter plan. (Builder's call.)
- `frontend/` (new): Vite + React + TypeScript single-page app, static. Imports the off-chain package. Two settings: where chain requests go (`VITE_CHAIN_URL`) and where the verifier is (`VITE_VERIFIER_URL`, default: the VPS).
  - Hosted: deployed to Netlify as a static site; `VITE_CHAIN_URL` is the VPS's `/api/chain`, so no key is in the browser.
  - Local: `just frontend` (top level) builds on-chain and off-chain if needed and starts Vite on `http://localhost:5173`, whose proxy sends `/api/chain/*` to Demeter with `DEMETER_API_KEY` from `frontend/.env.local` (allow-list of the Blockfrost paths Mesh uses: address UTxOs, txs, tx submit, evaluate, protocol parameters, latest block, scripts). This is how the app "accepts an externally provided preprod provider key". `frontend/.env.example`: `DEMETER_API_KEY`, `VITE_VERIFIER_URL`.
- VPS: HTTPS is required (a Netlify page cannot call plain HTTP): a domain or `<ip>.sslip.io` with Caddy in front of the verifier, which runs under systemd (or pm2). Netlify: build command and env vars in `netlify.toml` (no secrets). Deploying to either is done only with the user's go-ahead.

### Wallets

- Demo wallets: two Mesh wallets from mnemonics generated in the browser, kept in `localStorage` so a refresh keeps them, with a "reset demo" button. Clearly labelled as test wallets.
- Browser wallets: a CIP-30 picker (`window.cardano`); the app checks the network is preprod. Either role can use either kind.
- Every action follows one pattern: build with `FurrowContract` (payer = the role's wallet), sign, submit, then wait until the indexer shows the result (`waitForTx` logic, ported for the browser) before enabling the next step. Errors are shown in plain words with a retry button.

### Bag codes

- The company's browser generates the codes (`newBagCode`), builds the tree and registers the batch. The app shows printable seed-packet labels and offers a CSV download. A label carries one copyable string: batch name, bag index, code and Merkle proof (base64url). The farmer screen takes that string (paste or upload of the label image's text is enough; no QR scanning).
- Codes never leave the company's browser except on the labels.

### Screens

1. **Start**: what Seedproof is in two lines; "Start demo" (makes and funds two demo wallets) or "Connect a wallet".
2. **Seed company**: batch terms with a "quick demo" preset (8 bags, payout 20 tUSD, 12 upfront, vesting 5 min, claims open 1 min after activation and close 10 min later, sell-by in 10 min) → register → labels. Later: "Close batch" when allowed.
3. **Farmer**: paste a bag code → activate → the cover appears (read from the farmer's CIP-113 wallet) with its claim window and a countdown. Then: take or upload a photo (or a sample) → verifier result with reasons → "Get paid" → upfront received, vesting schedule shown → "Collect" when vested. "Expire cover" when the window has passed.
4. **Activity**: every transaction of this session with a Cardanoscan link, and the deployed contract addresses.

A step that cannot run yet is shown disabled with the time it opens, never as a failure.

### Look

A seed-packet and field-notebook direction: warm paper background, deep green and soil-brown ink, a stamped label style for bag codes, a serif display face (Fraunces) with a monospace face for codes and hashes (IBM Plex Mono). Keyboard focus states and reduced-motion respected.

### Tests

- `verifier/`: unit tests for the decision rule, the verdict signature (checked with the off-chain `verifySignature` against the Settings key format), evidence hashing, the tap's limits, and the chain checks against a fake provider.
- `frontend/`: unit tests for the label string encode/decode and for the step state (what is enabled when).
- One scripted end-to-end run against preprod (Node, no browser): tap two wallets, register, activate, claim through the verifier HTTP API, pay, collect. Run by hand before submission; not part of `just test`, because it needs preprod and the VPS.
- `just test` keeps passing: the new components' `test` recipes run their unit tests and need no network.

## Left to the builder

- Library choices inside these bounds (router, state handling, image resizing before upload, JSON file vs SQLite).
- Exact rate limits and caps, the sample photos, label layout.
- How the browser waits for the indexer (polling interval, timeouts).
- Whether the claim stores the photo or only its hash (only the hash is required).

## Rollout (decided by the user)

1. Everything runs on the user's machine first: the verifier on `http://localhost:8787`, the app on `http://localhost:5173` (localhost counts as a secure context). The user tries the whole journey there.
2. Only after the user approves: the VPS (Ubuntu, no domain, so `<ip>.sslip.io` with Caddy for HTTPS) and Netlify. The builder writes `deploy/vps.sh`, which the user can run, or the builder runs over SSH; both are fine.
