import { describe, expect, it } from 'vitest';
import { INSPECT_PROVIDER, StageKind } from '@nextrush/stage-meta';
import type { CompiledRouteIR, Context, HttpMethod, Middleware } from '@nextrush/types';
import { createApp } from '@nextrush/core';
import { withCompileContract } from './_shared/compilable-test-router';
import {
  batch,
  context,
  createReceipt,
  doctor,
  explain,
  inspect,
  middleware,
  snapshot,
  trace,
  tree,
  withOverrides,
} from '../index';

function matchSimple(pattern: string, path: string): Record<string, string> | null {
  const p = pattern.split('/').filter(Boolean);
  const u = path.split('/').filter(Boolean);
  if (p.length !== u.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i]!.startsWith(':')) params[p[i]!.slice(1)] = u[i]!;
    else if (p[i] !== u[i]) return null;
  }
  return params;
}

function buildFixtureApp() {
  const routes: { method: string; path: string; handler: (ctx: Context) => unknown }[] = [
    { method: 'GET', path: '/health', handler: (ctx) => ctx.json({ ok: true }) },
    { method: 'GET', path: '/users/:id', handler: (ctx) => ctx.json({ id: ctx.params.id, role: 'member' }) },
    { method: 'POST', path: '/users', handler: (ctx) => ctx.json({ id: 'u-42', created: true }, 201) },
    { method: 'GET', path: '/bad', handler: (ctx) => ctx.json({ error: 'bad' }, 400) },
    {
      method: 'GET',
      path: '/secret',
      handler: (ctx) => {
        ctx.set('set-cookie', 'session=topsecret');
        ctx.json({ error: 'nope' }, 401);
      },
    },
    {
      method: 'GET',
      path: '/boom',
      handler: () => {
        throw new Error('internal failure');
      },
    },
    {
      method: 'GET',
      path: '/events',
      handler: (ctx) => {
        ctx.set('content-type', 'text/event-stream');
        ctx.send('data: one\n\ndata: two\n\n');
      },
    },
  ];

  const mw: Middleware = async (ctx, next) => {
    for (const r of routes) {
      if (r.method === ctx.method) {
        const params = matchSimple(r.path, ctx.path);
        if (params !== null) {
          (ctx as { params: Record<string, string> }).params = params;
          await r.handler(ctx);
          return;
        }
      }
    }
    ctx.status = 404;
    await next();
  };

  const compiledRoutes: CompiledRouteIR[] = routes.map((r, idx) => ({
    id: idx + 2,
    method: r.method as HttpMethod,
    pattern: r.path,
    handler: r.handler as Middleware,
    autoHead: false,
    staticSegments: r.path.split('/').filter(Boolean),
    params: [],
    isWildcard: false,
    allowHeader: r.method,
    caps: 0 as CompiledRouteIR['caps'],
    executionTier: 'tier1-direct',
    stages: [
      {
        kind: StageKind.HANDLER,
        name: 'handler',
        fn: r.handler as Middleware,
      },
    ],
  }));

  const router = withCompileContract(
    {
      routes: () => mw,
      [INSPECT_PROVIDER]: () => ({
        routes: routes.map((r) => ({ method: r.method, path: r.path, state: 'declared' as const, middleware: [] })),
      }),
    },
    () => compiledRoutes,
  );

  const app = createApp({ router: router as never });
  app.use((_ctx, next) => next());
  return app;
}

