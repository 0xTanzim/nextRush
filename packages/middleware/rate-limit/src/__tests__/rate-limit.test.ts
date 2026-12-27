import type { Context, Next } from '@nextrush/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryStore,
  DEFAULT_ALGORITHM,
  DEFAULT_BLACKLIST_MULTIPLIER,
  DEFAULT_MAX,
  DEFAULT_MESSAGE,
  DEFAULT_STATUS_CODE,
  DEFAULT_WINDOW,
  defaultKeyGenerator,
  fixedWindow,
  getAlgorithm,
  INFO_CACHE_MAX,
  isIpInList,
  isValidIpv4,
  isValidIpv6,
  normalizeIp,
  parseWindow,
  rateLimit,
  RateLimitValidationError,
  slidingWindow,
  tieredRateLimit,
  tokenBucket,
  validateOptions,
  validateTieredOptions,
} from '../index';
import { RateLimitConfigError } from '../errors';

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
    resetNextCalled: () => {
      nextCalled = false;
    },
  };

  return ctx;
}

function getTestHelpers(ctx: Context) {
  return (
    ctx as Context & {
      _test: {
        getResponseHeaders: () => Map<string, string | number>;
        wasNextCalled: () => boolean;
        getResponseBody: () => unknown;
        resetNextCalled: () => void;
      };
    }
  )._test;
}

async function times(mw: (ctx: Context, next: Next) => unknown, ctx: Context, n: number) {
  for (let i = 0; i < n; i++) await mw(ctx, ctx.next);
  return getTestHelpers(ctx);
}

describe('parseWindow', () => {
  it.each([
    ['1s', 1000], ['30s', 30000], ['1sec', 1000], ['5seconds', 5000],
    ['1m', 60000], ['5m', 300000], ['15min', 900000], ['1minute', 60000],
    ['1h', 3600000], ['2hr', 7200000], ['1hour', 3600000],
    ['1d', 86400000], ['7days', 604800000],
    [5000, 5000], [60000, 60000],
  ] as const)('parseWindow(%j) is %i', (input, want) => {
    expect(parseWindow(input)).toBe(want);
  });

  it.each(['invalid', '5x', ''] as const)('parseWindow(%j) throws', (input) => {
    expect(() => parseWindow(input)).toThrow(RateLimitConfigError);
  });
});

describe('MemoryStore', () => {
  let store: ReturnType<typeof createMemoryStore>;

  beforeEach(() => {
    store = createMemoryStore({ disableCleanup: true });
  });

  afterEach(async () => {
    await store.shutdown();
  });

  it('should store and retrieve entries', async () => {
    await store.set('key1', { count: 5, windowStart: Date.now() }, 60000);
    const entry = await store.get('key1');

    expect(entry).not.toBeNull();
    expect(entry?.count).toBe(5);
  });

  it('should return null for non-existent keys', async () => {
    const entry = await store.get('nonexistent');
    expect(entry).toBeNull();
  });

  it('should increment counter', async () => {
    const count1 = await store.increment('key1', 60000);
    const count2 = await store.increment('key1', 60000);
    const count3 = await store.increment('key1', 60000);

    expect(count1).toBe(1);
    expect(count2).toBe(2);
    expect(count3).toBe(3);
  });

  it('should reset entries', async () => {
    await store.set('key1', { count: 10, windowStart: Date.now() }, 60000);
    await store.reset('key1');

    const entry = await store.get('key1');
    expect(entry).toBeNull();
  });

  it('should expire entries', async () => {
    await store.set('key1', { count: 5, windowStart: Date.now() }, 1);
    await new Promise((r) => setTimeout(r, 10));

    const entry = await store.get('key1');
    expect(entry).toBeNull();
  });

  it('should cleanup expired entries', async () => {
    await store.set('key1', { count: 5, windowStart: Date.now() }, 1);
    await store.set('key2', { count: 5, windowStart: Date.now() }, 60000);

    await new Promise((r) => setTimeout(r, 10));
    await store.cleanup();

    expect(store.size).toBe(1);
  });
});

describe('rateLimit app.onClose wiring (N10, F-07)', () => {
  function createFakeApp(): { onClose: (hook: () => void | Promise<void>) => void; runClose: () => Promise<void> } {
    const hooks: (() => void | Promise<void>)[] = [];
    return {
      onClose(hook) {
        hooks.push(hook);
      },
      async runClose() {
        for (const hook of hooks) {
          await hook();
        }
      },
    };
  }

  it('registers the default MemoryStore cleanup interval via app.onClose when app is provided', async () => {
    const app = createFakeApp();
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    const middleware = rateLimit({ max: 10, window: '1m', app });

    await app.runClose();

    expect(clearIntervalSpy).toHaveBeenCalled();

    clearIntervalSpy.mockRestore();
    await middleware.shutdown();
  });

  it('does not register cleanup via app.onClose when a custom store is supplied', async () => {
    const app = createFakeApp();
    const onCloseSpy = vi.spyOn(app, 'onClose');
    const customStore = createMemoryStore({ disableCleanup: true });

    const middleware = rateLimit({ max: 10, window: '1m', app, store: customStore });

    expect(onCloseSpy).not.toHaveBeenCalled();

    await middleware.shutdown();
  });

  it('registers tieredRateLimit default MemoryStore disposal via app.onClose and supports MemoryStore.dispose()', async () => {
    const app = createFakeApp();
    const onCloseSpy = vi.spyOn(app, 'onClose');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    const store = createMemoryStore({ cleanupInterval: 50 });
    await store.increment('k', 1000);
    expect(store.size).toBe(1);
    await store.dispose();
    expect(store.size).toBe(0);

    const tiered = tieredRateLimit({
      tiers: { free: { max: 2, window: '1m' } },
      tierResolver: () => 'free',
      keyGenerator: () => 'client-1',
      cleanupInterval: 50,
      app,
    });
    expect(onCloseSpy).toHaveBeenCalledTimes(1);

    const ctx = createMockContext();
    await tiered(ctx, ctx.next);
    expect(await tiered.getInfo('client-1:free')).not.toBeNull();
    expect((await tiered.getInfo('client-1:free'))?.current).toBe(1);

    clearIntervalSpy.mockClear();
    await app.runClose();
    expect(clearIntervalSpy).toHaveBeenCalled();
    expect((await tiered.getInfo('client-1:free'))?.current).toBe(0);

    clearIntervalSpy.mockRestore();
    await tiered.shutdown();
  });
});

