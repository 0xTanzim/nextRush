import { inspectCompiledIR } from '@nextrush/ax';
import { createApp } from '@nextrush/core';
import { RouteCaps, StageKind } from '@nextrush/stage-meta';
import type {
  CompiledMatcher,
  CompiledRouteIR,
  Context,
  HttpMethod,
  RouteHandler,
  Router,
  TelemetryObserver,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';

interface DoubleRouteSpec {
  id: number;
  method: HttpMethod;
  pattern: string;
  handler: RouteHandler;
  metadata?: { readonly trace?: false | string };
  staticKey?: string;
}

function createCompiledRouterDouble(specs: readonly DoubleRouteSpec[]): Router {
  const routes: CompiledRouteIR[] = specs.map((spec) => ({
    id: spec.id,
    method: spec.method,
    pattern: spec.pattern,
    handler: spec.handler,
    staticSegments: spec.pattern === '/' ? [] : spec.pattern.slice(1).split('/'),
    params: [],
    isWildcard: false,
    autoHead: false,
    caps: 0,
    executionTier: 'route-first-lean',
    allowHeader: spec.method,
    ...(spec.metadata !== undefined ? { metadata: spec.metadata } : {}),
    stages: [{ kind: StageKind.HANDLER, name: spec.handler.name || 'handler', fn: spec.handler }],
  }));
  const buildMatcher = (activeRoutes: readonly CompiledRouteIR[]): CompiledMatcher => ({
    match(method, cleanPath) {
      const hit = activeRoutes.find((r) => r.method === method && r.pattern === cleanPath);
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
    compileMatcher: (active: readonly CompiledRouteIR[]) => buildMatcher(active),
  } as unknown as Router;
}

function createCountingObserver(): TelemetryObserver & { starts: number; ends: number; endStatuses: number[] } {
  const state = { starts: 0, ends: 0, endStatuses: [] as number[] };
  return Object.assign(state, {
    onRequestStart(_ctx: Context, _startNs: number) {
      state.starts += 1;
      return { traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } };
    },
    onRequestEnd(_token: unknown, statusCode: number) {
      state.ends += 1;
      state.endStatuses.push(statusCode);
    },
  });
}

describe('telemetry compiled IR diagnostics', () => {
  it('clears route HAS_TELEMETRY deopt and route caps for trace:false vs traced routes', async () => {
    const observePlan = (builder: {
      readonly routes: readonly CompiledRouteIR[];
      getRouteMeta(ri: number): { readonly trace?: false | string } | undefined;
      setHasTelemetry(flag: boolean): void;
      setRouteTraceDisabled(ri: number): void;
      setRouteCaps(ri: number, caps: number): void;
    }) => {
      builder.setHasTelemetry(true);
      for (let ri = 0; ri < builder.routes.length; ri++) {
        const route = builder.routes[ri]!;
        if (builder.getRouteMeta(ri)?.trace === false) {
          if ((route.caps & RouteCaps.HAS_TELEMETRY) !== 0) {
            builder.setRouteTraceDisabled(ri);
          }
        } else {
          builder.setRouteCaps(ri, route.caps | RouteCaps.HAS_TELEMETRY);
        }
      }
    };

    const makeApp = async (traceFalse: boolean) => {
      const observer = Object.assign(createCountingObserver(), {
        observePlan,
      }) as TelemetryObserver;
      const router = createCompiledRouterDouble([
        {
          id: 2,
          method: 'GET',
          pattern: '/traced',
          staticKey: '/traced',
          handler: (ctx) => {
            ctx.status = 200;
          },
          ...(traceFalse ? { metadata: { trace: false as const } } : {}),
        },
      ]);
      const app = createApp({ router });
      app.setTelemetryObserver(observer);
      await app.ready();
      return app;
    };

    const traced = await makeApp(false);
    const optedOut = await makeApp(true);
    expect((traced.compile().ir.routes[0]!.caps & RouteCaps.HAS_TELEMETRY) !== 0).toBe(true);
    expect((optedOut.compile().ir.routes[0]!.caps & RouteCaps.HAS_TELEMETRY) !== 0).toBe(false);

    const diag = inspectCompiledIR(optedOut);
    expect(diag.hasTelemetry).toBe(true);
    expect(diag.routes[0]?.deoptReasons).not.toContain('HAS_TELEMETRY');

    await Promise.all([traced.close(), optedOut.close()]);
  });
});
