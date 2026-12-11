import { describe, expect, it, vi } from "vitest";

import { createRelay, KOIOS_SUBMIT_URL, type RelayDeps } from "./broadcast.js";

const HASH = "ab".repeat(32);
const CBOR = "84a400" + "cd".repeat(60);

function relayWith(over: Partial<RelayDeps> = {}) {
  const log = vi.fn();
  const d: RelayDeps = {
    fetch: vi.fn(async () => new Response(JSON.stringify(HASH), { status: 202 })) as unknown as typeof fetch,
    submitTx: vi.fn(async () => HASH),
    waitForTx: vi.fn(async () => undefined),
    log,
    ...over,
  };
  return { relay: createRelay(d), d, log };
}

const logged = (log: ReturnType<typeof vi.fn>): string => log.mock.calls.map((c) => String(c[0])).join("\n");

describe("createRelay", () => {
  it("sends the signed tx to Koios as CBOR bytes, and no more once it is seen", async () => {
    const { relay, d } = relayWith();
    await relay({ txHash: HASH, signedTx: CBOR });
    const [url, init] = vi.mocked(d.fetch).mock.calls[0] as [string, RequestInit];
    expect(url).toBe(KOIOS_SUBMIT_URL);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/cbor");
    expect(Buffer.from(init.body as Uint8Array).toString("hex")).toBe(CBOR);
    expect(d.waitForTx).toHaveBeenCalledWith(HASH);
    expect(d.fetch).toHaveBeenCalledTimes(1);
    expect(d.submitTx).not.toHaveBeenCalled();
  });

  it("does not throw on a Koios refusal or outage, and never logs the tx", async () => {
    const refusal = vi.fn(async () => new Response(`"transaction already in mempool ${CBOR}"`, { status: 400 }));
    const a = relayWith({ fetch: refusal as unknown as typeof fetch });
    await expect(a.relay({ txHash: HASH, signedTx: CBOR })).resolves.toBeUndefined();
    expect(logged(a.log)).toMatch(new RegExp(`Koios did not take tx ${HASH} \\(status 400: .*already in mempool`));

    const down = vi.fn(async () => Promise.reject(new Error("getaddrinfo ENOTFOUND")));
    const b = relayWith({ fetch: down as unknown as typeof fetch });
    await expect(b.relay({ txHash: HASH, signedTx: CBOR })).resolves.toBeUndefined();
    expect(logged(b.log)).toMatch(/Koios could not be reached/);

    for (const log of [a.log, b.log]) expect(logged(log)).not.toContain(CBOR.slice(6, 60));
  });

  it("stays quiet when Koios says the inputs are spent: the first send already landed", async () => {
    const spent = vi.fn(async () => new Response('{"error":["ConwayMempoolFailure \\"All inputs are spent. Transaction has probably already been included\\""]}', { status: 400 }));
    const a = relayWith({ fetch: spent as unknown as typeof fetch });
    await a.relay({ txHash: HASH, signedTx: CBOR });
    expect(logged(a.log)).toBe("");
  });

  it("sends the same tx again to both when it is not seen in time", async () => {
    const waitForTx = vi.fn().mockRejectedValueOnce(new Error("not confirmed in time")).mockResolvedValueOnce(undefined);
    const { relay, d, log } = relayWith({ waitForTx });
    await relay({ txHash: HASH, signedTx: CBOR });
    expect(d.submitTx).toHaveBeenCalledWith(CBOR);
    expect(d.fetch).toHaveBeenCalledTimes(2);
    expect(waitForTx).toHaveBeenCalledTimes(2);
    expect(logged(log)).toMatch(/on chain after the second send/);
  });

  it("says so when the tx is still not on chain after the second send, and never throws", async () => {
    const waitForTx = vi.fn(async () => Promise.reject(new Error("not confirmed in time")));
    const submitTx = vi.fn(async () => Promise.reject(new Error(`BadInputsUTxO ${CBOR}`)));
    const { relay, log } = relayWith({ waitForTx, submitTx });
    await expect(relay({ txHash: HASH, signedTx: CBOR })).resolves.toBeUndefined();
    expect(logged(log)).toMatch(/still not on chain/);
    expect(logged(log)).toMatch(/BadInputsUTxO/);
    expect(logged(log)).not.toContain(CBOR.slice(6, 60));
  });

  it("does nothing without a signed tx", async () => {
    const { relay, d } = relayWith();
    await relay({ txHash: HASH, signedTx: undefined });
    expect(d.fetch).not.toHaveBeenCalled();
    expect(d.waitForTx).not.toHaveBeenCalled();
  });
});
