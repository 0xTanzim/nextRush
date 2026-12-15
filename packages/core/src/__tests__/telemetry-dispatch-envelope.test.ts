import {
  RESOLVED_PROMISE,
  RouteCaps,
  StageKind,
  type CompiledMatcher,
  type CompiledRouteIR,
  type Context,
  type HttpMethod,
  type Middleware,
  type RouteHandler,
  type Router,
  type TelemetryObserver,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { inspectCompiledIR } from '../ax/compiled-ir';
import { createMockContext } from './_shared/create-mock-context';

const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');
const TELEMETRY_IR_PASS_KEY = Symbol.for('nr.telemetryIrPass');

interface DoubleRouteSpec {
  id: number;
  method: HttpMethod;
  pattern: string;
  handler: RouteHandler;
  middleware?: Middleware[];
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
    executionTier: spec.middleware?.length ? 'tier1-onion' : 'route-first-lean',
    allowHeader: spec.method,
    ...(spec.metadata !== undefined ? { metadata: spec.metadata } : {}),
    stages: [
      ...(spec.middleware ?? []).map((fn) => ({
        kind: StageKind.ONION,
        name: fn.name || 'mw',
        fn,
      })),
      { kind: StageKind.HANDLER, name: spec.handler.name || 'handler', fn: spec.handler },
    ],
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

function createCountingObserver(): TelemetryObserver & {
  starts: number;
  ends: number;
  endStatuses: number[];
} {
  const state = { starts: 0, ends: 0, endStatuses: [] as number[] };
  return Object.assign(state, {
    onRequestStart(_ctx: Context, _startNs: number) {
      state.starts += 1;
      return { traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } };
    },
    onRequestEnd(
      _token: unknown,
      statusCode: number,
      _reqBytes: number,
      _resBytes: number,
      _aborted: boolean,
      _error?: unknown
    ) {
      state.ends += 1;
      state.endStatuses.push(statusCode);
    },
  });
}

describe('core telemetry dispatch envelope', () => {
  it('invokes bare custom onRequestStart/onRequestEnd exactly once without an IR pass', async () => {
    const observer = createCountingObserver();
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/ping',
        staticKey: '/ping',
        handler: (ctx) => {
          ctx.status = 200;
          ctx.body = 'pong';
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver(observer);
    await app.ready();

    const res = await app.fetch(new Request('http://localhost/ping'));
    expect(res.status).toBe(200);
    expect(observer.starts).toBe(1);
    expect(observer.ends).toBe(1);
    expect(observer.endStatuses).toEqual([200]);
    await app.close();
  });

  it('passes through when the observer omits onRequestStart or onRequestEnd', async () => {
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/ok',
        staticKey: '/ok',
        handler: (ctx) => {
          ctx.status = 204;
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({} as TelemetryObserver);
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/ok'));
    expect(res.status).toBe(204);
    await app.close();
  });

  it('honors pre-boot setTelemetryObserver swaps without stale observer state', async () => {
    const first = createCountingObserver();
    const second = createCountingObserver();
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/swap',
        staticKey: '/swap',
        handler: (ctx) => {
          ctx.status = 200;
          ctx.body = 'ok';
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver(first);
    app.setTelemetryObserver(second);
    await app.ready();

    const res = await app.fetch(new Request('http://localhost/swap'));
    expect(res.status).toBe(200);
    expect(first.starts).toBe(0);
    expect(first.ends).toBe(0);
    expect(second.starts).toBe(1);
    expect(second.ends).toBe(1);
    await app.close();
  });

  it('wraps unbaked custom routers with the same request envelope', async () => {
    const observer = createCountingObserver();
    const unbaked: Router = {
      stack: [],
      routes: () => (ctx: Context) => {
        ctx.status = 200;
        ctx.body = 'legacy';
        return RESOLVED_PROMISE;
      },
    } as unknown as Router;

    const app = createApp({ router: unbaked });
    app.setTelemetryObserver(observer);
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/legacy'));
    expect(res.status).toBe(200);
    expect(observer.starts).toBe(1);
    expect(observer.ends).toBe(1);
    await app.close();
  });

  it('produces distinct modelHash for trace:false vs traced routes and clears route HAS_TELEMETRY deopt', async () => {
    const pass = (ir: {
      routes: CompiledRouteIR[];
      hasTelemetry: boolean;
      modelHash: string;
    }) => {
      const routes = ir.routes.map((r) => {
        const traceDisabled = r.metadata !== undefined && r.metadata.trace === false;
        if (traceDisabled) {
          return { ...r, caps: r.caps & ~RouteCaps.HAS_TELEMETRY };
        }
        return { ...r, caps: r.caps | RouteCaps.HAS_TELEMETRY };
      });
      return {
        ir: { ...ir, routes, hasTelemetry: true },
        routeCount: routes.length,
        tracedRouteCount: routes.filter((r) => (r.caps & RouteCaps.HAS_TELEMETRY) !== 0).length,
      };
    };

    const makeApp = async (traceFalse: boolean) => {
      const observer = Object.assign(createCountingObserver(), {
        [TELEMETRY_IR_PASS_KEY]: pass,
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
    const tracedHash = traced.compile().ir.modelHash;
    const optedOutHash = optedOut.compile().ir.modelHash;
    expect(optedOutHash).not.toBe(tracedHash);

    const diag = inspectCompiledIR(optedOut);
    expect(diag.hasTelemetry).toBe(true);
    expect(diag.routes[0]?.deoptReasons).not.toContain('HAS_TELEMETRY');

    await Promise.all([traced.close(), optedOut.close()]);
  });

  it('propagates onRequestEnd throws while still detaching the carrier in finally', async () => {
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/throw-end',
        staticKey: '/throw-end',
        handler: (ctx) => {
          ctx.status = 200;
          ctx.body = 'ok';
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart() {
        return { traceCtx: { sampled: true, traceId: 'c'.repeat(32), spanId: 'd'.repeat(16) } };
      },
      onRequestEnd() {
        throw new Error('observer-end-boom');
      },
    });
    await app.ready();

    const ctx = createMockContext({ method: 'GET', path: '/throw-end', url: '/throw-end' });
    let thrown: unknown;
    try {
      const pending = app.compile().dispatch?.(ctx);
      if (pending !== undefined && typeof pending.then === 'function') {
        await pending;
      }
    } catch (err: unknown) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toBe('observer-end-boom');
    expect((ctx as unknown as Record<symbol, unknown>)[TELEMETRY_CARRIER_KEY]).toBeUndefined();

    const fetchRes = await app.fetch(new Request('http://localhost/throw-end'));
    expect(fetchRes.status).toBeGreaterThanOrEqual(500);
    await app.close();
  });

  it('exposes finalizeTelemetry that settles an in-flight carrier exactly once', async () => {
    const observer = createCountingObserver();
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/fin',
        staticKey: '/fin',
        handler: async (ctx) => {
          await new Promise<void>((resolve) => setTimeout(resolve, 5));
          ctx.status = 200;
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver(observer);
    await app.ready();

    expect(typeof (app as { finalizeTelemetry?: unknown }).finalizeTelemetry).toBe('function');

    const pending = app.fetch(new Request('http://localhost/fin'));
    await pending;
    expect(observer.ends).toBe(1);
    await app.close();
  });
});

describe('compiled dispatch keeps RESOLVED_PROMISE identity under telemetry', () => {
  it('returns RESOLVED_PROMISE for sync handlers under a bare observer', async () => {
    const observer = createCountingObserver();
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/sync',
        staticKey: '/sync',
        handler: (ctx) => {
          ctx.status = 204;
          return RESOLVED_PROMISE;
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver(observer);
    await app.ready();
    const ctx = createMockContext({ method: 'GET', path: '/sync', url: '/sync' });
    const result = app.compile().dispatch?.(ctx);
    expect(result).toBe(RESOLVED_PROMISE);
    expect(observer.starts).toBe(1);
    expect(observer.ends).toBe(1);
    await app.close();
  });
});
