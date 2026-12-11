// A per-visitor sliding-window limit for the public endpoints (claims, weather
// readings, the chain relay), so one visitor cannot spend the provider quota or
// the photo model's budget. Memory is bounded: old entries are dropped.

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
