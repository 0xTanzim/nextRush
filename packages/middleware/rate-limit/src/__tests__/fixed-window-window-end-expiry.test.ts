import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixedWindow, MemoryStore } from '../index';
import type { RateLimitStore, StoreEntry } from '../types';

const WINDOW_MS = 60_000;
const ANCHOR = 1_700_000_000_000 - (1_700_000_000_000 % WINDOW_MS);

function at(offsetMs: number): void {
  vi.setSystemTime(ANCHOR + offsetMs);
}

interface RecordedStore extends RateLimitStore {
  ttls: number[];
}

function createRecordedStore(inner: MemoryStore): RecordedStore {
  const ttls: number[] = [];
  return {
    ttls,
    get: (key: string) => inner.get(key),
    async set(key: string, entry: StoreEntry, ttlMs: number): Promise<void> {
      ttls.push(ttlMs);
      await inner.set(key, entry, ttlMs);
    },
    increment: (key: string, ttlMs: number) => inner.increment(key, ttlMs),
    reset: (key: string) => inner.reset(key),
    shutdown: () => inner.shutdown(),
  };
}

describe('fixed-window buckets expire at their own window end', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    at(0);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('admits a saturated key again at the next window boundary (sync store path)', async () => {
    const store = new MemoryStore({ maxEntries: 1, disableCleanup: true });
    try {
      at(WINDOW_MS - 1_000);
      expect(fixedWindow.consumeSync('a', 2, WINDOW_MS, store).allowed).toBe(true);
      expect(store.size).toBe(1);

      at(WINDOW_MS + 1);
      expect(fixedWindow.consumeSync('a', 2, WINDOW_MS, store).allowed).toBe(true);
      expect(store.size).toBe(1);
    } finally {
      await store.shutdown();
    }
  });

  it('still refuses a key that exhausted its quota in the current window (sync store path)', async () => {
    const store = new MemoryStore({ maxEntries: 1, disableCleanup: true });
    try {
      at(WINDOW_MS - 1_000);
      expect(fixedWindow.consumeSync('a', 2, WINDOW_MS, store).allowed).toBe(true);
      expect(fixedWindow.consumeSync('a', 2, WINDOW_MS, store).allowed).toBe(true);
      expect(fixedWindow.consumeSync('a', 2, WINDOW_MS, store).allowed).toBe(false);
      expect(fixedWindow.consumeSync('a', 2, WINDOW_MS, store).allowed).toBe(false);
    } finally {
      await store.shutdown();
    }
  });

  it('admits a saturated key again at the next window boundary (async store path)', async () => {
    const store = new MemoryStore({ maxEntries: 1, disableCleanup: true });
    try {
      at(WINDOW_MS - 1_000);
      expect((await fixedWindow.consume('a', 2, WINDOW_MS, store)).allowed).toBe(true);
      expect(store.size).toBe(1);

      at(WINDOW_MS + 1);
      expect((await fixedWindow.consume('a', 2, WINDOW_MS, store)).allowed).toBe(true);
      expect(store.size).toBe(1);
    } finally {
      await store.shutdown();
    }
  });

  it('still refuses a key that exhausted its quota in the current window (async store path)', async () => {
    const store = new MemoryStore({ maxEntries: 1, disableCleanup: true });
    try {
      at(WINDOW_MS - 1_000);
      expect((await fixedWindow.consume('a', 2, WINDOW_MS, store)).allowed).toBe(true);
      expect((await fixedWindow.consume('a', 2, WINDOW_MS, store)).allowed).toBe(true);
      expect((await fixedWindow.consume('a', 2, WINDOW_MS, store)).allowed).toBe(false);
      expect((await fixedWindow.consume('a', 2, WINDOW_MS, store)).allowed).toBe(false);
    } finally {
      await store.shutdown();
    }
  });

  it('writes the async bucket with a TTL bounded by the fixed-window remainder', async () => {
    const inner = new MemoryStore({ disableCleanup: true });
    const store = createRecordedStore(inner);
    try {
      at(15_000);
      await fixedWindow.consume('a', 2, WINDOW_MS, store);
      expect(store.ttls).toEqual([WINDOW_MS - 15_000]);

      at(WINDOW_MS - 1_000);
      await fixedWindow.consume('a', 2, WINDOW_MS, store);
      expect(store.ttls).toEqual([WINDOW_MS - 15_000, 1_000]);
    } finally {
      await inner.shutdown();
    }
  });

  it('expires the previous window bucket at the exact rollover millisecond on sync and async paths', async () => {
    const syncStore = new MemoryStore({ maxEntries: 1, disableCleanup: true });
    const asyncInner = new MemoryStore({ maxEntries: 1, disableCleanup: true });
    const asyncStore = createRecordedStore(asyncInner);
    try {
      at(WINDOW_MS - 1_000);
      expect((await fixedWindow.consume('a', 1, WINDOW_MS, syncStore)).allowed).toBe(true);
      expect((await fixedWindow.consume('a', 1, WINDOW_MS, asyncStore)).allowed).toBe(true);

      at(WINDOW_MS);
      expect((await fixedWindow.consume('a', 1, WINDOW_MS, syncStore)).allowed).toBe(true);
      expect((await fixedWindow.consume('a', 1, WINDOW_MS, asyncStore)).allowed).toBe(true);
    } finally {
      await syncStore.shutdown();
      await asyncInner.shutdown();
    }
  });
});
