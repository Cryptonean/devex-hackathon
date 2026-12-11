import { core, deserializeAddress, MeshWallet, type TxWallet } from "@meshsdk/core";

import { getProvider } from "./chain";

// The two kinds of wallet a role can use: a demo wallet made in this browser
// from mnemonic words, or a CIP-30 browser wallet (Lace, Eternl, ...).

export type RoleWallet = {
  kind: "demo" | "browser";
  name: string;
  wallet: TxWallet;
  /** bech32 */
  address: string;
  /** payment key hash */
  keyHash: string;
};

type Cip30Entry = { name?: string; icon?: string; enable?: () => Promise<TxWallet & { getNetworkId(): Promise<number> }> };
const injected = (): Record<string, Cip30Entry> =>
  ((globalThis as { window?: { cardano?: Record<string, Cip30Entry> } }).window?.cardano ?? {});

const words = (): string[] => {
  const brewed = MeshWallet.brew();
  return Array.isArray(brewed) ? brewed : String(brewed).split(" ");
};

export function createDemoWallets(): { company: string[]; farmer: string[] } {
  return { company: words(), farmer: words() };
}

function keyHashOf(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error("This wallet's address has no payment key");
  return pubKeyHash;
}

export async function demoWallet(mnemonic: string[], name = "Demo wallet"): Promise<RoleWallet> {
  const provider = getProvider();
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: mnemonic },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  return { kind: "demo", name, wallet, address, keyHash: keyHashOf(address) };
}

export function listBrowserWallets(): { id: string; name: string; icon: string }[] {
  return Object.entries(injected())
    .filter(([, w]) => typeof w === "object" && w !== null && typeof w.enable === "function" && typeof w.name === "string")
    .map(([id, w]) => ({ id, name: w.name!, icon: w.icon ?? "" }));
}

export async function connectBrowserWallet(id: string): Promise<RoleWallet> {
  const entry = injected()[id];
  if (!entry?.enable) throw new Error("That wallet is not installed in this browser");
  let api;
  try {
    api = await entry.enable();
  } catch {
    throw new Error("The wallet did not allow the connection");
  }
  // CIP-30 tells only mainnet (1) from test networks (0).
  if ((await api.getNetworkId()) !== 0) throw new Error("Switch your wallet to preprod, then connect again");
  const address = core.Address.fromString(await api.getChangeAddress())?.toBech32();
  if (!address) throw new Error("Could not read this wallet's address");
  return { kind: "browser", name: entry.name ?? id, wallet: api, address, keyHash: keyHashOf(address) };
}
