import { describe, expect, it } from 'vitest';
import { MemoryStore, rateLimit } from '../index';

interface Headers {
  [name: string]: string;
}

interface ProbeContext {
  ip: string;
  headers: Headers;
  state: Record<string, unknown>;
  status: number;
  body: unknown;
  method: string;
  path: string;
  url: string;
  query: Record<string, string>;
  params: Record<string, string>;
  raw: { req: unknown; res: unknown };
  get(name: string): string | undefined;
  set(): void;
  json(value: unknown): void;
  send(): void;
  html(): void;
  redirect(): void;
  next(): Promise<void>;
}

function createProbeContext(apiKey: string): ProbeContext {
  const headers: Headers = { 'x-api-key': apiKey };
  const ctx: ProbeContext = {
    ip: '203.0.113.9',
    headers,
    state: {},
    status: 200,
    body: undefined,
    method: 'GET',
    path: '/',
    url: '/',
    query: {},
    params: {},
    raw: { req: {}, res: {} },
    get: (name: string) => headers[name.toLowerCase()],
    set: () => undefined,
    json: (value: unknown) => {
      ctx.body = value;
    },
    send: () => undefined,
    html: () => undefined,
    redirect: () => undefined,
    next: () => Promise.resolve(),
  };
  return ctx;
}

function limiterOver(store: MemoryStore, max = 2) {
  return rateLimit({
    max,
    window: '1h',
    store,
    keyGenerator: (ctx) =>
      (ctx as unknown as { headers: Headers }).headers['x-api-key'] as string,
  });
}

