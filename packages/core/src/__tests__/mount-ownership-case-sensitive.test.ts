import { appFetch } from './_shared/test-fetch';
import { describe, expect, it } from 'vitest';
import type { CompiledRouteIR, Context, Middleware } from '@nextrush/types';
import { RouteCaps, StageKind } from '@nextrush/stage-meta';
import { createApp } from '../application';
import { compileApp } from '../compiler/compile-app';
import {
  assignMountSeq,
  matchMountPrefix,
  routeOwner,
} from '../compiler/mount-seq-dispatch';
import {
  buildSegmentStackModel,
  resolveRoutePreStages,
  type PipelineSegment,
} from '../compiler/pipeline-segments';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

describe('assignMountSeq case sensitivity', () => {
  it('preserves /API vs /api distinction in prefix-only fallback when caseSensitive is true', () => {
    const routes = [
      { id: 2, method: 'GET', pattern: '/API/users', mountPrefix: '/API' },
      { id: 3, method: 'GET', pattern: '/API/v2/items', mountPrefix: '/API/v2' },
      { id: 4, method: 'GET', pattern: '/api/users', mountPrefix: '/api' },
    ];
    const specs = [
      { mountSeq: 0, prefixes: ['/API'] },
      { mountSeq: 1, prefixes: ['/api'] },
    ];

    const table = assignMountSeq(routes, specs, true);

    expect(table.get(2)).toBe(0);
    expect(table.get(3)).toBe(0);
    expect(table.get(4)).toBe(1);
  });

  it('preserves /API vs /api distinction for explicit pattern claims when caseSensitive is true', () => {
    const routes = [
      { id: 2, method: 'GET', pattern: '/API/users', mountPrefix: '/API' },
      { id: 3, method: 'GET', pattern: '/api/users', mountPrefix: '/api' },
    ];
    const specs = [
      { mountSeq: 0, prefixes: ['/api'], patterns: ['GET /API/users', 'GET /api/users'] },
    ];

    const table = assignMountSeq(routes, specs, true);

    expect(table.get(2)).toBeUndefined();
    expect(table.get(3)).toBe(0);
  });

  it('still folds /API and /api together when caseSensitive is false or omitted', () => {
    const routes = [
      { id: 2, method: 'GET', pattern: '/API/users', mountPrefix: '/API' },
      { id: 3, method: 'GET', pattern: '/api/users', mountPrefix: '/api' },
    ];
    const specs = [
      { mountSeq: 0, prefixes: ['/api'] },
      { mountSeq: 1, prefixes: ['/API'] },
    ];

    const defaultTable = assignMountSeq(routes, specs);
    expect(defaultTable.get(2)).toBe(0);
    expect(defaultTable.get(3)).toBe(0);

    const insensitiveTable = assignMountSeq(routes, specs, false);
    expect(insensitiveTable.get(2)).toBe(0);
    expect(insensitiveTable.get(3)).toBe(0);
  });
});

function makeCompiledRoute(id: number, pattern: string, mountPrefix: string): CompiledRouteIR {
  const handler = (ctx: Context) => {
    ctx.send('ok');
  };
  return {
    id,
    method: 'GET',
    pattern,
    mountPrefix,
    handler,
    staticSegments: pattern.slice(1).split('/'),
    params: [],
    isWildcard: false,
    autoHead: false,
    allowHeader: 'GET, HEAD',
    caps: RouteCaps.NONE,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, fn: handler, index: 0 }],
  } as unknown as CompiledRouteIR;
}

