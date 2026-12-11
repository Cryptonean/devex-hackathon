import { describe, expect, it } from "vitest";

import { emptySession, loadSession, saveSession, SESSION_KEY } from "./session";
import { createDemoWallets, demoWallet } from "./wallets";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

describe("session", () => {
  it("restores demo wallets and session from storage", async () => {
    const storage = memoryStorage();
    const demo = createDemoWallets();
    const before = await demoWallet(demo.farmer, "Demo farmer");
    const session = {
      ...emptySession(),
      demo,
      batches: [
        {
          name: "ab".repeat(32),
          labels: ["SP1-x"],
          terms: { payoutPerBag: "20000000", upfrontPerBag: "12000000", vestMs: 1, sellBy: 2, claimFromMs: 3, claimUntilMs: 4 },
          txHash: "cd".repeat(32),
          at: 5,
        },
      ],
      activity: [{ label: "Register batch", txHash: "ef".repeat(32), at: 6 }],
    };
    saveSession(storage, session);

    const restored = loadSession(storage);
    expect(restored).toEqual(session);
    const after = await demoWallet(restored.demo!.farmer, "Demo farmer");
    expect(after.address).toBe(before.address);
    expect(after.keyHash).toBe(before.keyHash);
    expect(after.address.startsWith("addr_test1")).toBe(true);
  });

  it("tolerates corrupt storage", () => {
    const storage = memoryStorage();
    expect(loadSession(storage)).toEqual(emptySession());
    for (const bad of ["{not json", "null", "42", '{"batches":"nope"}', '{"demo":{"company":[1]}}']) {
      storage.setItem(SESSION_KEY, bad);
      expect(loadSession(storage), bad).toEqual(emptySession());
    }
  });
});
