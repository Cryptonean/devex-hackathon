import { fetchWithin, messageOf } from "./http.js";

// Demeter's submit endpoint has taken a transaction, returned its hash and
// then dropped it. So each transaction the verifier submits also goes to
// Koios preprod's public submittx, and one still not on chain after
// waitForTx's wait is sent to both once more. Koios is best effort: its
// refusals ("already in mempool", "inputs spent") are logged in one line and
// never thrown. The transaction itself is never logged.

export const KOIOS_SUBMIT_URL = "https://preprod.koios.rest/api/v1/submittx";
const KOIOS_TIMEOUT_MS = 10_000;
/** Of a refusal, at most this much is logged. */
const REASON_MAX = 160;

export type RelayDeps = {
  fetch: typeof fetch;
  /** The provider's own submit (Demeter), for the one resend; resolves to the tx hash. */
  submitTx: (cbor: string) => Promise<string>;
  /** Resolves once the tx is on chain; rejects when it is not seen in time (waitForTx, about 3 minutes). */
  waitForTx: (txHash: string) => Promise<void>;
  log: (message: string) => void;
};

/** A submitted tx: `signedTx` is its CBOR hex with every witness (MeshJS BuiltTx.signedTx). */
export type SignedTx = { txHash: string; signedTx?: string };

/** One line of a refusal, without any long hex (a tx an error may echo). */
const brief = (text: string): string =>
  text.replace(/[0-9a-f]{64,}/gi, "<hex>").replace(/\s+/g, " ").trim().slice(0, REASON_MAX);

/**
 * After the provider took a tx: send it to Koios too, wait to see it on
 * chain, and send it to both once more if it is not seen. Never rejects;
 * callers run it in the background.
 */
export function createRelay(d: RelayDeps): (tx: SignedTx) => Promise<void> {
  async function koios(cbor: string, txHash: string): Promise<void> {
    try {
      const init = { method: "POST", headers: { "Content-Type": "application/cbor" }, body: Buffer.from(cbor, "hex") };
      const res = await fetchWithin(d.fetch, KOIOS_SUBMIT_URL, init, KOIOS_TIMEOUT_MS);
      if (res.ok) return;
      const raw = await res.text().catch(() => "");
      // The node already has every input spent: the first send landed. Nothing to say.
      if (/All inputs are spent/i.test(raw)) return;
      const reason = brief(raw);
      d.log(`Koios did not take tx ${txHash} (status ${res.status}${reason ? `: ${reason}` : ""})`);
    } catch (e) {
      d.log(`Koios could not be reached for tx ${txHash} (${brief(messageOf(e))})`);
    }
  }

  const seen = (txHash: string): Promise<boolean> => d.waitForTx(txHash).then(() => true, () => false);

  return async ({ txHash, signedTx: cbor }) => {
    if (!cbor) return;
    await koios(cbor, txHash);
    if (await seen(txHash)) return;
    d.log(`Tx ${txHash} not on chain yet: sending it again to Demeter and Koios`);
    await Promise.all([
      d.submitTx(cbor).catch((e: unknown) => d.log(`Demeter did not take tx ${txHash} again (${brief(messageOf(e))})`)),
      koios(cbor, txHash),
    ]);
    d.log((await seen(txHash)) ? `Tx ${txHash} on chain after the second send` : `Tx ${txHash} still not on chain after a second send`);
  };
}