describe('case-sensitive mount ownership wiring', () => {
  it('threads caseSensitive through buildSegmentStackModel and mountSeq ownership resolution', () => {
    const upperGuard: Middleware = async (_ctx, next) => next();
    const lowerGuard: Middleware = async (_ctx, next) => next();
    const upperRouter = createCompilableTestRouter({ caseSensitive: true });
    const lowerRouter = createCompilableTestRouter({ caseSensitive: true });

    const upperRoute = makeCompiledRoute(2, '/API/users', '/API');
    const lowerRoute = makeCompiledRoute(3, '/api/users', '/api');

    const segments: PipelineSegment[] = [
      { kind: 'stage', middleware: upperGuard, seq: 1 },
      { kind: 'baked-mount', prefixes: ['/API'], mountPath: '/API', router: upperRouter, seq: 2 },
      { kind: 'stage', middleware: lowerGuard, seq: 3 },
      { kind: 'baked-mount', prefixes: ['/api'], mountPath: '/api', router: lowerRouter, seq: 4 },
    ];

    const model = buildSegmentStackModel(segments, [upperRoute, lowerRoute], true);

    expect(routeOwner(upperRoute, model.guardSegments, model.routeMountSeq)).toBe(0);
    expect(routeOwner(lowerRoute, model.guardSegments, model.routeMountSeq)).toBe(1);

    expect(resolveRoutePreStages(upperRoute, model).map((s) => s.fn)).toEqual([upperGuard]);
    expect(resolveRoutePreStages(lowerRoute, model).map((s) => s.fn)).toEqual([upperGuard, lowerGuard]);

    expect(matchMountPrefix('/API', ['/API'])).toBe(true);
    expect(matchMountPrefix('/api', ['/API'])).toBe(false);
  });

  it('threads caseSensitive from compileApp even when baked mounts omit patterns and ordinals', () => {
    const rootRouter = createCompilableTestRouter({ caseSensitive: true });
    const upperRouter = createCompilableTestRouter({ caseSensitive: true });
    const lowerRouter = createCompilableTestRouter({ caseSensitive: true });

    const upperRoute = makeCompiledRoute(2, '/API/users', '/API');
    const lowerRoute = makeCompiledRoute(3, '/api/users', '/api');
    rootRouter.compileRoutes = () => [upperRoute, lowerRoute];

    const upperGuard: Middleware = async (_ctx, next) => next();
    const lowerGuard: Middleware = async (_ctx, next) => next();

    const app = createApp({ router: rootRouter as never });
    app.use(upperGuard);
    (app as unknown as { _segments: PipelineSegment[] })._segments.push({
      kind: 'baked-mount',
      prefixes: ['/API'],
      mountPath: '/API',
      router: upperRouter,
      seq: 100,
    });
    app.use(lowerGuard);
    (app as unknown as { _segments: PipelineSegment[] })._segments.push({
      kind: 'baked-mount',
      prefixes: ['/api'],
      mountPath: '/api',
      router: lowerRouter,
      seq: 101,
    });

    const compiled = compileApp(app as never);
    const upperIr = compiled.ir.routes.find((r) => r.id === 2);
    const lowerIr = compiled.ir.routes.find((r) => r.id === 3);

    expect(upperIr?.stages.some((s) => s.fn === upperGuard)).toBe(true);
    expect(upperIr?.stages.some((s) => s.fn === lowerGuard)).toBe(false);
    expect(lowerIr?.stages.some((s) => s.fn === upperGuard)).toBe(true);
    expect(lowerIr?.stages.some((s) => s.fn === lowerGuard)).toBe(true);
  });

  it('keeps /API and /api mounts isolated end-to-end via app.fetch under caseSensitive: true', async () => {
    const rootRouter = createCompilableTestRouter({ caseSensitive: true });
    const app = createApp({ router: rootRouter as never });

    const upperRouter = createCompilableTestRouter({ caseSensitive: true });
    upperRouter.get('/users', (ctx) => {
      const guards = (ctx as Context & { _guards?: string[] })._guards ?? [];
      ctx.json({ scope: 'UPPER', guards });
    });

    const lowerRouter = createCompilableTestRouter({ caseSensitive: true });
    lowerRouter.get('/users', (ctx) => {
      const guards = (ctx as Context & { _guards?: string[] })._guards ?? [];
      ctx.json({ scope: 'lower', guards });
    });

    const upperGuard: Middleware = async (ctx, next) => {
      const carrier = ctx as Context & { _guards?: string[] };
      carrier._guards = [...(carrier._guards ?? []), 'upper'];
      await next();
    };
    const lowerGuard: Middleware = async (ctx, next) => {
      const carrier = ctx as Context & { _guards?: string[] };
      carrier._guards = [...(carrier._guards ?? []), 'lower'];
      await next();
    };

    app.use(upperGuard);
    app.route('/API', upperRouter);
    app.use(lowerGuard);
    app.route('/api', lowerRouter);

    try {
      const upperRes = await appFetch(app, new Request('http://localhost/API/users'));
      const lowerRes = await appFetch(app, new Request('http://localhost/api/users'));

      expect(upperRes.status).toBe(200);
      expect(await upperRes.json()).toEqual({ scope: 'UPPER', guards: ['upper'] });

      expect(lowerRes.status).toBe(200);
      expect(await lowerRes.json()).toEqual({ scope: 'lower', guards: ['upper', 'lower'] });

      const compiled = app.compile();
      expect(compiled.ir.caseSensitive).toBe(true);
      const upperIr = compiled.ir.routes.find((r) => r.method === 'GET' && r.pattern === '/API/users');
      const lowerIr = compiled.ir.routes.find((r) => r.method === 'GET' && r.pattern === '/api/users');
      expect(upperIr?.stages.some((s) => s.fn === upperGuard)).toBe(true);
      expect(upperIr?.stages.some((s) => s.fn === lowerGuard)).toBe(false);
      expect(lowerIr?.stages.some((s) => s.fn === upperGuard)).toBe(true);
      expect(lowerIr?.stages.some((s) => s.fn === lowerGuard)).toBe(true);
    } finally {
      await app.close();
    }
  });
});