async function hit(
  middleware: ReturnType<typeof limiterOver>,
  apiKey: string
): Promise<number> {
  const ctx = createProbeContext(apiKey);
  await middleware(ctx as never);
  return ctx.status;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('MemoryStore eviction never reclaims a live counter (RT-AUTH-3 / #140)', () => {
  it('keeps an exhausted key blocked after a distinct-key spray at maxEntries', async () => {
    const store = new MemoryStore({ maxEntries: 4, disableCleanup: true });
    try {
      const middleware = limiterOver(store);

      expect(await hit(middleware, 'attacker')).toBe(200);
      expect(await hit(middleware, 'attacker')).toBe(200);
      expect(await hit(middleware, 'attacker')).toBe(429);

      for (const key of ['a', 'b', 'c', 'd', 'e', 'f']) {
        await hit(middleware, key);
      }

      expect(await hit(middleware, 'attacker')).toBe(429);
      expect(await hit(middleware, 'attacker')).toBe(429);
    } finally {
      await store.shutdown();
    }
  });

  it('keeps an unexpired collateral victim blocked through the same spray', async () => {
    const store = new MemoryStore({ maxEntries: 4, disableCleanup: true });
    try {
      const middleware = limiterOver(store);

      expect(await hit(middleware, 'victim')).toBe(200);
      expect(await hit(middleware, 'victim')).toBe(200);
      expect(await hit(middleware, 'victim')).toBe(429);
      expect(await hit(middleware, 'attacker')).toBe(200);

      for (let i = 0; i < 8; i++) {
        await hit(middleware, `spray-${String(i)}`);
      }

      expect(await hit(middleware, 'victim')).toBe(429);
    } finally {
      await store.shutdown();
    }
  });

  it('reclaims expired entries before refusing a new key', () => {
    const store = new MemoryStore({ maxEntries: 3, disableCleanup: true });
    try {
      const now = Date.now();
      store.setSync('stale-a', { count: 5, windowStart: now, expiresAt: now - 1 });
      store.setSync('stale-b', { count: 5, windowStart: now, expiresAt: now - 1 });
      store.setSync('live', { count: 5, windowStart: now, expiresAt: now + 60_000 });

      store.setSync('fresh-1', { count: 1, windowStart: now, expiresAt: now + 60_000 });
      store.setSync('fresh-2', { count: 1, windowStart: now, expiresAt: now + 60_000 });

      expect(store.getSync('live', now)).toBeDefined();
      expect(store.getSync('stale-a', now)).toBeUndefined();
      expect(store.getSync('stale-b', now)).toBeUndefined();
      expect(store.size).toBeLessThanOrEqual(3);
    } finally {
      void store.shutdown();
    }
  });

  it('keeps size bounded when every entry is live and the spray exceeds maxEntries', async () => {
    const store = new MemoryStore({ maxEntries: 5, disableCleanup: true });
    try {
      const middleware = limiterOver(store, 3);

      expect(await hit(middleware, 'pinned')).toBe(200);
      expect(await hit(middleware, 'pinned')).toBe(200);
      expect(await hit(middleware, 'pinned')).toBe(200);
      expect(await hit(middleware, 'pinned')).toBe(429);

      const statuses: number[] = [];
      for (let i = 0; i < 200; i++) {
        statuses.push(await hit(middleware, `flood-${String(i)}`));
      }

      expect(store.size).toBeLessThanOrEqual(5);
      expect(statuses.slice(0, 4).every((status) => status === 200)).toBe(true);
      expect(statuses.slice(4).every((status) => status === 429)).toBe(true);
      expect(await hit(middleware, 'pinned')).toBe(429);
    } finally {
      await store.shutdown();
    }
  });

  it('denies un-admitted overflow keys across all algorithms (sync and async) when store is saturated', async () => {
    const { fixedWindow, slidingWindow, tokenBucket } = await import('../index');
    for (const algorithm of [fixedWindow, slidingWindow, tokenBucket] as const) {
      const syncStore = new MemoryStore({ maxEntries: 2, disableCleanup: true });
      try {
        expect(algorithm.consumeSync('k1', 2, 60_000, syncStore).allowed).toBe(true);
        expect(algorithm.consumeSync('k2', 2, 60_000, syncStore).allowed).toBe(true);
        for (let i = 0; i < 5; i++) {
          const res = algorithm.consumeSync('overflow', 2, 60_000, syncStore);
          expect(res.allowed).toBe(false);
          expect(res.remaining).toBe(0);
        }
      } finally {
        await syncStore.shutdown();
      }

      const asyncStore = new MemoryStore({ maxEntries: 2, disableCleanup: true });
      try {
        expect((await algorithm.consume('k1', 2, 60_000, asyncStore)).allowed).toBe(true);
        expect((await algorithm.consume('k2', 2, 60_000, asyncStore)).allowed).toBe(true);
        for (let i = 0; i < 5; i++) {
          const res = await algorithm.consume('overflow', 2, 60_000, asyncStore);
          expect(res.allowed).toBe(false);
          expect(res.remaining).toBe(0);
        }
      } finally {
        await asyncStore.shutdown();
      }
    }
  });

  it('does not evict a live entry when a new key arrives through the async store API', async () => {
    const store = new MemoryStore({ maxEntries: 2, disableCleanup: true });
    try {
      await store.increment('live', 60_000);
      await store.set('live-2', { count: 1, windowStart: Date.now() }, 60_000);

      await store.increment('spray-1', 60_000);
      await store.increment('spray-2', 60_000);

      expect(store.size).toBeLessThanOrEqual(2);
      expect(await store.get('live')).not.toBeNull();
    } finally {
      await store.shutdown();
    }
  });
});

describe('MemoryStore eviction property: a rejected key stays rejected under any insertion order', async () => {
  const { fixedWindow, slidingWindow, tokenBucket } = await import('../index');

  it.each([
    ['token-bucket', tokenBucket],
    ['fixed-window', fixedWindow],
    ['sliding-window', slidingWindow],
  ] as const)('holds for %s over 64 seeded insertion sequences', (name, algorithm) => {
    for (let seed = 1; seed <= 64; seed++) {
      const random = mulberry32(seed);
      const maxEntries = 2 + Math.floor(random() * 6);
      const limit = 1 + Math.floor(random() * 4);
      const store = new MemoryStore({ maxEntries, disableCleanup: true });
      const windowMs = 3_600_000;
      const now = Date.now();

      const exhaust = (key: string): boolean => {
        let allowed = true;
        for (let i = 0; i <= limit; i++) {
          allowed = algorithm.consumeSync(key, limit, windowMs, store).allowed;
          if (!allowed) break;
        }
        return allowed;
      };

      expect(exhaust('pinned')).toBe(false);

      for (let i = 0; i < 40; i++) {
        const slot = 1 + Math.floor(random() * limit);
        for (let j = 0; j < slot; j++) {
          algorithm.consumeSync(`spray-${String(i)}`, limit, windowMs, store);
        }
        expect(store.size).toBeLessThanOrEqual(maxEntries);
      }

      const afterSpray = algorithm.consumeSync('pinned', limit, windowMs, store);
      expect({ seed, algorithm: name, allowed: afterSpray.allowed }).toEqual({
        seed,
        algorithm: name,
        allowed: false,
      });

      void now;
      void store.shutdown();
    }
  });
});
