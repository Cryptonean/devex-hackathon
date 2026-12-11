import { isIPv6 } from "node:net";

// A per-visitor sliding-window limit for the public endpoints (claims, weather
// readings, the chain relay), so one visitor cannot spend the provider quota or
// the photo model's budget. Memory is bounded: old entries are dropped.

/**
 * The network a client address stands for, as a limit's key: an IPv4 address
 * as it is, an IPv6 address as its /64 (one home or phone usually holds a
 * whole /64, so keying by address would let it pose as countless networks).
 * Anything else comes back unchanged.
 */
export function ipNetwork(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  const address = ip.split("%")[0];
  if (!isIPv6(address)) return ip;
  const [head, tail] = address.split("::");
  const groups = (part: string | undefined): string[] => (part ? part.split(":") : []);
  const h = groups(head);
  const t = groups(tail);
  // A dotted IPv4 tail fills two groups.
  const width = h.length + t.reduce((n, g) => n + (g.includes(".") ? 2 : 1), 0);
  const full = tail === undefined ? h : [...h, ...Array<string>(8 - width).fill("0"), ...t];
  return `${full.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

export class RateLimit {
  private hits = new Map<string, number[]>();

  constructor(private readonly opts: { max: number; windowMs: number; maxKeys?: number }) {}

  /** Whether `key` may make one more request at `now`; counts it when it may. */
  allow(key: string, now: number): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - this.opts.windowMs);
    if (recent.length >= this.opts.max) {
      this.hits.set(key, recent);
      return false;
    }
    this.hits.delete(key); // re-insert at the end: the map stays in least-recent order
    this.hits.set(key, [...recent, now]);
    const maxKeys = this.opts.maxKeys ?? 10_000;
    while (this.hits.size > maxKeys) this.hits.delete(this.hits.keys().next().value as string);
    return true;
  }
}
