import type { Algorithm, RateLimitInfo, RateLimitStore } from '../types';
import type { MemoryStore } from '../stores';
import { createKeyLock } from '../utils/key-lock';

export class TokenBucketAlgorithm implements Algorithm {
  readonly name = 'token-bucket' as const;
  private readonly lock = createKeyLock();


  /** @internal */
  consumeSync(
    key: string,
    limit: number,
    windowMs: number,
    store: MemoryStore,
    burstLimit?: number
  ): RateLimitInfo {
    const now = Date.now();
    const maxTokens = burstLimit ?? limit;
    const refillRate = limit / windowMs;
    const existing = store.getSync(key, now);

    let tokens: number;
    let windowStart: number;

    if (existing === undefined) {
      tokens = maxTokens - 1;
      windowStart = now;
    } else {
      const elapsed = now - (existing.lastUpdate ?? existing.windowStart);
      const refilled = elapsed * refillRate;
      const currentTokens = existing.tokens ?? maxTokens;
      tokens = Math.min(maxTokens, currentTokens + refilled) - 1;
      windowStart = existing.windowStart;
      if (now - windowStart >= windowMs) {
        windowStart = now;
      }
    }

    const allowed = tokens >= 0;
    if (!allowed) {
      tokens = existing?.tokens ?? 0;
    }
    const clampedTokens = Math.max(0, tokens);
    const current = limit - Math.floor(clampedTokens);
    const expiresAt = now + windowMs * 2;

    let admitted = true;
    if (existing !== undefined) {
      existing.count = current;
      existing.windowStart = windowStart;
      existing.lastUpdate = now;
      existing.tokens = clampedTokens;
      existing.expiresAt = expiresAt;
    } else {
      admitted = store.setSync(key, {
        count: current,
        windowStart,
        lastUpdate: now,
        tokens: clampedTokens,
        expiresAt,
      });
    }

    const remaining = Math.floor(clampedTokens);
    const resetTime = Math.ceil((windowStart + windowMs) / 1000);
    const resetIn = Math.max(0, Math.ceil((windowStart + windowMs - now) / 1000));

    if (!admitted) {
      return {
        allowed: false,
        limit,
        remaining: 0,
        resetTime,
        resetIn,
        key,
        current: limit,
      };
    }

    return {
      allowed,
      limit,
      remaining,
      resetTime,
      resetIn,
      key,
      current,
    };
  }

  async consume(
    key: string,
    limit: number,
    windowMs: number,
    store: RateLimitStore,
    burstLimit?: number
  ): Promise<RateLimitInfo> {
    return this.lock.runExclusive(key, async () => {
      const now = Date.now();
      const maxTokens = burstLimit ?? limit;
      const refillRate = limit / windowMs;

      const entry = await store.get(key);

      let tokens: number;
      let windowStart: number;

      if (!entry) {
        tokens = maxTokens - 1;
        windowStart = now;
      } else {
        const elapsed = now - (entry.lastUpdate ?? entry.windowStart);
        const refilled = elapsed * refillRate;
        const currentTokens = entry.tokens ?? maxTokens;

        tokens = Math.min(maxTokens, currentTokens + refilled) - 1;
        windowStart = entry.windowStart;

        if (now - windowStart >= windowMs) {
          windowStart = now;
        }
      }

      const allowed = tokens >= 0;

      if (!allowed) {
        tokens = entry?.tokens ?? 0;
      }

      const nextEntry = {
        count: limit - Math.floor(Math.max(0, tokens)),
        windowStart,
        lastUpdate: now,
        tokens: Math.max(0, tokens),
      };
      const trySet = (store as { trySet?: (k: string, e: typeof nextEntry, ttl: number) => boolean }).trySet;
      let admitted = true;
      if (typeof trySet === 'function') {
        admitted = trySet.call(store, key, nextEntry, windowMs * 2);
      } else {
        await store.set(key, nextEntry, windowMs * 2);
      }

      const resetTime = Math.ceil((windowStart + windowMs) / 1000);
      const resetIn = Math.max(0, Math.ceil((windowStart + windowMs - now) / 1000));

      if (!admitted) {
        return {
          allowed: false,
          limit,
          remaining: 0,
          resetTime,
          resetIn,
          key,
          current: limit,
        };
      }

      return {
        allowed,
        limit,
        remaining: Math.floor(Math.max(0, tokens)),
        resetTime,
        resetIn,
        key,
        current: limit - Math.floor(Math.max(0, tokens)),
      };
    });
  }

  async peek(
    key: string,
    limit: number,
    windowMs: number,
    store: RateLimitStore
  ): Promise<RateLimitInfo> {
    const now = Date.now();
    const maxTokens = limit;
    const refillRate = limit / windowMs;

    const entry = await store.get(key);

    if (!entry) {
      return {
        allowed: true,
        limit,
        remaining: maxTokens,
        resetTime: Math.ceil((now + windowMs) / 1000),
        resetIn: Math.ceil(windowMs / 1000),
        key,
        current: 0,
      };
    }

    const elapsed = now - (entry.lastUpdate ?? entry.windowStart);
    const refilled = elapsed * refillRate;
    const tokens = Math.min(maxTokens, (entry.tokens ?? maxTokens) + refilled);
    const windowStart = entry.windowStart;

    return {
      allowed: tokens >= 1,
      limit,
      remaining: Math.floor(tokens),
      resetTime: Math.ceil((windowStart + windowMs) / 1000),
      resetIn: Math.max(0, Math.ceil((windowStart + windowMs - now) / 1000)),
      key,
      current: limit - Math.floor(tokens),
    };
  }
}

export const tokenBucket = new TokenBucketAlgorithm();
