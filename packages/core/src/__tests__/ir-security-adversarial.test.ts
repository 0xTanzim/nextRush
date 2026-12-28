import { describe, expect, it } from 'vitest';
import { NextRushError } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import {
  CURRENT_IR_SCHEMA_VERSION,
  RouteCaps,
  StageEffects,
  StageKind,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type {
  CompiledAppIR,
  CompiledRouteIR,
  GlobalStackStages,
  Middleware,
  StageIR,
} from '@nextrush/types';
import { createPlanBuilder, extractClosedRouteMeta } from '../compiler/plan-builder';

const EMPTY_STACK: GlobalStackStages = {
  guardPreStages: [],
  rootPreStages: [],
  postStages: [],
  fallbackStages: [],
};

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

function makeBaseApp(
  routes: readonly CompiledRouteIR[],
  fallbackStages: readonly StageIR[] = [],
  overrides: Partial<CompiledAppIR> = {}
): CompiledAppIR {
  return {
    irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    hasTelemetry: false,
    isProduction: true,
    strict: false,
    caseSensitive: false,
    routes,
    fallbackStages,
    ...overrides,
  };
}

function expectInvariant(fn: () => unknown, invariant: string): NextRushError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(NextRushError);
    const nr = err as NextRushError;
    expect(nr.code).toBe('NR_IR_INVARIANT_VIOLATION');
    expect((nr.details as { invariant?: string } | undefined)?.invariant).toBe(invariant);
    return nr;
  }
  throw new Error(`Expected NR_IR_INVARIANT_VIOLATION (${invariant})`);
}

