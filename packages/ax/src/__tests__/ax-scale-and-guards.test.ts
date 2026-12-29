import { describe, expect, it } from 'vitest';
import { createApp as createBareApp } from '@nextrush/core';
import { registerCompiler } from '@nextrush/core/compiler';
import { INSPECT_PROVIDER } from '@nextrush/stage-meta';
import type { HttpMethod, Middleware } from '@nextrush/types';
import { NextRushError } from '@nextrush/errors';
import { withCompileContract } from './_shared/compilable-test-router';
import {
  analyzeSecurityPolicy,
  buildApplicationModel,
  doctor,
  explain,
  inspect,
} from '../index';

registerCompiler();

function createTestApp() {
  const routes: { method: HttpMethod; pattern: string; handler: Middleware; middleware: Middleware[] }[] = [];
  const register = (method: HttpMethod, path: string, handlers: Middleware[]) => {
    const handler = handlers[handlers.length - 1]!;
    routes.push({
      method,
      pattern: path,
      handler,
      middleware: handlers.slice(0, -1),
    });
  };
  const router = withCompileContract({
    routes,
    get(path: string, ...handlers: Middleware[]) {
      register('GET', path, handlers);
    },
    post(path: string, ...handlers: Middleware[]) {
      register('POST', path, handlers);
    },
    getRoutes() {
      return routes;
    },
    match(method: string, path: string) {
      const found = routes.find((r) => (r.method === method || (r.method as string) === '*') && r.pattern === path);
      return found ? { routePattern: found.pattern, params: {}, handler: found.handler, middleware: found.middleware } : null;
    },
    [INSPECT_PROVIDER]() {
      return { routes: routes.map((r) => ({ method: r.method, path: r.pattern })) };
    },
  });
  return createBareApp({ router: router as never });
}
const createApp = createTestApp;

function buildLargeApp(routeCount: number) {
  const app = createApp();
  const opaqueAuth = async (_ctx: unknown, next: () => Promise<void>) => next();
  for (let i = 0; i < routeCount; i++) {
    const group = Math.floor(i / 20);
    app.post(`/api/mod-${String(group)}/item-${String(i)}`, opaqueAuth, (ctx) => {
      ctx.json({ i });
    });
  }
  return app;
}

describe('@nextrush/ax Batch 2 — scale core & input guards', () => {
  it('memoizes buildApplicationModel for ready apps and honors { fresh: true }', async () => {
    const app = createApp();
    app.get('/ping', (ctx) => ctx.json({ ok: true }));
    await app.ready();

    const first = buildApplicationModel(app);
    const second = buildApplicationModel(app);
    expect(second).toBe(first);

    const fresh = buildApplicationModel(app, { fresh: true });
    expect(fresh).not.toBe(first);
    expect(fresh.hashes.modelHash).toBe(first.hashes.modelHash);
  });

  it('explain returns empty candidates on exact hit and top-5 ranked matches on miss', () => {
    const app = buildLargeApp(100);
    const hit = explain(app, 'POST', '/api/mod-2/item-45');
    expect(hit.matched).toBe(true);
    expect(hit.candidates).toEqual([]);

    const miss = explain(app, 'POST', '/api/mod-2/item-missing');
    expect(miss.matched).toBe(false);
    expect(miss.candidates.length).toBeLessThanOrEqual(5);
    expect(miss.candidates.length).toBeGreaterThan(0);
    expect(miss.candidates[0]).toContain('/api/mod-2/');
  });

  it('throws actionable NextRushError(AX_INVALID_INPUT) on wrong explain and analyzeSecurityPolicy inputs', () => {
    const app = createApp();
    app.get('/ok', (ctx) => ctx.json({ ok: true }));

    try {
      // @ts-expect-error testing runtime guard
      explain(app, 'POST /ok');
      expect.unreachable('expected AX_INVALID_INPUT');
    } catch (err) {
      expect(err).toBeInstanceOf(NextRushError);
      expect((err as NextRushError).code).toBe('AX_INVALID_INPUT');
      expect((err as NextRushError).fix).toContain('explain(app');
    }

    const model = buildApplicationModel(app);
    try {
      // @ts-expect-error testing runtime guard
      analyzeSecurityPolicy(model);
      expect.unreachable('expected AX_INVALID_INPUT');
    } catch (err) {
      expect(err).toBeInstanceOf(NextRushError);
      expect((err as NextRushError).code).toBe('AX_INVALID_INPUT');
      expect((err as NextRushError).fix).toContain('doctor(app)');
    }
  });

  it('doctor({ format: "grouped" }) collapses 300+ ungrouped warnings under 5 KB while keeping flat default', async () => {
    const app = buildLargeApp(300);
    await app.ready();

    const flat = doctor(app);
    expect(flat.schema).toBe('nextrush.doctor.v1');

    const grouped = doctor(app, { format: 'grouped' });
    const groupedBytes = JSON.stringify(grouped).length;

    expect(grouped.schema).toBe('nextrush.doctor.v2');
    expect(grouped.summary.warnings).toBe(flat.summary!.warnings);
    expect(groupedBytes).toBeLessThan(5_000);
    for (const g of grouped.groups) {
      expect(g.sampleTargets.length).toBeLessThanOrEqual(5);
    }

    const scoped = doctor(app, { format: 'grouped', scope: 'POST /api/mod-0/' }) as unknown as {
      summary: { warnings: number };
    };
    expect(scoped.summary.warnings).toBeLessThanOrEqual(grouped.summary.warnings);
  });

  it('inspect supports summaryOnly and deterministic limit/cursor pagination', async () => {
    const app = buildLargeApp(80);
    await app.ready();

    const summary = inspect(app, { summaryOnly: true }) as unknown as {
      routes?: unknown;
      summary: { routeCount: number; mountCount: number; methodCounts: Record<string, number> };
    };
    expect(summary.routes).toBeUndefined();
    expect(summary.summary.routeCount).toBe(80);
    expect(summary.summary.methodCounts.POST).toBe(80);
    expect(JSON.stringify(summary).length).toBeLessThan(3_000);

    const page1 = inspect(app, { include: ['routes'], limit: 25 }) as unknown as {
      routes: readonly { path: string }[];
      nextCursor?: string;
    };
    expect(page1.routes.length).toBe(25);
    expect(page1.nextCursor).toBeDefined();

    const page2 = inspect(app, {
      include: ['routes'],
      limit: 25,
      cursor: page1.nextCursor,
    }) as unknown as {
      routes: readonly { path: string }[];
      nextCursor?: string;
    };
    expect(page2.routes.length).toBe(25);
    expect(page2.routes[0]?.path).not.toBe(page1.routes[0]?.path);
  });
});
