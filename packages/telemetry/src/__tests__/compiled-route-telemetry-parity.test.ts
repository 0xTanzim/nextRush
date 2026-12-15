import { createApp } from '@nextrush/core';
import { inspectCompiledIR } from '@nextrush/core/ax';
import { createRouter } from '@nextrush/router';
import { describe, expect, it } from 'vitest';
import { createTelemetry, nameMiddleware, type SpanExportRecord } from '../index';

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
      fetch: { timeout: 20 },
    });
    app.get('/hang', async (ctx) => {
      await new Promise<void>((resolve) => setTimeout(resolve, 80));
      ctx.status = 200;
      ctx.body = 'late';
    });
    await app.ready();

    const res = await app.fetch(new Request('http://localhost/hang'));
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
    expect(quietHashApp.compile().ir.modelHash).not.toBe(loudHashApp.compile().ir.modelHash);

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

    const denied = await app.fetch(new Request('http://localhost/admin/secret'));
    expect(denied.status).toBe(401);
    expect(matched).not.toContain('/admin/secret');

    const allowed = await app.fetch(new Request('http://localhost/public'));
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

    const res = await app.fetch(new Request('http://localhost/quiet'));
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

    const res = await app.fetch(new Request('http://localhost/plain'));
    expect(res.status).toBe(200);
    expect(spans.some((s) => s.name.startsWith('middleware:') || s.name.startsWith('handler:'))).toBe(
      false
    );
    await app.close();
  });
});
