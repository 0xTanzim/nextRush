import { afterEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_IR_SCHEMA_VERSION, StageKind } from '@nextrush/stage-meta';
import type { CompiledApp, CompiledRouteIR } from '@nextrush/types';
import { DeadlineScheduler } from '../deadline-scheduler';
import { buildNativeRouteTable } from '../native-routes';
import { settleDispatch, SETTLE_TURNS } from '../settle-dispatch';

describe('DeadlineScheduler disposal', () => {
  afterEach(() => vi.useRealTimers());

  it('cancels pending deadlines and can be reused after disposal', () => {
    vi.useFakeTimers();
    const scheduler = new DeadlineScheduler();
    const callback = vi.fn();

    scheduler.registerId(100, callback);
    scheduler.dispose();
    vi.advanceTimersByTime(200);
    expect(callback).not.toHaveBeenCalled();

    scheduler.registerId(10, callback);
    vi.advanceTimersByTime(10);
    expect(callback).toHaveBeenCalledOnce();
  });

  it('retire() lets active deadlines fire before disposing and disposes immediately when idle', () => {
    vi.useFakeTimers();
    const scheduler = new DeadlineScheduler();
    const disposeSpy = vi.spyOn(scheduler, 'dispose');
    const callback = vi.fn();

    scheduler.registerId(50, callback);
    scheduler.retire();
    expect(disposeSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(50);
    expect(callback).toHaveBeenCalledOnce();
    expect(disposeSpy).toHaveBeenCalledTimes(1);

    const idleScheduler = new DeadlineScheduler();
    const idleDisposeSpy = vi.spyOn(idleScheduler, 'dispose');
    idleScheduler.retire();
    expect(idleDisposeSpy).toHaveBeenCalledTimes(1);
  });

  it('invokes retire(onDrained) once for idle, drained, and manually disposed schedulers', () => {
    vi.useFakeTimers();

    const idle = new DeadlineScheduler();
    const idleDrained = vi.fn();
    expect(idle.retire(idleDrained)).toBe(true);
    expect(idleDrained).toHaveBeenCalledTimes(1);
    idle.dispose();
    expect(idleDrained).toHaveBeenCalledTimes(1);

    const active = new DeadlineScheduler();
    const activeDrained = vi.fn();
    const reg = active.register(100, () => {});
    expect(active.activeCount).toBe(1);
    expect(active.retire(activeDrained)).toBe(false);
    expect(activeDrained).not.toHaveBeenCalled();

    reg.cancel();
    expect(active.activeCount).toBe(0);
    expect(activeDrained).toHaveBeenCalledTimes(1);
    active.dispose();
    expect(activeDrained).toHaveBeenCalledTimes(1);

    const forced = new DeadlineScheduler();
    const forcedDrained = vi.fn();
    forced.register(100, () => {});
    expect(forced.retire(forcedDrained)).toBe(false);
    forced.dispose();
    expect(forcedDrained).toHaveBeenCalledTimes(1);
    forced.dispose();
    expect(forcedDrained).toHaveBeenCalledTimes(1);
  });

  it('exposes disposal for a route table that owns its scheduler', () => {
    const handler = () => Promise.resolve();
    const route: CompiledRouteIR = {
      id: 1,
      method: 'GET',
      pattern: '/items',
      staticSegments: ['items'],
      params: [],
      isWildcard: false,
      allowHeader: 'GET, HEAD',
      caps: 0,
      executionTier: 'route-first-lean',
      stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler as never }],
      handler: handler as never,
      autoHead: false,
    };
    const compiled = {
      ir: {
        routes: [route],
        fallbackStages: [],
        hasTelemetry: false,
        isProduction: true,
        strict: false,
        caseSensitive: false,
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      },
      matcher: null,
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: false,
      execute: async () => undefined,
      executeRoute: async () => undefined,
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    } satisfies CompiledApp;
    const table = buildNativeRouteTable(compiled, {
      makeContext: () => ({}) as never,
      onError: async () => new Response(null, { status: 500 }),
    });
    const disposeSpy = vi.spyOn(DeadlineScheduler.prototype, 'dispose');

    expect(table?.dispose).toBeTypeOf('function');
    table?.dispose?.();

    expect(disposeSpy).toHaveBeenCalledOnce();
    disposeSpy.mockRestore();
  });

  it('batches concurrent deferred settleDispatch deadlines and drains retire() cleanly across fast and timed-out requests', async () => {
    vi.useFakeTimers();
    const scheduler = new DeadlineScheduler();
    const onDrained = vi.fn();
    const fastCtx = { responded: false, status: 200 };
    const slowCtx = { responded: false, status: 200 };
    const sink = {
      flush: (_ctx: { responded: boolean; status: number }, value?: unknown) =>
        typeof value === 'string' ? value : 'ok',
      onError: () => 'err',
      onTimeout: () => 'timeout',
    };

    const fastPromise = settleDispatch(fastCtx, Promise.resolve('fast-ok'), sink, {
      scheduler,
      timeoutMs: 50,
      settleTurns: SETTLE_TURNS,
    });
    const slowPromise = settleDispatch(slowCtx, new Promise<string>(() => {}), sink, {
      scheduler,
      timeoutMs: 50,
      settleTurns: SETTLE_TURNS,
    });

    expect(scheduler.retire(onDrained)).toBe(false);
    expect(await fastPromise).toBe('fast-ok');
    expect(onDrained).not.toHaveBeenCalled();

    for (let i = 0; i <= SETTLE_TURNS + 2; i++) {
      await Promise.resolve();
    }
    expect(scheduler.activeCount).toBe(1);

    vi.advanceTimersByTime(50);
    expect(await slowPromise).toBe('timeout');
    expect(scheduler.activeCount).toBe(0);
    expect(onDrained).toHaveBeenCalledTimes(1);
  });
});