describe('Algorithms', () => {
  let store: ReturnType<typeof createMemoryStore>;

  beforeEach(() => {
    store = createMemoryStore({ disableCleanup: true });
  });

  afterEach(async () => {
    await store.shutdown();
  });

  describe('getAlgorithm', () => {
    it('should return correct algorithms', () => {
      expect(getAlgorithm('token-bucket').name).toBe('token-bucket');
      expect(getAlgorithm('sliding-window').name).toBe('sliding-window');
      expect(getAlgorithm('fixed-window').name).toBe('fixed-window');
    });

    it('should throw for unknown algorithm', () => {
      expect(() => getAlgorithm('unknown' as never)).toThrow(RateLimitConfigError);
    });
  });

  describe('shared consume contract', () => {
    const algos = [
      ['token-bucket', tokenBucket],
      ['sliding-window', slidingWindow],
      ['fixed-window', fixedWindow],
    ] as const;

    it('allows the first request with remaining 9 under every algorithm', async () => {
      for (const [name, algo] of algos) {
        const info = await algo.consume(`first-${name}`, 10, 60000, store);
        expect(info.allowed).toBe(true);
        expect(info.remaining).toBe(9);
      }
    });

    it('blocks the request after the limit under every algorithm', async () => {
      for (const [name, algo] of algos) {
        for (let i = 0; i < 10; i++) await algo.consume(`full-${name}`, 10, 60000, store);
        const info = await algo.consume(`full-${name}`, 10, 60000, store);
        expect(info.allowed).toBe(false);
        expect(info.remaining).toBe(0);
      }
    });

    it('token bucket refills over time', async () => {
      for (let i = 0; i < 10; i++) await tokenBucket.consume('refill', 10, 1000, store);
      expect((await tokenBucket.consume('refill', 10, 1000, store)).allowed).toBe(false);
      await new Promise((r) => setTimeout(r, 200));
      expect((await tokenBucket.consume('refill', 10, 1000, store)).allowed).toBe(true);
    });

    it('sliding window uses the weighted previous window', async () => {
      for (let i = 0; i < 8; i++) await slidingWindow.consume('weighted', 10, 100, store);
      await new Promise((r) => setTimeout(r, 150));
      expect((await slidingWindow.consume('weighted', 10, 100, store)).allowed).toBe(true);
    });

    it('fixed window resets at the window boundary', async () => {
      for (let i = 0; i < 10; i++) await fixedWindow.consume('boundary', 10, 50, store);
      await new Promise((r) => setTimeout(r, 60));
      expect((await fixedWindow.consume('boundary', 10, 50, store)).allowed).toBe(true);
    });
  });
});

describe('IP Utilities', () => {
  describe('normalizeIp', () => {
    it.each([
      ['192.168.1.1', '192.168.1.1'],
      ['  192.168.1.1  ', '192.168.1.1'],
      ['::ffff:192.168.1.1', '192.168.1.1'],
      ['[::1]', '::1'],
      ['2001:DB8::1', '2001:db8::1'],
      ['not-an-ip', ''],
      ['256.1.1.1', ''],
      ['fe80::1%eth0', ''],
      ['fe80::1%25eth0', ''],
    ] as const)('normalizeIp(%j) is %j', (input, want) => {
      expect(normalizeIp(input)).toBe(want);
    });

    it('rejects zoned IPv6 values in exact and CIDR allow/deny list matching', () => {
      expect(isIpInList('fe80::1%eth0', ['fe80::1%eth0'])).toBe(false);
      expect(isIpInList('fe80::1%eth0', ['fe80::/10'])).toBe(false);
    });
  });

  describe('defaultKeyGenerator', () => {
    it('reads ctx.ip only — never scans proxy headers itself (RFC-030, SEC-01)', () => {
      const ctx = createMockContext({
        ip: '192.168.1.1',
        headers: { 'x-forwarded-for': '10.0.0.1, 172.16.0.1', 'cf-connecting-ip': '203.0.113.1' },
      });

      expect(defaultKeyGenerator(ctx)).toBe('rl:192.168.1.1');
    });

    it('uses the invalid IP bucket when ctx.ip is empty', () => {
      const ctx = createMockContext({ ip: '' });

      expect(defaultKeyGenerator(ctx)).toBe('rl:unknown');
    });

    it('uses the invalid IP bucket when ctx.ip contains a rejected IPv6 zone', () => {
      const ctx = createMockContext({ ip: 'fe80::1%eth0' });

      expect(defaultKeyGenerator(ctx)).toBe('rl:unknown');
    });

    it('keeps valid loopback IPs in their own bucket', () => {
      const ctx = createMockContext({ ip: '127.0.0.1' });

      expect(defaultKeyGenerator(ctx)).toBe('rl:127.0.0.1');
    });
  });

  describe('isIpInList', () => {
    it.each([
      ['192.168.1.1', ['192.168.1.1', '10.0.0.1'], true],
      ['10.0.0.1', ['192.168.1.1', '10.0.0.1'], true],
      ['192.168.1.2', ['192.168.1.1'], false],
      ['192.168.1.1', ['::ffff:192.168.1.1'], true],
    ] as const)('isIpInList(%s) is %s', (ip, list, want) => {
      expect(isIpInList(ip, [...list] as string[])).toBe(want);
    });

    it('does not match an empty IP or empty list entry', () => {
      expect(isIpInList('', [''])).toBe(false);
    });
  });
});

