import { DEFAULT_CLEANUP_INTERVAL, DEFAULT_MAX_ENTRIES } from '../constants';
import type { RateLimitStore, StoreEntry } from '../types';

export interface MemoryStoreOptions {
  cleanupInterval?: number;
  disableCleanup?: boolean;
  maxEntries?: number;
}

export class MemoryStore implements RateLimitStore {
  private readonly entries = new Map<string, StoreEntry & { expiresAt: number }>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;
  private readonly maxEntries: number;
  private earliestExpiresAt = Number.POSITIVE_INFINITY;

  constructor(options: MemoryStoreOptions = {}) {
    const {
      cleanupInterval = DEFAULT_CLEANUP_INTERVAL,
      disableCleanup = false,
      maxEntries = DEFAULT_MAX_ENTRIES,
    } = options;

    this.maxEntries = maxEntries;

    if (!disableCleanup && cleanupInterval > 0) {
      this.cleanupTimer = setInterval(() => {
        this.cleanup().catch((error: unknown) => {
          if (typeof globalThis.console.error === 'function') {
            globalThis.console.error('[@nextrush/rate-limit] MemoryStore cleanup error:', error);
          }
        });
      }, cleanupInterval);

      if (typeof (this.cleanupTimer as { unref?: unknown }).unref === 'function') {
        this.cleanupTimer.unref();
      }
    }
  }

  private admit(key: string, now: number): boolean {
    if (this.entries.has(key)) return true;
    if (this.entries.size < this.maxEntries) return true;
    return this.reclaimExpired(now);
  }

  private trackExpiry(expiresAt: number): void {
    if (expiresAt < this.earliestExpiresAt) {
      this.earliestExpiresAt = expiresAt;
    }
  }

  private reclaimExpired(now: number): boolean {
    if (now < this.earliestExpiresAt) return false;

    let minLiveExpiresAt = Number.POSITIVE_INFINITY;

    for (const [candidate, entry] of this.entries) {
      if (now >= entry.expiresAt) {
        this.entries.delete(candidate);
        if (this.entries.size < this.maxEntries) return true;
      } else if (entry.expiresAt < minLiveExpiresAt) {
        minLiveExpiresAt = entry.expiresAt;
      }
    }

    this.earliestExpiresAt = minLiveExpiresAt;
    return this.entries.size < this.maxEntries;
  }

  getSync(key: string, now: number): (StoreEntry & { expiresAt: number }) | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (now >= entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  setSync(key: string, entry: StoreEntry & { expiresAt: number }): boolean {
    if (!this.admit(key, Date.now())) return false;
    this.entries.set(key, entry);
    this.trackExpiry(entry.expiresAt);
    return true;
  }

  trySet(key: string, entry: StoreEntry, ttlMs: number): boolean {
    const now = Date.now();
    if (!this.admit(key, now)) return false;
    const expiresAt = now + ttlMs;
    this.entries.set(key, {
      ...entry,
      expiresAt,
    });
    this.trackExpiry(expiresAt);
    return true;
  }

  async get(key: string): Promise<StoreEntry | null> {
    const entry = this.entries.get(key);

    if (!entry) return null;

    if (Date.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return null;
    }

    const { expiresAt: _, ...storeEntry } = entry;
    return storeEntry;
  }

  async set(key: string, entry: StoreEntry, ttlMs: number): Promise<void> {
    this.trySet(key, entry, ttlMs);
  }

  async increment(key: string, ttlMs: number): Promise<number> {
    const now = Date.now();
    const entry = this.entries.get(key);

    if (!entry || now >= entry.expiresAt) {
      if (!this.admit(key, now)) return Number.POSITIVE_INFINITY;

      const expiresAt = now + ttlMs;
      this.entries.set(key, {
        count: 1,
        windowStart: now,
        expiresAt,
      });
      this.trackExpiry(expiresAt);
      return 1;
    }

    entry.count += 1;
    const expiresAt = now + ttlMs;
    entry.expiresAt = expiresAt;
    this.trackExpiry(expiresAt);
    return entry.count;
  }

  async decrement(key: string): Promise<void> {
    const entry = this.entries.get(key);
    if (entry && entry.count > 0) {
      entry.count -= 1;
    }
  }

  async reset(key: string): Promise<void> {
    this.entries.delete(key);
  }

  async cleanup(): Promise<void> {
    const now = Date.now();
    let minLiveExpiresAt = Number.POSITIVE_INFINITY;

    for (const [key, entry] of this.entries) {
      if (now >= entry.expiresAt) {
        this.entries.delete(key);
      } else if (entry.expiresAt < minLiveExpiresAt) {
        minLiveExpiresAt = entry.expiresAt;
      }
    }

    this.earliestExpiresAt = minLiveExpiresAt;
  }

  async shutdown(): Promise<void> {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.entries.clear();
    this.earliestExpiresAt = Number.POSITIVE_INFINITY;
  }

  dispose(): Promise<void> {
    return this.shutdown();
  }

  get size(): number {
    return this.entries.size;
  }
}

export function createMemoryStore(options?: MemoryStoreOptions): MemoryStore {
  return new MemoryStore(options);
}
