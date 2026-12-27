import type { Context } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import {
  createMemoryStore,
  fixedWindow,
  rateLimit,
  slidingWindow,
  tieredRateLimit,
  tokenBucket,
} from '../index';
import type { RateLimitStore, StoreEntry } from '../types';

function createMockContext(overrides: Partial<Context> = {}): Context {
  let nextCalled = false;
  let statusCode = 200;

  const ctx: Context = {
    method: 'GET',
    url: '/api/test',
    path: '/api/test',
    query: {},
    headers: {},
    ip: '10.0.0.1',
    body: null,
    readBody: async <T = unknown>() => null as T,
    params: {},
    status: 200,
    state: {},
    raw: { req: {} as never, res: {} as never },
    json() {},
    send() {},
    html() {},
    redirect() {},
    set() {},
    get() {
      return undefined;
    },
    async next() {
      nextCalled = true;
    },
    ...overrides,
  } as Context;

  Object.defineProperty(ctx, 'status', {
    get: () => statusCode,
    set: (val: number) => {
      statusCode = val;
    },
  });

  (ctx as Context & { _allowed: () => boolean })._allowed = () => nextCalled;
  return ctx;
}

function wasAllowed(ctx: Context): boolean {
  return (ctx as Context & { _allowed: () => boolean })._allowed();
}

function createDelayedStore(delayMs = 5): RateLimitStore {
  const inner = createMemoryStore({ disableCleanup: true });
  const pause = () => new Promise<void>((r) => setTimeout(r, delayMs));

  return {
    async get(key: string): Promise<StoreEntry | null> {
      await pause();
      return inner.get(key);
    },
    async set(key: string, entry: StoreEntry, ttlMs: number): Promise<void> {
      await pause();
      return inner.set(key, entry, ttlMs);
    },
    async increment(key: string, ttlMs: number): Promise<number> {
      await pause();
      return inner.increment(key, ttlMs);
    },
    async reset(key: string): Promise<void> {
      await pause();
      return inner.reset(key);
    },
    async shutdown(): Promise<void> {
      return inner.shutdown();
    },
  };
}

async function countAllowed(
  run: (ctx: Context) => Promise<unknown>,
  n: number
): Promise<number> {
  const contexts = Array.from({ length: n }, () => createMockContext());
  await Promise.all(contexts.map((ctx) => run(ctx)));
  return contexts.filter(wasAllowed).length;
}

describe('async consume concurrency (NR-RT-014)', () => {
  it('plain rateLimit with delayed store allows at most max under concurrency', async () => {
    const store = createDelayedStore();
    const middleware = rateLimit({
      max: 5,
      window: '1m',
      algorithm: 'fixed-window',
      store,
      keyGenerator: () => 'same-client',
    });

    const allowed = await countAllowed(async (ctx) => middleware(ctx, ctx.next), 20);
    expect(allowed).toBe(5);

    await middleware.shutdown();
  });

  it('tieredRateLimit with default MemoryStore allows at most max under concurrency', async () => {
    const middleware = tieredRateLimit({
      tiers: { anonymous: { max: 5, window: '1m' } },
      tierResolver: () => 'anonymous',
      algorithm: 'fixed-window',
      keyGenerator: () => 'same-client',
    });

    const allowed = await countAllowed(async (ctx) => middleware(ctx, ctx.next), 20);
    expect(allowed).toBe(5);

    await middleware.shutdown();
  });

  it('tieredRateLimit with delayed store allows at most max under concurrency', async () => {
    const store = createDelayedStore();
    const middleware = tieredRateLimit({
      tiers: { anonymous: { max: 5, window: '1m' } },
      tierResolver: () => 'anonymous',
      algorithm: 'sliding-window',
      store,
      keyGenerator: () => 'same-client',
    });

    const allowed = await countAllowed(async (ctx) => middleware(ctx, ctx.next), 20);
    expect(allowed).toBe(5);

    await middleware.shutdown();
  });

  it.each([
    ['fixed-window', fixedWindow] as const,
    ['sliding-window', slidingWindow] as const,
    ['token-bucket', tokenBucket] as const,
  ])('%s consume serializes concurrent delayed-store updates', async (_name, algo) => {
    const store = createDelayedStore();
    const limit = 5;
    const windowMs = 60_000;
    const key = `algo-${_name}`;

    const results = await Promise.all(
      Array.from({ length: 20 }, () => algo.consume(key, limit, windowMs, store))
    );
    const allowed = results.filter((r) => r.allowed).length;
    expect(allowed).toBe(limit);
  });
});