describe('rate limit invalid IP isolation', () => {
  it.each(['', 'not-an-ip', 'fe80::1%eth0'])(
    'isolates invalid IP %j from loopback counters and blacklist limits',
    async (ip) => {
      const middleware = rateLimit({
        max: 2,
        window: '1m',
        blacklist: ['127.0.0.1'],
        blacklistMultiplier: 0.5,
      });
      const invalid = createMockContext({ ip });
      const loopback = createMockContext({ ip: '127.0.0.1' });

      await middleware(invalid, invalid.next);
      await middleware(loopback, loopback.next);
      await middleware(invalid, invalid.next);
      await middleware(loopback, loopback.next);

      expect(invalid.status).toBe(200);
      expect(loopback.status).toBe(429);
      await middleware.shutdown();
    }
  );

  it.each(['', 'not-an-ip', 'fe80::1%eth0'])(
    'does not apply a loopback whitelist to invalid IP %j',
    async (ip) => {
      const middleware = rateLimit({
        max: 1,
        window: '1m',
        whitelist: ['127.0.0.1'],
      });
      const invalid = createMockContext({ ip });
      const loopback = createMockContext({ ip: '127.0.0.1' });

      await middleware(invalid, invalid.next);
      await middleware(invalid, invalid.next);
      await middleware(loopback, loopback.next);
      await middleware(loopback, loopback.next);

      expect(invalid.status).toBe(429);
      expect(getTestHelpers(loopback).wasNextCalled()).toBe(true);
      expect(loopback.status).toBe(200);
      await middleware.shutdown();
    }
  );
});

