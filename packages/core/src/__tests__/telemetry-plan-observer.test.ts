import { describe, expect, it } from 'vitest';
import { NextRushError } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { CURRENT_IR_SCHEMA_VERSION, RouteCaps, StageKind, tagStage } from '@nextrush/stage-meta';
import type { CompiledAppIR, CompiledRouteIR, GlobalStackStages, Middleware, StageIR } from '@nextrush/types';
import { assertIrSchema } from '../compiler/ir-schema';
import { runPlanObservers } from '../compiler/plan-builder';
import { telemetryPlanObserver } from '../compiler/telemetry-plan-observer';

function makeRoute(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  const handler: Middleware = () => RESOLVED_PROMISE;
  return {
    id: 2,
    method: 'GET',
    pattern: '/items',
    staticSegments: ['items'],
    params: [],
    isWildcard: false,
    allowHeader: 'GET, HEAD',
    caps: RouteCaps.NONE,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }],
    handler,
    autoHead: false,
    ...overrides,
  };
}

function makeIr(routes: readonly CompiledRouteIR[], fallbackStages: readonly StageIR[] = []): CompiledAppIR {
  return {
    irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    routes,
    fallbackStages,
    hasTelemetry: false,
    isProduction: false,
    strict: false,
    caseSensitive: false,
  };
}

function expectCode(fn: () => unknown, code: string, invariant?: string): NextRushError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(NextRushError);
    const nr = err as NextRushError;
    expect(nr.code).toBe(code);
    if (invariant !== undefined) {
      expect((nr.details as { invariant?: string } | undefined)?.invariant).toBe(invariant);
    }
    return nr;
  }
  throw new Error(`Expected NextRushError ${code}`);
}

describe('IR schema assertion', () => {
  it('throws NR_IR_SCHEMA_MISMATCH when irSchemaVersion differs from current', () => {
    const err = expectCode(
      () => assertIrSchema({ ...makeIr([]), irSchemaVersion: -1 as never }),
      'NR_IR_SCHEMA_MISMATCH'
    );
    expect(err.message).toContain(String(CURRENT_IR_SCHEMA_VERSION));
    expect(err.message).toContain('-1');
  });
});

