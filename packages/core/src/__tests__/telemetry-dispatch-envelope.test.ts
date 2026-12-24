import { CURRENT_IR_SCHEMA_VERSION, INGRESS_TIME_KEY, RAW_ABORTED_KEY, RAW_CLOSE_TARGET_KEY, RAW_SIGNAL_KEY, RouteCaps, StageKind, type CompiledMatcher, type CompiledRouteIR, type Context, type HttpMethod, type Middleware, type RouteHandler, type Router, type TelemetryObserver } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Application, createApp } from '../application';
import {
  createTelemetryEnvelope,
  resetPartialObserverWarning,
} from '../compiler/telemetry-envelope';
import { inspectCompiledIR } from '../../../ax/src/compiled-ir';
import { createMockContext } from './_shared/create-mock-context';

const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');
const CAUGHT_ERROR_KEY = Symbol.for('nr.caughtError');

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
  it('invokes runInContext callback at most once and awaits its promise', async () => {
    const observer = createCountingObserver();
    let invocationCount = 0;
    let resolveInner!: () => void;
    let settled = false;
    const innerPromise = new Promise<void>((resolve) => {
      resolveInner = resolve;
    });
    const envelope = createTelemetryEnvelope({
      observer,
      isProduction: true,
      hooks: {
        runInContext(_token, run) {
          run();
          run();
          return RESOLVED_PROMISE;
        },
      },
    });
    const wrapped = envelope(() => {
      invocationCount += 1;
      return innerPromise;
    });
    const result = wrapped(createMockContext({ method: 'GET', path: '/', url: '/' }));
    result.then(() => {
      settled = true;
    });
    await Promise.resolve();

    expect(invocationCount).toBe(1);
    expect(settled).toBe(false);
    resolveInner();
    await result;
    expect(settled).toBe(true);
  });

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

  it('wraps option-differing unbaked mounted sub-routers with the same request envelope', async () => {
    const observer = createCountingObserver();
    const { INSPECT_PROVIDER } = await import('@nextrush/types');
    const emptyMatcher = () => ({ match: () => null, findAllowed: () => ({ allowed: [], allowHeader: '' }) });
    const parent: Router = {
      compileRoutes: () => [],
      compileMatcher: emptyMatcher,
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]: () => ({ data: { caseSensitive: false } }),
    } as unknown as Router;
    const unbakedChild: Router = {
      compileRoutes: () => [],
      compileMatcher: emptyMatcher,
      routes: () => (ctx: Context) => {
        ctx.status = 200;
        ctx.body = 'unbaked-child';
        return RESOLVED_PROMISE;
      },
      [INSPECT_PROVIDER]: () => ({ data: { caseSensitive: true } }),
    } as unknown as Router;

    const app = createApp({ router: parent });
    app.route('/Custom', unbakedChild);
    app.setTelemetryObserver(observer);
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/Custom/ping'));
    expect(res.status).toBe(200);
    expect(observer.starts).toBe(1);
    expect(observer.ends).toBe(1);
    await app.close();
  });

  it('clears route HAS_TELEMETRY deopt and route caps for trace:false vs traced routes', async () => {
    const pass = (ir: {
      irSchemaVersion: typeof CURRENT_IR_SCHEMA_VERSION;
      routes: CompiledRouteIR[];
      hasTelemetry: boolean;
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
        irPass: pass,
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

describe('telemetry envelope carrier lifecycle', () => {
  it('leaves synchronous errors for runner-managed finalization', () => {
    const ends: number[] = [];
    const envelope = createTelemetryEnvelope({
      observer: {
        onRequestStart: () => undefined,
        onRequestEnd(_token, status) {
          ends.push(status);
        },
      },
      runnerManagedErrors: true,
    });
    const ctx = createMockContext();
    const dispatch = envelope(() => {
      throw new Error('runner-managed-sync');
    });

    expect(() => dispatch(ctx)).toThrow('runner-managed-sync');
    expect(ends).toEqual([]);
    expect((ctx as unknown as Record<symbol, unknown>)[TELEMETRY_CARRIER_KEY]).toBeDefined();
  });

  it('finalizes with 499 when RAW_SIGNAL_KEY aborts before settlement', async () => {
    const ends: Array<{ status: number; aborted: boolean }> = [];
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/abort',
        staticKey: '/abort',
        handler: async (ctx) => {
          await new Promise<void>((resolve) => setTimeout(resolve, 30));
          ctx.status = 200;
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, status, _req, _res, aborted) {
        ends.push({ status, aborted });
      },
    });
    await app.ready();

    const ac = new AbortController();
    const ctx = createMockContext({ method: 'GET', path: '/abort', url: '/abort' });
    (ctx as unknown as Record<symbol, unknown>)[RAW_SIGNAL_KEY] = ac.signal;
    const pending = app.compile().dispatch?.(ctx);
    ac.abort();
    await pending;
    expect(ends.some((e) => e.status === 499 && e.aborted)).toBe(true);
    await app.close();
  });

  it('finalizes with 499 from RAW_CLOSE_TARGET_KEY close and detaches the listener', async () => {
    const ends: number[] = [];
    const listeners = new Map<string, Set<() => void>>();
    const closeTarget = {
      once(event: 'close', fn: () => void) {
        const set = listeners.get(event) ?? new Set();
        set.add(fn);
        listeners.set(event, set);
      },
      off(event: 'close', fn: () => void) {
        listeners.get(event)?.delete(fn);
      },
    };
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/close',
        staticKey: '/close',
        handler: async (ctx) => {
          await new Promise<void>((resolve) => setTimeout(resolve, 40));
          ctx.status = 200;
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, status) {
        ends.push(status);
      },
    });
    await app.ready();
    const ctx = createMockContext({ method: 'GET', path: '/close', url: '/close', signal: undefined });
    (ctx as unknown as Record<symbol, unknown>)[RAW_CLOSE_TARGET_KEY] = closeTarget;
    const pending = app.compile().dispatch?.(ctx);
    for (const fn of listeners.get('close') ?? []) fn();
    await pending;
    expect(ends).toContain(499);
    expect(listeners.get('close')?.size ?? 0).toBe(0);
    await app.close();
  });

  it('ignores close events after response finish or runner timeout', async () => {
    const endStatuses: number[] = [];
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/close-finished',
        handler: async (ctx) => {
          await new Promise<void>((resolve) => setTimeout(resolve, 5));
          ctx.status = 200;
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, status) {
        endStatuses.push(status);
      },
    });
    await app.ready();

    for (const timeout of [false, true]) {
      let onClose: (() => void) | undefined;
      const ctx = createMockContext({ method: 'GET', path: '/close-finished', url: '/close-finished' });
      (ctx as unknown as Record<symbol, unknown>)[RAW_CLOSE_TARGET_KEY] = {
        writableFinished: !timeout,
        once(_event: 'close', fn: () => void) {
          onClose = fn;
        },
        off() {
          onClose = undefined;
        },
      };
      if (timeout) (ctx as unknown as Record<symbol, unknown>)[Symbol.for('nr.timedOut')] = true;
      const pending = app.compile().dispatch?.(ctx);
      onClose?.();
      await pending;
      expect(endStatuses.at(-1)).toBe(200);
    }
    await app.close();
  });

  it('skips auto-finalize after claimOwnership until the owner settles the carrier', async () => {
    const ends: number[] = [];
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/owned',
        staticKey: '/owned',
        handler: (ctx) => {
          const carrier = (ctx as unknown as Record<symbol, { claimOwnership?: () => void }>)[
            TELEMETRY_CARRIER_KEY
          ];
          carrier?.claimOwnership?.();
          ctx.status = 201;
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, status) {
        ends.push(status);
      },
    });
    await app.ready();
    const ctx = createMockContext({ method: 'GET', path: '/owned', url: '/owned' });
    await app.compile().dispatch?.(ctx);
    expect(ends).toEqual([]);
    app.finalizeTelemetry(ctx, 201);
    expect(ends).toEqual([]);
    const carrier = (ctx as unknown as Record<symbol, { finalize?: (a: boolean, e?: unknown, s?: number) => void }>)[
      TELEMETRY_CARRIER_KEY
    ];
    carrier?.finalize?.(false, undefined, 201);
    expect(ends).toEqual([201]);
    carrier?.finalize?.(false, undefined, 500);
    expect(ends).toEqual([201]);
    await app.close();
  });

  it('does not emit a late 499 after claimOwnership when the owner settles via onRequestEnd', async () => {
    const ends: Array<{ status: number; aborted: boolean }> = [];
    const listeners = new Map<string, Set<() => void>>();
    const closeTarget = {
      once(event: 'close', fn: () => void) {
        const set = listeners.get(event) ?? new Set();
        set.add(fn);
        listeners.set(event, set);
      },
      off(event: 'close', fn: () => void) {
        listeners.get(event)?.delete(fn);
      },
      removeListener(event: 'close', fn: () => void) {
        listeners.get(event)?.delete(fn);
      },
    };
    let observer: TelemetryObserver | undefined;
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/stream-owned',
        staticKey: '/stream-owned',
        handler: (ctx) => {
          const carrier = (
            ctx as unknown as Record<
              symbol,
              { claimOwnership?: () => void; token?: unknown; observer?: TelemetryObserver }
            >
          )[TELEMETRY_CARRIER_KEY];
          carrier?.claimOwnership?.();
          observer?.onRequestEnd?.(carrier?.token, 200, 0, 12, false);
          ctx.status = 200;
        },
      },
    ]);
    const app = createApp({ router });
    observer = {
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, status, _req, _res, aborted) {
        ends.push({ status, aborted: aborted === true });
      },
    };
    app.setTelemetryObserver(observer);
    await app.ready();
    const ctx = createMockContext({ method: 'GET', path: '/stream-owned', url: '/stream-owned' });
    (ctx as unknown as Record<symbol, unknown>)[RAW_CLOSE_TARGET_KEY] = closeTarget;
    await app.compile().dispatch?.(ctx);
    for (const fn of [...(listeners.get('close') ?? [])]) fn();
    expect(ends).toEqual([{ status: 200, aborted: false }]);
    expect(listeners.get('close')?.size ?? 0).toBe(0);
    await app.close();
  });

  it('attaches unsampled carriers on TELEMETRY_CARRIER_KEY without disconnect listeners and finalizes once', async () => {
    const ends: number[] = [];
    const STREAM_OBSERVER_KEY = Symbol.for('nr.streamObs');
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/quiet',
        staticKey: '/quiet',
        handler: (ctx) => {
          const rec = ctx as unknown as Record<symbol, unknown>;
          expect(rec[TELEMETRY_CARRIER_KEY]).toBeDefined();
          expect(rec[STREAM_OBSERVER_KEY]).toBeDefined();
          expect(rec[TELEMETRY_CARRIER_KEY]).toBe(rec[STREAM_OBSERVER_KEY]);
          ctx.status = 204;
        },
      },
    ]);
    const app = createApp({ router });
    const mw = ((_ctx: Context, next?: () => Promise<void>) => (next ? next() : RESOLVED_PROMISE)) as Middleware;
    app.use(mw);
    app.setTelemetryObserver({
      onRequestStart: () => ({
        traceCtx: { sampled: false, traceId: '0'.repeat(32), spanId: '0'.repeat(16) },
      }),
      irPass: (ir) => ({
        ir,
        routeCount: 1,
        tracedRouteCount: 1,
        envelopeHooks: {
          isSampled: () => false,
        },
      }),
      onRequestEnd(_token, status) {
        ends.push(status);
      },
    });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/quiet'));
    expect(res.status).toBe(204);
    expect(ends).toEqual([204]);
    await app.close();
  });

  it('reads nr.caughtError for handled 5xx when finalizeTelemetry is called without error', async () => {
    const seen: unknown[] = [];
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/caught',
        staticKey: '/caught',
        handler: (ctx) => {
          const err = Object.assign(new Error('db down'), { code: 'UPSTREAM' });
          (ctx as unknown as Record<symbol, unknown>)[CAUGHT_ERROR_KEY] = err;
          ctx.status = 500;
          ctx.body = { error: true };
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, _status, _req, _res, _aborted, error) {
        seen.push(error);
      },
    });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/caught'));
    expect(res.status).toBe(500);
    expect(seen[0]).toMatchObject({ code: 'UPSTREAM' });
    await app.close();
  });

  it('honors INGRESS_TIME_KEY and RAW_ABORTED_KEY on sync sampled completion', async () => {
    const starts: number[] = [];
    const ends: Array<{ status: number; aborted: boolean }> = [];
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/ingress',
        staticKey: '/ingress',
        handler: (ctx) => {
          ctx.status = 200;
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart(_ctx, startNs) {
        starts.push(startNs);
        return { traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } };
      },
      onRequestEnd(_token, status, _req, _res, aborted) {
        ends.push({ status, aborted });
      },
    });
    await app.ready();
    const ctx = createMockContext({ method: 'GET', path: '/ingress', url: '/ingress', runtime: 'edge' as never });
    (ctx as unknown as Record<symbol, unknown>)[INGRESS_TIME_KEY] = 12.5;
    (ctx as unknown as Record<symbol, unknown>)[RAW_ABORTED_KEY] = true;
    await app.compile().dispatch?.(ctx);
    expect(starts[0]).toBe(12_500_000);
    expect(ends.some((e) => e.aborted && e.status === 499)).toBe(true);
    await app.close();
  });

  it('does not finalize an owner-settled stream again when the runner later reports an error', async () => {
    const ends: Array<{ status: number; error: unknown }> = [];
    let observer: TelemetryObserver | undefined;
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/owner-settled',
        staticKey: '/owner-settled',
        handler: (ctx) => {
          const carrier = (
            ctx as unknown as Record<
              symbol,
              { claimOwnership?: () => void; token?: unknown }
            >
          )[TELEMETRY_CARRIER_KEY];
          carrier?.claimOwnership?.();
          observer?.onRequestEnd?.(carrier?.token, 200, 0, 12, false);
          ctx.status = 200;
        },
      },
    ]);
    const app = createApp({ router });
    observer = {
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, status, _req, _res, _aborted, error) {
        ends.push({ status, error });
      },
    };
    app.setTelemetryObserver(observer);
    await app.ready();
    const ctx = createMockContext({ method: 'GET', path: '/owner-settled', url: '/owner-settled' });
    await app.compile().dispatch?.(ctx);
    app.finalizeTelemetry(ctx, 500, new Error('late runner error'));
    expect(ends).toEqual([{ status: 200, error: undefined }]);
    await app.close();
  });

  it('reports the declared request content length as request bytes on settlement', async () => {
    const seen: Array<{ reqBytes: number; resBytes: number }> = [];
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'POST',
        pattern: '/sized',
        staticKey: '/sized',
        handler: (ctx) => {
          ctx.status = 200;
          ctx.body = 'ok';
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, _status, reqBytes, resBytes) {
        seen.push({ reqBytes, resBytes });
      },
    });
    await app.ready();
    const ctx = createMockContext({
      method: 'POST',
      path: '/sized',
      url: '/sized',
      get: ((name: string) => (name === 'content-length' ? '42' : undefined)) as never,
    });
    await app.compile().dispatch?.(ctx);
    expect(seen).toEqual([{ reqBytes: 42, resBytes: 0 }]);
    await app.close();
  });

  it('settles telemetry exactly once when callback dispatch rejects through the fetch onError bypass', async () => {
    const ends: number[] = [];
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/callback-boom',
        staticKey: '/callback-boom',
        handler: async () => {
          throw new Error('boom');
        },
      },
    ]);
    const app = createApp({
      router,
      fetch: { onError: () => new Response('teapot', { status: 418 }) },
    });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, status) {
        ends.push(status);
      },
    });
    await app.ready();
    const dispatch = app.callback();
    const ctx = createMockContext({ method: 'GET', path: '/callback-boom', url: '/callback-boom' });
    await expect(dispatch(ctx)).rejects.toThrow('boom');
    expect(ends).toEqual([500]);
    await app.close();
  });

  it('passes through when the observer is missing onRequestEnd', async () => {
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/noop',
        staticKey: '/noop',
        handler: (ctx) => {
          ctx.status = 204;
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
    } as unknown as TelemetryObserver);
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/noop'));
    expect(res.status).toBe(204);
    await app.close();
  });

  it('records the runner-formatted 418 status when a subclass callback override runs through app.fetch', async () => {
    class SubApp extends Application {
      override callback() {
        return super.callback();
      }
    }
    const ends: number[] = [];
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/runner-callback',
        staticKey: '/runner-callback',
        handler: async () => {
          throw new Error('runner-boom');
        },
      },
    ]);
    const app = new SubApp({
      router,
      fetch: { onError: () => new Response('teapot', { status: 418 }) },
    });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, status) {
        ends.push(status);
      },
    });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/runner-callback'));
    expect(res.status).toBe(418);
    expect(ends).toEqual([418]);
    await app.close();
  });

  it('allows runner finalization after claimOwnership is followed by releaseOwnership', async () => {
    const ends: number[] = [];
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/abandon-stream',
        staticKey: '/abandon-stream',
        handler: async (ctx) => {
          const carrier = (
            ctx as unknown as Record<
              symbol,
              { claimOwnership?: () => void; releaseOwnership?: () => void }
            >
          )[TELEMETRY_CARRIER_KEY];
          carrier?.claimOwnership?.();
          carrier?.releaseOwnership?.();
          throw new Error('pre-write stream fail');
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd(_token, status) {
        ends.push(status);
      },
    });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/abandon-stream'));
    expect(res.status).toBe(500);
    expect(ends).toEqual([500]);
    await app.close();
  });

  it('settles telemetry exactly once when an SSE producer fails before the first write through app.fetch', async () => {
    const ends: number[] = [];
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/sse-fail',
        staticKey: '/sse-fail',
        handler: async (ctx) => {
          await ctx.sse(async () => {
            throw new Error('pre-write boom');
          });
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, status) {
        ends.push(status);
      },
    });
    await app.ready();
    const res = await app.fetch(new Request('http://localhost/sse-fail'));
    expect(res.status).toBe(500);
    expect(ends).toEqual([500]);
    await app.close();
  });

  it('restores close-target 499 disconnect tracking after releaseOwnership without double-attaching', async () => {
    const ends: Array<{ status: number; aborted: boolean }> = [];
    const listeners = new Set<() => void>();
    const closeTarget = {
      writableFinished: false,
      once(_event: 'close', fn: () => void) {
        listeners.add(fn);
      },
      off(_event: 'close', fn: () => void) {
        listeners.delete(fn);
      },
      removeListener(_event: 'close', fn: () => void) {
        listeners.delete(fn);
      },
    };
    let resolveHandler: (() => void) | undefined;
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/release-close',
        staticKey: '/release-close',
        handler: async (ctx) => {
          const carrier = (
            ctx as unknown as Record<
              symbol,
              { claimOwnership(): void; releaseOwnership(): void }
            >
          )[TELEMETRY_CARRIER_KEY];
          carrier.claimOwnership();
          expect(listeners.size).toBe(0);
          carrier.releaseOwnership();
          expect(listeners.size).toBe(1);
          carrier.releaseOwnership();
          expect(listeners.size).toBe(1);
          await new Promise<void>((resolve) => {
            resolveHandler = resolve;
          });
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, status, _req, _res, aborted) {
        ends.push({ status, aborted: aborted === true });
      },
    });
    await app.ready();
    const ctx = createMockContext({ method: 'GET', path: '/release-close', url: '/release-close' });
    (ctx as unknown as Record<symbol, unknown>)[RAW_CLOSE_TARGET_KEY] = closeTarget;
    const pending = app.compile().dispatch?.(ctx);
    await Promise.resolve();
    for (const fn of [...listeners]) fn();
    expect(ends).toEqual([{ status: 499, aborted: true }]);
    expect(listeners.size).toBe(0);
    resolveHandler?.();
    await pending;
    expect(ends).toEqual([{ status: 499, aborted: true }]);
    await app.close();
  });

  it('restores AbortSignal 499 tracking after releaseOwnership and skips unsampled requests', async () => {
    const ends: Array<{ status: number; aborted: boolean }> = [];
    const controller = new AbortController();
    let resolveHandler: (() => void) | undefined;
    const router = createCompiledRouterDouble([
      {
        id: 2,
        method: 'GET',
        pattern: '/release-abort',
        staticKey: '/release-abort',
        handler: async (ctx) => {
          const carrier = (
            ctx as unknown as Record<
              symbol,
              { claimOwnership(): void; releaseOwnership(): void }
            >
          )[TELEMETRY_CARRIER_KEY];
          carrier.claimOwnership();
          carrier.releaseOwnership();
          await new Promise<void>((resolve) => {
            resolveHandler = resolve;
          });
        },
      },
    ]);
    const app = createApp({ router });
    app.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: true, traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) } }),
      onRequestEnd(_token, status, _req, _res, aborted) {
        ends.push({ status, aborted: aborted === true });
      },
    });
    await app.ready();
    const ctx = createMockContext({ method: 'GET', path: '/release-abort', url: '/release-abort' });
    (ctx as unknown as Record<symbol, unknown>)[RAW_SIGNAL_KEY] = controller.signal;
    const pending = app.compile().dispatch?.(ctx);
    await Promise.resolve();
    controller.abort();
    expect(ends).toEqual([{ status: 499, aborted: true }]);
    resolveHandler?.();
    await pending;
    await app.close();

    const unsampledEnds: number[] = [];
    let addSpyCount = 0;
    const unsampledSignal = {
      aborted: false,
      addEventListener() {
        addSpyCount += 1;
      },
      removeEventListener() {},
    };
    const unsampledApp = createApp({
      router: createCompiledRouterDouble([
        {
          id: 3,
          method: 'GET',
          pattern: '/unsampled-release',
          staticKey: '/unsampled-release',
          handler: (c) => {
            const carrier = (
              c as unknown as Record<
                symbol,
                { claimOwnership(): void; releaseOwnership(): void }
              >
            )[TELEMETRY_CARRIER_KEY];
            carrier.claimOwnership();
            carrier.releaseOwnership();
            c.status = 204;
          },
        },
      ]),
    });
    unsampledApp.setTelemetryObserver({
      onRequestStart: () => ({ traceCtx: { sampled: false, traceId: '0'.repeat(32), spanId: '0'.repeat(16) } }),
      irPass: (ir) => ({
        ir,
        routeCount: 1,
        tracedRouteCount: 1,
        envelopeHooks: { isSampled: () => false },
      }),
      onRequestEnd(_token, status) {
        unsampledEnds.push(status);
      },
    });
    await unsampledApp.ready();
    const uCtx = createMockContext({ method: 'GET', path: '/unsampled-release', url: '/unsampled-release' });
    (uCtx as unknown as Record<symbol, unknown>)[RAW_SIGNAL_KEY] = unsampledSignal;
    await unsampledApp.compile().dispatch?.(uCtx);
    expect(addSpyCount).toBe(0);
    expect(unsampledEnds).toEqual([204]);
    await unsampledApp.close();
  });
});