describe('rateLimit Middleware', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });


  it('should allow requests within limit', async () => {
    const middleware = rateLimit({ max: 10, window: '1m' });
    const ctx = createMockContext();
    const helpers = getTestHelpers(ctx);

    await middleware(ctx, ctx.next);

    expect(helpers.wasNextCalled()).toBe(true);
    expect(ctx.status).toBe(200);

    await middleware.shutdown();
  });

  it('should block requests over limit', async () => {
    const middleware = rateLimit({ max: 3, window: '1m' });
    const ctx = createMockContext();
    const helpers = getTestHelpers(ctx);

    for (let i = 0; i < 3; i++) {
      helpers.resetNextCalled();
      await middleware(ctx, ctx.next);
    }

    helpers.resetNextCalled();
    await middleware(ctx, ctx.next);

    expect(helpers.wasNextCalled()).toBe(false);
    expect(ctx.status).toBe(429);

    await middleware.shutdown();
  });

  it('should set rate limit headers', async () => {
    const middleware = rateLimit({ max: 100, window: '1m' });
    const ctx = createMockContext();
    const helpers = getTestHelpers(ctx);

    await middleware(ctx, ctx.next);

    const headers = helpers.getResponseHeaders();
    expect(headers.get('X-RateLimit-Limit')).toBe('100');
    expect(headers.get('X-RateLimit-Remaining')).toBe('99');
    expect(headers.get('RateLimit-Limit')).toBe('100');
    expect(headers.get('RateLimit-Remaining')).toBe('99');
    expect(headers.has('X-RateLimit-Reset')).toBe(true);
    expect(headers.has('RateLimit-Reset')).toBe(true);

    await middleware.shutdown();
  });

  it('should use custom key generator', async () => {
    const middleware = rateLimit({
      max: 2,
      window: '1m',
      keyGenerator: (ctx) => `api:${ctx.get('x-api-key')}`,
    });

    const ctx1 = createMockContext({ headers: { 'x-api-key': 'key1' } });
    const ctx2 = createMockContext({ headers: { 'x-api-key': 'key2' } });

    await middleware(ctx1, ctx1.next);
    await middleware(ctx1, ctx1.next);
    await middleware(ctx1, ctx1.next);

    const helpers1 = getTestHelpers(ctx1);
    expect(ctx1.status).toBe(429);
    expect(helpers1.getResponseHeaders().get('X-RateLimit-Limit')).toBe('2');
    expect(helpers1.getResponseHeaders().get('X-RateLimit-Remaining')).toBe('0');

    await middleware(ctx2, ctx2.next);
    const helpers2 = getTestHelpers(ctx2);
    expect(helpers2.wasNextCalled()).toBe(true);
    expect(ctx2.status).toBe(200);
    expect(helpers2.getResponseHeaders().get('X-RateLimit-Remaining')).toBe('1');

    await middleware(ctx2, ctx2.next);
    expect(helpers2.getResponseHeaders().get('X-RateLimit-Remaining')).toBe('0');

    helpers1.resetNextCalled();
    await middleware(ctx1, ctx1.next);
    expect(helpers1.wasNextCalled()).toBe(false);
    expect(ctx1.status).toBe(429);

    await middleware.shutdown();
  });

  it('should skip when skip function returns true', async () => {
    const middleware = rateLimit({
      max: 1,
      window: '1m',
      skip: (ctx) => ctx.path === '/health',
    });

    const ctx = createMockContext({ path: '/health' });
    const helpers = getTestHelpers(ctx);

    await times(middleware, ctx, 3);

    expect(helpers.wasNextCalled()).toBe(true);
    expect(ctx.status).toBe(200);

    await middleware.shutdown();
  });

  it('should skip whitelisted IPs', async () => {
    const middleware = rateLimit({
      max: 1,
      window: '1m',
      whitelist: ['192.168.1.100'],
    });

    const ctx = createMockContext({ ip: '192.168.1.100' });
    const helpers = getTestHelpers(ctx);

    await times(middleware, ctx, 3);

    expect(helpers.wasNextCalled()).toBe(true);

    await middleware.shutdown();
  });

  it('should apply lower limits to blacklisted IPs', async () => {
    const middleware = rateLimit({
      max: 10,
      window: '1m',
      blacklist: ['192.168.1.200'],
      blacklistMultiplier: 0.1,
    });

    const ctx = createMockContext({ ip: '192.168.1.200' });

    await times(middleware, ctx, 2);

    expect(ctx.status).toBe(429);

    await middleware.shutdown();
  });

  it('should use custom handler', async () => {
    let handlerCalled = false;

    const middleware = rateLimit({
      max: 1,
      window: '1m',
      handler: (ctx, info) => {
        handlerCalled = true;
        ctx.status = 503;
        ctx.json({ custom: 'response', reset: info.resetIn });
      },
    });

    const ctx = createMockContext();
    await middleware(ctx, ctx.next);
    await middleware(ctx, ctx.next);

    expect(handlerCalled).toBe(true);
    expect(ctx.status).toBe(503);

    await middleware.shutdown();
  });

  it('should call onRateLimited callback', async () => {
    let callbackInfo: unknown = null;

    const middleware = rateLimit({
      max: 1,
      window: '1m',
      onRateLimited: (_ctx, info) => {
        callbackInfo = info;
      },
    });

    const ctx = createMockContext();
    await middleware(ctx, ctx.next);
    await middleware(ctx, ctx.next);

    expect(callbackInfo).not.toBeNull();
    expect((callbackInfo as { allowed: boolean }).allowed).toBe(false);

    await middleware.shutdown();
  });

  it('should support different algorithms', async () => {
    const algorithms = ['token-bucket', 'sliding-window', 'fixed-window'] as const;

    for (const algorithm of algorithms) {
      const middleware = rateLimit({ algorithm, max: 5, window: '1m' });
      const ctx = createMockContext({ ip: `test-${algorithm}` });
      const helpers = getTestHelpers(ctx);

      await middleware(ctx, ctx.next);

      expect(helpers.wasNextCalled()).toBe(true);
      await middleware.shutdown();
    }
  });

  it('should expose reset method', async () => {
    const middleware = rateLimit({ max: 2, window: '1m' });
    const ctx = createMockContext();

    await middleware(ctx, ctx.next);
    await times(middleware, ctx, 2);

    expect(ctx.status).toBe(429);

    await middleware.reset('rl:192.168.1.1');

    const ctx2 = createMockContext();
    const helpers = getTestHelpers(ctx2);
    await middleware(ctx2, ctx2.next);

    expect(helpers.wasNextCalled()).toBe(true);

    await middleware.shutdown();
  });

  it('SEC-01: rate-limit keys off ctx.ip only — a rotating X-Forwarded-For header has no effect', async () => {
    const middleware = rateLimit({
      max: 5,
      window: '1m',
    });

    let requestCount = 0;
    const makeRequest = async (): Promise<number> => {
      requestCount += 1;
      const ctx = createMockContext({
        ip: '127.0.0.1',
        headers: { 'x-forwarded-for': `203.0.113.${requestCount}, 10.0.0.5` },
      });
      await middleware(ctx, ctx.next);
      return ctx.status;
    };

    const statuses: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      statuses.push(await makeRequest());
    }

    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);

    await middleware.shutdown();
  });
});

describe('tieredRateLimit Middleware', () => {
  it('should apply different limits per tier', async () => {
    const middleware = tieredRateLimit({
      tiers: {
        free: { max: 2, window: '1m' },
        premium: { max: 100, window: '1m' },
      },
      tierResolver: (ctx) => (ctx.state as { tier?: string }).tier ?? 'free',
    });

    const freeCtx = createMockContext({ state: { tier: 'free' } });

    await middleware(freeCtx, freeCtx.next);
    await middleware(freeCtx, freeCtx.next);
    await middleware(freeCtx, freeCtx.next);

    expect(freeCtx.status).toBe(429);

    const premiumCtx = createMockContext({ state: { tier: 'premium' } });
    const premiumHelpers = getTestHelpers(premiumCtx);

    await middleware(premiumCtx, premiumCtx.next);
    await middleware(premiumCtx, premiumCtx.next);
    await middleware(premiumCtx, premiumCtx.next);

    expect(premiumHelpers.wasNextCalled()).toBe(true);

    await middleware.shutdown();
  });

  it('should use default tier for unknown tiers', async () => {
    const middleware = tieredRateLimit({
      tiers: {
        anonymous: { max: 1, window: '1m' },
        user: { max: 10, window: '1m' },
      },
      tierResolver: () => 'unknown',
      defaultTier: 'anonymous',
    });

    const ctx = createMockContext();

    await times(middleware, ctx, 2);

    expect(ctx.status).toBe(429);

    await middleware.shutdown();
  });

  it.each(['constructor', 'toString', '__proto__'])('falls back for inherited tier name %s', async (tier) => {
    const middleware = tieredRateLimit({
      tiers: { anonymous: { max: 1, window: '1m' } },
      tierResolver: () => tier,
      defaultTier: 'anonymous',
    });
    const ctx = createMockContext();

    await middleware(ctx, ctx.next);
    await middleware(ctx, ctx.next);

    expect(ctx.status).toBe(429);
    await middleware.shutdown();
  });

  it('should throw if no tiers defined', () => {
    expect(() =>
      tieredRateLimit({
        tiers: {},
        tierResolver: () => 'any',
      })
    ).toThrow('At least one tier must be defined');
  });
});

