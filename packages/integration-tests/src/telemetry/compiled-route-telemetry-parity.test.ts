import { appFetch, fetchFor } from '../_test-fetch';
import { createApp } from '@nextrush/core';
import { inspectCompiledIR } from '@nextrush/ax';
import { createRouter } from '@nextrush/router';
import { CURRENT_IR_SCHEMA_VERSION, StageKind, TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import type { CompiledAppIR, Context, Middleware, StageIR } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { describe, expect, it, vi } from 'vitest';
import { applyTelemetryIRPass, createTelemetry, nameMiddleware, type SpanExportRecord } from '@nextrush/telemetry';

describe('compiled route telemetry parity', () => {
  it('reports exact 504 onRequestEnd for an armed fetch timeout under createTelemetry', async () => {
    const ends: number[] = [];
    const tel = createTelemetry({
      serviceName: 'timeout-settle',
      sampling: { ratio: 1 },
    });
    const baseEnd = tel.observer.onRequestEnd.bind(tel.observer);
    tel.observer.onRequestEnd = (token, status, reqBytes, resBytes, aborted, error) => {
      ends.push(status);
      return baseEnd(token, status, reqBytes, resBytes, aborted, error);
    };

    const app = createApp({
      router: createRouter(),
      telemetry: tel,
    });
    app.get('/hang', async (ctx) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 80));
      ctx.status = 200;
      ctx.body = 'late';
    });
    await app.ready();

    const res = await fetchFor(app, { timeout: 20 })(new Request('http://localhost/hang'));
    expect(res.status).toBe(504);
    expect(ends).toEqual([504]);
    await app.close();
  });

  it('clears route-level HAS_TELEMETRY deopt for trace:false while keeping app hasTelemetry', async () => {
    const tel = createTelemetry({
      serviceName: 'trace-false-deopt',
      sampling: { ratio: 1 },
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/quiet', { trace: false }, (ctx) => {
      ctx.json({ quiet: true });
    });
    app.get('/loud', (ctx) => {
      ctx.json({ loud: true });
    });
    await app.ready();

    const diag = inspectCompiledIR(app);
    expect(diag.hasTelemetry).toBe(true);
    const quiet = diag.routes.find((r) => r.pattern === '/quiet');
    const loud = diag.routes.find((r) => r.pattern === '/loud');
    expect(quiet?.deoptReasons).not.toContain('HAS_TELEMETRY');
    expect(loud?.deoptReasons).toContain('HAS_TELEMETRY');

    const quietHashApp = createApp({ router: createRouter(), telemetry: tel });
    quietHashApp.get('/quiet', { trace: false }, (ctx) => {
      ctx.json({ quiet: true });
    });
    await quietHashApp.ready();
    const loudHashApp = createApp({ router: createRouter(), telemetry: tel });
    loudHashApp.get('/quiet', (ctx) => {
      ctx.json({ quiet: true });
    });
    await loudHashApp.ready();
    expect(quietHashApp.compile().ir.routes[0]!.caps).not.toBe(
      loudHashApp.compile().ir.routes[0]!.caps
    );

    await Promise.all([app.close(), quietHashApp.close(), loudHashApp.close()]);
  });

  it('never calls onRouteMatched for routes blocked by an auth guard short-circuit', async () => {
    const matched: string[] = [];
    const tel = createTelemetry({
      serviceName: 'guard-short-circuit',
      sampling: { ratio: 1 },
    });
    const baseMatched = tel.observer.onRouteMatched?.bind(tel.observer);
    tel.observer.onRouteMatched = (token, routeId, pattern, methodId) => {
      matched.push(pattern);
      baseMatched?.(token, routeId, pattern, methodId);
    };

    const app = createApp({ router: createRouter(), telemetry: tel });
    app.use(async (ctx, next) => {
      if (ctx.path.startsWith('/admin')) {
        ctx.status = 401;
        ctx.body = { error: 'unauthorized' };
        return;
      }
      await next();
    });
    app.get('/admin/secret', (ctx) => {
      ctx.json({ secret: true });
    });
    app.get('/public', (ctx) => {
      ctx.json({ ok: true });
    });
    await app.ready();

    const denied = await appFetch(app, new Request('http://localhost/admin/secret'));
    expect(denied.status).toBe(401);
    expect(matched).not.toContain('/admin/secret');

    const allowed = await appFetch(app, new Request('http://localhost/public'));
    expect(allowed.status).toBe(200);
    expect(matched).toContain('/public');
    await app.close();
  });

  it('records Tier-1 onRouteMatched for trace:false routes without child stage spans', async () => {
    const spans: SpanExportRecord[] = [];
    const matched: string[] = [];
    const tel = createTelemetry({
      serviceName: 'trace-false-tier1',
      sampling: { ratio: 1 },
      childStageSpans: 'middleware-and-async',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const baseMatched = tel.observer.onRouteMatched?.bind(tel.observer);
    tel.observer.onRouteMatched = (token, routeId, pattern, methodId) => {
      matched.push(pattern);
      baseMatched?.(token, routeId, pattern, methodId);
    };

    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/quiet', { trace: false }, (ctx) => {
      ctx.json({ quiet: true });
    });
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/quiet'));
    expect(res.status).toBe(200);
    expect(matched).toContain('/quiet');
    expect(spans.some((s) => s.name.startsWith('middleware:') || s.name.startsWith('handler:'))).toBe(
      false
    );
    await app.close();
  });

  it('emits zero child spans when childStageSpans is none', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'child-none',
      sampling: { ratio: 1 },
      childStageSpans: 'none',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.use(
      nameMiddleware('named', async (_ctx, next) => {
        await next();
      })
    );
    app.get('/plain', (ctx) => ctx.json({ ok: true }));
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/plain'));
    expect(res.status).toBe(200);
    expect(spans.some((s) => s.name.startsWith('middleware:') || s.name.startsWith('handler:'))).toBe(
      false
    );
    await app.close();
  });

  it('forwards the next callback to wrapped route handlers so awaiting next succeeds', async () => {
    const tel = createTelemetry({
      serviceName: 'handler-next-forward',
      sampling: { ratio: 1 },
      childStageSpans: 'all',
    });
    const app = createApp({ router: createRouter(), telemetry: tel });
    app.get('/next', async (ctx, next) => {
      await next();
      ctx.json({ ok: true });
    });
    await app.ready();
    const res = await appFetch(app, new Request('http://localhost/next'));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    await app.close();
  });

  it('preserves the synchronous resolved sentinel through unsampled middleware wrapping', () => {
    const observer = {
      onRequestStart: () => ({ traceCtx: { sampled: false } }),
      onRequestEnd: () => undefined,
      onStageStart: () => ({ stage: 'middleware' }),
      onStageEnd: () => undefined,
    };
    const inner = vi.fn((() => undefined) as unknown as Middleware);
    const stage: StageIR = { kind: StageKind.ONION, name: 'syncMw', fn: inner };
    const ir = {
      routes: [
        {
          id: 2,
          method: 'GET',
          pattern: '/sync',
          staticSegments: ['sync'],
          params: [],
          isWildcard: false,
          autoHead: false,
          caps: 0,
          executionTier: 'tier1-direct',
          allowHeader: 'GET',
          stages: [stage],
        },
      ],
      fallbackStages: [],
      hasTelemetry: true,
      isProduction: true,
      strict: false,
      caseSensitive: false,
      irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    } as unknown as CompiledAppIR;
    const pass = applyTelemetryIRPass(ir, observer);
    const wrapped = pass.ir.routes[0]!.stages[0]!.fn;
    const ctx = {
      [TELEMETRY_CARRIER_KEY]: { token: { traceCtx: { sampled: false } } },
    } as unknown as Context;
    expect(wrapped(ctx, () => RESOLVED_PROMISE)).toBe(RESOLVED_PROMISE);
  });

  it('does not elide route-local telemetry middleware while still eliding global-stack telemetry middleware', async () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'elision-scope',
      sampling: { ratio: 1 },
      childStageSpans: 'all',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const observer = tel.observer;
    const selfMw = tel.middleware();
    const routeStage: StageIR = { kind: StageKind.ONION, name: 'routeSelf', fn: selfMw };
    const globalStage: StageIR = { kind: StageKind.ONION, name: 'globalSelf', fn: selfMw };
    const ir = {
      routes: [
        {
          id: 2,
          method: 'GET',
          pattern: '/scoped',
          staticSegments: ['scoped'],
          params: [],
          isWildcard: false,
          autoHead: false,
          caps: 0,
          executionTier: 'tier1-direct',
          allowHeader: 'GET',
          stages: [routeStage],
        },
      ],
      fallbackStages: [],
      hasTelemetry: true,
      isProduction: true,
      strict: false,
      caseSensitive: false,
      irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    } as unknown as CompiledAppIR;
    const pass = applyTelemetryIRPass(ir, observer, {
      childStageSpansMode: 'all',
      stackStages: {
        guardPreStages: [],
        rootPreStages: [globalStage],
        postStages: [],
        fallbackStages: [],
      },
    });
    const baseCtx = {
      get: () => undefined,
      set: () => undefined,
      method: 'GET',
      path: '/scoped',
    } as unknown as Context;
    const token = tel.observer.onRequestStart(baseCtx, Date.now() * 1_000_000);
    const ctx = {
      ...baseCtx,
      [TELEMETRY_CARRIER_KEY]: { observer: tel.observer, token },
    } as unknown as Context;
    await pass.ir.routes[0]!.stages[0]!.fn(ctx, () => RESOLVED_PROMISE);
    expect(spans.some((s) => s.name === 'middleware:routeSelf')).toBe(true);
    await pass.stackStages!.rootPreStages[0]!.fn(ctx, () => RESOLVED_PROMISE);
    expect(spans.some((s) => s.name === 'middleware:globalSelf')).toBe(false);
    tel.observer.onRequestEnd(token, 200, 0, 0, false);
  });

  it('keeps a pooled request token isolated from late stage completion of the previous request', () => {
    const spans: SpanExportRecord[] = [];
    const tel = createTelemetry({
      serviceName: 'token-pool-isolation',
      sampling: { ratio: 1 },
      childStageSpans: 'all',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const makeCtx = () =>
      ({
        get: () => undefined,
        set: () => undefined,
        method: 'GET',
        path: '/pooled',
      }) as unknown as Context;
    const tokenA = tel.observer.onRequestStart(makeCtx(), Date.now() * 1_000_000);
    const stageToken = tel.observer.onStageStart!(tokenA, 'middleware', 'slowStage');
    expect(stageToken).toBeDefined();
    tel.observer.onRequestEnd(tokenA, 504, 0, 0, false);
    const tokenB = tel.observer.onRequestStart(makeCtx(), Date.now() * 1_000_000);
    const spansBeforeLate = spans.length;
    tel.observer.onStageEnd!(tokenA, stageToken);
    const lateSpans = spans.slice(spansBeforeLate);
    expect(lateSpans.some((s) => s.name === 'middleware:slowStage')).toBe(false);
    tel.observer.onRequestEnd(tokenB, 200, 0, 0, false);
  });

  it('keeps the next request trace isolated when a timed-out handler completes late through app.fetch', async () => {
    const spans: SpanExportRecord[] = [];
    const ends: number[] = [];
    const tel = createTelemetry({
      serviceName: 'token-pool-boundary',
      sampling: { ratio: 1 },
      childStageSpans: 'all',
      sinks: [{ onSpan: (s) => spans.push(s) }],
    });
    const baseEnd = tel.observer.onRequestEnd.bind(tel.observer);
    tel.observer.onRequestEnd = (token, status, reqBytes, resBytes, aborted, error) => {
      ends.push(status);
      return baseEnd(token, status, reqBytes, resBytes, aborted, error);
    };
    let releaseSlow: () => void = () => undefined;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });
    let releaseFast: () => void = () => undefined;
    const fastGate = new Promise<void>((resolve) => {
      releaseFast = resolve;
    });
    let markFastEntered: () => void = () => undefined;
    const fastEntered = new Promise<void>((resolve) => {
      markFastEntered = resolve;
    });
    const app = createApp({
      router: createRouter(),
      telemetry: tel,
    });
    app.get('/slow', async (ctx) => {
      await slowGate;
      ctx.json({ slow: true });
    });
    app.get('/fast', async (ctx) => {
      markFastEntered();
      await fastGate;
      ctx.json({ fast: true });
    });
    await app.ready();

    const handler = fetchFor(app, { timeout: 300 });
    const timedOut = await handler(new Request('http://localhost/slow'));
    expect(timedOut.status).toBe(504);
    const pendingFast = handler(new Request('http://localhost/fast'));
    await fastEntered;

    releaseSlow();
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    releaseFast();
    const fast = await pendingFast;
    expect(fast.status).toBe(200);
    const fastHandlerSpans = spans.filter((s) => s.name === 'handler:/fast');
    expect(fastHandlerSpans).toHaveLength(1);
    const fastTraceId = fastHandlerSpans[0]!.traceId;

    expect(ends).toEqual([504, 200]);
    expect(spans.filter((s) => s.name === 'handler:/slow')).toHaveLength(0);
    expect(spans.filter((s) => s.traceId === fastTraceId && s.name === 'handler:/slow')).toHaveLength(0);
    await app.close();
  });
});
