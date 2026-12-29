import { appFetch } from './_test-fetch';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import * as typesExports from '@nextrush/types';
import type {
  CompiledRouteIR,
  Context,
  GlobalStackStages,
  Middleware,
  StageIR,
  TelemetryObserver,
} from '@nextrush/types';
import * as telemetryExports from '../index';
import { createTelemetry } from '../index';
import {
  applyTelemetryPlanObserver,
  type TelemetryPlanBuilderLike,
} from '../core/ir-pass';
import * as stageMetaExports from '@nextrush/stage-meta';
import { RouteCaps, StageKind, TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import { readActiveTraceId } from '@nextrush/errors';

describe('Single-owner TelemetryObserver and TELEMETRY_CARRIER_KEY contract', () => {
  it('removes TELEMETRY_CONTEXT_KEY and keeps @nextrush/types purely compile-time', () => {
    expect(Object.keys(typesExports)).toEqual([]);
    expect('TELEMETRY_CONTEXT_KEY' in typesExports).toBe(false);
    expect('TELEMETRY_CONTEXT_KEY' in telemetryExports).toBe(false);
    expect('TELEMETRY_CONTEXT_KEY' in stageMetaExports).toBe(false);
    expect(stageMetaExports.TELEMETRY_CARRIER_KEY).toBe(Symbol.for('nr.telemetryCarrier'));
  });

  it('exposes typed observePlan, shutdown, flush, and mountEndpoints hooks directly on TelemetryObserver without legacy irPass', () => {
    const tel = createTelemetry({ serviceName: 'typed-hooks' });
    const observer = tel.observer as unknown as Record<string, unknown>;
    expect(typeof observer.observePlan).toBe('function');
    expect('irPass' in observer).toBe(false);
    expect(typeof observer.shutdown).toBe('function');
    expect(typeof observer.flush).toBe('function');
    expect(typeof observer.mountEndpoints).toBe('function');
    expect(Object.getOwnPropertySymbols(tel.observer)).toEqual([]);
  });

  it('correlates active trace_id strictly from TELEMETRY_CARRIER_KEY and ignores removed legacy keys', () => {
    const activeCtx: Record<symbol, unknown> = {
      [TELEMETRY_CARRIER_KEY]: {
        token: {
          traceCtx: {
            traceId: '0123456789abcdef0123456789abcdef',
            spanId: '0123456789abcdef',
            traceFlags: 1,
            sampled: true,
          },
        },
      },
    };
    expect(readActiveTraceId(activeCtx)).toBe('0123456789abcdef0123456789abcdef');

    const legacyOnlyCtx: Record<symbol, unknown> = {
      [Symbol.for('nr.telemetry')]: {
        traceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        spanId: 'aaaaaaaaaaaaaaaa',
        traceFlags: 1,
        sampled: true,
      },
      [Symbol.for('nr.telemetryContext')]: {
        traceId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        spanId: 'bbbbbbbbbbbbbbbb',
        traceFlags: 1,
        sampled: true,
      },
    };
    expect(readActiveTraceId(legacyOnlyCtx)).toBeUndefined();
  });
});

describe('applyTelemetryPlanObserver route-local self-middleware elision', () => {
  function createHarness(options: {
    readonly trace?: false | string;
    readonly serverTiming?: boolean;
    readonly childStageSpansMode?: 'middleware-and-async' | 'all' | 'none';
  }) {
    const onStageStart = vi.fn(() => 'tok');
    const onStageEnd = vi.fn();
    const observer: TelemetryObserver = {
      onRequestStart: () => undefined,
      onRequestEnd: () => {},
      onStageStart,
      onStageEnd,
    };

    const selfCalls = vi.fn();
    const selfMw: Middleware = async (_ctx, next) => {
      selfCalls();
      await next();
    };
    Object.defineProperty(selfMw, 'telemetryObserver', {
      value: observer,
      enumerable: false,
      configurable: false,
    });

    const handlerFn: Middleware = async () => {};
    const selfStage: StageIR = {
      kind: StageKind.ONION,
      name: 'telemetry',
      fn: selfMw,
    } as StageIR;
    const handlerStage: StageIR = {
      kind: StageKind.HANDLER,
      name: 'handler',
      fn: handlerFn,
    } as StageIR;

    const route: CompiledRouteIR = {
      method: 'GET',
      pattern: '/items',
      caps: RouteCaps.HAS_TELEMETRY,
      executionTier: 'tier1-direct',
      stages: [selfStage, handlerStage],
    } as unknown as CompiledRouteIR;

    const stackStages: GlobalStackStages = {
      guardPreStages: [],
      rootPreStages: [],
      postStages: [],
      fallbackStages: [],
    };

    const observations = new Map<string, Middleware>();
    const builder: TelemetryPlanBuilderLike = {
      routes: [route],
      stackStages,
      getRouteMeta: () => (options.trace === undefined ? undefined : { trace: options.trace }),
      getRoutePreStageCount: () => 0,
      observeStage: (target, stageIdx, wrapperFn) => {
        const stage = route.stages[stageIdx];
        if (stage === undefined) return;
        const key = typeof target === 'object' ? `guard:${target.guardSegment}` : `${target}`;
        observations.set(
          `${key}:${stageIdx}`,
          wrapperFn(stage.fn, stage, stageIdx, route)
        );
      },
      setRouteTraceDisabled: () => {},
      setRouteCaps: () => {},
      setRouteExecutionTier: () => {},
      setHasTelemetry: () => {},
      setEnvelopeHooks: () => {},
    };

    applyTelemetryPlanObserver(builder, observer, {
      serverTiming: options.serverTiming,
      childStageSpansMode: options.childStageSpansMode,
    });

    const ctx = {
      [TELEMETRY_CARRIER_KEY]: {
        token: {
          traceCtx: {
            traceId: '0123456789abcdef0123456789abcdef',
            spanId: '0123456789abcdef',
            traceFlags: 1,
            sampled: true,
          },
        },
      },
    } as unknown as Context;

    return { selfCalls, onStageStart, onStageEnd, observations, ctx };
  }

  it('elides a route-local self-middleware stage on a traced route when serverTiming is false', async () => {
    const { selfCalls, onStageStart, onStageEnd, observations, ctx } = createHarness({
      serverTiming: false,
    });
    const observed = observations.get('0:0');
    expect(observed).toBeDefined();

    const next = vi.fn(async () => {});
    await observed!(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(selfCalls).not.toHaveBeenCalled();
    expect(onStageStart).not.toHaveBeenCalled();
    expect(onStageEnd).not.toHaveBeenCalled();
  });

  it('elides a route-local self-middleware stage when route trace is disabled and serverTiming is false', async () => {
    const { selfCalls, onStageStart, onStageEnd, observations, ctx } = createHarness({
      trace: false,
      serverTiming: false,
    });
    const observed = observations.get('0:0');
    expect(observed).toBeDefined();

    const next = vi.fn(async () => {});
    await observed!(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(selfCalls).not.toHaveBeenCalled();
    expect(onStageStart).not.toHaveBeenCalled();
    expect(onStageEnd).not.toHaveBeenCalled();
  });

  it('elides a route-local self-middleware stage even when childStageSpansMode is none', async () => {
    const { selfCalls, onStageStart, onStageEnd, observations, ctx } = createHarness({
      serverTiming: false,
      childStageSpansMode: 'none',
    });
    const observed = observations.get('0:0');
    expect(observed).toBeDefined();

    const next = vi.fn(async () => {});
    await observed!(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(selfCalls).not.toHaveBeenCalled();
    expect(onStageStart).not.toHaveBeenCalled();
    expect(onStageEnd).not.toHaveBeenCalled();
  });

  it('preserves a route-local self-middleware stage on traced routes when serverTiming is true', async () => {
    const { selfCalls, onStageStart, onStageEnd, observations, ctx } = createHarness({
      serverTiming: true,
    });
    const observed = observations.get('0:0');
    expect(observed).toBeDefined();

    const next = vi.fn(async () => {});
    await observed!(ctx, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(selfCalls).toHaveBeenCalledTimes(1);
    expect(onStageStart).toHaveBeenCalledTimes(1);
    expect(onStageEnd).toHaveBeenCalledTimes(1);
  });

  it('preserves a route-local self-middleware stage on trace-disabled routes when serverTiming is true', () => {
    const { observations } = createHarness({
      trace: false,
      serverTiming: true,
    });
    expect(observations.get('0:0')).toBeUndefined();
  });
});

describe('applyTelemetryPlanObserver shared global self-middleware elision', () => {
  it('reuses the same elided wrapper function identity for a shared originStageId across global segments', async () => {
    const observer: TelemetryObserver = {
      onRequestStart: () => undefined,
      onRequestEnd: () => {},
      onStageStart: () => 'tok',
      onStageEnd: () => {},
    };

    const selfCalls = vi.fn();
    const selfMw: Middleware = async (_ctx, next) => {
      selfCalls();
      await next();
    };
    Object.defineProperty(selfMw, 'telemetryObserver', {
      value: observer,
      enumerable: false,
      configurable: false,
    });

    const otherSelfMw: Middleware = async (_ctx, next) => {
      await next();
    };
    Object.defineProperty(otherSelfMw, 'telemetryObserver', {
      value: observer,
      enumerable: false,
      configurable: false,
    });

    const sharedStage: StageIR = {
      kind: StageKind.ONION,
      name: 'telemetry',
      fn: selfMw,
    } as StageIR;

    const distinctStage: StageIR = {
      kind: StageKind.ONION,
      name: 'telemetry-other',
      fn: otherSelfMw,
    } as StageIR;

    const stackStages: GlobalStackStages = {
      guardPreStages: [[sharedStage]],
      rootPreStages: [sharedStage],
      postStages: [distinctStage],
      fallbackStages: [sharedStage],
    };

    const originIds = new Map<string, number>([
      ['guard:0:0', 101],
      ['rootPre:0', 101],
      ['post:0', 202],
      ['fallback:0', 101],
    ]);

    const observed = new Map<string, Middleware>();
    const builder: TelemetryPlanBuilderLike = {
      routes: [],
      stackStages,
      getRouteMeta: () => undefined,
      getRoutePreStageCount: () => 0,
      observeStage: (target, stageIdx, wrapperFn) => {
        const key = typeof target === 'object' ? `guard:${target.guardSegment}` : `${target}`;
        const fullKey = `${key}:${stageIdx}`;
        const stage =
          typeof target === 'object'
            ? stackStages.guardPreStages[target.guardSegment]![stageIdx]!
            : target === 'rootPre'
              ? stackStages.rootPreStages[stageIdx]!
              : target === 'post'
                ? stackStages.postStages[stageIdx]!
                : stackStages.fallbackStages[stageIdx]!;
        const originStageId = originIds.get(fullKey)!;
        observed.set(fullKey, wrapperFn(stage.fn, stage, originStageId, undefined));
      },
      setRouteTraceDisabled: () => {},
      setRouteCaps: () => {},
      setRouteExecutionTier: () => {},
      setHasTelemetry: () => {},
      setEnvelopeHooks: () => {},
    };

    applyTelemetryPlanObserver(builder, observer, { serverTiming: false });

    const rootPreWrapped = observed.get('rootPre:0');
    const fallbackWrapped = observed.get('fallback:0');
    const guardWrapped = observed.get('guard:0:0');
    const postWrapped = observed.get('post:0');

    expect(rootPreWrapped).toBeDefined();
    expect(fallbackWrapped).toBe(rootPreWrapped);
    expect(guardWrapped).toBe(rootPreWrapped);
    expect(postWrapped).toBeDefined();
    expect(postWrapped).not.toBe(rootPreWrapped);

    const next = vi.fn(async () => {});
    await rootPreWrapped!({} as Context, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(selfCalls).not.toHaveBeenCalled();
  });

  it('compiles app.use(tel.middleware()) without IR-INV-12 and elides the shared middleware cleanly', async () => {
    const tel = createTelemetry({
      serviceName: 'shared-elision-compile',
      serverTiming: false,
    });
    const selfMw = tel.middleware();
    const app = createApp({ router: createRouter() });
    app.use(selfMw);
    app.get('/health', (ctx) => {
      ctx.json({ ok: true });
    });

    await app.ready();
    const compiled = app.compile();
    const { ir } = compiled;
    const preStages = ir.routes[0]?.stages ?? [];
    expect(ir.hasTelemetry).toBe(true);
    expect(ir.fallbackStages.length).toBeGreaterThan(0);
    expect(preStages.length).toBeGreaterThan(0);

    expect(preStages.some((s) => s.fn === selfMw)).toBe(false);
    expect(ir.fallbackStages.some((s) => s.fn === selfMw)).toBe(false);
    expect(preStages[0]?.fn).toBe(ir.fallbackStages[0]?.fn);

    const res = await appFetch(app, new Request('http://localhost/health'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await app.close();
  });
});
