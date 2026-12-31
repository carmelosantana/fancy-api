export type RateLimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

/**
 * In-memory token bucket. Fancy runs as a single instance, so one process sees
 * every request. On serverless hosts each instance keeps its own buckets.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  private readonly maxKeys: number;

  constructor(private readonly options: { burst: number; refillMs: number; maxKeys?: number }) {
    this.maxKeys = options.maxKeys ?? 10_000;
  }

  get size(): number {
    return this.buckets.size;
  }

  /** Gives back what `take` spent, for an attempt that turned out to be legitimate. */
  refund(key: string): void {
    const bucket = this.buckets.get(key);
    if (bucket) bucket.tokens = Math.min(this.options.burst, bucket.tokens + 1);
  }

  take(key: string, now = Date.now()): RateLimitResult {
    const { burst, refillMs } = this.options;
    const bucket = this.buckets.get(key) ?? { tokens: burst, at: now };
    const tokens = Math.min(burst, bucket.tokens + Math.max(0, now - bucket.at) / refillMs);
    const allowed = tokens >= 1;

    // Re-inserting keeps the map ordered by last use, so eviction drops the idlest key.
    this.buckets.delete(key);
    this.buckets.set(key, { tokens: allowed ? tokens - 1 : tokens, at: now });
    if (this.buckets.size > this.maxKeys) this.buckets.delete(this.buckets.keys().next().value!);

    return allowed ? { ok: true } : { ok: false, retryAfterSeconds: Math.ceil(((1 - tokens) * refillMs) / 1000) };
  }
}
