import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouteCaps, StageKind } from '@nextrush/stage-meta';
import type { CompiledRouteIR, Context, HttpMethod } from '@nextrush/types';
import { createNativeRouteHandler } from '../native-routes';
import { DeadlineScheduler } from '../deadline-scheduler';
import { UniversalWebContext } from '../universal-context';
import { WebContextBase } from '../web-context-base';

class KnownPathTestContext extends WebContextBase {
  constructor(request: Request, knownMethod?: HttpMethod, knownPath?: string) {
    super(
      request,
      '',
      'bun',
      undefined,
      undefined,
      knownMethod,
      knownPath
    );
  }
}

function makeParamRoute(
  pattern: string,
  handler: (ctx: Context) => unknown,
  method: HttpMethod = 'GET'
): CompiledRouteIR {
  const paramNames = pattern
    .split('/')
    .filter((s) => s.startsWith(':'))
    .map((s) => s.slice(1));
  return {
    id: 2,
    method,
    pattern,
    staticSegments: pattern
      .split('/')
      .filter(Boolean)
      .map((s) => (s.startsWith(':') ? null : s)),
    params: paramNames.map((name, index) => ({ name, segmentIndex: index })),
    isWildcard: false,
    allowHeader: method,
    caps: paramNames.length > 0 ? RouteCaps.NEEDS_PARAMS : RouteCaps.NONE,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
    handler,
  } as unknown as CompiledRouteIR;
}

function makeNativeReq(url: string, params?: Record<string, string | undefined>): Request {
  const req = new Request(url) as Request & { params?: Record<string, string | undefined> };
  if (params !== undefined) req.params = params;
  return req;
}

function makeRawUrlReq(url: string, params?: Record<string, string | undefined>): Request {
  return {
    url,
    method: 'GET',
    headers: new Headers(),
    params,
  } as unknown as Request;
}

