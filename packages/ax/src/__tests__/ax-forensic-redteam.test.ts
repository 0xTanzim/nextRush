import { appRequest } from './_test-fetch';
import { describe, expect, it } from 'vitest';
import { errorHandler, ForbiddenError, UnauthorizedError } from '@nextrush/errors';
import {
  DOCTOR_PROVIDER,
  INSPECT_PROVIDER,
  MIDDLEWARE_META,
} from '@nextrush/stage-meta';
import type { Context, Middleware, Router } from '@nextrush/types';
import { createApp } from '@nextrush/core';
import { createCompilableTestRouter, withCompileContract } from './_shared/compilable-test-router';
import {
  batch,
  buildApplicationModel,
  context,
  doctor,
  explain,
  snapshot,
  trace,
  validateBenchmarkReport,
} from '../index';

function createCustomRoutable(
  routes: readonly {
    method: string;
    path: string;
    origin?: { file: string; line: number };
    middleware?: readonly unknown[];
    metadata?: Record<string, unknown>;
  }[],
): Router {
  return withCompileContract({
    routes: (): Middleware => async (_ctx, next) => {
      await next();
    },
    [INSPECT_PROVIDER]: () => ({
      routes: routes.map((r) => ({ ...r, state: 'declared' as const })),
    }),
  }) as unknown as Router;
}

