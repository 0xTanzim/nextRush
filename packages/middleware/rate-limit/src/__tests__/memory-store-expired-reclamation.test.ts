import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from '../stores/memory';

describe('MemoryStore expired entry reclamation beyond sweep window', () => {
  it('reclaims an expired entry positioned beyond 64 live entries on setSync and trySet', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const store = createMemoryStore({ maxEntries: 71, disableCleanup: true });

      for (let i = 0; i < 70; i += 1) {
        expect(
          store.setSync(`live-${i}`, {
            count: 1,
            windowStart: 1_000_000,
            expiresAt: 1_060_000,
          })
        ).toBe(true);
      }

      expect(
        store.setSync('short-lived', {
          count: 1,
          windowStart: 1_000_000,
          expiresAt: 1_001_000,
        })
      ).toBe(true);

      vi.setSystemTime(1_002_000);

      expect(
        store.setSync('new-sync-key', {
          count: 1,
          windowStart: 1_002_000,
          expiresAt: 1_062_000,
        })
      ).toBe(true);

      expect(store.size).toBe(71);
      expect(store.getSync('short-lived', 1_002_000)).toBeUndefined();

      expect(
        store.trySet('still-full-key', { count: 1, windowStart: 1_002_000 }, 60_000)
      ).toBe(false);

      await store.shutdown();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reclaims an expired entry beyond 64 live entries on async increment and refuses when all live', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(2_000_000);
      const store = createMemoryStore({ maxEntries: 71, disableCleanup: true });

      for (let i = 0; i < 70; i += 1) {
        expect(await store.increment(`live-${i}`, 60_000)).toBe(1);
      }

      expect(await store.increment('short-lived', 500)).toBe(1);

      vi.setSystemTime(2_001_000);

      expect(await store.increment('new-async-key', 60_000)).toBe(1);
      expect(await store.increment('overflow-key', 60_000)).toBe(Number.POSITIVE_INFINITY);

      await store.shutdown();
    } finally {
      vi.useRealTimers();
    }
  });
});