describe('partial telemetry observer non-production warnings', () => {
  beforeEach(() => {
    resetPartialObserverWarning();
  });

  it('warns once in non-production when onRequestStart is missing and names the missing hook', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const inner = () => RESOLVED_PROMISE;
      const partial = { onRequestEnd() {} } as unknown as TelemetryObserver;
      expect(createTelemetryEnvelope({ observer: partial, isProduction: false })(inner)).toBe(inner);
      expect(createTelemetryEnvelope({ observer: partial, isProduction: false })(inner)).toBe(inner);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0] ?? '')).toContain('onRequestStart');
    } finally {
      warn.mockRestore();
    }
  });

  it('warns once in non-production when onRequestEnd is missing and names the missing hook', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const inner = () => RESOLVED_PROMISE;
      const partial = { onRequestStart: () => undefined } as unknown as TelemetryObserver;
      expect(createTelemetryEnvelope({ observer: partial, isProduction: false })(inner)).toBe(inner);
      expect(createTelemetryEnvelope({ observer: partial, isProduction: false })(inner)).toBe(inner);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0] ?? '')).toContain('onRequestEnd');
    } finally {
      warn.mockRestore();
    }
  });

  it('warns once in non-production when both hooks are missing and stays silent in production', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const inner = () => RESOLVED_PROMISE;
      const empty = {} as TelemetryObserver;
      expect(createTelemetryEnvelope({ observer: empty, isProduction: true })(inner)).toBe(inner);
      expect(warn).not.toHaveBeenCalled();

      expect(createTelemetryEnvelope({ observer: empty, isProduction: false })(inner)).toBe(inner);
      expect(createTelemetryEnvelope({ observer: empty, isProduction: false })(inner)).toBe(inner);
      expect(warn).toHaveBeenCalledTimes(1);
      const msg = String(warn.mock.calls[0]?.[0] ?? '');
      expect(msg).toContain('onRequestStart');
      expect(msg).toContain('onRequestEnd');
    } finally {
      warn.mockRestore();
    }
  });
});