describe('AX Forensic Red Team — @nextrush/core (AX-01..AX-11)', () => {
  it('AX-01a: explain() finds routes on non-matchable mounted routers even when root router implements match()', () => {
    const liveRoot = withCompileContract({
      routes: (): Middleware => async (_ctx, next) => {
        await next();
      },
      match: (method: string, path: string) =>
        method === 'GET' && path === '/root' ? { routePattern: '/root', params: {} } : null,
      [INSPECT_PROVIDER]: () => ({
        routes: [{ method: 'GET', path: '/root', state: 'declared' as const }],
      }),
    }) as unknown as Router;

    const customMount = createCustomRoutable([{ method: 'GET', path: '/items/:id' }]);
    const app = createApp({ router: liveRoot });
    app.route('/custom', customMount);

    const report = explain(app, 'GET', '/custom/items/42');
    expect(report.matched).toBe(true);
    expect(report.matchedRoute?.pattern).toBe('/custom/items/:id');
    expect(report.matchedRoute?.mountPrefix).toBe('/custom');
    expect(report.matchedRoute?.params).toEqual({ id: '42' });
  });

  it('AX-01b: explain() resolves matchedRoute metadata from the winning mounted router instead of a shadowed root route', () => {
    const liveRoot = withCompileContract({
      routes: (): Middleware => async (_ctx, next) => {
        await next();
      },
      match: (method: string, path: string) =>
        method === 'GET' && path === '/ping' ? { routePattern: '/ping', params: {} } : null,
      [INSPECT_PROVIDER]: () => ({
        routes: [
          {
            method: 'GET',
            path: '/ping',
            state: 'declared' as const,
            origin: { file: 'src/root.ts', line: 10 },
          },
        ],
      }),
    }) as unknown as Router;

    const mountedRoot = withCompileContract({
      routes: (): Middleware => async (_ctx, next) => {
        await next();
      },
      match: (method: string, path: string) =>
        method === 'GET' && path === '/ping' ? { routePattern: '/ping', params: {} } : null,
      [INSPECT_PROVIDER]: () => ({
        routes: [
          {
            method: 'GET',
            path: '/ping',
            state: 'declared' as const,
            origin: { file: 'src/mounted.ts', line: 22 },
          },
        ],
      }),
    }) as unknown as Router;

    const app = createApp({ router: liveRoot });
    app.route('/', mountedRoot);

    const report = explain(app, 'GET', '/ping');
    expect(report.matched).toBe(true);
    expect(report.matchedRoute?.origin).toEqual({ file: 'src/mounted.ts', line: 22 });
  });

  it('AX-02: surfaces real @nextrush/validation metadata.request schemas in buildApplicationModel() and 400 trace attribution', async () => {
    const bodySchema = {
      '~standard': {
        version: 1 as const,
        vendor: 'zod',
        validate: (v: unknown) => ({ value: v }),
      },
    };
    const router = withCompileContract(
      {
        routes: (): Middleware => async (ctx) => {
          if (ctx.method === 'POST' && ctx.path === '/tasks') {
            ctx.status = 400;
            ctx.json({ code: 'VALIDATION_ERROR', message: 'Invalid body' });
          }
        },
        match: (method: string, path: string) =>
          method === 'POST' && path === '/tasks' ? { routePattern: '/tasks', params: {} } : null,
        [INSPECT_PROVIDER]: () => ({
          routes: [
            {
              method: 'POST',
              path: '/tasks',
              state: 'declared' as const,
              metadata: { request: { body: bodySchema } },
            },
          ],
        }),
      },
      () => {
        const tasksHandler = async (ctx: Context) => {
          ctx.status = 400;
          ctx.json({ code: 'VALIDATION_ERROR', message: 'Invalid body' });
        };
        return [
          {
            id: 2,
            method: 'POST',
            pattern: '/tasks',
            staticSegments: ['tasks'],
            params: [],
            isWildcard: false,
            allowHeader: 'POST',
            caps: 0,
            executionTier: 'route-first-lean',
            stages: [
              {
                kind: 5,
                name: 'tasks',
                fn: tasksHandler,
              },
            ],
            handler: tasksHandler,
            autoHead: false,
            metadata: { request: { body: bodySchema } },
          },
        ];
      }
    ) as unknown as Router;

    const app = createApp({ router });
    const model = buildApplicationModel(app);
    expect(model.routes[0]?.schemas).toEqual({ body: bodySchema });

    const rep = await trace(app, '/tasks', { method: 'POST', body: {} });
    expect(rep.status).toBe(400);
    expect(rep.attribution?.category).toBe('VALIDATION_400');
    expect(rep.attribution?.expectedSchema).toEqual({ body: bodySchema });
  });

  it('AX-03: trace() attributes 401/403 culprit when middleware throws UnauthorizedError or ForbiddenError', async () => {
    const app = createApp();
    app.use(errorHandler({ logger: () => undefined }));

    const requireAuth: Middleware = async (ctx, next) => {
      if (ctx.path === '/secret') {
        throw new UnauthorizedError('Missing Bearer token');
      }
      if (ctx.path === '/admin') {
        throw new ForbiddenError('Admin required');
      }
      await next();
    };
    Object.defineProperty(requireAuth, MIDDLEWARE_META, {
      value: { name: 'requireAuth', category: 'security', origin: { file: 'src/auth.ts', line: 7 } },
    });
    app.use(requireAuth);
    app.use(async (ctx) => {
      ctx.json({ ok: true });
    });

    const t401 = await trace(app, '/secret');
    expect(t401.status).toBe(401);
    expect(t401.attribution?.category).toBe('AUTH_401_403');
    expect(t401.attribution?.culprit).toBe('requireAuth');
    expect(t401.attribution?.origin).toEqual({ file: 'src/auth.ts', line: 7 });

    const t403 = await trace(app, '/admin');
    expect(t403.status).toBe(403);
    expect(t403.attribution?.category).toBe('AUTH_401_403');
    expect(t403.attribution?.culprit).toBe('requireAuth');
  });

  it('AX-04: mounted router and root router hops carry MIDDLEWARE_META instead of custom/unknown', async () => {
    const api = withCompileContract({
      routes: (): Middleware => async (ctx, next) => {
        if (ctx.path === '/ping') {
          ctx.json({ pong: true });
          return;
        }
        await next();
      },
      [INSPECT_PROVIDER]: () => ({
        routes: [{ method: 'GET', path: '/ping', state: 'declared' as const }],
      }),
    }) as unknown as Router;

    const app = createApp();
    app.route('/api', api);

    const rep = await trace(app, '/api/ping');
    expect(rep.status).toBe(200);
    expect(rep.hops[0]?.name).toBe('router:/api');
    expect(rep.hops[0]?.stage).toBe('routing');
    expect(rep.hops[0]?.state).toBe('declared');
  });

  it('AX-05: buildApplicationModel() invokes DOCTOR_PROVIDER and forwards non-duplicate di.checks without crashing on bad providers', () => {
    const containerMock = {
      inspect: () => ({
        requestSlotCount: 1,
        hasLifecycleHooks: false,
        hasRequestDisposers: false,
        providers: [
          {
            token: 'OrdersController',
            declaredScope: 'singleton',
            effectiveScope: 'request',
            bubbled: true,
            bubbledFrom: 'OrdersService',
          },
        ],
        checks: [
          {
            id: 'NR_CHECK_SCOPE_BUBBLED',
            code: 'NR_CHECK_SCOPE_BUBBLED',
            severity: 'warning',
            target: 'OrdersController',
            message: 'bubbled',
            fix: 'use cls',
            retryable: false,
          },
          {
            id: 'NR_CHECK_UNUSED_PROVIDER',
            code: 'NR_CHECK_UNUSED_PROVIDER',
            severity: 'info',
            target: 'InternalSecret',
            message: 'Unused provider InternalSecret',
            fix: 'Remove InternalSecret',
            retryable: false,
          },
        ],
      }),
      [DOCTOR_PROVIDER]: () => [
        {
          id: 'custom-di-check',
          code: 'NR_CUSTOM_DI_CHECK',
          severity: 'warning',
          target: 'Container',
          message: 'Custom provider diagnostic',
          fix: 'Fix custom check',
          retryable: false,
        },
      ],
    };

    const throwingRouter = withCompileContract({
      routes: (): Middleware => async (_ctx, next) => {
        await next();
      },
      [INSPECT_PROVIDER]: () => ({ routes: [] }),
      [DOCTOR_PROVIDER]: () => {
        throw new Error('broken doctor hook');
      },
    }) as unknown as Router;

    const app = createApp({ router: throwingRouter, container: containerMock as never });
    const doc = doctor(app);

    expect(doc.checks.some((c) => c.code === 'NR_CHECK_UNUSED_PROVIDER' && c.target === 'InternalSecret')).toBe(true);
    expect(doc.checks.some((c) => c.code === 'NR_CUSTOM_DI_CHECK')).toBe(true);
    const bubbledForOrders = doc.checks.filter(
      (c) => c.target === 'OrdersController' && (c.code === 'NR_DI_SCOPE_BUBBLED' || c.code === 'NR_CHECK_SCOPE_BUBBLED'),
    );
    expect(bubbledForOrders).toHaveLength(1);
    expect(doc.checks.some((c) => c.code === 'NR_AX_PROVIDER_ERROR')).toBe(true);
  });

  it('AX-06: computeHashes reflects route-level security middleware and survives circular or BigInt metadata', () => {
    const makeApp = (withAuth: boolean) => {
      const circular: Record<string, unknown> = { count: 42n };
      circular.self = circular;
      const requireAuth: Middleware = async (_ctx, next) => next();
      Object.defineProperty(requireAuth, MIDDLEWARE_META, { value: { name: 'requireAuth', category: 'security' } });
      const router = withCompileContract({
        routes: (): Middleware => async (_ctx, next) => next(),
        [INSPECT_PROVIDER]: () => ({
          routes: [
            {
              method: 'POST',
              path: '/admin/purge',
              state: 'declared' as const,
              middleware: withAuth ? [requireAuth] : [],
              metadata: circular,
            },
          ],
        }),
      }) as unknown as Router;
      return createApp({ router });
    };

    const mWith = buildApplicationModel(makeApp(true));
    const mWithout = buildApplicationModel(makeApp(false));

    expect(mWith.hashes.apiHash).not.toBe(mWithout.hashes.apiHash);
    expect(mWith.hashes.securityHash).not.toBe(mWithout.hashes.securityHash);
    expect(mWith.hashes.modelHash).not.toBe(mWithout.hashes.modelHash);
  });

  it('AX-07: trace() with maxBytes: NaN falls back to bounded 16 KiB cap instead of disabling truncation', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      ctx.send('A'.repeat(40_000));
    });

    const rep = await trace(app, '/big', { maxBytes: Number.NaN });
    expect(rep.truncated).toBe(true);
    expect(String(rep.body).length).toBeLessThanOrEqual(16_384);
  });

  it('AX-08: batch() isolates malformed steps/URLs, blocks prototype pollution, guards cycles, and checks real headers safely', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      if (ctx.path === '/ok') {
        ctx.set('x-author', 'alice');
        ctx.set('x-secret-key', 'topsecret');
        ctx.json({ ok: true, nested: { v: 1 } });
        return;
      }
      ctx.status = 404;
      ctx.send('not found');
    });

    const circularBody: Record<string, unknown> = { a: 1 };
    circularBody.self = circularBody;

    const pollutedBody = JSON.parse('{"__proto__":{"polluted":"yes"},"ok":true}') as Record<string, unknown>;

    const report = await batch(app, [
      { path: '' },
      { path: 'http://[::1' },
      { method: 'POST', path: '/ok', body: circularBody, expect: { status: 200 } },
      {
        method: 'POST',
        path: '/ok',
        body: pollutedBody,
        save: { __proto__: 'nested', safe: 'nested.v' },
        expect: {
          status: 200,
          headers: { 'x-author': 'alice', 'x-secret-key': 'wrong' },
        },
      },
      { method: 'GET', path: '/ok', expect: { status: 200, headers: { 'x-author': 'alice' } } },
    ]);

    expect(report.ok).toBe(false);
    expect(report.steps).toHaveLength(5);
    expect(report.steps[0]?.pass).toBe(false);
    expect(report.steps[1]?.pass).toBe(false);
    expect(report.steps[2]?.pass).toBe(false);
    expect(report.steps[3]?.pass).toBe(false);
    expect(report.steps[3]?.diffs.join(' ')).not.toContain('topsecret');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(report.steps[3]?.saved)).toBeNull();
    expect(report.steps[4]?.pass).toBe(true);
  });

  it('AX-09: trace() strips #fragment for 404 attribution and snapshot() isolates crashing probe routes', async () => {
    const router = createCompilableTestRouter();
    router.get('/boom', () => {
      throw new Error('kaboom');
    });
    router.get('/ok', (ctx) => {
      ctx.json({ ok: true });
    });
    const baseRoutes = router.routes.bind(router);
    router.routes = () => async (ctx, next) => {
      await baseRoutes()(ctx, async () => {
        ctx.status = 404;
        ctx.send('not found');
        await next();
      });
    };

    const app = createApp({ router });

    const tr = await trace(app, '/ok/extra#section');
    expect(tr.path).toBe('/ok/extra');
    expect(tr.attribution?.explain?.path).toBe('/ok/extra');

    const snap = await snapshot(app, { probeGet: true });
    expect(snap.probes).toEqual([
      { path: '/boom', status: 500 },
      { path: '/ok', status: 200 },
    ]);

    const rejectingApp = Object.create(app, {
      request: {
        value: async (p: string) => {
          if (p === '/boom') throw new Error('transport-level crash');
          return appRequest(app, p, { method: 'GET' });
        },
      },
    }) as typeof app;
    const rejectingSnap = await snapshot(rejectingApp, { probeGet: true });
    expect(rejectingSnap.probes).toEqual([
      { path: '/boom', status: 500 },
      { path: '/ok', status: 200 },
    ]);
  });

  it('VF-01..VF-09: independent-verifier bypass hardening (batch expect/headers/proto, safeStableJson getters/RegExp/security category, metadata:null, double-mount same-prefix)', async () => {
    const throwingMeta: Record<string, unknown> = {};
    Object.defineProperty(throwingMeta, 'boom', {
      enumerable: true,
      get() {
        throw new Error('hostile getter');
      },
    });
    const secMw: Middleware = async (_ctx, next) => next();
    Object.defineProperty(secMw, MIDDLEWARE_META, {
      value: { name: 'verifySignature', category: 'security' },
    });

    const mkApp = (pattern: RegExp, withSec: boolean) => {
      const deep: Record<string, unknown> = {};
      let cur = deep;
      for (let d = 0; d < 20; d++) {
        const next: Record<string, unknown> = {};
        cur.next = next;
        cur = next;
      }
      const r = createCustomRoutable([
        { method: 'GET', path: '/null-meta', metadata: null as unknown as Record<string, unknown> },
        {
          method: 'GET',
          path: '/rx',
          middleware: withSec ? [secMw] : [],
          metadata: {
            pattern,
            hostile: throwingMeta,
            when: new Date('2026-01-01T00:00:00.000Z'),
            badDate: new Date(Number.NaN),
            tags: new Set(['b', 'a']),
            pairs: new Map([['k1', 1], ['k2', 2]]),
            customJson: { toJSON: () => ({ serialized: true }) },
            badJson: { toJSON: () => { throw new Error('bad toJSON'); } },
            hostileKeys: new Proxy({}, { ownKeys() { throw new Error('no keys'); } }),
            deep,
          },
        },
      ]);
      return createApp({ router: r });
    };

    const m1 = buildApplicationModel(mkApp(/^admin$/, true));
    const m2 = buildApplicationModel(mkApp(/^guest$/, true));
    const m3 = buildApplicationModel(mkApp(/^admin$/, false));
    expect(m1.hashes.apiHash).not.toBe(m2.hashes.apiHash);
    expect(m1.hashes.securityHash).not.toBe(m3.hashes.securityHash);

    const hostileDiApp = createApp();
    Object.defineProperty(hostileDiApp, Symbol.for('nextrush.class.inspection'), {
      value: () => ({
        get checks() {
          throw new Error('di checks boom');
        },
      }),
    });
    Object.defineProperty(hostileDiApp, DOCTOR_PROVIDER, {
      value: () => ({
        checks: [
          null,
          { id: 'dup', code: 'NR_CUSTOM_DUP', severity: 'info', target: 't', message: 'm', fix: 'f', retryable: true, state: 'declared' },
          { id: 'dup2', code: 'NR_CUSTOM_DUP', severity: 'info', target: 't', message: 'm', fix: 'f', retryable: false },
        ],
      }),
    });
    const hostileDiModel = buildApplicationModel(hostileDiApp);
    expect(hostileDiModel.checks.some((c) => c.code === 'NR_AX_PROVIDER_ERROR' && c.target === 'DI.checks')).toBe(true);
    expect(hostileDiModel.checks.filter((c) => c.code === 'NR_CUSTOM_DUP')).toHaveLength(1);

    const deepBody: Record<string, unknown> = {};
    let curBody = deepBody;
    for (let d = 0; d < 40; d++) {
      const next: Record<string, unknown> = {};
      curBody.n = next;
      curBody = next;
    }
    await expect(batch(hostileDiApp, 'not-an-array' as unknown as readonly { path: string }[])).rejects.toThrow(/requires an array/);
    await expect(
      batch(hostileDiApp, Array.from({ length: 501 }, () => ({ path: '/ok' }))),
    ).rejects.toThrow(/at most 500/);
    const deepBatchRes = await batch(hostileDiApp, [
      null as unknown as { path: string },
      { path: '/ok', method: 'POST', body: deepBody },
    ]);
    expect(deepBatchRes.steps[0]?.diffs[0]).toContain('invalid step object');
    expect(deepBatchRes.steps[1]?.diffs[0]).toContain('maximum nesting depth');

    const nonMatchableA = createCustomRoutable([{ method: 'GET', path: '/a', origin: { file: 'a.ts', line: 1 } }]);
    const matchableB = withCompileContract({
      routes: (): Middleware => async (_ctx, next) => next(),
      match: (method: string, path: string) =>
        method === 'GET' && path === '/b' ? { routePattern: '/b', params: {} } : null,
      [INSPECT_PROVIDER]: () => ({
        routes: [{ method: 'GET', path: '/b', state: 'declared' as const, origin: { file: 'b.ts', line: 2 } }],
      }),
    }) as unknown as Router;
    const doubleMountApp = createApp();
    doubleMountApp.route('/api', nonMatchableA);
    doubleMountApp.route('/api', matchableB);
    const expB = explain(doubleMountApp, 'GET', '/api/b');
    expect(expB.matched).toBe(true);
    expect(expB.state).toBe('observed');
    expect(expB.matchedRoute?.origin).toEqual({ file: 'b.ts', line: 2 });

    const batchApp = createApp({
      router: withCompileContract(
        {
          routes: (): Middleware => async (ctx) => {
            ctx.json({ ok: true });
          },
          [INSPECT_PROVIDER]: () => ({ routes: [{ method: 'GET', path: '/ok', state: 'declared' as const }] }),
        },
        () => {
          const okHandler = async (ctx: Context) => {
            ctx.json({ ok: true });
          };
          return [
            {
              id: 2,
              method: 'GET',
              pattern: '/ok',
              staticSegments: ['ok'],
              params: [],
              isWildcard: false,
              allowHeader: 'GET',
              caps: 0,
              executionTier: 'route-first-lean',
              stages: [
                {
                  kind: 5,
                  name: 'ok',
                  fn: okHandler,
                },
              ],
              handler: okHandler,
              autoHead: false,
            },
          ];
        }
      ) as unknown as Router,
    });
    const batchRes = await batch(batchApp, [
      { path: '/ok', expect: null as unknown as { status?: number } },
      { path: '/ok', expect: { headers: { 'bad header': '1', toString: 'nope' } } },
      { path: '/ok', expect: { body: throwingMeta } },
    ]);
    expect(batchRes.steps).toHaveLength(3);
    expect(batchRes.steps[0]?.pass).toBe(true);
    expect(batchRes.steps[1]?.pass).toBe(false);
    expect(batchRes.steps[1]?.diffs.some((d) => d.includes('invalid header name'))).toBe(true);
    expect(batchRes.steps[1]?.diffs.some((d) => d.includes('got "undefined"'))).toBe(true);
    expect(batchRes.steps[2]?.pass).toBe(false);
  });

  it('AX-10: context({ maxTokens }) preserves routes when middleware+checks alone exceed budget', () => {
    const router = createCustomRoutable([
      { method: 'GET', path: '/health' },
      { method: 'GET', path: '/users' },
    ]);
    const app = createApp({ router });
    for (let i = 0; i < 20; i++) {
      const mw: Middleware = async (_ctx, next) => next();
      Object.defineProperty(mw, MIDDLEWARE_META, {
        value: { name: `verboseMiddlewareNumber${String(i)}`, category: 'custom' },
      });
      app.use(mw);
    }

    const res = context(app, { maxTokens: 200 });
    expect(res.routes.length).toBeGreaterThan(0);
    expect(JSON.stringify(res).length).toBeLessThanOrEqual(200 * 4 + 128);
  });

  it('AX-11: validateBenchmarkReport() rejects arrays passed where objects are required', () => {
    expect(() => validateBenchmarkReport([])).toThrow();
    expect(() =>
      validateBenchmarkReport({
        schema: 'nextrush.benchmark.v1',
        executionMode: 'inproc-loaded',
        quickMode: false,
        releaseGateEligible: false,
        environment: [],
        config: [],
        routes: [],
      }),
    ).toThrow();
  });
});
