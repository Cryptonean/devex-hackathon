# Seedproof frontend and verifier: implementation plan

**Goal:** A judge can run the whole Seedproof journey alone on preprod, from a browser, with demo wallets or a CIP-30 wallet; a verifier signs claim verdicts.

**Architecture:** Two new components. `verifier/` is a Node + Hono service (verifier, tap, Demeter proxy, review page) holding every secret. `frontend/` is a static Vite + React app that builds and signs transactions in the browser with the existing off-chain package. Both import `off-chain/` as a package (`file:../off-chain`). Everything runs locally first; VPS and Netlify only after the user approves.

**Tech Stack:** TypeScript, Node 22, Hono + @hono/node-server, Vite + React 18, @meshsdk/core 2.0.1 and @contracts-library/meshjs 0.2.0 (already pinned in off-chain), Vitest, OpenRouter (`google/gemini-3.8-flash`), Open-Meteo archive API.

**Spec:** `docs/superpowers/specs/2026-12-11-frontend-verifier-design.md`

## Global Constraints

- Commits carry only the user's name (git user Cryptonean). No co-author or AI attribution lines. Conventional commit messages.
- Secrets only in git-ignored `verifier/.env.local` and `frontend/.env.local`: `MNEMONIC`, `VERIFIER_SEED`, `DEMETER_API_KEY`, `OPENROUTER_API_KEY`, `ADMIN_TOKEN`. Never in a browser bundle (nothing secret behind a `VITE_` prefix), never in git, never printed.
- Ask the user before any push, VPS deploy or Netlify deploy.
- cardano-init rules: each new component has a Justfile with `build`, `test`, `clean`; the top-level `build`/`test`/`clean` include them; `just test` needs no network for the new components; no top-level `dev`. A top-level `frontend` recipe is allowed.
- Network: preprod. Deployment record: `off-chain/deployments/preprod.json`. Furrow hash must equal its `summary["Furrow script hash (batch policy ID)"]` (`41b722d3bbc581ddd5ea2462cc8cabcb5eb2664c1b6788f36ce231b6`).
- Verdict: Ed25519 signature by `VERIFIER_SEED` over `verdictMessage(policyId, coverName, evidence, validUntil)`; `validUntil` = now + 30 min.
- Tap: one transaction per judge: company and farmer each 15 tADA + a separate 5 tADA UTxO; company 1,000 tUSD (1_000_000_000 units, 6 decimals). Limits: 5 taps per IP per hour, 300 per day, once per address.
- Decision: `MIN_BATCH_CLAIMS` default 3, `.env` on the demo sets 1; `MIN_RAIN_MM` default 20 over 14 days.
- Quick-demo batch preset: 8 bags, payout 20 tUSD, upfront 12 tUSD, vesting 5 min, claims open 60 s after activation and close 10 min after it, sell-by 10 min from now.
- Polling: every 5 s, only while waiting for a confirmation; timeout 180 s.
- Local ports: verifier `8787`, frontend `5173`.
- Simple English in every UI string and error.

## Review Focus

- A judge refreshes the page mid-journey: demo wallets, batch name, labels and activity must survive (localStorage), and the screen must resume at the right step. → Task 8 test `restores demo wallets and session from storage`.
- A step clicked before the chain allows it (claim before the window opens, close before it ends, collect before vesting ends): shown disabled with its opening time, never sent. → Task 9 test `gates steps by chain time`.
- A wrong, reused or mistyped bag label: a plain message ("already used: this bag may be fake", "not a Seedproof label"), no transaction built. → Task 2 test `rejects tampered and malformed labels`; Task 9's `runTx` passes `FurrowContract.activate`'s messages through.
- The browser wallet is on mainnet or preview: refused before anything is built. → Task 8 test `refuses a CIP-30 wallet on the wrong network`.
- OpenRouter or Open-Meteo is down or slow: the claim still gets an answer within 20 s (check marked skipped/unknown), never a hung request. → Task 5 test `times out the photo check after 15 s`.

---

### Task 1: Browser-safe chain helpers in off-chain

