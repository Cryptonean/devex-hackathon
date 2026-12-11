import { deserializeAddress } from "@meshsdk/core";
import { MAX_BAGS } from "devex-hackathon-off-chain";

// Input checks for the HTTP API. Each returns null for anything invalid.

const PREPROD_ADDRESS = /^addr_test1[0-9a-z]{50,110}$/;

/** The payment key hash of a preprod bech32 key address. */
export function preprodKeyHash(address: unknown): string | null {
  if (typeof address !== "string" || !PREPROD_ADDRESS.test(address)) return null;
  try {
    return deserializeAddress(address).pubKeyHash || null;
  } catch {
    return null;
  }
}

/** A batch name: its token name, 1 to 32 bytes of hex (lower case). */
export function batchName(value: unknown): string | null {
  if (typeof value !== "string" || !/^([0-9a-fA-F]{2}){1,32}$/.test(value)) return null;
  return value.toLowerCase();
}

/** A bag index: a whole number from 0 to MAX_BAGS - 1. */
export function bagIndex(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{1,4}$/.test(value)) return null;
  const n = Number(value);
  return n < MAX_BAGS ? n : null;
}

const coordinate = (value: unknown, limit: number): number | null => {
  if (typeof value !== "string" || !/^-?\d{1,3}(\.\d{1,8})?$/.test(value)) return null;
  const n = Number(value);
  return Math.abs(n) <= limit ? n : null;
};

/** Optional location: undefined when neither is given, null when invalid. */
export function location(lat: unknown, lon: unknown): { lat: number; lon: number } | null | undefined {
  if ((lat === undefined || lat === "") && (lon === undefined || lon === "")) return undefined;
  const la = coordinate(lat, 90);
  const lo = coordinate(lon, 180);
  return la === null || lo === null ? null : { lat: la, lon: lo };
}
