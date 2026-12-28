import { describe, expect, it } from 'vitest';
import { NextRushError } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { CURRENT_IR_SCHEMA_VERSION, RouteCaps, StageKind } from '@nextrush/stage-meta';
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

function expectCode(fn: () => unknown, code: string): NextRushError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(NextRushError);
    const nr = err as NextRushError;
    expect(nr.code).toBe(code);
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

  it('no-ops when _telemetryObserver is absent or lacks observePlan', () => {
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

  it('ignores retired irPass observers instead of diff-syncing them', () => {
    let called = false;
    const route = makeRoute();
    const sealed = runPlanObservers(makeIr([route]), [telemetryPlanObserver], {
      app: {
        _telemetryObserver: {
          irPass() {
            called = true;
            return { ir: { ...makeIr([route]), hasTelemetry: true } };
          },
        },
      },
      stackStages: emptyStack,
    });
    expect(called).toBe(false);
    expect(sealed.ir.hasTelemetry).toBe(false);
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
});