describe('telemetry envelope runInContext async and rejection fidelity', () => {
  it('awaits async runInContext before finalizing and propagates rejections from the hook', async () => {
    const events: string[] = [];
    const observer: TelemetryObserver = {
      onRequestStart: () => ({ traceCtx: { sampled: true } }),
      onRequestEnd: (_token, _status, _reqBytes, _resBytes, _aborted, err) => {
        events.push(err ? `end:${(err as Error).message}` : 'end:ok');
      },
    };
    const envelope = createTelemetryEnvelope({
      observer,
      hooks: {
        isSampled: () => true,
        runInContext: (_token, fn) =>
          Promise.resolve()
            .then(() => {
              events.push('hook-before-inner');
              return fn();
            })
            .then(() => {
              events.push('hook-after-inner');
            }),
      },
    });
    const wrapped = envelope(async () => {
      events.push('inner');
    });
    const ctx = {
      method: 'GET',
      path: '/async-hook',
      status: 200,
      headers: {},
      state: {},
    } as unknown as Context;
    await wrapped(ctx);
    expect(events).toEqual(['hook-before-inner', 'inner', 'hook-after-inner', 'end:ok']);

    const rejectEvents: string[] = [];
    const rejectEnvelope = createTelemetryEnvelope({
      observer: {
        onRequestStart: () => ({ traceCtx: { sampled: true } }),
        onRequestEnd: (_token, _status, _reqBytes, _resBytes, _aborted, err) => {
          rejectEvents.push(err ? `end:${(err as Error).message}` : 'end:ok');
        },
      },
      hooks: {
        isSampled: () => true,
        runInContext: (_token, fn) =>
          Promise.resolve(fn()).then(() => {
            throw new Error('hook-boom');
          }),
      },
    });
    await expect(rejectEnvelope(async () => {})(ctx)).rejects.toThrow('hook-boom');
    expect(rejectEvents).toEqual(['end:hook-boom']);
  });
});