describe('native-routes path safety, knownPath preservation, and hardened settlement', () => {
  it('keeps benign dotted params, dotted queries, and dotted hostnames on native route with exact ctx.path', async () => {
    const fallbackFetch = vi.fn(() => new Response('fallback', { status: 200 }));
    const seen: { method?: string; path?: string; version?: string; tag?: string } = {};
    const route = makeParamRoute('/pkgs/:version/:tag', (ctx) => {
      seen.method = ctx.method;
      seen.path = ctx.path;
      seen.version = ctx.params['version'];
      seen.tag = ctx.params['tag'];
      return ctx.json({ ok: true });
    });

    let seenKnownMethod: HttpMethod | undefined;
    let seenKnownPath: string | undefined;
    const handler = createNativeRouteHandler(route, {
      makeContext: (req, _server, knownMethod, knownPath) => {
        seenKnownMethod = knownMethod;
        seenKnownPath = knownPath;
        return new KnownPathTestContext(req, knownMethod, knownPath);
      },
      onError: async () => new Response('err', { status: 500 }),
      fallbackFetch,
      timeout: 0,
    });

    const cases = [
      {
        url: 'http://a..b.example.com/pkgs/v1.2/a..b?q=a..b&v=v1.2',
        expectedPath: '/pkgs/v1.2/a..b',
        params: { version: 'v1.2', tag: 'a..b' },
      },
      {
        url: 'http://localhost/pkgs/100%25/tag?q=1#frag',
        expectedPath: '/pkgs/100%25/tag',
        params: { version: '100%', tag: 'tag' },
        expectFallback: true,
      },
      {
        url: 'http://localhost/pkgs/a/b?q=1#frag',
        expectedPath: '/pkgs/a/b',
        params: { version: 'a', tag: 'b' },
      },
    ];

    for (const c of cases) {
      fallbackFetch.mockClear();
      seenKnownMethod = undefined;
      seenKnownPath = undefined;
      const res = await handler(makeNativeReq(c.url, c.params));
      expect(res.status).toBe(200);
      if (c.expectFallback) {
        expect(fallbackFetch).toHaveBeenCalledTimes(1);
      } else {
        expect(fallbackFetch).not.toHaveBeenCalled();
        expect(seenKnownMethod).toBe('GET');
        expect(seenKnownPath).toBe(c.expectedPath);
        expect(seen.path).toBe(c.expectedPath);
      }
    }
  });

  it('delegates dot segments, backslash, and NUL in params to fallbackFetch (and fails closed 400 without fallbackFetch) while accepting percent and hash characters', async () => {
    const fallbackFetch = vi.fn(() => new Response('fallback', { status: 200 }));
    const route = makeParamRoute('/items/:id', (ctx) => ctx.json({ id: ctx.params['id'] }));
    const handlerWithFallback = createNativeRouteHandler(route, {
      makeContext: (req, _s, knownMethod, knownPath) =>
        new KnownPathTestContext(req, knownMethod, knownPath),
      onError: async () => new Response('err', { status: 500 }),
      fallbackFetch,
      timeout: 0,
    });
    const handlerWithoutFallback = createNativeRouteHandler(route, {
      makeContext: (req, _s, knownMethod, knownPath) =>
        new KnownPathTestContext(req, knownMethod, knownPath),
      onError: async () => new Response('err', { status: 500 }),
      timeout: 0,
    });

    for (const valid of ['100%', 'é', 'a0%2fb', 'a0#b', 'a..b', 'v1.2']) {
      fallbackFetch.mockClear();
      const res = await handlerWithFallback(makeNativeReq('http://localhost/items/ok', { id: valid }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ id: valid });
      expect(fallbackFetch).not.toHaveBeenCalled();
    }

    for (const bad of ['.', '..', '.#x', '..#x', 'a\\b', 'a\u0000b']) {
      fallbackFetch.mockClear();
      const delegated = await handlerWithFallback(makeNativeReq('http://localhost/items/ok', { id: bad }));
      expect(delegated.status).toBe(200);
      expect(fallbackFetch).toHaveBeenCalledTimes(1);

      const failClosed = await handlerWithoutFallback(makeNativeReq('http://localhost/items/ok', { id: bad }));
      expect(failClosed.status).toBe(400);
    }
  });

  it('falls back when pathname contains dot segments, encoded bytes, or hash before query', async () => {
    const fallbackFetch = vi.fn(() => new Response('fallback', { status: 200 }));
    const route = makeParamRoute('/items/:id', (ctx) => ctx.json({ id: ctx.params['id'] }));
    const handler = createNativeRouteHandler(route, {
      makeContext: (req, _s, knownMethod, knownPath) =>
        new KnownPathTestContext(req, knownMethod, knownPath),
      onError: async () => new Response('err', { status: 500 }),
      fallbackFetch,
      timeout: 0,
    });

    const unsafeUrls = [
      'http://localhost/items/./x',
      'http://localhost/items/../x',
      'http://localhost/items/.',
      'http://localhost/items/..',
      'http://localhost/items/.?q=1',
      'http://localhost/items/..?q=1',
      'http://localhost/items/a#b',
      'http://localhost/items/a%2fb',
      'http://user:pass@localhost/items/ok',
    ];
    for (const url of unsafeUrls) {
      fallbackFetch.mockClear();
      const res = await handler(makeRawUrlReq(url, { id: 'ok' }));
      expect(res.status).toBe(200);
      expect(fallbackFetch).toHaveBeenCalledTimes(1);
    }
  });

  it('skips allocating a default DeadlineScheduler when timeout is disabled', async () => {
    const spy = vi.spyOn(DeadlineScheduler.prototype, 'tryRegisterArg');
    try {
      const route = makeParamRoute('/fast', (ctx) => ctx.json({ ok: true }));
      const handler = createNativeRouteHandler(route, {
        makeContext: (req) => new UniversalWebContext(req),
        onError: async () => new Response('err', { status: 500 }),
        timeout: 0,
      });
      const res = await handler(new Request('http://localhost/fast'));
      expect(res.status).toBe(200);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('defers DeadlineScheduler registration for microtask-fast bodyless GET routes while still timing out hung GET handlers', async () => {
    vi.useFakeTimers();
    const spy = vi.spyOn(DeadlineScheduler.prototype, 'tryRegisterArg');
    try {
      const fastRoute = makeParamRoute('/fast-async', async (ctx) => {
        await Promise.resolve();
        ctx.json({ ok: true });
      });
      const fastHandler = createNativeRouteHandler(fastRoute, {
        makeContext: (req) => new UniversalWebContext(req),
        onError: async () => new Response('err', { status: 500 }),
        timeout: 50,
      });
      const fastRes = await fastHandler(new Request('http://localhost/fast-async'));
      expect(fastRes.status).toBe(200);
      expect(spy).not.toHaveBeenCalled();

      const hangRoute = makeParamRoute('/hang-async', () => new Promise<void>(() => undefined));
      const hangHandler = createNativeRouteHandler(hangRoute, {
        makeContext: (req) => new UniversalWebContext(req),
        onError: async () => new Response('err', { status: 500 }),
        timeout: 20,
      });
      const pending = hangHandler(new Request('http://localhost/hang-async'));
      await vi.advanceTimersByTimeAsync(30);
      const timedOut = await pending;
      expect(timedOut.status).toBe(504);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('resolves cleanly when triggerTimeout throws during deadline expiration', async () => {
    vi.useFakeTimers();
    try {
      const route = makeParamRoute('/hang', () => new Promise<void>(() => undefined));
      const handler = createNativeRouteHandler(route, {
        makeContext: (req) => {
          const ctx = new UniversalWebContext(req) as UniversalWebContext & {
            triggerTimeout?: () => void;
          };
          ctx.triggerTimeout = () => {
            throw new Error('timeout-hook-boom');
          };
          return ctx;
        },
        onError: async () => new Response('err', { status: 500 }),
        timeout: 20,
      });

      const pending = handler(new Request('http://localhost/hang'));
      const assertion = expect(pending).rejects.toThrow('timeout-hook-boom');
      await vi.advanceTimersByTimeAsync(30);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });

  it('resolves 500 cleanly when onFormatterError throws after onError fails', async () => {
    const route = makeParamRoute('/boom', () => {
      throw new Error('route-boom');
    });
    const handler = createNativeRouteHandler(route, {
      makeContext: (req) => new UniversalWebContext(req),
      onError: async () => {
        throw new Error('formatter-boom');
      },
      onFormatterError: () => {
        throw new Error('logger-boom');
      },
      timeout: 50,
    });

    const res = await handler(new Request('http://localhost/boom'));
    expect(res.status).toBe(500);
  });
});

describe('DeadlineScheduler hybrid equal-delay FIFO queue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps _minDueMs finite in O(1) when cancelling oldest equal-delay entry', () => {
    const scheduler = new DeadlineScheduler({ now: () => Date.now() });
    const first = scheduler.registerArg(10_000, vi.fn(), 'a');
    vi.advanceTimersByTime(5);
    const second = scheduler.registerArg(10_000, vi.fn(), 'b');
    vi.advanceTimersByTime(5);
    const third = scheduler.registerArg(10_000, vi.fn(), 'c');

    scheduler.cancelId(first);
    const internal = scheduler as unknown as { _minDueMs: number };
    expect(Number.isFinite(internal._minDueMs)).toBe(true);
    expect(internal._minDueMs).toBe(1_000_005 + 10_000);

    scheduler.cancelId(second);
    expect(internal._minDueMs).toBe(1_000_010 + 10_000);

    scheduler.cancelId(third);
    expect(internal._minDueMs).toBe(Infinity);
  });

  it('never head-of-line blocks shorter custom delays behind longer default delays', () => {
    const scheduler = new DeadlineScheduler();
    const fired: string[] = [];
    scheduler.registerArg(30_000, (v) => fired.push(v), 'long');
    scheduler.registerArg(50, (v) => fired.push(v), 'short');

    vi.advanceTimersByTime(49);
    expect(fired).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(fired).toEqual(['short']);
    vi.advanceTimersByTime(29_950);
    expect(fired).toEqual(['short', 'long']);
  });

  it('never fires early under randomized mixed delays, cancels, and clock gaps', async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 10, max: 500 }),
        fc.array(
          fc.oneof(
            fc.record({ op: fc.constant('default' as const) }),
            fc.record({ op: fc.constant('custom' as const), delay: fc.integer({ min: 1, max: 1200 }) }),
            fc.record({ op: fc.constant('cancel' as const), idx: fc.integer({ min: 0, max: 30 }) }),
            fc.record({ op: fc.constant('advance' as const), dt: fc.integer({ min: 1, max: 200 }) })
          ),
          { minLength: 10, maxLength: 60 }
        ),
        (defaultDelay, ops) => {
          vi.setSystemTime(100_000);
          const scheduler = new DeadlineScheduler();
          const records: { id: number; cancelled: boolean; regAt: number; delay: number; firedAt?: number }[] = [];

          for (const op of ops) {
            if (op.op === 'default' || op.op === 'custom') {
              const delay = op.op === 'default' ? defaultDelay : op.delay;
              const rec: { id: number; cancelled: boolean; regAt: number; delay: number; firedAt?: number } = {
                id: 0,
                cancelled: false,
                regAt: Date.now(),
                delay,
              };
              rec.id = scheduler.registerArg(delay, () => {
                rec.firedAt = Date.now();
              }, rec);
              records.push(rec);
            } else if (op.op === 'cancel' && records.length > 0) {
              const target = records[op.idx % records.length]!;
              if (target.firedAt === undefined) target.cancelled = true;
              scheduler.cancelId(target.id);
            } else if (op.op === 'advance') {
              vi.advanceTimersByTime(op.dt);
            }
          }
          vi.advanceTimersByTime(2_000);
          for (const rec of records) {
            if (rec.cancelled) {
              expect(rec.firedAt).toBeUndefined();
            } else {
              expect(rec.firedAt).toBeDefined();
              expect(rec.firedAt!).toBeGreaterThanOrEqual(rec.regAt + rec.delay);
            }
          }
          scheduler.dispose();
        }
      ),
      { numRuns: 200, seed: 20261228 }
    );
  });
});