describe('Wave 4 Task 5.2: Zero-CLI @nextrush/ax engine', () => {
  it('tree, inspect, middleware, doctor, and context support selectors and track omitted[]', () => {
    const app = buildFixtureApp();

    const t = tree(app, { method: 'POST' });
    expect(t.routes).toEqual([{ method: 'POST', path: '/users' }]);
    expect(t.omitted).toContain('routes:method!=POST');

    const insp = inspect(app, { include: ['routes', 'checks'], prefix: '/users' });
    expect(insp.routes?.length).toBe(2);
    expect(insp.mounts).toBeUndefined();
    expect(insp.omitted).toEqual(expect.arrayContaining(['mounts', 'middleware', 'extensions', 'di']));

    const mw = middleware(app, { state: 'unknown' });
    expect(mw.middleware.length).toBe(1);

    const doc = doctor(app);
    expect(doc.schema).toBe('nextrush.doctor.v1');
    expect(doc.status).toBe('degraded');
    expect(doc.checks.some((c) => c.code === 'NR_AX_OPAQUE_MIDDLEWARE')).toBe(true);
    expect(doc.checks.some((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION')).toBe(true);

    const ctxRep = context(app, { maxRoutes: 2 });
    expect(ctxRep.routes.length).toBe(2);
    expect(ctxRep.omitted.some((o) => o.startsWith('routes:truncated('))).toBe(true);
  });

  it('explain classifies MATCHED, METHOD_NOT_ALLOWED, TRAILING_SLASH_MISMATCH, CASE_MISMATCH, and NO_ROUTE', () => {
    const app = buildFixtureApp();
    expect(explain(app, 'GET', '/users/99')).toMatchObject({
      schema: 'nextrush.explain.v1',
      matched: true,
      reason: 'MATCHED',
      matchedRoute: { method: 'GET', pattern: '/users/:id', params: { id: '99' } },
    });
    expect(explain(app, 'DELETE', '/health')).toMatchObject({
      matched: false,
      reason: 'METHOD_NOT_ALLOWED',
      allowedMethods: ['GET'],
    });
    expect(explain(app, 'GET', '/health/')).toMatchObject({
      matched: false,
      reason: 'TRAILING_SLASH_MISMATCH',
    });
    expect(explain(app, 'GET', '/HEALTH')).toMatchObject({
      matched: false,
      reason: 'CASE_MISMATCH',
    });
    expect(explain(app, 'GET', '/nonexistent')).toMatchObject({
      matched: false,
      reason: 'NO_ROUTE',
    });
  });

  it('trace attributes 400, 401, 404, 5xx, redacts secrets, and bounds streaming/SSE bodies', async () => {
    const app = buildFixtureApp();

    const r400 = await trace(app, '/bad');
    expect(r400.schema).toBe('nextrush.trace.v1');
    expect(r400.attribution?.category).toBe('VALIDATION_400');

    const r401 = await trace(app, '/secret', { headers: { authorization: 'Bearer super-secret' } });
    expect(r401.attribution?.category).toBe('AUTH_401_403');
    expect(r401.secretsRedacted).toBe(true);
    expect(r401.headers['set-cookie']).toBe('[REDACTED]');

    const r404 = await trace(app, '/missing');
    expect(r404.attribution?.category).toBe('ROUTING_404_405');
    expect(r404.attribution?.explain?.reason).toBe('NO_ROUTE');

    const r500 = await trace(app, '/boom');
    expect(r500.attribution?.category).toBe('SERVER_5XX');

    const rSse = await trace(app, '/events', { maxBytes: 12 });
    expect(rSse.streaming).toBe(true);
    expect(rSse.truncated).toBe(true);
    expect(rSse.eventsCaptured).toBeGreaterThanOrEqual(1);
  });

  it('withOverrides marks trace, batch, and createReceipt with overridesUsed: true', async () => {
    const app = buildFixtureApp();
    const wrapped = withOverrides(app, { headers: { 'x-test': '1' } });

    const tr = await trace(wrapped, '/health');
    expect(tr.overridesUsed).toBe(true);

    const b = await batch(wrapped, [
      { method: 'POST', path: '/users', expect: { status: 201 }, save: { userId: 'id' } },
      { method: 'GET', path: '/users/{{userId}}', expect: { status: 200, body: { id: 'u-42', role: 'member' } } },
    ]);
    expect(b.schema).toBe('nextrush.batch.v1');
    expect(b.ok).toBe(true);
    expect(b.overridesUsed).toBe(true);
    expect(b.summary).toEqual({ total: 2, passed: 2, failed: 0 });

    const rec = createReceipt(wrapped, [
      { id: 'unit', status: 'PASS' },
      { id: 'e2e', status: 'NOT_RUN' },
      { id: 'bench', status: 'SKIPPED' },
    ]);
    expect(rec.schema).toBe('nextrush.receipt.v1');
    expect(rec.ok).toBe(true);
    expect(rec.overridesUsed).toBe(true);
    expect(rec.summary).toEqual({ pass: 1, fail: 0, notRun: 1, skipped: 1 });
  });

  it('snapshot only probes GET routes when probeGet: true is explicitly set', async () => {
    const app = buildFixtureApp();
    const noProbe = await snapshot(app);
    expect(noProbe.probes).toBeUndefined();

    const withProbe = await snapshot(app, { probeGet: true, maxProbes: 1 });
    expect(withProbe.probes?.length).toBe(1);
    expect(withProbe.probes?.[0]?.path).toBe('/health');
    expect(withProbe.probes?.[0]?.status).toBe(200);
  });

  it('batch save blocks prototype-chain property traversal (__proto__, constructor)', async () => {
    const app = buildFixtureApp();
    const report = await batch(app, [
      {
        method: 'GET',
        path: '/health',
        save: { okVal: 'ok', proto: '__proto__', ctor: 'constructor', toStr: 'toString' },
      },
    ]);
    expect(report.ok).toBe(true);
    expect(report.steps[0]?.saved?.okVal).toBe(true);
    expect(report.steps[0]?.saved?.proto).toBeUndefined();
    expect(report.steps[0]?.saved?.ctor).toBeUndefined();
    expect(report.steps[0]?.saved?.toStr).toBeUndefined();
  });

  it('HID-05 & HID-08: trace redacts token/secret/session headers and batch templates ignore Object.prototype keys', async () => {
    const app = createApp();
    app.use(async (ctx) => {
      if (ctx.path === '/secret-headers') {
        ctx.set('x-auth-token', 'tok-123');
        ctx.set('x-csrf-token', 'csrf-456');
        ctx.set('x-session-id', 'sess-789');
        ctx.set('x-safe', 'visible');
        ctx.json({ ok: true });
        return;
      }
      ctx.json({ path: ctx.path });
    });

    const tr = await trace(app, '/secret-headers');
    expect(tr.secretsRedacted).toBe(true);
    expect(tr.headers['x-auth-token']).toBe('[REDACTED]');
    expect(tr.headers['x-csrf-token']).toBe('[REDACTED]');
    expect(tr.headers['x-session-id']).toBe('[REDACTED]');
    expect(tr.headers['x-safe']).toBe('visible');

    const b = await batch(app, [
      { method: 'GET', path: '/echo/prefix-{{constructor}}-{{toString}}' },
    ]);
    expect(b.ok).toBe(true);
    expect(b.steps[0]?.path).toBe('/echo/prefix--');
  });

  it('HID-11: trace enforces timeoutMs even when an in-process handler ignores AbortSignal', async () => {
    const app = createApp();
    let timer: ReturnType<typeof setTimeout> | undefined;
    app.use(async (ctx) => {
      await new Promise<void>((r) => {
        timer = setTimeout(r, 800);
        if (typeof timer.unref === 'function') timer.unref();
      });
      ctx.json({ slow: true });
    });

    const start = performance.now();
    try {
      await expect(trace(app, '/hang', { timeoutMs: 50 })).rejects.toThrow(/timed out/i);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(400);
  });
});
