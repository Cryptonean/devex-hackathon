// The string printed on a bag's label: everything a farmer needs to activate
// cover. SP1-<batch name>-<bag index>-<code>-<Merkle proof as base64url>.
// Base64url may itself hold "-", so the proof is everything after the 4th dash.

export type BagLabel = { batchName: string; index: number; code: string; proof: string[] };

const PREFIX = "SP1";
const HASH_BYTES = 32;
const NOT_A_LABEL = "This is not a Seedproof bag label";

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) throw new Error(NOT_A_LABEL);
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

const hexToBytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
const bytesToHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export function encodeLabel(l: BagLabel): string {
  const proof = hexToBytes(l.proof.join(""));
  return [PREFIX, l.batchName, l.index, l.code, toBase64Url(proof)].join("-");
}

export function decodeLabel(text: string): BagLabel {
  const parts = text.trim().split("-");
  if (parts.length < 5) throw new Error(NOT_A_LABEL);
  const [prefix, rawName, rawIndex, rawCode] = parts;
  const batchName = rawName.toLowerCase();
  const code = rawCode.toLowerCase();
  if (
    prefix.toUpperCase() !== PREFIX ||
    !/^([0-9a-f]{2}){1,32}$/.test(batchName) ||
    !/^\d{1,9}$/.test(rawIndex) ||
    !/^[0-9a-f]{32}$/.test(code)
  ) {
    throw new Error(NOT_A_LABEL);
  }
  const proofBytes = fromBase64Url(parts.slice(4).join("-"));
  if (proofBytes.length % HASH_BYTES !== 0) throw new Error(NOT_A_LABEL);
  const hex = bytesToHex(proofBytes);
  const proof = Array.from({ length: proofBytes.length / HASH_BYTES }, (_, i) =>
    hex.slice(i * HASH_BYTES * 2, (i + 1) * HASH_BYTES * 2),
  );
  return { batchName, index: Number(rawIndex), code, proof };
}
