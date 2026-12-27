import {
  CURRENT_IR_SCHEMA_VERSION,
  IR_COMPILER_VERSION,
  RouteCaps,
  StageKind,
} from '@nextrush/stage-meta';
import type {
  CompiledMatcher,
  CompiledRouteIR,
  Middleware,
  ParamDescriptorIR,
  RouteHandler,
  Router,
  SourceOrigin,
  StageIR,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { inspectCompiledIR, inspectCompiledIRReport } from '../index';

const passthrough: Middleware = async (_ctx, next) => {
  await next();
};

const beforePass: Middleware = async (_ctx, next) => {
  await next();
};

interface DoubleRouteSpec {
  readonly pattern: string;
  readonly handler: RouteHandler;
  readonly middleware?: readonly Middleware[];
  readonly beforeStages?: readonly StageIR[];
  readonly metadata?: CompiledRouteIR['metadata'];
  readonly caps?: number;
  readonly params?: readonly ParamDescriptorIR[];
  readonly mountPrefix?: string;
  readonly origin?: SourceOrigin;
}

function createRouterDouble(specs: readonly DoubleRouteSpec[]): Router {
  const routes: CompiledRouteIR[] = specs.map((spec, index) => ({
    id: index + 2,
    method: 'GET',
    pattern: spec.pattern,
    handler: spec.handler,
    staticSegments:
      spec.pattern === '/'
        ? []
        : spec.pattern
            .slice(1)
            .split('/')
            .map((segment) => (segment.startsWith(':') || segment.startsWith('*') ? null : segment)),
    params: spec.params ?? [],
    isWildcard: false,
    autoHead: false,
    caps: spec.caps ?? 0,
    executionTier: 'route-first-lean',
    allowHeader: 'GET',
    ...(spec.metadata !== undefined ? { metadata: spec.metadata } : {}),
    ...(spec.mountPrefix !== undefined ? { mountPrefix: spec.mountPrefix } : {}),
    ...(spec.origin !== undefined ? { origin: spec.origin } : {}),
    stages: [
      ...(spec.beforeStages ?? []),
      ...(spec.middleware ?? []).map((fn) => ({
        kind: StageKind.ONION,
        name: fn.name || 'mw',
        fn,
      })),
      { kind: StageKind.HANDLER, name: spec.handler.name || 'handler', fn: spec.handler },
    ],
  }));

  const buildMatcher = (): CompiledMatcher => ({
    match(method, cleanPath) {
      const hit = routes.find((r) => r.method === method && r.pattern === cleanPath);
      return hit ? { route: hit, params: {} } : null;
    },
    findAllowed() {
      return { allowed: [], allowHeader: '' };
    },
  });

  return {
    stack: [],
    routes() {
      return [];
    },
    compileRoutes: () => routes.map((r) => ({ ...r })),
    compileMatcher: buildMatcher,
  } as unknown as Router;
}

const okHandler: RouteHandler = (ctx) => ctx.json({ ok: true });

describe('compiled IR diagnostics name the deopt reasons behind each route tier', () => {
  it('reports no deopt reasons for a plain lean route', async () => {
    const app = createApp({ router: createRouterDouble([{ pattern: '/plain', handler: okHandler }]) });
    await app.ready();
    const diag = inspectCompiledIR(app);
    expect(diag.schema).toBe('nextrush.compiler-report.v1');
    expect(diag.irSchemaVersion).toBe(CURRENT_IR_SCHEMA_VERSION);
    expect(diag.compilerVersion).toBe(IR_COMPILER_VERSION);
    expect(diag.semanticHash).toMatch(/^[0-9a-f]{64}$/);
    expect(diag.planHash).toMatch(/^[0-9a-f]{64}$/);
    expect(diag.syncDispatchSafe).toBe(true);
    expect(diag.diagnostics).toEqual([]);
    expect(diag.routeCount).toBe(1);
    expect(diag.routes[0]?.executionTier).toBe('route-first-lean');
    expect(diag.routes[0]?.tierReason).toContain('route-first-lean');
    expect(diag.routes[0]?.deoptReasons).toEqual([]);
    expect(diag.routes[0]?.routeSemanticHash).toMatch(/^[0-9a-f]{64}$/);
    expect(diag.routes[0]?.stages).toHaveLength(1);
    expect(diag.routes[0]?.stages[0]?.kindName).toBe('HANDLER');
    expect(diag.routes[0]?.skippedOptimizations).toEqual([]);
    expect(inspectCompiledIRReport).toBe(inspectCompiledIR);
    await app.close();
  });

  it('names the onion wrapper when route middleware is present', async () => {
    const app = createApp({
      router: createRouterDouble([
        { pattern: '/onion', handler: okHandler, middleware: [passthrough] },
      ]),
    });
    await app.ready();
    const diag = inspectCompiledIR(app);
    const route = diag.routes[0];
    expect(route?.executionTier).toBe('tier1-onion');
    expect(route?.deoptReasons).toContain('HAS_ONION_WRAPPER');
    expect(route?.tierReason).toContain('HAS_ONION_WRAPPER');
    const onionSkip = route?.skippedOptimizations.find((s) => s.code === 'NR_OPT_SKIP_ONION_STAGE');
    expect(onionSkip).toMatchObject({
      code: 'NR_OPT_SKIP_ONION_STAGE',
      stage: 'passthrough',
      risk: 'perf',
    });
    expect(onionSkip?.fix).toContain('BEFORE/POST/GUARD');
    expect(route?.skippedOptimizations.some((s) => s.code === 'NR_OPT_SKIP_OPAQUE_STAGE' && s.risk === 'security')).toBe(true);
    await app.close();
  });

  it('names the global fallback when app-level middleware wraps compiled routes', async () => {
    const app = createApp({ router: createRouterDouble([{ pattern: '/global', handler: okHandler }]) });
    app.use(passthrough);
    await app.ready();
    const diag = inspectCompiledIR(app);
    expect(diag.routes[0]?.deoptReasons).toContain('HAS_GLOBAL_MIDDLEWARE');
    expect(diag.syncDispatchSafe).toBe(false);
    const fallbackSkip = diag.routes[0]?.skippedOptimizations.find(
      (s) => s.code === 'NR_OPT_SKIP_GLOBAL_FALLBACK',
    );
    expect(fallbackSkip).toMatchObject({ code: 'NR_OPT_SKIP_GLOBAL_FALLBACK', risk: 'perf' });
    await app.close();
  });

  it('names telemetry caps carried on the compiled route IR', async () => {
    const app = createApp({
      router: createRouterDouble([
        { pattern: '/traced', handler: okHandler, caps: RouteCaps.HAS_TELEMETRY },
      ]),
    });
    await app.ready();
    const diag = inspectCompiledIR(app);
    expect(diag.routes[0]?.deoptReasons).toContain('HAS_TELEMETRY');
    expect(
      diag.routes[0]?.skippedOptimizations.some((s) => s.code === 'NR_OPT_SKIP_TELEMETRY' && s.risk === 'perf'),
    ).toBe(true);
    await app.close();
  });

  it('projects route metadata, constrained params, opaque stages, and mount origin into the report', async () => {
    const origin: SourceOrigin = { file: 'routes/items.ts', line: 12, column: 3 };
    const opaqueStage: StageIR = {
      kind: StageKind.BEFORE,
      name: 'audit-log',
      fn: beforePass,
      ...({ origin } as Record<string, unknown>),
    };
    const constrainedParam: ParamDescriptorIR = {
      name: 'id',
      segmentIndex: 2,
      constraint: { kind: 'int', raw: 'int' },
    };
    const app = createApp({
      router: createRouterDouble([
        {
          pattern: '/api/items/:id<int>',
          handler: okHandler,
          beforeStages: [opaqueStage],
          params: [constrainedParam],
          mountPrefix: '/api',
          origin,
          metadata: { authPolicy: 'authenticated' },
        },
      ]),
    });
    await app.ready();
    const route = inspectCompiledIR(app).routes[0];
    expect(route).toMatchObject({
      pattern: '/api/items/:id<int>',
      mountPrefix: '/api',
      origin,
      authPolicy: 'authenticated',
      params: [constrainedParam],
    });
    expect(route?.stages[0]).toMatchObject({
      kindName: 'BEFORE',
      name: 'audit-log',
      origin,
      epistemicState: 'opaque',
    });
    const codes = route?.skippedOptimizations.map((s) => s.code) ?? [];
    expect(codes).toContain('NR_OPT_SKIP_CONSTRAINED_PARAM');
    expect(codes).toContain('NR_OPT_SKIP_OPAQUE_STAGE');
    const opaque = route?.skippedOptimizations.find((s) => s.code === 'NR_OPT_SKIP_OPAQUE_STAGE');
    expect(opaque).toMatchObject({ stage: 'audit-log', risk: 'security', origin });
    expect(opaque?.fix).toContain('Tag stage "audit-log" with tagStageEffects');
    await app.close();
  });
});
