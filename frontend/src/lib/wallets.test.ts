import { afterEach, describe, expect, it, vi } from "vitest";

import { connectBrowserWallet, listBrowserWallets } from "./wallets";

const ADDRESS_HEX =
  "004a19dd6155e858fcc429c5486159388e57915f3b9160b4842f6c0440824f8e977d89b3e589f34e495066e461d0aa3b305bfabece017dd781";

function fakeCardano(networkId: number) {
  const api = {
    getNetworkId: async () => networkId,
    getChangeAddress: async () => ADDRESS_HEX,
    getUtxos: async () => [],
    signTx: async () => "",
  };
  return { lace: { name: "Lace", icon: "data:image/png;base64,", apiVersion: "0.1.0", enable: async () => api } };
}

afterEach(() => vi.unstubAllGlobals());

describe("browser wallets", () => {
  it("refuses a CIP-30 wallet on the wrong network", async () => {
    vi.stubGlobal("window", { cardano: fakeCardano(1) });
    await expect(connectBrowserWallet("lace")).rejects.toThrow("Switch your wallet to preprod");
  });

  it("connects a preprod wallet and reads its bech32 address", async () => {
    vi.stubGlobal("window", { cardano: fakeCardano(0) });
    expect(listBrowserWallets()).toEqual([{ id: "lace", name: "Lace", icon: "data:image/png;base64," }]);
    const w = await connectBrowserWallet("lace");
    expect(w.kind).toBe("browser");
    expect(w.address).toMatch(/^addr_test1/);
    expect(w.keyHash).toBe("4a19dd6155e858fcc429c5486159388e57915f3b9160b4842f6c0440");
  });
});