describe('Edge Cases', () => {
  it('should handle concurrent requests', async () => {
    const middleware = rateLimit({ max: 100, window: '1m' });

    const contexts = Array.from({ length: 50 }, () => createMockContext());
    await Promise.all(contexts.map((ctx) => Promise.resolve(middleware(ctx, ctx.next))));

    const allPassed = contexts.every((ctx) => getTestHelpers(ctx).wasNextCalled());
    expect(allPassed).toBe(true);

    await middleware.shutdown();
  });

  it('should handle very short windows', async () => {
    const middleware = rateLimit({ max: 5, window: 50 });
    const ctx = createMockContext();

    for (let i = 0; i < 5; i++) {
      await middleware(ctx, ctx.next);
    }

    await new Promise((r) => setTimeout(r, 60));

    const ctx2 = createMockContext();
    const helpers = getTestHelpers(ctx2);
    await middleware(ctx2, ctx2.next);

    expect(helpers.wasNextCalled()).toBe(true);

    await middleware.shutdown();
  });

  it('should set Retry-After on blocked requests', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_700_000_040_000);
      const middleware = rateLimit({ max: 1, window: '1m' });
      const ctx = createMockContext();
      const helpers = getTestHelpers(ctx);

      await middleware(ctx, ctx.next);
      helpers.resetNextCalled();
      await middleware(ctx, ctx.next);

      const headers = helpers.getResponseHeaders();
      expect(ctx.status).toBe(429);
      expect(headers.get('Retry-After')).toBe('60');
      expect(headers.get('RateLimit-Reset')).toBe('60');
      expect(headers.get('X-RateLimit-Reset')).toBe('1700000100');
      expect(helpers.getResponseBody()).toEqual({
        schema: 'nextrush.error.v1',
        error: 'TooManyRequestsError',
        code: 'RATE_LIMITED',
        message: DEFAULT_MESSAGE,
        status: 429,
        retryable: true,
        details: { retryAfter: 60 },
      });

      await middleware.shutdown();
    } finally {
      vi.useRealTimers();
    }
  });

  it('sets exact headers at a fixed instant and allows again exactly at the window boundary', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_700_000_040_000);
      const middleware = rateLimit({ max: 2, window: '1m', algorithm: 'fixed-window' });
      const ctx = createMockContext();
      const helpers = getTestHelpers(ctx);

      await middleware(ctx, ctx.next);
      let headers = helpers.getResponseHeaders();
      expect(ctx.status).toBe(200);
      expect(headers.get('X-RateLimit-Limit')).toBe('2');
      expect(headers.get('X-RateLimit-Remaining')).toBe('1');
      expect(headers.get('X-RateLimit-Reset')).toBe('1700000100');
      expect(headers.get('RateLimit-Limit')).toBe('2');
      expect(headers.get('RateLimit-Remaining')).toBe('1');
      expect(headers.get('RateLimit-Reset')).toBe('60');
      expect(headers.has('Retry-After')).toBe(false);

      helpers.resetNextCalled();
      await middleware(ctx, ctx.next);
      headers = helpers.getResponseHeaders();
      expect(ctx.status).toBe(200);
      expect(headers.get('X-RateLimit-Remaining')).toBe('0');
      expect(headers.get('RateLimit-Remaining')).toBe('0');

      vi.setSystemTime(1_700_000_040_000 + 59_999);
      helpers.resetNextCalled();
      await middleware(ctx, ctx.next);
      headers = helpers.getResponseHeaders();
      expect(helpers.wasNextCalled()).toBe(false);
      expect(ctx.status).toBe(429);
      expect(headers.get('X-RateLimit-Remaining')).toBe('0');
      expect(headers.get('X-RateLimit-Reset')).toBe('1700000100');
      expect(headers.get('RateLimit-Reset')).toBe('1');
      expect(headers.get('Retry-After')).toBe('1');
      expect(helpers.getResponseBody()).toEqual({
        schema: 'nextrush.error.v1',
        error: 'TooManyRequestsError',
        code: 'RATE_LIMITED',
        message: DEFAULT_MESSAGE,
        status: 429,
        retryable: true,
        details: { retryAfter: 1 },
      });

      vi.setSystemTime(1_700_000_040_000 + 60_000);
      const nextCtx = createMockContext();
      const nextHelpers = getTestHelpers(nextCtx);
      await middleware(nextCtx, nextCtx.next);
      const nextHeaders = nextHelpers.getResponseHeaders();
      expect(nextHelpers.wasNextCalled()).toBe(true);
      expect(nextCtx.status).toBe(200);
      expect(nextHeaders.get('X-RateLimit-Limit')).toBe('2');
      expect(nextHeaders.get('X-RateLimit-Remaining')).toBe('1');
      expect(nextHeaders.get('X-RateLimit-Reset')).toBe('1700000160');
      expect(nextHeaders.get('RateLimit-Reset')).toBe('60');
      expect(nextHeaders.has('Retry-After')).toBe(false);

      await middleware.shutdown();
    } finally {
      vi.useRealTimers();
    }
  });

  it('should handle getInfo for non-existent keys', async () => {
    const middleware = rateLimit({ max: 100, window: '1m' });

    const info = await middleware.getInfo('nonexistent');
    expect(info).not.toBeNull();
    expect(info?.allowed).toBe(true);
    expect(info?.limit).toBe(100);
    expect(info?.remaining).toBe(100);
    expect(info?.current).toBe(0);

    await middleware.shutdown();
  });
});

