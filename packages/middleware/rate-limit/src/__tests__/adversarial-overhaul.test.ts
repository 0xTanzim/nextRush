import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../stores/memory.js';

describe('Adversarial overhaul — MemoryStore empty-string key eviction stall (AO-11)', () => {
  it('enforces maxEntries even when empty string "" is the oldest key', async () => {
    const store = new MemoryStore({ maxEntries: 3 });

    try {
      await store.increment('', 60_000);
      await store.increment('k1', 60_000);
      await store.increment('k2', 60_000);
      for (let i = 0; i < 20; i++) {
        await store.increment(`overflow-${i}`, 60_000);
      }

      expect(store.size).toBeLessThanOrEqual(3);

      const syncStore = new MemoryStore({ maxEntries: 2 });
      try {
        const now = Date.now();
        syncStore.setSync('', { count: 1, windowStart: now, expiresAt: now + 60_000 });
        syncStore.setSync('a', { count: 1, windowStart: now, expiresAt: now + 60_000 });
        syncStore.setSync('b', { count: 1, windowStart: now, expiresAt: now + 60_000 });
        syncStore.setSync('c', { count: 1, windowStart: now, expiresAt: now + 60_000 });
        expect(syncStore.size).toBeLessThanOrEqual(2);
      } finally {
        await syncStore.shutdown();
      }
    } finally {
      await store.shutdown();
    }
  });
});
