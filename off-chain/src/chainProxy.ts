// The Blockfrost-compatible paths Mesh needs to build, evaluate and submit
// Seedproof transactions. A proxy that holds the provider key (the verifier
// on the VPS, or the frontend's local dev server) forwards only these, so the
// key cannot be used for anything else through it.

const HEX = (n: number) => `[0-9a-fA-F]{${n}}`;
const ADDRESS = "(addr|addr_test)1[0-9a-z]+";

const GET = [
  `addresses/${ADDRESS}/utxos(/[0-9a-fA-F]{56,120})?`,
  `txs/${HEX(64)}(/utxos|/cbor|/redeemers)?`,
  "epochs/latest/parameters",
  "blocks/latest",
  `scripts/${HEX(56)}(/cbor|/json)?`,
  "genesis",
].map((p) => new RegExp(`^${p}$`));

const POST = ["tx/submit", "utils/txs/evaluate(/utxos)?"].map((p) => new RegExp(`^${p}$`));

/** Whether a proxy may forward `method path` (path without a leading slash or query). */
export function isAllowedChainPath(method: string, path: string): boolean {
  const rules = method === "GET" ? GET : method === "POST" ? POST : [];
  return rules.some((rule) => rule.test(path));
}
