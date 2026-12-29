import { appFetch } from './_shared/test-fetch';
import { describe, expect, it } from 'vitest';
import type { CompiledRouteIR, Context, Middleware } from '@nextrush/types';
import { RouteCaps, StageKind } from '@nextrush/stage-meta';
import { createApp } from '../application';
import { compileApp } from '../compiler/compile-app';
import { assignMountOwnership } from '../compiler/mount-ownership';
import {
  buildSegmentStackModel,
  resolveRoutePreStages,
  type PipelineSegment,
} from '../compiler/pipeline-segments';
import {
  getFoldedPrefixes,
  guardOwnsRoute,
  guardOwnsRouteWithPrefixes,
} from '../compiler/dispatch-guard-cache';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

describe('assignMountOwnership case sensitivity', () => {
  it('preserves /API vs /api distinction in prefix-only fallback when caseSensitive is true', () => {
    const routes = [
      { id: 2, method: 'GET', pattern: '/API/users', mountPrefix: '/API' },
      { id: 3, method: 'GET', pattern: '/API/v2/items', mountPrefix: '/API/v2' },
      { id: 4, method: 'GET', pattern: '/api/users', mountPrefix: '/api' },
    ];
    const specs = [
      { index: 0, prefixes: ['/API'] },
      { index: 1, prefixes: ['/api'] },
    ];

    const assignments = assignMountOwnership(routes, specs, Number.POSITIVE_INFINITY, true);

    expect([...assignments[0]!.routeIds]).toEqual([2, 3]);
    expect([...assignments[0]!.patterns!]).toEqual(['GET /API/users', 'GET /API/v2/items']);
    expect([...assignments[1]!.routeIds]).toEqual([4]);
    expect([...assignments[1]!.patterns!]).toEqual(['GET /api/users']);
  });

  it('preserves /API vs /api distinction for explicit pattern claims when caseSensitive is true', () => {
    const routes = [
      { id: 2, method: 'GET', pattern: '/API/users', mountPrefix: '/API' },
      { id: 3, method: 'GET', pattern: '/api/users', mountPrefix: '/api' },
    ];
    const specs = [
      { index: 0, prefixes: ['/api'], patterns: ['GET /API/users', 'GET /api/users'] },
    ];

    const assignments = assignMountOwnership(routes, specs, Number.POSITIVE_INFINITY, true);

    expect([...assignments[0]!.routeIds]).toEqual([3]);
    expect([...assignments[0]!.patterns!]).toEqual(['GET /api/users']);
  });

  it('still folds /API and /api together when caseSensitive is false or omitted', () => {
    const routes = [
      { id: 2, method: 'GET', pattern: '/API/users', mountPrefix: '/API' },
      { id: 3, method: 'GET', pattern: '/api/users', mountPrefix: '/api' },
    ];
    const specs = [
      { index: 0, prefixes: ['/api'] },
      { index: 1, prefixes: ['/API'] },
    ];

    const defaultAssignments = assignMountOwnership(routes, specs);
    expect([...defaultAssignments[0]!.routeIds]).toEqual([2, 3]);
    expect([...defaultAssignments[1]!.routeIds]).toEqual([]);

    const insensitiveAssignments = assignMountOwnership(
      routes,
      specs,
      Number.POSITIVE_INFINITY,
      false
    );
    expect([...insensitiveAssignments[0]!.routeIds]).toEqual([2, 3]);
    expect([...insensitiveAssignments[1]!.routeIds]).toEqual([]);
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
  it('threads caseSensitive through buildSegmentStackModel and dispatch-guard-cache prefix matching', () => {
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

    expect([...model.guardSegments[0]!.assignment.routeIds]).toEqual([2]);
    expect([...model.guardSegments[1]!.assignment.routeIds]).toEqual([3]);

    expect(resolveRoutePreStages(upperRoute, model).map((s) => s.fn)).toEqual([upperGuard]);
    expect(resolveRoutePreStages(lowerRoute, model).map((s) => s.fn)).toEqual([upperGuard, lowerGuard]);

    const upperAssignment = model.guardSegments[0]!.assignment;
    expect(getFoldedPrefixes(upperAssignment)).toEqual(['/API']);
    expect(guardOwnsRoute(upperAssignment, upperRoute)).toBe(true);
    expect(guardOwnsRoute(upperAssignment, lowerRoute)).toBe(false);

    const upperNoPatterns = {
      ...upperAssignment,
      patterns: undefined,
      routeIds: new Set<number>(),
    };
    const folded = getFoldedPrefixes(upperNoPatterns, true);
    expect(folded).toEqual(['/API']);
    const fallbackUpper = makeCompiledRoute(99, '/API/extra', '/API');
    const fallbackLower = makeCompiledRoute(100, '/api/extra', '/api');
    expect(guardOwnsRouteWithPrefixes(upperNoPatterns, fallbackUpper, folded, true)).toBe(true);
    expect(guardOwnsRouteWithPrefixes(upperNoPatterns, fallbackLower, folded, true)).toBe(false);
    expect(guardOwnsRoute(upperNoPatterns, fallbackUpper, true)).toBe(true);
    expect(guardOwnsRoute(upperNoPatterns, fallbackLower, true)).toBe(false);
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