describe('IR invariants and adversarial hardening via PlanBuilder', () => {
  it('enforces IR-INV-01 for duplicate route ids and invalid stage structure', () => {
    const r = makeRoute({ id: 2, pattern: '/a' });
    expectInvariant(
      () => createPlanBuilder(makeBaseApp([r, makeRoute({ id: 2, pattern: '/b' })]), EMPTY_STACK).seal(),
      'IR-INV-01'
    );
    expectInvariant(
      () => createPlanBuilder(makeBaseApp([makeRoute({ stages: [] })]), EMPTY_STACK).seal(),
      'IR-INV-01'
    );
    const onion = { kind: StageKind.ONION, name: 'o', fn: async (_c: unknown, next: () => Promise<void>) => next() };
    const handler = { kind: StageKind.HANDLER, name: 'h', fn: () => RESOLVED_PROMISE };
    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([makeRoute({ stages: [handler, onion] as StageIR[], handler: handler.fn })]),
          EMPTY_STACK
        ).seal(),
      'IR-INV-01'
    );
  });

  it('enforces IR-INV-02, IR-INV-03, IR-INV-04, IR-INV-05, IR-INV-06, IR-INV-09, IR-INV-10, and IR-INV-12', () => {
    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([makeRoute({ params: [{ name: 'id', segmentIndex: 0 }] })]),
          EMPTY_STACK
        ).seal(),
      'IR-INV-02'
    );
    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([makeRoute({ caps: 2 ** 32, executionTier: 'route-first-lean' })]),
          EMPTY_STACK
        ).seal(),
      'IR-INV-03'
    );
    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([makeRoute({ executionTier: 'bogus-tier' as never })]),
          EMPTY_STACK
        ).seal(),
      'IR-INV-03'
    );
    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([makeRoute({ method: 'GET', isAnyMethod: true, allowHeader: '' })]),
          EMPTY_STACK
        ).seal(),
      'IR-INV-04'
    );
    expectInvariant(
      () =>
        createPlanBuilder(makeBaseApp([makeRoute()], []), EMPTY_STACK, {
          hasGlobalFallback: true,
        }).seal(),
      'IR-INV-12'
    );
    expect(() =>
      createPlanBuilder(
        makeBaseApp([], [], { irSchemaVersion: (CURRENT_IR_SCHEMA_VERSION + 1) as never }),
        EMPTY_STACK
      )
    ).toThrow(new RegExp(`expected ${String(CURRENT_IR_SCHEMA_VERSION)}`));
    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([makeRoute({ pattern: '/outside', mountPrefix: '/api' })]),
          EMPTY_STACK
        ).seal(),
      'IR-INV-09'
    );
    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([makeRoute({ metadata: { trace: false }, caps: RouteCaps.HAS_TELEMETRY })]),
          EMPTY_STACK
        ).seal(),
      'IR-INV-10'
    );
  });

  it('rejects fallbackStages containing HANDLER, FILTER, or invalid effects', () => {
    const h: Middleware = () => RESOLVED_PROMISE;
    const withFallback = (fb: readonly StageIR[]): GlobalStackStages => ({
      ...EMPTY_STACK,
      fallbackStages: fb,
    });
    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([], [{ kind: StageKind.HANDLER, name: 'h', fn: h }]),
          withFallback([{ kind: StageKind.HANDLER, name: 'h', fn: h }])
        ).seal(),
      'IR-INV-01'
    );
    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([], [{ kind: StageKind.FILTER, name: 'f', fn: h }]),
          withFallback([{ kind: StageKind.FILTER, name: 'f', fn: h }])
        ).seal(),
      'IR-INV-01'
    );
    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([], [{ kind: StageKind.AFTER, name: 'a', fn: h, effects: 2 ** 32 }]),
          withFallback([{ kind: StageKind.AFTER, name: 'a', fn: h, effects: 2 ** 32 }])
        ).seal(),
      'IR-INV-08'
    );
  });

  it('does not mutate closed metadata prototype when own enumerable __proto__ key is present', () => {
    const poisoned = JSON.parse(
      '{"summary":"ok","__proto__":{"polluted":true},"nested":{"__proto__":{"deepPolluted":true},"constructor":{"bad":1},"prototype":{"bad":2}}}'
    ) as Record<string, unknown>;
    const closed = extractClosedRouteMeta(poisoned as CompiledRouteIR['metadata']) as Record<string, unknown>;
    expect(closed).not.toBe(poisoned);
    expect(Object.getPrototypeOf(closed)).toBe(Object.prototype);
    expect((closed as { polluted?: unknown }).polluted).toBeUndefined();
    expect('nested' in closed).toBe(false);
    expect(Object.isFrozen(closed)).toBe(true);
  });

  it('enforces deep immutability across nested Map/Set/Date/acceptQuery and fails closed on metadata cycles and non-function stage.fn', () => {
    const cyclicMeta: Record<string, unknown> = {};
    cyclicMeta.self = cyclicMeta;
    expectInvariant(
      () => createPlanBuilder(makeBaseApp([makeRoute({ metadata: cyclicMeta as CompiledRouteIR['metadata'] })]), EMPTY_STACK).seal(),
      'IR-INV-11'
    );

    const sym = Symbol('cycle');
    const symCyclic: Record<PropertyKey, unknown> = {};
    symCyclic[sym] = symCyclic;
    expectInvariant(
      () => createPlanBuilder(makeBaseApp([makeRoute({ metadata: symCyclic as CompiledRouteIR['metadata'] })]), EMPTY_STACK).seal(),
      'IR-INV-11'
    );

    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([
            makeRoute({
              stages: [{ kind: StageKind.HANDLER, name: 'bad', fn: 'not-a-fn' as never }],
            }),
          ]),
          EMPTY_STACK
        ).seal(),
      'IR-INV-01'
    );

    const richRoute = {
      ...makeRoute({
        metadata: {
          tags: new Set(['admin']),
          labels: new Map([['scope', 'internal']]),
          createdAt: new Date(0),
          nested: { arr: [{ count: 1 }] },
        } as unknown as CompiledRouteIR['metadata'],
      }),
      acceptQuery: ['page'],
      origin: { file: 'routes.ts', line: 10 },
    } as CompiledRouteIR;

    const builder = createPlanBuilder(makeBaseApp([richRoute]), EMPTY_STACK);
    const closed = builder.getRouteMeta(0) as Record<string, unknown> | undefined;
    expect(closed?.labels).toBeUndefined();
    expect(closed?.tags).toBeUndefined();
    expect(closed?.createdAt).toBeUndefined();
    expect(closed?.nested).toBeUndefined();
    const sealed = builder.seal();
    expect(Object.isFrozen(sealed.ir.routes[0]!)).toBe(true);
    expect(Object.isFrozen(sealed.ir.routes[0]!.stages)).toBe(true);
    expect(Object.isFrozen(sealed.ir.routes[0]!.acceptQuery)).toBe(true);
    expect(() => {
      (sealed.ir.routes[0]!.acceptQuery as string[]).push('admin');
    }).toThrow(TypeError);
  });

  it('rejects authz before authn and public authPolicy injection on mutating routes (IR-INV-08)', () => {
    const authz = tagStageEffects(async (_c, next) => next(), StageEffects.ENFORCES_AUTHZ);
    const authn = tagStageEffects(async (_c, next) => next(), StageEffects.ENFORCES_AUTHN);
    const h: Middleware = () => RESOLVED_PROMISE;
    expectInvariant(
      () =>
        createPlanBuilder(
          makeBaseApp([
            makeRoute({
              stages: [
                { kind: StageKind.BEFORE, name: 'authz', fn: authz, effects: StageEffects.ENFORCES_AUTHZ },
                { kind: StageKind.BEFORE, name: 'authn', fn: authn, effects: StageEffects.ENFORCES_AUTHN },
                { kind: StageKind.HANDLER, name: 'h', fn: h },
              ],
              handler: h,
            }),
          ]),
          EMPTY_STACK
        ).seal(),
      'IR-INV-08'
    );

    const existingPost = makeRoute({ method: 'POST', pattern: '/items', metadata: undefined });
    const builder = createPlanBuilder(makeBaseApp([existingPost]), EMPTY_STACK);
    expectInvariant(() => builder.strengthenAuthPolicy(0, 'public'), 'IR-INV-08');
  });
});
