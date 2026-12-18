import type { Algorithm, RateLimitInfo, RateLimitStore } from '../types';
import type { MemoryStore } from '../stores';
import { createKeyLock } from '../utils/key-lock';

export class FixedWindowAlgorithm implements Algorithm {
  readonly name = 'fixed-window' as const;
  private readonly lock = createKeyLock();


  /** @internal */
  consumeSync(
    key: string,
    limit: number,
    windowMs: number,
    store: MemoryStore
  ): RateLimitInfo {
    const now = Date.now();
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const windowKey = `${key}:${String(windowStart)}`;

    const entry = store.getSync(windowKey, now);
    let count: number;

    if (entry === undefined || entry.windowStart !== windowStart) {
      count = 1;
    } else {
      count = entry.count + 1;
    }

    const allowed = count <= limit;
    if (!allowed) {
      count = entry?.count ?? limit;
    }

    const expiresAt = windowStart + windowMs;
    let admitted = true;
    if (entry !== undefined) {
      entry.count = count;
      entry.windowStart = windowStart;
      entry.expiresAt = expiresAt;
    } else {
      admitted = store.setSync(windowKey, {
        count,
        windowStart,
        expiresAt,
      });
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
      remaining: Math.max(0, limit - count),
      resetTime,
      resetIn,
      key,
      current: count,
    };
  }

  async consume(
    key: string,
    limit: number,
    windowMs: number,
    store: RateLimitStore
  ): Promise<RateLimitInfo> {
    return this.lock.runExclusive(key, async () => {
      const now = Date.now();
      const windowStart = Math.floor(now / windowMs) * windowMs;
      const windowKey = `${key}:${String(windowStart)}`;

      const entry = await store.get(windowKey);
      let count: number;

      if (!entry || entry.windowStart !== windowStart) {
        count = 1;
      } else {
        count = entry.count + 1;
      }

      const allowed = count <= limit;

      if (!allowed) {
        count = entry?.count ?? limit;
      }

      const nextEntry = {
        count,
        windowStart,
      };
      const ttlMs = Math.max(1, windowStart + windowMs - now);
      const trySet = (store as { trySet?: (k: string, e: typeof nextEntry, ttl: number) => boolean }).trySet;
      let admitted = true;
      if (typeof trySet === 'function') {
        admitted = trySet.call(store, windowKey, nextEntry, ttlMs);
      } else {
        await store.set(windowKey, nextEntry, ttlMs);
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
        remaining: Math.max(0, limit - count),
        resetTime,
        resetIn,
        key,
        current: count,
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
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const windowKey = `${key}:${String(windowStart)}`;

    const entry = await store.get(windowKey);
    const count = entry?.count ?? 0;

    return {
      allowed: count < limit,
      limit,
      remaining: Math.max(0, limit - count),
      resetTime: Math.ceil((windowStart + windowMs) / 1000),
      resetIn: Math.max(0, Math.ceil((windowStart + windowMs - now) / 1000)),
      key,
      current: count,
    };
  }
}

export const fixedWindow = new FixedWindowAlgorithm();