describe('interleaved header sequence', () => {
  it('tracks remaining per key across a seeded 50-request interleave', async () => {
    const middleware = rateLimit({ max: 3, window: '1m', algorithm: 'fixed-window' });
    let seed = 1234567;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 2 ** 32;
    };
    const keys = ['198.51.100.1', '198.51.100.2', '198.51.100.3', '198.51.100.4', '198.51.100.5'];
    const plan = Array.from({ length: 50 }, () => keys[Math.floor(rnd() * 5)]!);
    const seen = new Map<string, number>();
    for (const key of plan) {
      const attemptNo = (seen.get(key) ?? 0) + 1;
      seen.set(key, attemptNo);
      const ctx = createMockContext({ ip: key });
      await middleware(ctx, ctx.next);
      const helpers = getTestHelpers(ctx);
      const headers = helpers.getResponseHeaders();
      const ok = attemptNo <= 3;
      expect(helpers.wasNextCalled()).toBe(ok);
      expect(ctx.status).toBe(ok ? 200 : 429);
      expect(headers.get('X-RateLimit-Limit')).toBe('3');
      expect(headers.get('X-RateLimit-Remaining')).toBe(String(Math.max(0, 3 - attemptNo)));
      expect(headers.has('Retry-After')).toBe(!ok);
    }
    expect(seen.size).toBe(5);
    for (const key of keys) expect(seen.get(key)).toBeGreaterThan(3);
    await middleware.shutdown();
  });
});

describe('Constants', () => {
  it('should export default values', () => {
    expect(DEFAULT_ALGORITHM).toBe('token-bucket');
    expect(DEFAULT_MAX).toBe(100);
    expect(DEFAULT_WINDOW).toBe('1m');
    expect(DEFAULT_STATUS_CODE).toBe(429);
    expect(DEFAULT_MESSAGE).toBe('Too many requests, please try again later.');
    expect(DEFAULT_BLACKLIST_MULTIPLIER).toBe(0.5);
  });
});

describe('CIDR Support', () => {
  describe('isIpInList with CIDR', () => {
    it.each([
      ['192.168.1.50', ['192.168.1.0/24'], true],
      ['192.168.1.255', ['192.168.1.0/24'], true],
      ['192.168.1.0', ['192.168.1.0/24'], true],
      ['192.168.2.1', ['192.168.1.0/24'], false],
      ['10.0.0.1', ['192.168.1.0/24'], false],
      ['10.255.255.255', ['10.0.0.0/8'], true],
      ['10.0.0.1', ['10.0.0.0/8'], true],
      ['11.0.0.1', ['10.0.0.0/8'], false],
      ['172.16.255.255', ['172.16.0.0/16'], true],
      ['172.17.0.1', ['172.16.0.0/16'], false],
      ['192.168.1.100', ['192.168.1.100/32'], true],
      ['192.168.1.101', ['192.168.1.100/32'], false],
      ['192.168.50.100', ['192.168.0.0/16', '10.0.0.1', '127.0.0.1'], true],
      ['10.0.0.1', ['192.168.0.0/16', '10.0.0.1', '127.0.0.1'], true],
      ['127.0.0.1', ['192.168.0.0/16', '10.0.0.1', '127.0.0.1'], true],
      ['8.8.8.8', ['192.168.0.0/16', '10.0.0.1', '127.0.0.1'], false],
    ] as const)('isIpInList(%s) is %s', (ip, list, want) => {
      expect(isIpInList(ip, [...list] as string[])).toBe(want);
    });
  });

  it('should use CIDR whitelist in middleware', async () => {
    const middleware = rateLimit({
      max: 1,
      window: '1m',
      whitelist: ['192.168.0.0/16'],
    });

    const ctx = createMockContext({ ip: '192.168.50.100' });
    const helpers = getTestHelpers(ctx);

    await times(middleware, ctx, 3);

    expect(helpers.wasNextCalled()).toBe(true);
    expect(ctx.status).toBe(200);

    await middleware.shutdown();
  });

  it('should use CIDR blacklist in middleware', async () => {
    const middleware = rateLimit({
      max: 10,
      window: '1m',
      blacklist: ['192.168.1.0/24'],
      blacklistMultiplier: 0.1,
    });

    const ctx = createMockContext({ ip: '192.168.1.50' });

    await times(middleware, ctx, 2);

    expect(ctx.status).toBe(429);

    await middleware.shutdown();
  });
});

describe('IP Validation', () => {
  describe('isValidIpv4', () => {
    it.each([
      ['192.168.1.1', true], ['0.0.0.0', true], ['255.255.255.255', true],
      ['256.1.1.1', false], ['1.1.1', false], ['1.1.1.1.1', false], ['not-an-ip', false], ['01.01.01.01', false],
    ] as const)('isValidIpv4(%s) is %s', (ip, want) => {
      expect(isValidIpv4(ip)).toBe(want);
    });
  });

  describe('isValidIpv6', () => {
    it.each([
      ['::1', true], ['::', true], ['2001:db8::1', true],
      ['192.168.1.1', false], ['not-ipv6', false],
    ] as const)('isValidIpv6(%s) is %s', (ip, want) => {
      expect(isValidIpv6(ip)).toBe(want);
    });
  });
});

