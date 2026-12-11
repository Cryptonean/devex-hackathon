// Mithril proof of payout: proves in this browser that a transaction is on
// Cardano preprod, from a certificate signed by stake pools. The aggregator only
// serves data; the WASM client checks the Merkle proof against the certificate
// and the certificate chain back to the genesis key below, so nothing it says is
// taken on trust.

/** Official preprod aggregator, from https://mithril.network/doc/manual/getting-started/network-configurations */
export const AGGREGATOR_URL = "https://aggregator.release-preprod.api.mithril.network/aggregator";

/**
 * Preprod genesis verification key, copied from
 * https://raw.githubusercontent.com/IntersectMBO/mithril/main/mithril-infra/configuration/release-preprod/genesis.vkey
 * (the release-preprod entry of the same docs page). Every certificate chain is
 * checked against it, so it must never be fetched at run time.
 */
export const GENESIS_VKEY =
  "5b3132372c37332c3132342c3136312c362c3133372c3133312c3231332c3230372c3131372c3139382c38352c3137362c3139392c3136322c3234312c36382c3132332c3131392c3134352c31332c3233322c3234332c34392c3232392c322c3234392c3230352c3230352c33392c3233352c34345d";

export const EXPLORER_URL = `https://mithril.network/explorer?aggregator=${encodeURIComponent(AGGREGATOR_URL)}`;
export const certificateUrl = (hash: string) => `${AGGREGATOR_URL}/certificate/${hash}`;

/**
 * Preprod Mithril signs transactions up to 100 blocks behind the tip, in steps
 * of 30 blocks (aggregator /epoch-settings). Measured on 11 Dec 2026: 35 and 43
 * minutes from block to certificate.
 */
export const CERTIFY_DELAY = "about 35 to 45 minutes";

// certified and not_yet carry the hash they are about (trimmed, lower case), so
// a result can never be shown under a different hash than the one checked.
export type Proof =
  | {
      status: "certified";
      txHash: string;
      certificateHash: string;
      epoch: number;
      /** The last block the certificate covers: the transaction is in it or before it. */
      blockNumber?: number;
      /** Stake pools whose signatures are in the certificate, and their stake in lovelace. */
      signers?: number;
      stake?: number;
    }
  | { status: "not_yet"; txHash: string; note: string }
  /** The text is not a transaction hash: asking again with it cannot help. */
  | { status: "invalid"; note: string }
  | { status: "error"; note: string };

type TxProofs = {
  certificate_hash: string;
  transactions_hashes: string[];
  latest_block_number: bigint;
};

type Certificate = {
  hash: string;
  epoch: number;
  metadata?: { signers?: { party_id: string; stake: number }[] };
};

/** The part of the WASM MithrilClient used here, so tests can pass a fake. */
export interface MithrilApi {
  get_cardano_transaction_proofs(hashes: string[]): Promise<TxProofs>;
  verify_certificate_chain(hash: string): Promise<Certificate>;
  verify_cardano_transaction_proof_then_compute_message(proof: TxProofs, certificate: Certificate): Promise<unknown>;
  verify_message_match_certificate(message: unknown, certificate: Certificate): Promise<boolean>;
}

// Loaded only when a proof is asked for: the WASM is about 2 MB.
async function loadClient(): Promise<MithrilApi> {
  const [{ default: init, MithrilClient }, { default: wasmUrl }] = await Promise.all([
    import("@mithril-dev/mithril-client-wasm/dist/web/mithril_client_wasm.js"),
    import("@mithril-dev/mithril-client-wasm/dist/web/mithril_client_wasm_bg.wasm?url"),
  ]);
  await init({ module_or_path: wasmUrl });
  // No certificate cache: every proof walks the whole chain (about 130
  // certificates, a minute in a browser) and trusts nothing it saw before.
  return new MithrilClient(AGGREGATOR_URL, GENESIS_VKEY, {});
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).split("\n")[0];

export function createProver(load: () => Promise<MithrilApi>): (txHash: string) => Promise<Proof> {
  let client: Promise<MithrilApi> | undefined;
  const proven = new Map<string, Proof>();

  return async (input) => {
    const txHash = input.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(txHash)) return { status: "invalid", note: "Paste a 64-character transaction hash." };
    const known = proven.get(txHash);
    if (known) return known;
    try {
      client ??= load().catch((e: unknown) => {
        client = undefined;
        throw e;
      });
      const mithril = await client;
      const proof = await mithril.get_cardano_transaction_proofs([txHash]);
      if (!proof.transactions_hashes.includes(txHash)) {
        return {
          status: "not_yet",
          txHash,
          note:
            `Mithril has not certified this transaction yet: its latest certificate covers preprod up to block ${Number(proof.latest_block_number).toLocaleString("en-US")}. ` +
            `Stake pools certify transactions in batches, ${CERTIFY_DELAY} after they land. A hash that is not on preprod is never certified.`,
        };
      }
      // Order matters: the chain makes the certificate trustworthy, then the
      // proof must hash to the Merkle root that certificate signed.
      const certificate = await mithril.verify_certificate_chain(proof.certificate_hash);
      const signed = await mithril.verify_cardano_transaction_proof_then_compute_message(proof, certificate);
      if (!(await mithril.verify_message_match_certificate(signed, certificate))) {
        return { status: "error", note: "The proof does not match the signed certificate, so it proves nothing." };
      }
      const signers = certificate.metadata?.signers;
      const result: Proof = {
        status: "certified",
        txHash,
        certificateHash: certificate.hash,
        epoch: Number(certificate.epoch),
        blockNumber: Number(proof.latest_block_number),
        signers: signers?.length,
        stake: signers?.reduce((sum, s) => sum + Number(s.stake), 0),
      };
      proven.set(txHash, result);
      return result;
    } catch (e) {
      return { status: "error", note: `Could not prove it with Mithril: ${message(e)}` };
    }
  };
}

export const proveTx = createProver(loadClient);
