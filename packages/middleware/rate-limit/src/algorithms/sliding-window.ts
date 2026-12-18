import type { Algorithm, RateLimitInfo, RateLimitStore } from '../types';
import type { MemoryStore } from '../stores';
import { createKeyLock } from '../utils/key-lock';

export class SlidingWindowAlgorithm implements Algorithm {
  readonly name = 'sliding-window' as const;
  private readonly lock = createKeyLock();


  /** @internal */
  consumeSync(
    key: string,
    limit: number,
    windowMs: number,
    store: MemoryStore
  ): RateLimitInfo {
    const now = Date.now();
    const entry = store.getSync(key, now);

    let windowStart: number;
    let currentCount: number;
    let prevCount: number;

    if (entry === undefined) {
      windowStart = now;
      currentCount = 1;
      prevCount = 0;
    } else {
      const windowAge = now - entry.windowStart;
      if (windowAge >= windowMs * 2) {
        windowStart = now;
        currentCount = 1;
        prevCount = 0;
      } else if (windowAge >= windowMs) {
        windowStart = entry.windowStart + windowMs;
        prevCount = entry.count;
        currentCount = 1;
      } else {
        windowStart = entry.windowStart;
        currentCount = entry.count + 1;
        prevCount = entry.prevCount ?? 0;
      }
    }

    const elapsed = now - windowStart;
    const elapsedRatio = elapsed >= windowMs ? 1 : elapsed / windowMs;
    const effectiveCount = prevCount * (1 - elapsedRatio) + currentCount;
    const allowed = effectiveCount <= limit;

    if (!allowed) {
      currentCount = entry?.count ?? 0;
    }

    const expiresAt = now + windowMs * 2;
    let admitted = true;
    if (entry !== undefined) {
      entry.count = currentCount;
      entry.windowStart = windowStart;
      entry.prevCount = prevCount;
      entry.expiresAt = expiresAt;
    } else {
      admitted = store.setSync(key, {
        count: currentCount,
        windowStart,
        prevCount,
        expiresAt,
      });
    }

    const remaining = Math.max(0, Math.floor(limit - effectiveCount));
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
      current: Math.ceil(effectiveCount),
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
      const entry = await store.get(key);

      let windowStart: number;
      let currentCount: number;
      let prevCount: number;

      if (!entry) {
        windowStart = now;
        currentCount = 1;
        prevCount = 0;
      } else {
        const windowAge = now - entry.windowStart;

        if (windowAge >= windowMs * 2) {
          windowStart = now;
          currentCount = 1;
          prevCount = 0;
        } else if (windowAge >= windowMs) {
          windowStart = entry.windowStart + windowMs;
          prevCount = entry.count;
          currentCount = 1;
        } else {
          windowStart = entry.windowStart;
          currentCount = entry.count + 1;
          prevCount = entry.prevCount ?? 0;
        }
      }

      const elapsed = now - windowStart;
      const elapsedRatio = Math.min(1, elapsed / windowMs);
      const weightedPrev = prevCount * (1 - elapsedRatio);
      const effectiveCount = weightedPrev + currentCount;

      const allowed = effectiveCount <= limit;

      if (!allowed) {
        currentCount = entry?.count ?? 0;
      }

      const nextEntry = {
        count: currentCount,
        windowStart,
        prevCount,
      };
      const trySet = (store as { trySet?: (k: string, e: typeof nextEntry, ttl: number) => boolean }).trySet;
      let admitted = true;
      if (typeof trySet === 'function') {
        admitted = trySet.call(store, key, nextEntry, windowMs * 2);
      } else {
        await store.set(key, nextEntry, windowMs * 2);
      }

      const remaining = Math.max(0, Math.floor(limit - effectiveCount));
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
        current: Math.ceil(effectiveCount),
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
    const entry = await store.get(key);

    if (!entry) {
      return {
        allowed: true,
        limit,
        remaining: limit,
        resetTime: Math.ceil((now + windowMs) / 1000),
        resetIn: Math.ceil(windowMs / 1000),
        key,
        current: 0,
      };
    }

    const windowAge = now - entry.windowStart;
    let windowStart = entry.windowStart;
    let currentCount = entry.count;
    let prevCount = entry.prevCount ?? 0;

    if (windowAge >= windowMs * 2) {
      return {
        allowed: true,
        limit,
        remaining: limit,
        resetTime: Math.ceil((now + windowMs) / 1000),
        resetIn: Math.ceil(windowMs / 1000),
        key,
        current: 0,
      };
    }

    if (windowAge >= windowMs) {
      windowStart = entry.windowStart + windowMs;
      prevCount = entry.count;
      currentCount = 0;
    }

    const elapsed = now - windowStart;
    const elapsedRatio = Math.min(1, elapsed / windowMs);
    const effectiveCount = prevCount * (1 - elapsedRatio) + currentCount;

    return {
      allowed: effectiveCount < limit,
      limit,
      remaining: Math.max(0, Math.floor(limit - effectiveCount)),
      resetTime: Math.ceil((windowStart + windowMs) / 1000),
      resetIn: Math.max(0, Math.ceil((windowStart + windowMs - now) / 1000)),
      key,
      current: Math.ceil(effectiveCount),
    };
  }
}

export const slidingWindow = new SlidingWindowAlgorithm();