describe('Validation', () => {
  describe('validateOptions', () => {
    it('should accept valid options', () => {
      expect(validateOptions({})).toBeUndefined();
      expect(validateOptions({ max: 100 })).toBeUndefined();
      expect(validateOptions({ max: 100, window: '1m' })).toBeUndefined();
    });

    it.each([
      { max: 0 }, { max: -1 }, { max: 1.5 }, { max: NaN },
      { burstLimit: 0 }, { burstLimit: -1 },
      { statusCode: 99 }, { statusCode: 600 },
      { blacklistMultiplier: -0.1 }, { blacklistMultiplier: 1.5 },
      { algorithm: 'invalid' as never },
      { keyGenerator: 'string' as never }, { skip: 'string' as never }, { handler: 'string' as never },
    ])('rejects invalid options %j', (opts) => {
      expect(() => validateOptions(opts as never)).toThrow(RateLimitValidationError);
    });
  });

  describe('validateTieredOptions', () => {
    it('should accept valid tiered options', () => {
      expect(
        validateTieredOptions({
          tiers: { free: { max: 10, window: '1m' } },
          tierResolver: () => 'free',
        })
      ).toBeUndefined();
    });

    it.each([
      { tiers: {}, tierResolver: (): string => 'any' },
      { tiers: { free: { max: 0, window: '1m' } }, tierResolver: (): string => 'free' },
      { tiers: { free: { max: 10, window: '1m' } }, tierResolver: 'string' as never },
      { tiers: { free: { max: 10, window: '1m' } }, tierResolver: () => 'free', defaultTier: 'nonexistent' },
    ])('rejects invalid tiered options %j', (opts) => {
      expect(() => validateTieredOptions(opts as never)).toThrow(RateLimitValidationError);
    });
  });

  it('should throw validation errors from rateLimit()', () => {
    expect(() => rateLimit({ max: -1 })).toThrow(RateLimitValidationError);
    expect(() => rateLimit({ statusCode: 99 })).toThrow(RateLimitValidationError);
  });

});

describe('MemoryStore Max Entries', () => {
  it('refuses a new key at the cap instead of evicting a live counter', async () => {
    const store = createMemoryStore({ maxEntries: 3, disableCleanup: true });

    await store.set('key1', { count: 1, windowStart: Date.now() }, 60000);
    await store.set('key2', { count: 1, windowStart: Date.now() }, 60000);
    await store.set('key3', { count: 1, windowStart: Date.now() }, 60000);

    expect(store.size).toBe(3);

    await store.set('key4', { count: 1, windowStart: Date.now() }, 60000);

    expect(store.size).toBe(3);
    expect(await store.get('key1')).not.toBeNull();
    expect(await store.get('key4')).toBeNull();

    await store.shutdown();
  });

  it('reclaims an expired entry to admit a new key at the cap', async () => {
    const store = createMemoryStore({ maxEntries: 2, disableCleanup: true });

    await store.set('expired', { count: 1, windowStart: Date.now() }, 1);
    await store.set('live', { count: 1, windowStart: Date.now() }, 60000);
    await new Promise((resolve) => setTimeout(resolve, 5));

    await store.set('newcomer', { count: 1, windowStart: Date.now() }, 60000);

    expect(store.size).toBe(2);
    expect(await store.get('expired')).toBeNull();
    expect(await store.get('live')).not.toBeNull();
    expect(await store.get('newcomer')).not.toBeNull();

    await store.shutdown();
  });

  it('should not evict when updating existing key', async () => {
    const store = createMemoryStore({ maxEntries: 2, disableCleanup: true });

    await store.set('key1', { count: 1, windowStart: Date.now() }, 60000);
    await store.set('key2', { count: 1, windowStart: Date.now() }, 60000);

    await store.set('key1', { count: 2, windowStart: Date.now() }, 60000);

    expect(store.size).toBe(2);
    const entry = await store.get('key1');
    expect(entry?.count).toBe(2);

    await store.shutdown();
  });
});

describe('RL-P1-02: Window validation', () => {
  it.each([0, -1000, '0s', NaN, Infinity] as const)('rejects window %s', (window) => {
    expect(() => rateLimit({ window })).toThrow(RateLimitValidationError);
  });

  it('should accept valid window values', async () => {
    expect(parseWindow('1s')).toBe(1000);
    expect(parseWindow('5m')).toBe(300000);
    expect(parseWindow(60000)).toBe(60000);
    for (const window of ['1s', '5m', 60000] as const) {
      const middleware = rateLimit({ window });
      expect(typeof middleware).toBe('function');
      expect(typeof middleware.shutdown).toBe('function');
      expect(typeof middleware.getInfo).toBe('function');
      expect(typeof middleware.reset).toBe('function');
      await middleware.shutdown();
    }
  });

  it('should reject invalid tier windows in tieredRateLimit', () => {
    expect(() =>
      tieredRateLimit({
        tiers: { free: { max: 10, window: '0s' } },
        tierResolver: () => 'free',
      })
    ).toThrow(RateLimitValidationError);

    expect(() =>
      tieredRateLimit({
        tiers: { free: { max: 10, window: '0m' } },
        tierResolver: () => 'free',
      })
    ).toThrow(RateLimitValidationError);
  });
});

describe('RL-P1-03: InfoCache bounded', () => {
  it('should export INFO_CACHE_MAX constant', () => {
    expect(INFO_CACHE_MAX).toBe(10_000);
  });

  it('should not grow unbounded (smoke test with small limit)', async () => {
    const middleware = rateLimit({ max: 1000, window: '1m' });

    const contexts = Array.from({ length: 20 }, (_, i) => createMockContext({ ip: `10.0.0.${i}` }));

    for (const ctx of contexts) {
      await middleware(ctx, ctx.next);
    }

    for (const ctx of contexts) {
      const helpers = getTestHelpers(ctx);
      expect(helpers.wasNextCalled()).toBe(true);
      expect(helpers.getResponseHeaders().get('X-RateLimit-Remaining')).toBe('999');
    }

    await middleware.shutdown();
  });
});