**Files:**
- Create: `off-chain/src/wait.ts`, `off-chain/src/furrow/vesting.ts`, `off-chain/src/chainProxy.ts`
- Modify: `off-chain/src/node.ts` (remove `waitForTx`, `waitUntil`; re-export them from `./wait.js`), `off-chain/src/index.ts` (export the three new modules and `./furrow/deployment.js`), `off-chain/src/furrow/contract.ts` (add `coversOf`), `off-chain/package.json` (add `"./deployments/*": "./deployments/*"` to `exports` and `"deployments"` to `files`)
- Test: `off-chain/src/furrow/vesting.test.ts`, `off-chain/src/chainProxy.test.ts`

**Interfaces:**
- Produces:
  - `waitForTx(provider: IFetcher, txHash: string, address?: string, timeoutMs = 180_000): Promise<void>` and `waitUntil(provider: IFetcher, time: number, timeoutMs = 600_000): Promise<void>` (same behaviour as today, `IFetcher` instead of `ChainProvider`, poll every 5 s).
  - `type Vesting = { utxo: UTxO; datum: VestingDatum; amount: bigint }`; `findVestings(fetcher: IFetcher, networkId: 0 | 1, beneficiary: string): Promise<Vesting[]>` (UTxOs at the library vesting address whose datum's beneficiary key hash is `beneficiary`); `decodeVestingDatum(data: string): VestingDatum`; `collectVestingParts(v: Vesting, validFrom: number): PartEntry[]` (wraps `claimParts`).
  - `FurrowContract.coversOf(farmer: string): Promise<{ utxo: UTxO; datum: CoverDatum; coverName: string }[]>`: every cover UTxO under `coverPolicy` in `cip113Wallet(core, farmer)`.
  - `isAllowedChainPath(method: string, path: string): boolean`: GET `addresses/<addr>/utxos[/<unit>]`, `txs/<64hex>[/utxos|/cbor|/redeemers]`, `epochs/latest/parameters`, `blocks/latest`, `scripts/<56hex>[/cbor|/json]`, `genesis`; POST `tx/submit`, `utils/txs/evaluate[/utxos]`. Everything else false.
  - Package subpath `devex-hackathon-off-chain/deployments/preprod.json`.

- [ ] **Step 1: Write failing tests.** `vesting.test.ts`: `decodes the vesting datum lockParts writes` (encode a `VestingDatum` with the same data lockParts uses, decode it, deep-equal); `findVestings keeps only the beneficiary's` (fake `IFetcher` returning three UTxOs, two beneficiaries → one result with `amount` 800n). `chainProxy.test.ts`: `allows the paths Mesh uses` (each path above → true), `refuses everything else` (`POST addresses/x/utxos`, `GET accounts/stake1...`, `GET ../admin`, `GET txs/zz` → false).
- [ ] **Step 2: Run** `cd off-chain && npx vitest run src/furrow/vesting.test.ts src/chainProxy.test.ts` → FAIL (modules missing).
- [ ] **Step 3: Implement** the modules and moves above. Keep `node.ts` exports unchanged for existing callers.
- [ ] **Step 4: Run** `just -f off-chain/Justfile test` → all pass (53 + new), and `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** `feat: add browser-safe chain helpers, vesting lookup and cover listing`.

### Task 2: Bag label codec

**Files:**
- Create: `frontend/src/lib/label.ts`
- Test: `frontend/src/lib/label.test.ts`
(Task 8 creates the rest of `frontend/`; if Task 2 runs first, create `frontend/package.json` with vitest only and let Task 8 extend it.)

**Interfaces:**
- Produces: `type BagLabel = { batchName: string; index: number; code: string; proof: string[] }`; `encodeLabel(l: BagLabel): string` → `SP1-<batchName>-<index>-<code>-<proof as base64url of the concatenated 32-byte hashes>`; `decodeLabel(text: string): BagLabel` (trims whitespace, case-insensitive hex, throws `Error("This is not a Seedproof bag label")` on anything malformed).

- [ ] **Step 1: Write failing tests:** `round-trips a label` (index 0 and 7, proof of 3 hashes); `accepts surrounding spaces and upper case`; `rejects tampered and malformed labels` (wrong prefix, 31-char code, proof length not a multiple of 32 bytes, negative index → throws the message above).
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/lib/label.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: add the bag label format`.

### Task 3: Verifier decision rule and verdict signing

**Files:**
- Create: `verifier/package.json`, `verifier/tsconfig.json`, `verifier/Justfile`, `verifier/.env.example`, `verifier/src/decide.ts`, `verifier/src/verdict.ts`
- Test: `verifier/src/decide.test.ts`, `verifier/src/verdict.test.ts`
- Modify: `.gitignore` (add `verifier/.env.local`, `verifier/data/`, `frontend/.env.local`, `frontend/dist`)

**Interfaces:**
- Produces:
  - `type PhotoCheck = { status: "failed" | "sprouted" | "unclear" | "skipped"; confidence: number; note: string }`
  - `type RainCheck = { status: "adequate" | "low" | "unknown"; mm: number | null; note: string }`
  - `type Decision = { decision: "approved" | "manual_review"; reasons: string[] }`
  - `decide(i: { photo: PhotoCheck; rain: RainCheck; batchClaims: number; minBatchClaims: number }): Decision`: manual review if photo is `sprouted` with confidence ≥ 0.7, or rain is `low`, or `batchClaims < minBatchClaims`; otherwise approved. `reasons` has one plain sentence per check, always all three.
  - `evidenceHash(photo: Uint8Array, claim: { batchName: string; index: number; farmer: string }): string` = blake2b-256 of (blake2b-256(photo) ‖ batchName ‖ index as 4-byte big-endian hex ‖ farmer).
  - `signVerdict(seed: string, policyId: string, coverName: string, evidence: string, validUntil: number): Promise<string>` (uses off-chain `signWith` + `verdictMessage`).
  - `VERDICT_TTL_MS = 1_800_000`.

- [ ] **Step 1: Scaffold** the package (deps: `devex-hackathon-off-chain: file:../off-chain`, `hono`, `@hono/node-server`, `dotenv`; dev: `typescript`, `tsx`, `vitest`, `@types/node`). Justfile `build` (tsc), `test` (vitest run), `clean`, `dev` (`tsx watch src/server.ts`). `.env.example` lists every variable of the Global Constraints with comments, no values.
- [ ] **Step 2: Write failing tests:** `approves a failed field with rain and enough claims`; `sends a confident sprouted photo to manual review`; `sends low rain to manual review`; `sends a batch below the claim minimum to manual review`; `approves when the photo check is skipped and rain is unknown`; `always gives three reasons`; `signs a verdict the off-chain verifier accepts` (`verifySignature(publicKeyOf(seed), verdictMessage(...), sig)` true); `evidence changes with any claim field`.
- [ ] **Step 3: Run** `cd verifier && npx vitest run` → FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** → PASS. **Commit** `feat: add the verifier's decision rule and verdict signing`.

### Task 4: Claim checks against the chain, and the claim store

**Files:**
- Create: `verifier/src/claims.ts`, `verifier/src/store.ts`
- Test: `verifier/src/claims.test.ts`, `verifier/src/store.test.ts`

**Interfaces:**
- Consumes: `FurrowContract.findBatch`, `findCover` (Task 1 unchanged), `coverName`.
- Produces:
  - `type CoverReader = Pick<FurrowContract, "findBatch" | "findCover" | "policyId">`
  - `class ClaimError extends Error { status: 400 | 404 | 409 }`
  - `checkClaim(c: CoverReader, claim: { batchName: string; index: number; farmer: string }, now: number): Promise<{ coverName: string; opensAt: number; closesAt: number }>`: 404 "No active cover for this bag and farmer"; 409 "Claims for this bag open at <ISO>" / "This bag's claim window has closed".
  - `type ClaimRecord = { id: string; batchName: string; index: number; farmer: string; evidence: string; decision: Decision; verdict?: string; validUntil?: number; createdAt: number; photoCheck: PhotoCheck; rainCheck: RainCheck }`
  - `class ClaimStore { constructor(path: string); add(r: ClaimRecord): Promise<void>; countBatch(batchName: string): number; list(): ClaimRecord[]; get(id: string): ClaimRecord | undefined; update(id: string, patch: Partial<ClaimRecord>): Promise<void> }` (JSON file, written atomically via temp file + rename, loaded at start).

- [ ] **Step 1: Write failing tests** with a fake `CoverReader`: `accepts an open window`; `refuses before the window opens`; `refuses after it closes`; `refuses a missing cover` (404); store: `persists and reloads`, `counts claims per batch`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: check claims against the chain and keep a claim log`.

### Task 5: Photo and rainfall checks, with sample photos

**Files:**
- Create: `verifier/src/photo.ts`, `verifier/src/rain.ts`, `verifier/samples/` (2 JPEGs, under 300 KB each), `verifier/samples/samples.json`
- Test: `verifier/src/photo.test.ts`, `verifier/src/rain.test.ts`

**Interfaces:**
- Produces:
  - `checkPhoto(photo: Uint8Array, opts: { apiKey?: string; model: string; samples: Record<string, PhotoCheck>; fetch?: typeof fetch; timeoutMs?: number }): Promise<PhotoCheck>`: a photo whose blake2b-256 is in `samples` returns the stored result; no key → `skipped`; otherwise POST `https://openrouter.ai/api/v1/chat/completions` with the image as a data URL and a prompt asking for JSON `{"status":"failed"|"sprouted"|"unclear","confidence":0..1,"note":"..."}`; any error, timeout (default 15 s) or bad JSON → `skipped` with the reason in `note`.
  - `checkRain(at: { lat: number; lon: number }, window: { from: string; to: string }, opts: { minMm: number; fetch?: typeof fetch; timeoutMs?: number }): Promise<RainCheck>` using `https://archive-api.open-meteo.com/v1/archive?...&daily=precipitation_sum`; failure → `unknown`. Results cached in memory by (lat, lon, window).
  - `DEMO_FARM = { lat, lon, window: { from, to }, name }`: pick a real smallholder area (Mukono, Uganda, about 0.35, 32.75) and a past 14-day window that the archive shows above 20 mm; record the measured total in a comment.
  - The real-location window is the 14 days before the claim date.

- [ ] **Step 1: Write failing tests** with a fake `fetch`: `returns the stored result for a sample photo` (no fetch call); `skips without an API key`; `parses the model's JSON`; `times out the photo check after 15 s` (fake fetch never resolves, `timeoutMs: 50` → `skipped`); `skips on malformed JSON`; rain: `sums daily precipitation`, `low below the minimum`, `unknown when the API fails`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.**
- [ ] **Step 4: Make the samples.** Generate two photos of a planted field where seed did not sprout with an OpenRouter image model (`google/gemini-3.1-flash-image`), save as JPEG, run each once through `checkPhoto` with the live key, and store the results in `samples.json` keyed by hash. They are AI-generated: say so in the README's third-party section.
- [ ] **Step 5: Run** → PASS. **Commit** `feat: add the photo and rainfall checks with sample photos`.

### Task 6: Tap

**Files:**
- Create: `verifier/src/tap.ts`
- Test: `verifier/src/tap.test.ts`

**Interfaces:**
- Consumes: deployment record (`stable.policyId`, `stable.name`).
- Produces:
  - `class TapLimiter { constructor(opts: { perIpPerHour: number; perDay: number }); check(ip: string, addresses: string[], now: number): string | null /* plain refusal or null */; record(ip: string, addresses: string[], now: number): void }`
  - `tapParts(to: { company: string; farmer: string }, stableUnit: string): PartEntry[]`: four lovelace outputs (15 and 5 tADA to each) and 1_000_000_000 of `stableUnit` to the company.
  - `serial<T>(fn: () => Promise<T>): Promise<T>`: runs one at a time in call order; `queueLength(): number`.
  - `runTap(input: { builder: TxBuilder; wallet: MeshWallet; provider: IFetcher; to: {...}; stableUnit: string }): Promise<string /* txHash */>`: build, sign, submit, `waitForTx` with the wallet address.

- [ ] **Step 1: Write failing tests:** `allows a new pair`; `refuses a repeated address` ("This wallet was already funded"); `refuses the 6th tap from one IP in an hour`; `refuses after the daily cap`; `tapParts sends the agreed amounts` (assert the five values); `serial runs in order, one at a time`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: add the demo tap`.

### Task 7: Verifier HTTP server

**Files:**
- Create: `verifier/src/app.ts` (Hono app factory, no listening), `verifier/src/server.ts` (env loading, real dependencies, `serve` on `PORT`, default 8787), `verifier/src/review.html.ts`
- Test: `verifier/src/app.test.ts` (uses `app.request`)
- Modify: top-level `Justfile` (`build`/`test`/`clean` include verifier; add `verifier` recipe = `just -f verifier/Justfile dev`)

**Interfaces:**
- Consumes: Tasks 1, 3-6.
- Produces: `createApp(deps: { contract: CoverReader; store: ClaimStore; limiter: TapLimiter; tap: (to) => Promise<string>; checkPhoto; checkRain; seed: string; minBatchClaims: number; adminToken: string; chainUrl: string; fetch: typeof fetch; now: () => number }): Hono`
  - `POST /api/tap` JSON `{company, farmer}` (both preprod bech32 addresses, validated) → `{txHash}`; 429 with the limiter's message.
  - `POST /api/claims` multipart: `batchName`, `index`, `farmerAddress`, `photo` (≤ 5 MB, image/*), optional `lat`, `lon` → `{id, decision, reasons, evidence, verdict?, validUntil?}`. Uses `DEMO_FARM` when no location.
  - `GET|POST /api/chain/*` → forwards to `chainUrl` only if `isAllowedChainPath`; else 403. Body ≤ 64 KB for POST.
  - `GET /review` (HTML list; asks for the token in the page, sent as bearer); `POST /api/review/:id/approve` (bearer `ADMIN_TOKEN`) signs and stores the verdict.
  - CORS: any origin, no credentials. Errors as `{error: "<plain sentence>"}`.

- [ ] **Step 1: Write failing tests:** `tap returns a tx hash`; `tap refuses bad addresses`; `claims returns a signed verdict when approved` (verdict verifies against the seed's public key); `claims without a verdict when manual review`; `claims refuses a 6 MB photo`; `chain proxy forwards allowed paths and refuses others`; `review approval needs the token`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** `server.ts` builds the real `FurrowContract` with `restoreDeployment` and the deployer `MeshWallet` (reads only), using `loadEnv` from `devex-hackathon-off-chain/node`.
- [ ] **Step 4: Run** `just -f verifier/Justfile test` → PASS; `just verifier` starts and `curl localhost:8787/api/chain/blocks/latest` returns a block.
- [ ] **Step 5: Commit** `feat: serve the verifier, tap and chain proxy`.

### Task 8: Frontend shell, wallets and chain wiring

**Files:**
- Create: `frontend/package.json`, `frontend/vite.config.ts`, `frontend/index.html`, `frontend/tsconfig.json`, `frontend/Justfile`, `frontend/.env.example`, `frontend/src/main.tsx`, `frontend/src/App.tsx`, `frontend/src/lib/chain.ts`, `frontend/src/lib/wallets.ts`, `frontend/src/lib/session.ts`, `frontend/src/styles/tokens.css`, `frontend/src/styles/global.css`
- Test: `frontend/src/lib/wallets.test.ts`, `frontend/src/lib/session.test.ts`, `frontend/src/lib/chain.test.ts`
- Modify: top-level `Justfile` (`build`/`test`/`clean` include frontend; `frontend:` = build on-chain and off-chain, then `just -f frontend/Justfile dev`)

**Interfaces:**
- Consumes: off-chain root export, `devex-hackathon-off-chain/deployments/preprod.json`, `isAllowedChainPath`.
- Produces:
  - `chain.ts`: `chainUrl(): string` (`VITE_CHAIN_URL` or `${location.origin}/api/chain`); `verifierUrl(): string` (`VITE_VERIFIER_URL`, default `http://localhost:8787`); `getProvider(): BlockfrostProvider` (one shared instance); `getContract(wallet: TxWallet): Promise<FurrowContract>` (`restoreDeployment` cached once); `checkDeployment(contract: FurrowContract): string | null` (message if the policy id differs from the record).
  - `wallets.ts`: `type RoleWallet = { kind: "demo" | "browser"; name: string; wallet: TxWallet; address: string /* bech32 */; keyHash: string }`; `createDemoWallets(): { company: string[]; farmer: string[] }`; `demoWallet(words: string[]): Promise<RoleWallet>`; `listBrowserWallets(): { id: string; name: string; icon: string }[]`; `connectBrowserWallet(id: string): Promise<RoleWallet>` (throws "Switch your wallet to preprod" unless `getNetworkId() === 0`; converts the hex change address to bech32).
  - `session.ts`: `type Session = { demo?: { company: string[]; farmer: string[] }; batches: { name: string; labels: string[]; terms: ... }[]; activity: { label: string; txHash: string; at: number }[] }`; `loadSession(storage: Storage): Session`; `saveSession(storage: Storage, s: Session): void` (key `seedproof.session.v1`, tolerant of bad JSON).
  - Vite dev middleware: `/api/chain/*` → Demeter preprod URL with `DEMETER_API_KEY` from `frontend/.env.local`, only when `isAllowedChainPath`. Node polyfills as Mesh needs (expect `vite-plugin-node-polyfills` for `Buffer`; verify, don't assume).
  - `frontend/Justfile`: `build` (`vite build`), `test` (`vitest run`), `dev` (`vite --port 5173`), `clean`.
  - `.env.example`: `DEMETER_API_KEY=` (your preprod key from demeter.run), `VITE_VERIFIER_URL=http://localhost:8787`.

- [ ] **Step 1: Spike first (15 min cap):** a page that builds `getContract` with a demo wallet and shows `contract.policyId` and the Settings fee. This proves Mesh runs in the Vite bundle. If it does not, stop and report what fails.
- [ ] **Step 2: Write failing tests:** `restores demo wallets and session from storage`; `tolerates corrupt storage`; `refuses a CIP-30 wallet on the wrong network` (fake `window.cardano` api with `getNetworkId` 1); `checkDeployment flags a different policy id`.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement**, with the start screen (what Seedproof is in two lines, "Start demo", "Connect a wallet") and the look from the spec: tokens in `tokens.css` (paper `#f4efe3`, ink green `#1f3d2b`, soil `#6b4a2b`, stamp red `#b5432f` for errors only; Fraunces for display, IBM Plex Mono for codes and hashes; visible focus rings; `prefers-reduced-motion` respected).
- [ ] **Step 5: Run** `just -f frontend/Justfile test` → PASS; `just frontend` serves `http://localhost:5173` and the start screen shows the deployed policy id.
- [ ] **Step 6: Commit** `feat: add the frontend shell with demo and browser wallets`.

### Task 9: Step runner and the seed company screen

**Files:**
- Create: `frontend/src/lib/steps.ts`, `frontend/src/components/Step.tsx`, `frontend/src/screens/Company.tsx`, `frontend/src/components/Labels.tsx`
- Test: `frontend/src/lib/steps.test.ts`

**Interfaces:**
- Produces:
  - `runTx(build: () => Promise<BuiltTx>, opts: { wallet: RoleWallet; label: string; onActivity: (a) => void }): Promise<string>`: build → sign → submit → `waitForTx(provider, hash, wallet.address)`; maps errors to plain sentences (insufficient funds → "This wallet needs more test ADA", known `FurrowContract` messages pass through, anything else "Something went wrong: <message>"), and is safe to retry.
  - `gate(now: number, opensAt?: number, closesAt?: number): { state: "early" | "open" | "closed"; at?: number }`.
  - `quickDemoTerms(now: number): BatchTerms` with the Global Constraints preset.
  - Company screen: terms form with the preset, "Register batch" (`buildCodeTree` of 8 `newBagCode`s, `registerBatch`), then labels (`encodeLabel` per bag) as printable seed-packet cards, "Copy", "Download CSV", "Print"; batch status (bags used, deposit left); "Close batch" gated by `sellBy + claimUntilMs`.

- [ ] **Step 1: Write failing tests:** `gates steps by chain time` (early/open/closed at the edges); `quickDemoTerms matches the preset`; `maps a wallet shortfall to a plain sentence`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; by hand: start demo, register a batch on preprod, see 8 labels.
- [ ] **Step 5: Commit** `feat: add the seed company screen`.

### Task 10: Farmer screen

**Files:**
- Create: `frontend/src/screens/Farmer.tsx`, `frontend/src/components/CoverCard.tsx`, `frontend/src/lib/claim.ts`, `frontend/public/samples/` (the two sample JPEGs from Task 5)
- Test: `frontend/src/lib/claim.test.ts`

**Interfaces:**
- Consumes: `decodeLabel`, `runTx`, `gate`, `coversOf`, `findVestings`, `collectVestingParts`, verifier `POST /api/claims`.
- Produces: `submitClaim(input: { batchName: string; index: number; farmerAddress: string; photo: Blob; location?: { lat: number; lon: number } }): Promise<{ decision: "approved" | "manual_review"; reasons: string[]; evidence: string; verdict?: string; validUntil?: number }>` (multipart to `verifierUrl()`, 30 s timeout, plain error on failure). Photos larger than 1600 px are scaled down in the browser before upload.
- Screen: paste label → "Activate cover" (`activate` with the farmer key hash) → covers list (`coversOf`) with countdown to the claim window → "Claim": choose photo or "Use a sample photo", optional "Use my location" → reasons shown → "Get paid" (`pay` with the verdict) → upfront shown, vesting card with end time → "Collect" when vested → "Expire cover" when the window has passed.

- [ ] **Step 1: Write failing tests:** `submitClaim sends the fields the verifier expects` (fake fetch inspects the FormData); `submitClaim reports a verifier outage plainly`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat: add the farmer screen`.

### Task 11: Activity, polish and the full run on this machine

**Files:**
- Create: `frontend/src/screens/Activity.tsx`, `verifier/scripts/e2e-preprod.ts`
- Modify: `README.md` (Run it: `just frontend`, `just verifier`, the demo journey, demo settings `MIN_BATCH_CLAIMS=1`, AI-generated sample photos in Third-party code), `spec/furrow.md` (claim step: no challenge code in this version; verifier rule with `MIN_BATCH_CLAIMS`), `AGENTS.md` only if the user agrees.

**Interfaces:**
- Activity: every transaction of the session with a `https://preprod.cardanoscan.io/transaction/<hash>` link, plus the deployed addresses from the record.
- `e2e-preprod.ts` (run by hand: `npx tsx scripts/e2e-preprod.ts`): two fresh wallets → tap through the running verifier → register (quick preset) → activate bags 0 and 1 → wait → claim bag 0 with a sample photo → pay → wait for vesting → collect → wait → expire bag 1 → close. Prints each tx hash; exits non-zero on any failure.

- [ ] **Step 1: Implement** Activity and the script.
- [ ] **Step 2: Run** `just verifier` and the e2e script against preprod → every step passes (about 25 minutes with the preset's waits).
- [ ] **Step 3: Run the same journey by hand in the browser** at `http://localhost:5173`, once with demo wallets and once with a CIP-30 wallet for the farmer. Record what was slow or unclear and fix it.
- [ ] **Step 4: Run** `just build && just test` from the root → green.
- [ ] **Step 5: Commit** `feat: add the activity view and the preprod end-to-end script` and `docs: describe the frontend and the verifier`.
- [ ] **Step 6: Stop and show the user.** Deployment waits for their approval.

### Task 12: Deployment scripts (run only after the user approves)

**Files:**
- Create: `deploy/vps.sh`, `deploy/Caddyfile`, `deploy/seedproof-verifier.service`, `frontend/netlify.toml`, `deploy/README.md`

**Interfaces:**
- `deploy/vps.sh <ip>`: on Ubuntu, idempotent: installs Node 22, Caddy, Aiken 1.1.24 and just if missing; clones or pulls the public repo to `/opt/seedproof`; runs `just build`; installs the systemd unit (`verifier` on 127.0.0.1:8787, env from `/opt/seedproof/verifier/.env.local`, which the script never writes and checks exists); Caddy serves `https://<ip-with-dashes>.sslip.io` → verifier. Prints the URL.
- `netlify.toml`: publish `frontend/dist`, SPA redirect, no build command (built locally with `VITE_CHAIN_URL=https://<host>/api/chain VITE_VERIFIER_URL=https://<host>` and uploaded with `netlify deploy --prod --dir frontend/dist`).

- [ ] **Step 1: Write the files.** `bash -n deploy/vps.sh` passes.
- [ ] **Step 2: Commit** `chore: add the VPS and Netlify deployment files`.
- [ ] **Step 3: With the user's go-ahead only:** copy `.env.local` to the VPS by hand (`scp`), run the script, deploy Netlify, run the e2e script against the VPS, add the hosted URL to the README.
