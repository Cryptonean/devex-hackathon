import { describe, expect, it, vi } from "vitest";

import { createProver, type MithrilApi } from "./mithril";

// A real preprod payout and the certificate that covered it on 11 Dec 2026.
const TX = "951277935d71697f8a0bf73057f0f2d82733b2a6b173ca7e096b893ed30da340";
const CERT = "6aa31f878a20945c35ffaf2f5deb96cd4094b4a5fe401a90d90aec23cfaa67e7";

function fakeClient(over: Partial<MithrilApi> = {}): MithrilApi {
  return {
    get_cardano_transaction_proofs: vi.fn(async (hashes: string[]) => ({
      certificate_hash: CERT,
      transactions_hashes: hashes,
      latest_block_number: 5517149n,
    })),
    verify_certificate_chain: vi.fn(async (hash: string) => ({
      hash,
      epoch: 330,
      metadata: { signers: [{ party_id: "pool1a", stake: 2_000_000 }, { party_id: "pool1b", stake: 3_000_000 }] },
    })),
    verify_cardano_transaction_proof_then_compute_message: vi.fn(async () => ({ message_parts: new Map() })),
    verify_message_match_certificate: vi.fn(async () => true),
    ...over,
  };
}

describe("proveTx", () => {
  it("proves a certified payout and checks chain, proof and signature in that order", async () => {
    const client = fakeClient();
    const load = vi.fn(async () => client);
    const prove = createProver(load);

    const out = await prove(` ${TX.toUpperCase()} `);

    // The result names the (normalised) hash it proved, so the page can show which tx it is about.
    expect(out).toEqual({ status: "certified", txHash: TX, certificateHash: CERT, epoch: 330, blockNumber: 5517149, signers: 2, stake: 5_000_000 });
    expect(client.verify_certificate_chain).toHaveBeenCalledWith(CERT);
    const order = [client.verify_certificate_chain, client.verify_cardano_transaction_proof_then_compute_message, client.verify_message_match_certificate]
      .map((f) => vi.mocked(f).mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // Cached: a second ask touches neither the WASM nor the aggregator.
    expect(await prove(TX)).toBe(out);
    expect(load).toHaveBeenCalledTimes(1);
    expect(client.get_cardano_transaction_proofs).toHaveBeenCalledTimes(1);
  });

  it("says not yet when the aggregator has not certified the transaction", async () => {
    const client = fakeClient({
      get_cardano_transaction_proofs: vi.fn(async () => ({ certificate_hash: CERT, transactions_hashes: [], latest_block_number: 5517149n })),
    });
    const out = await createProver(async () => client)(TX.toUpperCase());
    expect(out).toMatchObject({ status: "not_yet", txHash: TX });
    if (out.status === "not_yet") expect(out.note).toMatch(/block 5,517,149\..*35 to 45 minutes/);
    expect(client.verify_certificate_chain).not.toHaveBeenCalled();
  });

  it("refuses a proof the certificate did not sign, and does not cache it", async () => {
    const client = fakeClient({ verify_message_match_certificate: vi.fn(async () => false) });
    const prove = createProver(async () => client);
    expect(await prove(TX)).toMatchObject({ status: "error", note: expect.stringMatching(/does not match/) });
    await prove(TX);
    expect(client.get_cardano_transaction_proofs).toHaveBeenCalledTimes(2);
  });

  it("turns a broken chain (the WASM throws a string) into an error", async () => {
    const client = fakeClient({
      verify_certificate_chain: vi.fn(async () => {
        throw "Certificate chain of certificate 'x' is invalid\n\nCaused by: genesis";
      }),
    });
    expect(await createProver(async () => client)(TX)).toEqual({
      status: "error",
      note: "Could not prove it with Mithril: Certificate chain of certificate 'x' is invalid",
    });
  });

  it("retries loading the WASM after a failed load", async () => {
    const load = vi.fn<() => Promise<MithrilApi>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(fakeClient());
    const prove = createProver(load);
    expect(await prove(TX)).toEqual({ status: "error", note: "Could not prove it with Mithril: offline" });
    expect((await prove(TX)).status).toBe("certified");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("rejects anything that is not a transaction hash without loading the WASM", async () => {
    const load = vi.fn(async () => fakeClient());
    const prove = createProver(load);
    // "invalid", not "error": trying the same text again cannot help.
    for (const text of ["addr_test1qq", "", TX.slice(1), `${TX}0`]) {
      expect(await prove(text)).toEqual({ status: "invalid", note: "Paste a 64-character transaction hash." });
    }
    expect(load).not.toHaveBeenCalled();
  });
});
