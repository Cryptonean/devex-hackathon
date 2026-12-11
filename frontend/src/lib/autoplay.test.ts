import { assertTerms } from "devex-hackathon-off-chain";
import { describe, expect, it } from "vitest";

import { demoTerms, sendWithRetry } from "./autoplay";

describe("the one-click demo", () => {
  it("uses short windows the contract accepts", () => {
    const now = 1_800_000_000_000;
    const t = demoTerms(now);
    expect(() => assertTerms(t, now)).not.toThrow();
    expect(t.claimFromMs).toBe(0);
    expect(t.claimUntilMs).toBe(120_000);
    expect(t.vestMs).toBe(60_000);
    // The whole run ends when the batch can be closed: under 5 minutes.
    expect(t.sellBy + t.claimUntilMs - now).toBeLessThanOrEqual(5 * 60_000);
  });

  it("signs once and resubmits the same transaction until it is accepted", async () => {
    let signs = 0;
    let submits = 0;
    const built = {
      txHash: "ab".repeat(32),
      sign: async () => void signs++,
      submit: async () => {
        submits++;
        if (submits < 3) throw new Error("parent not seen yet");
      },
    };
    const hash = await sendWithRetry(built, {}, { sleep: async () => {} });
    expect(hash).toBe(built.txHash);
    expect(signs).toBe(1);
    expect(submits).toBe(3);
  });

  it("treats a refused resubmit as sent when the transaction is already in a block", async () => {
    let submits = 0;
    const built = {
      txHash: "ef".repeat(32),
      sign: async () => {},
      submit: async () => {
        submits++;
        throw new Error("All inputs are spent");
      },
    };
    const hash = await sendWithRetry(built, {}, { sleep: async () => {}, landed: async () => true });
    expect(hash).toBe(built.txHash);
    expect(submits).toBe(1);
  });

  it("gives up with the last error after its time limit", async () => {
    let t = 0;
    const built = {
      txHash: "cd".repeat(32),
      sign: async () => {},
      submit: async () => {
        throw new Error("refused");
      },
    };
    await expect(
      sendWithRetry(built, {}, { sleep: async (ms) => void (t += ms), now: () => t, timeoutMs: 10_000 }),
    ).rejects.toThrow("refused");
  });
});
