/**
 * Chain access for deploying the CIP-113 core and setting up Furrow's cover
 * token: build with a payer, sign, submit and wait. The provider and network
 * come from ../node.ts (the project's .env seam).
 */

import {
  BlockfrostProvider,
  certificate,
  deserializeAddress,
  MeshWallet,
  type NetworkInput,
  type PartsInput,
  serializeRewardAddress,
  TxBuilder,
  YaciProvider,
} from "@meshsdk/core";

export type ChainProvider = YaciProvider | BlockfrostProvider;

export interface Chain {
  provider: ChainProvider;
  network: NetworkInput;
  networkId: 0 | 1;
  /** "devnet", or the public network's name. */
  name: string;
}

export interface Account {
  wallet: MeshWallet;
  address: string;
  /** Payment key hash. */
  keyHash: string;
}

export async function account(chain: Chain, words: string[]): Promise<Account> {
  const wallet = new MeshWallet({
    networkId: chain.networkId,
    fetcher: chain.provider,
    submitter: chain.provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  return { wallet, address, keyHash: deserializeAddress(address).pubKeyHash };
}

export interface SubmitOptions {
  /** Accounts that sign besides the payer (required signers). */
  signers?: Account[];
  /** Payer UTxOs that coin selection must leave alone. */
  keep?: { txHash: string; outputIndex: number }[];
}

/**
 * Build `parts` with `payer` paying fees and taking change, sign with the
 * payer and every extra signer, submit, and wait until it is on chain.
 */
export async function submit(
  chain: Chain,
  payer: Account,
  parts: PartsInput,
  { signers = [], keep = [] }: SubmitOptions = {},
): Promise<string> {
  const kept = new Set(keep.map((r) => `${r.txHash}#${r.outputIndex}`));
  // Read the payer's UTxOs from the chain, not the wallet: the wallet keeps a
  // 10 s cache that can still list what the previous transaction spent.
  const utxos = (await chain.provider.fetchAddressUTxOs(payer.address)).filter(
    (u) => !kept.has(`${u.input.txHash}#${u.input.outputIndex}`),
  );
  const builder = new TxBuilder({ network: chain.network, provider: chain.provider });
  const { tx } = await builder.build(parts, {
    payer: { changeAddress: payer.address, utxos },
  });
  let signed = await payer.wallet.signTx(tx, true);
  for (const signer of signers) signed = await signer.wallet.signTx(signed, true);
  const hash = await chain.provider.submitTx(signed);
  // Also wait for the payer's address index, or the next build may pick a
  // UTxO this transaction just spent.
  await waitForTx(chain, hash, payer.address);
  return hash;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until the outputs of `hash` can be queried, and, with `address`,
 * until that address lists them too. */
export async function waitForTx(chain: Chain, hash: string, address?: string, timeoutMs = 180_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (
        (await chain.provider.fetchUTxOs(hash)).length > 0 &&
        (address === undefined ||
          (await chain.provider.fetchAddressUTxOs(address)).some((u) => u.input.txHash === hash))
      )
        return;
    } catch {
      // not indexed yet
    }
    await sleep(2000);
  }
  throw new Error(`tx ${hash} was not on chain after ${timeoutMs} ms`);
}

/** POSIX ms of the latest block. */
export async function chainTime(chain: Chain): Promise<number> {
  const block = await chain.provider.get("blocks/latest");
  return Number(block.time) * 1000;
}

export async function waitUntilChainTime(chain: Chain, ms: number, timeoutMs = 600_000) {
  const deadline = Date.now() + timeoutMs;
  while ((await chainTime(chain)) < ms) {
    if (Date.now() > deadline) throw new Error(`chain did not reach ${ms}`);
    await sleep(2000);
  }
}

/**
 * Register a script's stake credential so its withdraw-0 is allowed. Uses the
 * legacy registration certificate, which needs no script approval (Furrow has
 * no `publish` handler); the library's e2e suite does the same.
 */
export async function registerScriptStake(
  chain: Chain,
  payer: Account,
  scriptHash: string,
  keep: SubmitOptions["keep"] = [],
): Promise<void> {
  const stake = serializeRewardAddress(scriptHash, true, chain.networkId);
  try {
    await submit(chain, payer, certificate.legacyStakeRegistration({ stake }), { keep });
  } catch (err) {
    // Registering twice is the only expected failure; anything else is real.
    if (!/StakeKeyRegistered|already registered|StakeKeyAlreadyRegistered/i.test(String(err))) throw err;
  }
}
