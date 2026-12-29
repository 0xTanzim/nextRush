import { appFetch } from './_test-fetch';
import { createApp } from '@nextrush/core';
import { registerCompiler } from '@nextrush/core/compiler';
import { Service } from '@nextrush/di';

registerCompiler();
import { createRouter } from '@nextrush/router';
import { TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import type { PipelineStage, TelemetryObserver } from '@nextrush/types';
import {
  OBSERVE_ASYNC_FACTORY_KEY,
  OBSERVE_HANDLE_KEY,
  OBSERVE_MODULE_HANDLE_KEY,
  OBSERVE_RUN_SYNC_SPAN_KEY,
  OBSERVE_SAMPLED_CHECK_KEY,
  OBSERVE_TRACE_SERVICES_KEY,
  OBSERVE_TRACER_CLASS_KEY,
} from '@nextrush/stage-meta';
import { describe, expect, it, vi } from 'vitest';
import { Controller, Get, Module, SetMetadata, getControllerMetadata } from '../decorators';
import { ClassError } from '../errors';
import { registerControllers, registerModule, registerModuleAsync } from '../module-bootstrap';
import { GuardForbiddenError } from '../pipeline-stages';
import {
  METRIC_METADATA_KEY,
  Metric,
  NO_TRACE_METADATA_KEY,
  SPAN_METADATA_KEY,
  Span,
  type MetricMetadata,
  type SpanMetadata,
} from '../telemetry-decorators';
import { compileObservedClassRoute } from '../telemetry-stages';
import type { RouteContext } from '../types';
import { VALIDATION_ABORTED } from '../validation';

interface StageEvent {
  readonly phase: 'start' | 'end';
  readonly stage?: PipelineStage;
  readonly name?: string;
  readonly error?: unknown;
}

function createRecordingObserver() {
  const events: StageEvent[] = [];
  const metrics: { name: string; value: number; kind: string }[] = [];
  let seq = 0;

  const observer: TelemetryObserver = {
    onRequestStart: () => ({ traceCtx: { sampled: true } }),
    onStageStart: (_token, stage, name) => {
      const id = ++seq;
      events.push({ phase: 'start', stage, name });
      return id;
    },
    onStageEnd: (_token, _stageToken, error) => {
      events.push({ phase: 'end', error });
    },
    onRequestEnd: () => {},
    onMetricRecord: (name, value, kind) => {
      metrics.push({ name, value, kind });
    },
  };

  return { observer, events, metrics };
}

function makeFakeCtx(carrier?: { observer?: TelemetryObserver; token?: unknown }): RouteContext {
  const ctx: Record<PropertyKey, unknown> = {
    responded: false,
    status: 200,
    json: vi.fn((body: unknown, status = 200) => {
      ctx.responded = true;
      ctx.status = status;
      return new Response(JSON.stringify(body), { status });
    }),
  };
  if (carrier !== undefined) {
    ctx[TELEMETRY_CARRIER_KEY] = carrier;
  }
  return ctx as unknown as RouteContext;
}

describe('compileObservedClassRoute and Stage-3 telemetry decorator fallbacks', () => {
  it('exercises fallback observer, SuppressedError, empty slots, and Stage-3 decorator metadata', async () => {
    const onStageStart = vi.fn(() => 'st');
    const onStageEnd = vi.fn();
    const fallbackObserver: TelemetryObserver = {
      onRequestStart: () => 'req',
      onStageStart,
      onStageEnd,
      onRequestEnd: vi.fn(),
    };

    const handler = compileObservedClassRoute({
      controllerName: 'DirectCtrl',
      handlerName: 'act',
      routeMetadata: new Map(),
      compiledMiddlewares: [undefined as never],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [undefined as never],
      compiledFilters: [],
      runAction: () => {
        throw new Error('primary');
      },
      settle: (_ctx, v) => v,
      needsSlotArray: true,
      hasDisposers: true,
      createSlots: () => [undefined],
      disposeSlots: () => {
        throw new Error('disposal');
      },
      fullCtxSlotId: 0,
      shortCircuitErrors: false,
      needsErrorBoundary: true,
      compileTimeObserver: fallbackObserver,
    });

    const fakeCtx = makeFakeCtx();
    await expect(handler(fakeCtx)).rejects.toBeInstanceOf(SuppressedError);
    expect(onStageStart).toHaveBeenCalled();
    expect(onStageEnd).toHaveBeenCalled();

    const meta3: Record<PropertyKey, unknown> = {};
    class Stage3TelemetryCtrl {
      doWork(): { ok: boolean } {
        return { ok: true };
      }
    }
    const methodCtx = { kind: 'method' as const, name: 'doWork', metadata: meta3 };
    Span('s3.span', { kind: 'SERVER', attributes: { env: 'test' } })(
      Stage3TelemetryCtrl.prototype.doWork as never,
      methodCtx as never
    );
    Metric('s3_metric', { unit: 'ms' })(Stage3TelemetryCtrl.prototype.doWork as never, methodCtx as never);
    SetMetadata('custom', 123)(Stage3TelemetryCtrl.prototype.doWork as never, methodCtx as never);
    Get('/s3')(Stage3TelemetryCtrl.prototype.doWork as never, methodCtx as never);
    Controller('/s3-tel')(Stage3TelemetryCtrl as never, {
      kind: 'class',
      name: 'Stage3TelemetryCtrl',
      metadata: meta3,
    } as never);

    const s3Meta = getControllerMetadata(Stage3TelemetryCtrl);
    const s3Route = s3Meta?.routes.find((r) => r.handlerName === 'doWork');
    expect((s3Route?.metadata?.get(SPAN_METADATA_KEY) as SpanMetadata | undefined)?.name).toBe('s3.span');
    expect((s3Route?.metadata?.get(METRIC_METADATA_KEY) as MetricMetadata | undefined)?.name).toBe('s3_metric');
    expect(s3Route?.metadata?.get('custom')).toBe(123);

    expect(() =>
      Span('no-meta')(Stage3TelemetryCtrl.prototype.doWork as never, {
        kind: 'method',
        name: 'doWork',
      } as never)
    ).toThrow(ClassError);
  });

  it('covers direct fast-path sync, async, error, unsampled, @NoTrace, and counter/histogram metrics', async () => {
    const { observer, events, metrics } = createRecordingObserver();
    const meta = new Map<string | symbol, unknown>([
      [SPAN_METADATA_KEY, { name: 'orders.get', options: { kind: 'INTERNAL', attributes: { tier: 'fast' } } }],
      [METRIC_METADATA_KEY, { name: 'orders_total', options: { kind: 'counter', labels: { op: 'get' } } }],
    ]);

    const syncHandler = compileObservedClassRoute({
      controllerName: 'OrdersCtrl',
      handlerName: 'get',
      routeMetadata: meta,
      compiledMiddlewares: [],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [],
      compiledFilters: [],
      runAction: () => ({ id: 1 }),
      settle: (_ctx, v) => v,
      needsSlotArray: true,
      hasDisposers: false,
      createSlots: () => [undefined],
      disposeSlots: () => {},
      fullCtxSlotId: 0,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });

    const ctx = makeFakeCtx({ observer, token: { traceCtx: { sampled: true } } });
    expect(syncHandler(ctx)).toEqual({ id: 1 });
    expect(events.some((e) => e.phase === 'start' && e.stage === 'handler' && e.name === 'orders.get')).toBe(true);
    expect(metrics).toEqual([{ name: 'orders_total', value: 1, kind: 'counter' }]);

    const asyncHandler = compileObservedClassRoute({
      controllerName: 'OrdersCtrl',
      handlerName: 'getAsync',
      routeMetadata: new Map([[METRIC_METADATA_KEY, { name: 'orders_ms', options: { kind: 'histogram' } }]]),
      compiledMiddlewares: [],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [],
      compiledFilters: [],
      runAction: async () => ({ async: true }),
      settle: (_ctx, v) => v,
      needsSlotArray: false,
      hasDisposers: false,
      createSlots: () => [],
      disposeSlots: () => {},
      fullCtxSlotId: undefined,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });

    await expect(asyncHandler(ctx)).resolves.toEqual({ async: true });
    expect(metrics.some((m) => m.name === 'orders_ms' && m.kind === 'histogram')).toBe(true);

    const asyncRejectHandler = compileObservedClassRoute({
      controllerName: 'OrdersCtrl',
      handlerName: 'failAsync',
      routeMetadata: new Map(),
      compiledMiddlewares: [],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [],
      compiledFilters: [],
      runAction: async () => {
        throw new Error('async-boom');
      },
      settle: (_ctx, v) => v,
      needsSlotArray: false,
      hasDisposers: false,
      createSlots: () => [],
      disposeSlots: () => {},
      fullCtxSlotId: undefined,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });
    await expect(asyncRejectHandler(ctx)).rejects.toThrow('async-boom');

    const syncThrowHandler = compileObservedClassRoute({
      controllerName: 'OrdersCtrl',
      handlerName: 'failSync',
      routeMetadata: new Map(),
      compiledMiddlewares: [],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [],
      compiledFilters: [],
      runAction: () => {
        throw new Error('sync-boom');
      },
      settle: (_ctx, v) => v,
      needsSlotArray: false,
      hasDisposers: false,
      createSlots: () => [],
      disposeSlots: () => {},
      fullCtxSlotId: undefined,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });
    expect(() => syncThrowHandler(ctx)).toThrow('sync-boom');

    const noTraceHandler = compileObservedClassRoute({
      controllerName: 'OrdersCtrl',
      handlerName: 'quiet',
      routeMetadata: new Map([[NO_TRACE_METADATA_KEY, true]]),
      compiledMiddlewares: [],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [],
      compiledFilters: [],
      runAction: async () => 'quiet-ok',
      settle: (_ctx, v) => v,
      needsSlotArray: false,
      hasDisposers: false,
      createSlots: () => [],
      disposeSlots: () => {},
      fullCtxSlotId: undefined,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });
    await expect(noTraceHandler(ctx)).resolves.toBe('quiet-ok');

    const unsampledCtx = makeFakeCtx({ observer, token: { traceCtx: { sampled: false } } });
    const unsampledSync = compileObservedClassRoute({
      controllerName: 'OrdersCtrl',
      handlerName: 'unsampled',
      routeMetadata: new Map(),
      compiledMiddlewares: [],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [],
      compiledFilters: [],
      runAction: () => 'unsampled-ok',
      settle: (_ctx, v) => v,
      needsSlotArray: false,
      hasDisposers: false,
      createSlots: () => [],
      disposeSlots: () => {},
      fullCtxSlotId: undefined,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });
    expect(unsampledSync(unsampledCtx)).toBe('unsampled-ok');
  });

  it('covers observed pipeline stages: middlewares, guards, validators, interceptors, filters, disposal, and unsampled path', async () => {
    const { observer, events } = createRecordingObserver();
    const sampledCtx = () => makeFakeCtx({ observer, token: { traceCtx: { sampled: true } } });
    const unsampledCtx = () => makeFakeCtx({ observer, token: { traceCtx: { sampled: false } } });

    const disposed = vi.fn();
    const fullPipeline = compileObservedClassRoute({
      controllerName: 'PipelineCtrl',
      handlerName: 'run',
      routeMetadata: new Map([[METRIC_METADATA_KEY, { name: 'pipe_ms', options: { kind: 'histogram' } }]]),
      compiledMiddlewares: [async (_c, next) => next()],
      compiledGuards: [
        {
          name: 'AuthGuard',
          fn: () => true,
          needsSlots: false,
          effects: 0,
          securityCapabilities: [],
          denyStatus: 403,
        },
      ],
      compiledValidators: [async () => undefined],
      compiledInterceptors: [
        {
          name: 'WrapInterceptor',
          fn: async (_c, next) => {
            const val = await next();
            return { wrapped: val };
          },
          needsSlots: false,
        },
      ],
      compiledFilters: [],
      runAction: () => 'ok',
      settle: (_ctx, v) => v,
      needsSlotArray: true,
      hasDisposers: true,
      createSlots: () => ['slot'],
      disposeSlots: () => {
        disposed();
      },
      fullCtxSlotId: 0,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });

    await expect(fullPipeline(sampledCtx())).resolves.toEqual({ wrapped: 'ok' });
    await expect(fullPipeline(unsampledCtx())).resolves.toEqual({ wrapped: 'ok' });
    expect(disposed).toHaveBeenCalledTimes(2);
    expect(events.map((e) => e.stage).filter(Boolean)).toEqual(
      expect.arrayContaining([
        'middleware',
        'class.guard',
        'class.validate',
        'class.interceptor.before',
        'handler',
        'class.interceptor.after',
        'class.onRequestEnd',
      ])
    );

    const guardShortCircuit = compileObservedClassRoute({
      controllerName: 'GuardCtrl',
      handlerName: 'deny',
      routeMetadata: new Map(),
      compiledMiddlewares: [],
      compiledGuards: [
        {
          name: 'DenyGuard',
          fn: () => false,
          needsSlots: false,
          effects: 0,
          securityCapabilities: [],
          denyStatus: 403,
        },
      ],
      compiledValidators: [],
      compiledInterceptors: [],
      compiledFilters: [],
      runAction: () => 'never',
      settle: (_ctx, v) => v,
      needsSlotArray: false,
      hasDisposers: false,
      createSlots: () => [],
      disposeSlots: () => {},
      fullCtxSlotId: undefined,
      shortCircuitErrors: true,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });
    const denyRes = (await guardShortCircuit(sampledCtx())) as Response;
    expect(denyRes.status).toBe(403);

    const guardThrow = compileObservedClassRoute({
      controllerName: 'GuardCtrl',
      handlerName: 'denyThrow',
      routeMetadata: new Map(),
      compiledMiddlewares: [],
      compiledGuards: [
        {
          name: 'DenyGuard',
          fn: () => false,
          needsSlots: false,
          effects: 0,
          securityCapabilities: [],
          denyStatus: 403,
        },
      ],
      compiledValidators: [],
      compiledInterceptors: [],
      compiledFilters: [],
      runAction: () => 'never',
      settle: (_ctx, v) => v,
      needsSlotArray: false,
      hasDisposers: false,
      createSlots: () => [],
      disposeSlots: () => {},
      fullCtxSlotId: undefined,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });
    await expect(guardThrow(sampledCtx())).rejects.toBeInstanceOf(GuardForbiddenError);

    const validatorAbort = compileObservedClassRoute({
      controllerName: 'ValCtrl',
      handlerName: 'abort',
      routeMetadata: new Map(),
      compiledMiddlewares: [],
      compiledGuards: [],
      compiledValidators: [() => VALIDATION_ABORTED],
      compiledInterceptors: [],
      compiledFilters: [],
      runAction: () => 'never',
      settle: (_ctx, v) => v,
      needsSlotArray: false,
      hasDisposers: false,
      createSlots: () => [],
      disposeSlots: () => {},
      fullCtxSlotId: undefined,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });
    await expect(validatorAbort(sampledCtx())).resolves.toBeUndefined();

    const interceptorShortCircuit = compileObservedClassRoute({
      controllerName: 'IcCtrl',
      handlerName: 'short',
      routeMetadata: new Map(),
      compiledMiddlewares: [],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [{ name: '', fn: async () => 'cached', needsSlots: false }],
      compiledFilters: [],
      runAction: () => 'never',
      settle: (_ctx, v) => v,
      needsSlotArray: false,
      hasDisposers: false,
      createSlots: () => [],
      disposeSlots: () => {},
      fullCtxSlotId: undefined,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });
    await expect(interceptorShortCircuit(sampledCtx())).resolves.toBe('cached');

    const interceptorPreThrow = compileObservedClassRoute({
      controllerName: 'IcCtrl',
      handlerName: 'preThrow',
      routeMetadata: new Map(),
      compiledMiddlewares: [],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [
        {
          name: 'PreThrow',
          fn: async () => {
            throw new Error('before-next');
          },
          needsSlots: false,
        },
      ],
      compiledFilters: [],
      runAction: () => 'never',
      settle: (_ctx, v) => v,
      needsSlotArray: false,
      hasDisposers: false,
      createSlots: () => [],
      disposeSlots: () => {},
      fullCtxSlotId: undefined,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });
    await expect(interceptorPreThrow(sampledCtx())).rejects.toThrow('before-next');

    const interceptorPostThrow = compileObservedClassRoute({
      controllerName: 'IcCtrl',
      handlerName: 'postThrow',
      routeMetadata: new Map(),
      compiledMiddlewares: [],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [
        {
          name: 'PostThrow',
          fn: async (_c, next) => {
            await next();
            throw new Error('after-next');
          },
          needsSlots: false,
        },
      ],
      compiledFilters: [
        {
          name: 'CatchAll',
          catchTypes: [Error],
          invoke: (_err, c) => c.json({ caught: true }, 418),
          needsSlots: false,
        },
      ],
      runAction: () => 'ok',
      settle: (_ctx, v) => v,
      needsSlotArray: true,
      hasDisposers: true,
      createSlots: () => [undefined],
      disposeSlots: () => {},
      fullCtxSlotId: 0,
      shortCircuitErrors: false,
      needsErrorBoundary: true,
      compileTimeObserver: observer,
    });
    const filterRes = (await interceptorPostThrow(sampledCtx())) as Response;
    expect(filterRes.status).toBe(418);
    const unsampledFilterRes = (await interceptorPostThrow(unsampledCtx())) as Response;
    expect(unsampledFilterRes.status).toBe(418);

    let disposalCalls = 0;
    const disposalError = compileObservedClassRoute({
      controllerName: 'DispCtrl',
      handlerName: 'dispErr',
      routeMetadata: new Map(),
      compiledMiddlewares: [],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [],
      compiledFilters: [],
      runAction: (c) => c.json({ ok: true }, 200),
      settle: (_ctx, v) => v,
      needsSlotArray: true,
      hasDisposers: true,
      createSlots: () => [undefined],
      disposeSlots: () => {
        disposalCalls += 1;
        if (disposalCalls % 2 === 1) {
          throw new Error('cleanup-failed');
        }
      },
      fullCtxSlotId: 0,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      compileTimeObserver: observer,
    });
    const sCtx = sampledCtx();
    await expect(disposalError(sCtx)).rejects.toThrow('cleanup-failed');
    expect(sCtx.status).toBe(500);
    const uCtx = unsampledCtx();
    await expect(disposalError(uCtx)).rejects.toThrow('cleanup-failed');
    expect(uCtx.status).toBe(500);

    const unobservedFallback = vi.fn(() => 'fast-unobserved');
    const delegated = compileObservedClassRoute({
      controllerName: 'DelCtrl',
      handlerName: 'run',
      routeMetadata: new Map(),
      compiledMiddlewares: [async (_c, next) => next()],
      compiledGuards: [],
      compiledValidators: [],
      compiledInterceptors: [],
      compiledFilters: [],
      runAction: () => 'observed',
      settle: (_ctx, v) => v,
      needsSlotArray: false,
      hasDisposers: false,
      createSlots: () => [],
      disposeSlots: () => {},
      fullCtxSlotId: undefined,
      shortCircuitErrors: false,
      needsErrorBoundary: false,
      runUnobserved: unobservedFallback,
      compileTimeObserver: observer,
    });
    expect(delegated(unsampledCtx())).toBe('fast-unobserved');
    expect(unobservedFallback).toHaveBeenCalledTimes(1);
  });

  it('wires OBSERVE_HANDLE_KEY tracer registration and late telemetry IR rebinding in module-bootstrap', async () => {
    const syncSpans: string[] = [];
    const { observer } = createRecordingObserver();
    (observer as unknown as Record<symbol, unknown>)[OBSERVE_TRACE_SERVICES_KEY] = true;
    (observer as unknown as Record<symbol, unknown>)[OBSERVE_SAMPLED_CHECK_KEY] = () => true;
    (observer as unknown as Record<symbol, unknown>)[OBSERVE_RUN_SYNC_SPAN_KEY] = <T,>(
      name: string,
      fn: () => T
    ): T => {
      syncSpans.push(name);
      return fn();
    };

    class FakeTracer {
      readonly kind = 'fake';
    }

    @Service({ scope: 'request' })
    class LateTracedService {
      @Span('late.unitWork')
      work(): string {
        return 'done';
      }
    }

    @Controller('/late-unit')
    class LateUnitController {
      static readonly inject = [LateTracedService] as const;
      private readonly svc: LateTracedService;
      constructor(svc: LateTracedService) {
        this.svc = svc;
      }

      @Get('/ping')
      ping(): { out: string } {
        return { out: this.svc.work() };
      }
    }

    const app = createApp({ router: createRouter() });
    const fakeHandle = { [OBSERVE_TRACER_CLASS_KEY]: FakeTracer };
    app.capabilities.set(OBSERVE_HANDLE_KEY, fakeHandle);
    registerControllers(app, [LateUnitController], { providers: [LateTracedService] });
    app.setTelemetryObserver(observer);
    await app.ready();

    const res = await appFetch(app, new Request('http://localhost/late-unit/ping'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ out: 'done' });
    expect(syncSpans).toContain('late.unitWork');
    await app.close();

    const earlySpans: string[] = [];
    const earlyRec = createRecordingObserver();
    (earlyRec.observer as unknown as Record<symbol, unknown>)[OBSERVE_TRACE_SERVICES_KEY] = true;
    (earlyRec.observer as unknown as Record<symbol, unknown>)[OBSERVE_SAMPLED_CHECK_KEY] = () => true;
    (earlyRec.observer as unknown as Record<symbol, unknown>)[OBSERVE_RUN_SYNC_SPAN_KEY] = <T,>(
      name: string,
      fn: () => T
    ): T => {
      earlySpans.push(name);
      return fn();
    };
    const appEarly = createApp({ router: createRouter() });
    appEarly.setTelemetryObserver(earlyRec.observer);
    registerControllers(appEarly, [LateUnitController], { providers: [LateTracedService] });
    await appEarly.ready();

    const resEarly = await appFetch(appEarly, new Request('http://localhost/late-unit/ping'));
    expect(resEarly.status).toBe(200);
    expect(earlySpans).toContain('late.unitWork');
    await appEarly.close();

    const shutdown = vi.fn(async () => {});
    const modHandle = {
      observer: earlyRec.observer,
      shutdown,
      [OBSERVE_TRACER_CLASS_KEY]: FakeTracer,
    };

    class FakeObserveModule {}
    const syncObsMod = {
      module: FakeObserveModule,
      [OBSERVE_MODULE_HANDLE_KEY]: modHandle,
    };
    @Module({ controllers: [LateUnitController], providers: [LateTracedService] })
    class SyncAppModule {}

    const appMod = createApp({ router: createRouter() });
    registerModule(appMod, { module: SyncAppModule, imports: [syncObsMod as never] });
    await appMod.ready();
    await appMod.close();
    expect(shutdown).toHaveBeenCalledTimes(1);

    const asyncObsMod = {
      module: FakeObserveModule,
      [OBSERVE_ASYNC_FACTORY_KEY]: {
        inject: [],
        useFactory: async () => ({ enabled: true }),
        createHandle: () => modHandle,
      },
    };
    const appAsync = createApp({ router: createRouter() });
    await registerModuleAsync(appAsync, { module: SyncAppModule, imports: [asyncObsMod as never] });
    await appAsync.ready();
    await appAsync.close();
    expect(shutdown).toHaveBeenCalledTimes(2);
  });
});
