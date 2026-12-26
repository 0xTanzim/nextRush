import type { Context } from '@nextrush/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryStore,
  getAlgorithm,
  rateLimit,
  tieredRateLimit,
} from '../index';

function createMockContext(overrides: Partial<Context> = {}): Context {
  const responseHeaders = new Map<string, string | number>();
  let statusCode = 200;
  let nextCalled = false;
  let responseBody: unknown = null;

  const ctx: Context = {
    method: 'GET',
    url: '/api/test',
    path: '/api/test',
    query: {},
    headers: {},
    ip: '192.168.1.1',
    body: null,
    readBody: async <T = unknown>() => null as T,
    params: {},
    status: 200,
    state: {},
    raw: { req: {} as never, res: {} as never },

    json(data: unknown) {
      responseBody = data;
      responseHeaders.set('Content-Type', 'application/json');
    },
    send() {},
    html() {},
    redirect() {},
    set(field: string, value: string | number) {
      responseHeaders.set(field, value);
    },
    get(field: string) {
      const h = ctx.headers as Record<string, string>;
      return h[field.toLowerCase()];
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

  (ctx as Context & { _test: unknown })._test = {
    getResponseHeaders: () => responseHeaders,
    wasNextCalled: () => nextCalled,
    getResponseBody: () => responseBody,
  };

  return ctx;
}

describe('rateLimit.getInfo delegates to algorithm.peek without hot-path caching', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each(['fixed-window', 'sliding-window', 'token-bucket'] as const)(
    'reads live state via algorithm.peek for unseen, active, exhausted, expired, and reset keys (%s)',
    async (algorithmName) => {
      vi.useFakeTimers();
      vi.setSystemTime(1_700_000_040_000);

      const store = createMemoryStore({ disableCleanup: true });
      const algo = getAlgorithm(algorithmName);
      const peekSpy = vi.spyOn(algo, 'peek' as never);

      const middleware = rateLimit({
        algorithm: algorithmName,
        max: 2,
        window: '1m',
        store,
      });

      const key = 'rl:192.168.1.1';

      const unseen = await middleware.getInfo(key);
      expect(peekSpy).toHaveBeenCalledTimes(1);
      expect(unseen).toMatchObject({
        allowed: true,
        limit: 2,
        remaining: 2,
        current: 0,
        key,
      });
      expect(typeof unseen?.resetTime).toBe('number');
      expect(typeof unseen?.resetIn).toBe('number');

      await middleware(createMockContext(), async () => {});
      const afterOne = await middleware.getInfo(key);
      expect(peekSpy).toHaveBeenCalledTimes(2);
      expect(afterOne).toMatchObject({
        allowed: true,
        limit: 2,
        remaining: 1,
        current: 1,
        key,
      });

      await middleware(createMockContext(), async () => {});
      const afterTwo = await middleware.getInfo(key);
      expect(peekSpy).toHaveBeenCalledTimes(3);
      expect(afterTwo).toMatchObject({
        allowed: false,
        limit: 2,
        remaining: 0,
        current: 2,
        key,
      });

      const windowStart = Math.floor(Date.now() / 60_000) * 60_000;
      await store.reset(algorithmName === 'fixed-window' ? `${key}:${windowStart}` : key);

      const afterOutOfBandReset = await middleware.getInfo(key);
      expect(peekSpy).toHaveBeenCalledTimes(4);
      expect(afterOutOfBandReset).toMatchObject({
        allowed: true,
        limit: 2,
        remaining: 2,
        current: 0,
        key,
      });

      await middleware(createMockContext(), async () => {});
      await middleware.reset(key);
      const afterReset = await middleware.getInfo(key);
      expect(peekSpy).toHaveBeenCalledTimes(5);
      expect(afterReset).toMatchObject({
        allowed: true,
        limit: 2,
        remaining: 2,
        current: 0,
        key,
      });

      await middleware(createMockContext(), async () => {});
      vi.setSystemTime(1_700_000_040_000 + 121_000);
      const afterExpiry = await middleware.getInfo(key);
      expect(peekSpy).toHaveBeenCalledTimes(6);
      expect(afterExpiry).toMatchObject({
        allowed: true,
        limit: 2,
        remaining: 2,
        current: 0,
        key,
      });

      await middleware.shutdown();
    },
  );

  it('reflects token-bucket refill in getInfo without serving stale cached counts', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);

    const middleware = rateLimit({
      algorithm: 'token-bucket',
      max: 10,
      window: '10s',
    });

    await middleware(createMockContext(), async () => {});
    await middleware(createMockContext(), async () => {});
    await middleware(createMockContext(), async () => {});

    expect(await middleware.getInfo('rl:192.168.1.1')).toMatchObject({
      allowed: true,
      limit: 10,
      remaining: 7,
      current: 3,
    });

    vi.setSystemTime(1_700_000_002_000);
    expect(await middleware.getInfo('rl:192.168.1.1')).toMatchObject({
      allowed: true,
      limit: 10,
      remaining: 9,
      current: 1,
    });

    await middleware.shutdown();
  });

  it('reports reduced blacklist effective limit in getInfo for blacklisted keys', async () => {
    const middleware = rateLimit({
      algorithm: 'fixed-window',
      max: 10,
      window: '1m',
      blacklist: ['203.0.113.9'],
      blacklistMultiplier: 0.5,
    });

    await middleware(createMockContext({ ip: '203.0.113.9' }), async () => {});
    const info = await middleware.getInfo('rl:203.0.113.9');
    expect(info).toMatchObject({
      allowed: true,
      limit: 5,
      remaining: 4,
      current: 1,
    });

    await middleware.shutdown();
  });

  it('returns null gracefully when algorithm lacks peek', async () => {
    const algo = getAlgorithm('fixed-window');
    const originalPeek = algo.peek;
    Object.defineProperty(algo, 'peek', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    try {
      const middleware = rateLimit({
        algorithm: 'fixed-window',
        max: 5,
        window: '1m',
      });
      await middleware(createMockContext(), async () => {});
      expect(await middleware.getInfo('rl:192.168.1.1')).toBeNull();
      await middleware.shutdown();
    } finally {
      Object.defineProperty(algo, 'peek', {
        value: originalPeek,
        configurable: true,
        writable: true,
      });
    }
  });
});

