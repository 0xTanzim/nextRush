import {
  DEFAULT_CLEANUP_INTERVAL,
  DEFAULT_MAX_ENTRIES,
  EVICTION_SWEEP_LIMIT,
} from '../constants';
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

  private reclaimExpired(now: number): boolean {
    let examined = 0;

    for (const [candidate, entry] of this.entries) {
      if (now > entry.expiresAt) {
        this.entries.delete(candidate);
        if (this.entries.size < this.maxEntries) return true;
      }

      examined += 1;
      if (examined >= EVICTION_SWEEP_LIMIT) break;
    }

    return this.entries.size < this.maxEntries;
  }

  getSync(key: string, now: number): (StoreEntry & { expiresAt: number }) | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (now > entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  setSync(key: string, entry: StoreEntry & { expiresAt: number }): boolean {
    if (!this.admit(key, Date.now())) return false;
    this.entries.set(key, entry);
    return true;
  }

  trySet(key: string, entry: StoreEntry, ttlMs: number): boolean {
    const now = Date.now();
    if (!this.admit(key, now)) return false;
    this.entries.set(key, {
      ...entry,
      expiresAt: now + ttlMs,
    });
    return true;
  }

  async get(key: string): Promise<StoreEntry | null> {
    const entry = this.entries.get(key);

    if (!entry) return null;

    if (Date.now() > entry.expiresAt) {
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

    if (!entry || now > entry.expiresAt) {
      if (!this.admit(key, now)) return Number.POSITIVE_INFINITY;

      this.entries.set(key, {
        count: 1,
        windowStart: now,
        expiresAt: now + ttlMs,
      });
      return 1;
    }

    entry.count += 1;
    entry.expiresAt = now + ttlMs;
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

    for (const [key, entry] of this.entries) {
      if (now > entry.expiresAt) {
        this.entries.delete(key);
      }
    }
  }

  async shutdown(): Promise<void> {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

export function createMemoryStore(options?: MemoryStoreOptions): MemoryStore {
  return new MemoryStore(options);
}
