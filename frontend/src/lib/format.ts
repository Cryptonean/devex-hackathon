// Small display helpers.

const DECIMALS = 6; // tUSD, like ADA, has 6 decimals

/** 20000000n → "20", 50000n → "0.05". */
export function fmtUnits(units: bigint): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const whole = abs / 10n ** BigInt(DECIMALS);
  const frac = (abs % 10n ** BigInt(DECIMALS)).toString().padStart(DECIMALS, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole.toLocaleString("en-US")}${frac ? `.${frac}` : ""}`;
}

/** "12.5" → 12500000n; throws a plain message on anything else. */
export function parseUnits(text: string, what: string): bigint {
  const t = text.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(t)) throw new Error(`${what}: enter a number with up to 6 decimals`);
  const [whole, frac = ""] = t.split(".");
  return BigInt(whole) * 10n ** BigInt(DECIMALS) + BigInt(frac.padEnd(DECIMALS, "0"));
}

export const fmtTime = (ms: number) =>
  new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  return m > 0 ? `${m} min ${String(s % 60).padStart(2, "0")} s` : `${s} s`;
}

export const shortHash = (h: string, n = 8) => (h.length > n * 2 + 1 ? `${h.slice(0, n)}…${h.slice(-n)}` : h);
export const txLink = (hash: string) => `https://preprod.cardanoscan.io/transaction/${hash}`;

/** Hex that spells plain text ("44656d6f206c6f742041") reads as that text ("Demo lot A"); other hex is shortened. */
export function readableName(hex: string, n = 12): string {
  if (/^(?:[0-9a-f]{2})+$/i.test(hex)) {
    const text = String.fromCharCode(...(hex.match(/../g) ?? []).map((b) => parseInt(b, 16)));
    if (/^[\x20-\x7e]+$/.test(text) && /[a-z]/i.test(text)) return text;
  }
  return shortHash(hex, n);
}