describe('tieredRateLimit.getInfo', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(['fixed-window', 'sliding-window', 'token-bucket'] as const)(
    'delegates to the matching tier store and algorithm (%s)',
    async (algorithm) => {
      vi.useFakeTimers();
      vi.setSystemTime(1_700_000_040_000);

      const middleware = tieredRateLimit({
        algorithm,
        tiers: {
          free: { max: 2, window: '1m' },
          premium: { max: 10, window: '1m' },
        },
        tierResolver: (ctx) => ((ctx.state as { tier?: string }).tier ?? 'free'),
        defaultTier: 'free',
      });

      const unseenFree = await middleware.getInfo('rl:192.168.1.1:free');
      expect(unseenFree).toMatchObject({
        allowed: true,
        limit: 2,
        remaining: 2,
        current: 0,
        key: 'rl:192.168.1.1:free',
      });

      await middleware(createMockContext({ state: { tier: 'free' } }), async () => {});
      await middleware(createMockContext({ state: { tier: 'premium' } }), async () => {});
      await middleware(createMockContext({ state: { tier: 'premium' } }), async () => {});

      const freeInfo = await middleware.getInfo('rl:192.168.1.1:free');
      expect(freeInfo).toMatchObject({
        allowed: true,
        limit: 2,
        remaining: 1,
        current: 1,
        key: 'rl:192.168.1.1:free',
      });

      const bareInfo = await middleware.getInfo('rl:192.168.1.1');
      expect(bareInfo).toMatchObject({
        allowed: true,
        limit: 2,
        remaining: 1,
        current: 1,
        key: 'rl:192.168.1.1:free',
      });

      const premiumInfo = await middleware.getInfo('rl:192.168.1.1:premium');
      expect(premiumInfo).toMatchObject({
        allowed: true,
        limit: 10,
        remaining: 8,
        current: 2,
        key: 'rl:192.168.1.1:premium',
      });

      vi.setSystemTime(1_700_000_040_000 + 121_000);
      expect(await middleware.getInfo('rl:192.168.1.1:free')).toMatchObject({
        allowed: true,
        limit: 2,
        remaining: 2,
        current: 0,
      });

      await middleware.shutdown();
    },
  );

  it('matches the longest tier suffix when tier names overlap', async () => {
    const middleware = tieredRateLimit({
      algorithm: 'fixed-window',
      tiers: {
        tier: { max: 5, window: '1m' },
        'pro-tier': { max: 50, window: '1m' },
      },
      tierResolver: (ctx) => ((ctx.state as { tier?: string }).tier ?? 'tier'),
    });

    await middleware(createMockContext({ state: { tier: 'pro-tier' } }), async () => {});

    const proInfo = await middleware.getInfo('rl:192.168.1.1:pro-tier');
    expect(proInfo).toMatchObject({
      allowed: true,
      limit: 50,
      remaining: 49,
      current: 1,
      key: 'rl:192.168.1.1:pro-tier',
    });

    const baseInfo = await middleware.getInfo('rl:192.168.1.1:tier');
    expect(baseInfo).toMatchObject({
      allowed: true,
      limit: 5,
      remaining: 5,
      current: 0,
      key: 'rl:192.168.1.1:tier',
    });

    await middleware.shutdown();
  });

  it('reports reduced blacklist effective limit in tieredRateLimit.getInfo', async () => {
    const middleware = tieredRateLimit({
      algorithm: 'fixed-window',
      tiers: {
        free: { max: 10, window: '1m' },
      },
      tierResolver: () => 'free',
      blacklist: ['203.0.113.9'],
      blacklistMultiplier: 0.5,
    });

    await middleware(createMockContext({ ip: '203.0.113.9' }), async () => {});
    const info = await middleware.getInfo('rl:203.0.113.9:free');
    expect(info).toMatchObject({
      allowed: true,
      limit: 5,
      remaining: 4,
      current: 1,
    });

    await middleware.shutdown();
  });

  it('returns null gracefully when tier algorithm lacks peek', async () => {
    const algo = getAlgorithm('fixed-window');
    const originalPeek = algo.peek;
    Object.defineProperty(algo, 'peek', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    try {
      const middleware = tieredRateLimit({
        algorithm: 'fixed-window',
        tiers: {
          free: { max: 5, window: '1m' },
        },
        tierResolver: () => 'free',
      });

      expect(await middleware.getInfo('rl:192.168.1.1:free')).toBeNull();
      await middleware.shutdown();
    } finally {
      Object.defineProperty(algo, 'peek', {
        value: originalPeek,
        configurable: true,
        writable: true,
      });
    }
  });
});