describe('RL-P1-04: Fixed-window reset', () => {
  it('should actually clear fixed-window entry when reset is called', async () => {
    const middleware = rateLimit({
      algorithm: 'fixed-window',
      max: 2,
      window: '1m',
    });

    const ctx = createMockContext();

    await middleware(ctx, ctx.next);
    await middleware(ctx, ctx.next);

    const ctx3 = createMockContext();
    await middleware(ctx3, ctx3.next);
    expect(ctx3.status).toBe(429);

    await middleware.reset('rl:192.168.1.1');

    const ctx4 = createMockContext();
    const helpers4 = getTestHelpers(ctx4);
    await middleware(ctx4, ctx4.next);

    expect(helpers4.wasNextCalled()).toBe(true);
    expect(ctx4.status).toBe(200);

    await middleware.shutdown();
  });
});

describe('RL-P1-05: Tiered shutdown with shared stores', () => {
  it('should only call shutdown once on shared store', async () => {
    let shutdownCount = 0;

    const sharedStore = createMemoryStore({ disableCleanup: true });
    const originalShutdown = sharedStore.shutdown.bind(sharedStore);
    sharedStore.shutdown = async () => {
      shutdownCount++;
      await originalShutdown();
    };

    const middleware = tieredRateLimit({
      tiers: {
        free: { max: 10, window: '1m' },
        premium: { max: 100, window: '1m' },
      },
      tierResolver: () => 'free',
      store: sharedStore,
    });

    await middleware.shutdown();

    expect(shutdownCount).toBe(1);
  });

  it('should only call reset once on shared store', async () => {
    let resetCount = 0;

    const sharedStore = createMemoryStore({ disableCleanup: true });
    const originalReset = sharedStore.reset.bind(sharedStore);
    sharedStore.reset = async (key: string) => {
      resetCount++;
      await originalReset(key);
    };

    const middleware = tieredRateLimit({
      tiers: {
        free: { max: 10, window: '1m' },
        premium: { max: 100, window: '1m' },
      },
      tierResolver: () => 'free',
      store: sharedStore,
    });

    await middleware.reset('test-key');

    expect(resetCount).toBe(1);
  });
});

describe('RL-P2-01: MemoryStore cleanup error handling', () => {
  it('should not crash when cleanup timer encounters an error', async () => {
    const consoleErrorSpy = vi.spyOn(globalThis.console, 'error').mockImplementation(() => {});

    const store = createMemoryStore({ cleanupInterval: 50 });

    store.cleanup = async () => {
      throw new Error('boom');
    };

    await new Promise((r) => setTimeout(r, 100));

    expect(consoleErrorSpy).toHaveBeenCalled();
    const firstCall = consoleErrorSpy.mock.calls[0];
    expect(firstCall?.[0]).toContain('[@nextrush/rate-limit]');

    consoleErrorSpy.mockRestore();
    await store.shutdown();
  });
});

describe('RL-P2-02: IPv6 CIDR matching', () => {
    it.each([
      ['::1', ['::1/128'], true],
      ['2001:db8::1', ['2001:db8::/32'], true],
      ['2001:db8:abcd::1', ['2001:db8::/32'], true],
      ['2001:db9::1', ['2001:db8::/32'], false],
      ['fe80::1', ['fe80::/64'], true],
      ['fe80::ffff:ffff', ['fe80::/64'], true],
      ['fe80:1::1', ['fe80::/16'], true],
      ['fe81::1', ['fe80::/16'], false],
      ['192.168.1.1', ['192.168.0.0/16', '2001:db8::/32', '10.0.0.1'], true],
      ['2001:db8::1', ['192.168.0.0/16', '2001:db8::/32', '10.0.0.1'], true],
      ['10.0.0.1', ['192.168.0.0/16', '2001:db8::/32', '10.0.0.1'], true],
      ['8.8.8.8', ['192.168.0.0/16', '2001:db8::/32', '10.0.0.1'], false],
      ['2001:db9::1', ['192.168.0.0/16', '2001:db8::/32', '10.0.0.1'], false],
    ] as const)('isIpInList(%s) is %s', (ip, list, want) => {
      expect(isIpInList(ip, [...list] as string[])).toBe(want);
    });

  it('should use IPv6 CIDR whitelist in middleware', async () => {
    const middleware = rateLimit({
      max: 1,
      window: '1m',
      whitelist: ['2001:db8::/32'],
    });

    const ctx = createMockContext({ ip: '2001:db8::1' });
    const helpers = getTestHelpers(ctx);

    await times(middleware, ctx, 3);

    expect(helpers.wasNextCalled()).toBe(true);
    expect(ctx.status).toBe(200);

    await middleware.shutdown();
  });
});

describe('RL-P2-05: MemoryStore TTL refresh on increment', () => {
  it('should refresh TTL when incrementing existing entry', async () => {
    const store = createMemoryStore({ disableCleanup: true });

    await store.increment('key1', 100);

    await new Promise((r) => setTimeout(r, 50));
    await store.increment('key1', 100);

    await new Promise((r) => setTimeout(r, 60));

    const entry = await store.get('key1');
    expect(entry).not.toBeNull();
    expect(entry?.count).toBe(2);

    await store.shutdown();
  });

  it('should expire after refreshed TTL', async () => {
    const store = createMemoryStore({ disableCleanup: true });

    await store.increment('key1', 50);
    await store.increment('key1', 50);

    await new Promise((r) => setTimeout(r, 70));

    const entry = await store.get('key1');
    expect(entry).toBeNull();

    await store.shutdown();
  });
});
