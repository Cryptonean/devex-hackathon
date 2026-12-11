// Smoke test: does Demeter (preprod) accept a transaction that spends the
// output of another one still in the mempool? Funds a fresh wallet from the
// deployer once, then runs ROUNDS of: build A (pay to self), build B on top
// of A (`after`), submit A and B back to back without waiting.
// Run from off-chain/: npx tsx scripts/chain-smoke.ts

import { MeshWallet, output, TxBuilder } from "@meshsdk/core";

import { createProvider, loadEnv, waitForTx } from "../src/node.js";

const ROUNDS = 5;
const loaded = loadEnv();
if (!loaded.ok) throw new Error(`Missing settings: ${loaded.missing.join(", ")}`);
const provider = createProvider(loaded.env.provider);
const builder = new TxBuilder({ network: "preprod", provider });
const t0 = Date.now();
const log = (s: string) => process.stdout.write(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s] ${s}\n`);

const deployer = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: loaded.env.mnemonic } });
await deployer.init();
const words = MeshWallet.brew() as string[];
const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
await wallet.init();
const me = await wallet.getChangeAddress();

const fund = await builder.build([output({ address: me, value: { lovelace: 30_000_000n } })], { payer: deployer });
await fund.sign();
await fund.submit();
await waitForTx(provider, fund.txHash, me);
log(`funded ${me.slice(0, 20)}…`);

let ok = 0;
for (let round = 1; round <= ROUNDS; round++) {
  const a = await builder.build([output({ address: me, value: { lovelace: 2_000_000n } })], { payer: wallet });
  await a.sign();
  const b = await builder.build([output({ address: me, value: { lovelace: 2_000_000n } })], { payer: wallet, after: a });
  await b.sign();
  const sent = Date.now();
  await a.submit();
  try {
    await b.submit();
    log(`round ${round}: A and B both accepted in ${Date.now() - sent} ms`);
    ok++;
  } catch (e) {
    log(`round ${round}: B refused: ${String(e).slice(0, 200)}`);
  }
  await waitForTx(provider, b.txHash, me).catch(() => waitForTx(provider, a.txHash, me));
  log(`round ${round}: in a block`);
}
log(`${ok} of ${ROUNDS} chained submissions accepted`);