describe('telemetryPlanObserver', () => {
  const emptyStack: GlobalStackStages = {
    guardPreStages: [],
    rootPreStages: [],
    postStages: [],
    fallbackStages: [],
  };

  it('no-ops when _telemetryObserver is absent or lacks observePlan and irPass', () => {
    const route = makeRoute();
    const s1 = runPlanObservers(makeIr([route]), [telemetryPlanObserver], {
      app: {},
      stackStages: emptyStack,
    });
    const s2 = runPlanObservers(makeIr([route]), [telemetryPlanObserver], {
      app: { _telemetryObserver: {} },
      stackStages: emptyStack,
    });
    expect(s1.ir.hasTelemetry).toBe(false);
    expect(s2.ir.hasTelemetry).toBe(false);
  });

  it('delegates directly to observePlan with receiver binding when provided', () => {
    const route = makeRoute();
    let seenTag: string | undefined;
    let seenRouteCount = -1;
    const obs = {
      tag: 'direct',
      observePlan(this: { tag: string }, b: { setHasTelemetry(v: boolean): void }, ctx: { routeCount: number }) {
        seenTag = this.tag;
        seenRouteCount = ctx.routeCount;
        b.setHasTelemetry(true);
      },
    };
    const sealed = runPlanObservers(makeIr([route]), [telemetryPlanObserver], {
      app: { _telemetryObserver: obs },
      stackStages: emptyStack,
    });
    expect(seenTag).toBe('direct');
    expect(seenRouteCount).toBe(1);
    expect(sealed.ir.hasTelemetry).toBe(true);
  });

  it('rejects immutable flag tampering, route drift, invalid metadata, and shrinking global stage lists from irPass', () => {
    const g0: StageIR = { kind: StageKind.BEFORE, name: 'g0', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const r0: StageIR = { kind: StageKind.BEFORE, name: 'r0', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const h: Middleware = () => RESOLVED_PROMISE;
    const route = makeRoute({ stages: [g0, r0, { kind: StageKind.HANDLER, name: 'h', fn: h }], handler: h });
    const stack: GlobalStackStages = {
      guardPreStages: [[g0]],
      rootPreStages: [r0],
      postStages: [],
      fallbackStages: [g0, r0],
    };

    expectCode(() => {
      runPlanObservers(makeIr([route], [g0, r0]), [telemetryPlanObserver], {
        app: { _telemetryObserver: { irPass: (ir: CompiledAppIR) => ({ ir: { ...ir, isProduction: true } }) } },
        stackStages: stack,
      });
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectCode(() => {
      runPlanObservers(makeIr([route], [g0, r0]), [telemetryPlanObserver], {
        app: {
          _telemetryObserver: {
            irPass: (ir: CompiledAppIR, _o: unknown, ss: GlobalStackStages) => ({
              ir,
              stackStages: { ...ss, guardPreStages: [] },
            }),
          },
        },
        stackStages: stack,
      });
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectCode(() => {
      runPlanObservers(makeIr([route], [g0, r0]), [telemetryPlanObserver], {
        app: {
          _telemetryObserver: {
            irPass: (ir: CompiledAppIR, _o: unknown, ss: GlobalStackStages) => ({
              ir,
              stackStages: { ...ss, fallbackStages: [] },
            }),
          },
        },
        stackStages: stack,
      });
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectCode(() => {
      runPlanObservers(makeIr([route], [g0, r0]), [telemetryPlanObserver], {
        app: { _telemetryObserver: { irPass: (ir: CompiledAppIR) => ({ ir: { ...ir, routes: [] } }) } },
        stackStages: stack,
      });
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectCode(() => {
      runPlanObservers(makeIr([route], [g0, r0]), [telemetryPlanObserver], {
        app: {
          _telemetryObserver: {
            irPass: (ir: CompiledAppIR) => ({
              ir: { ...ir, routes: [{ ...ir.routes[0]!, pattern: '/renamed' }] },
            }),
          },
        },
        stackStages: stack,
      });
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectCode(() => {
      runPlanObservers(makeIr([route], [g0, r0]), [telemetryPlanObserver], {
        app: {
          _telemetryObserver: {
            irPass: (ir: CompiledAppIR) => ({
              ir: { ...ir, routes: [{ ...ir.routes[0]!, metadata: 'not-an-object' as never }] },
            }),
          },
        },
        stackStages: stack,
      });
    }, 'NR_IR_INVARIANT_VIOLATION');
  });

  it('syncs guardPre, rootPre, post, fallback additions/wraps, route caps, executionTier, and trace:false', () => {
    const g0: StageIR = { kind: StageKind.BEFORE, name: 'g0', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const g0Wrap = tagStage(async (_c, next) => next(), StageKind.BEFORE);
    const addedPost: StageIR = { kind: StageKind.BEFORE, name: 'addedPost', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const addedFb: StageIR = { kind: StageKind.BEFORE, name: 'addedFb', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const h: Middleware = () => RESOLVED_PROMISE;
    const hWrap: Middleware = () => RESOLVED_PROMISE;

    const r1 = makeRoute({
      id: 2,
      pattern: '/a',
      stages: [g0, { kind: StageKind.HANDLER, name: 'h', fn: h }],
      handler: h,
    });
    const r2 = makeRoute({
      id: 3,
      pattern: '/b',
      stages: [g0, { kind: StageKind.HANDLER, name: 'h2', fn: h }],
      handler: h,
    });
    const r3 = makeRoute({
      id: 4,
      pattern: '/c',
      metadata: { trace: false },
      stages: [g0, { kind: StageKind.HANDLER, name: 'h3', fn: h }],
      handler: h,
    });
    const stack: GlobalStackStages = {
      guardPreStages: [[g0]],
      rootPreStages: [],
      postStages: [],
      fallbackStages: [g0],
    };

    const obs = {
      irPass(ir: CompiledAppIR, _o: unknown, ss: GlobalStackStages) {
        return {
          ir: {
            ...ir,
            hasTelemetry: true,
            routes: [
              {
                ...ir.routes[0]!,
                caps: RouteCaps.HAS_TELEMETRY,
                executionTier: 'tier1-direct' as const,
                stages: [{ ...g0, fn: g0Wrap }, { kind: StageKind.HANDLER, name: 'h', fn: hWrap }],
              },
              {
                ...ir.routes[1]!,
                metadata: { trace: false },
                stages: [{ ...g0, fn: g0Wrap }, ir.routes[1]!.stages[1]!],
              },
              {
                ...ir.routes[2]!,
                metadata: { trace: false },
                stages: [{ ...g0, fn: g0Wrap }, ir.routes[2]!.stages[1]!],
              },
            ],
          },
          stackStages: {
            guardPreStages: [[{ ...g0, fn: g0Wrap }]],
            rootPreStages: ss.rootPreStages,
            postStages: [addedPost],
            fallbackStages: [{ ...g0, fn: g0Wrap }, addedFb],
          },
        };
      },
    };

    const sealed = runPlanObservers(makeIr([r1, r2, r3], [g0]), [telemetryPlanObserver], {
      app: { _telemetryObserver: obs },
      stackStages: stack,
    });

    expect(sealed.ir.hasTelemetry).toBe(true);
    expect(sealed.stackStages.guardPreStages[0]![0]!.fn).toBe(g0Wrap);
    expect(sealed.stackStages.postStages).toHaveLength(1);
    expect(sealed.stackStages.postStages[0]!.name).toBe('addedPost');
    expect(sealed.stackStages.fallbackStages).toHaveLength(2);
    expect(sealed.stackStages.fallbackStages[1]!.name).toBe('addedFb');
    expect(sealed.ir.routes[0]!.caps & RouteCaps.HAS_TELEMETRY).toBe(RouteCaps.HAS_TELEMETRY);
    expect(sealed.ir.routes[0]!.executionTier).toBe('tier1-direct');
    expect(sealed.ir.routes[0]!.handler).toBe(hWrap);
    expect(sealed.ir.routes[1]!.metadata?.trace).toBe(false);
    expect(sealed.ir.routes[1]!.caps & RouteCaps.HAS_TELEMETRY).toBe(0);
    expect(sealed.ir.routes[2]!.metadata?.trace).toBe(false);
    expect(sealed.ir.routes[2]!.caps & RouteCaps.HAS_TELEMETRY).toBe(0);
  });

  it('deduplicates global pre-stage wrapping across routes and leaves non-pre handler wraps route-local', () => {
    const preFn = tagStage(async (_c, next) => next(), StageKind.BEFORE);
    const wrappedPreFn = tagStage(async (_c, next) => next(), StageKind.BEFORE);
    const preStage: StageIR = { kind: StageKind.BEFORE, name: 'pre', fn: preFn };
    const h: Middleware = () => RESOLVED_PROMISE;
    const hWrap: Middleware = () => RESOLVED_PROMISE;
    const r1 = makeRoute({ id: 2, pattern: '/one', stages: [preStage, { kind: StageKind.HANDLER, name: 'h', fn: h }], handler: h });
    const r2 = makeRoute({ id: 3, pattern: '/two', stages: [preStage, { kind: StageKind.HANDLER, name: 'h', fn: h }], handler: h });
    const stack: GlobalStackStages = {
      guardPreStages: [],
      rootPreStages: [preStage],
      postStages: [],
      fallbackStages: [preStage],
    };

    const obs = {
      irPass(ir: CompiledAppIR) {
        return {
          ir: {
            ...ir,
            fallbackStages: [{ ...preStage, fn: wrappedPreFn }],
            routes: [
              {
                ...ir.routes[0]!,
                stages: [{ ...preStage, fn: wrappedPreFn }, { kind: StageKind.HANDLER, name: 'h', fn: hWrap }],
              },
              {
                ...ir.routes[1]!,
                stages: [{ ...preStage, fn: wrappedPreFn }, ir.routes[1]!.stages[1]!],
              },
            ],
          },
        };
      },
    };

    const sealed = runPlanObservers(makeIr([r1, r2], [preStage]), [telemetryPlanObserver], {
      app: { _telemetryObserver: obs },
      stackStages: stack,
    });
    expect(sealed.stackStages.rootPreStages[0]!.fn).toBe(wrappedPreFn);
    expect(sealed.ir.routes[0]!.handler).toBe(hWrap);
    expect(sealed.ir.routes[1]!.handler).toBe(h);
  });
});
