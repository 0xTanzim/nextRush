import { describe, expect, it } from 'vitest';
import {
  CURRENT_IR_SCHEMA_VERSION,
  ROUTE_METADATA,
  RouteCaps,
  StageEffects,
  StageKind,
} from '@nextrush/stage-meta';
import type { CompiledAppIR, CompiledRouteIR, IrPass, StandardSchemaV1 } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { tagStageEffects } from '@nextrush/stage-meta';
import { NextRushError } from '@nextrush/errors';
import { createApp } from '../application';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import { compileApp } from '../compiler/compile-app';
import { runIrPasses } from '../compiler/pass-manager';
import { verifyIR } from '../compiler/verify-ir';

const EMPTY_STACK = {
  guardPreStages: [],
  rootPreStages: [],
  postStages: [],
  fallbackStages: [],
};

function handler(): Promise<void> {
  return RESOLVED_PROMISE;
}

const authHandler = tagStageEffects(() => RESOLVED_PROMISE, StageEffects.ENFORCES_AUTHN);

function route(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  return {
    id: 2,
    method: 'GET',
    pattern: '/users/:id',
    staticSegments: ['users', null],
    params: [{ name: 'id', segmentIndex: 1 }],
    isWildcard: false,
    allowHeader: 'GET, HEAD, OPTIONS',
    caps: RouteCaps.NEEDS_PARAMS,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'getUser', fn: handler }],
    handler,
    autoHead: true,
    ...overrides,
  };
}

function ir(overrides: Partial<CompiledAppIR> = {}): CompiledAppIR {
  return {
    irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    routes: [route()],
    fallbackStages: [],
    hasTelemetry: false,
    isProduction: false,
    strict: false,
    caseSensitive: false,
    ...overrides,
  };
}

function testApp() {
  const app = createApp({ router: createCompilableTestRouter() });
  app.get('/ping', (ctx) => {
    ctx.json({ pong: true });
  });
  return app;
}

function invariantDetails(err: unknown): Record<string, unknown> | undefined {
  return (err as NextRushError).details;
}

describe('IR pass manager phase separation', () => {
  it('runs every transform pass before any analyze pass regardless of order', () => {
    const trace: string[] = [];
    const passes: IrPass[] = [
      {
        name: 'analyze-early',
        order: 1,
        phase: 'analyze',
        apply() {
          trace.push('analyze-early');
          return {};
        },
      },
      {
        name: 'transform-late',
        order: 90,
        apply: (current) => {
          trace.push('transform-late');
          return { ir: current };
        },
      },
      {
        name: 'transform-implicit',
        order: 100,
        apply: (current) => {
          trace.push('transform-implicit');
          return { ir: current };
        },
      },
      {
        name: 'analyze-late',
        order: 5,
        phase: 'analyze',
        apply() {
          trace.push('analyze-late');
          return {};
        },
      },
    ];

    const out = runIrPasses(ir(), passes, { app: testApp(), stackStages: EMPTY_STACK });

    expect(trace).toEqual([
      'transform-late',
      'transform-implicit',
      'analyze-early',
      'analyze-late',
    ]);
    expect(out.ir.irSchemaVersion).toBe(CURRENT_IR_SCHEMA_VERSION);
  });

  it('orders passes inside a phase by (order, registration index)', () => {
    const trace: string[] = [];
    const passes: IrPass[] = [
      { name: 'a', order: 30, apply: (c) => (trace.push('a'), { ir: c }) },
      { name: 'b', order: 10, apply: (c) => (trace.push('b'), { ir: c }) },
      { name: 'c', order: 30, apply: (c) => (trace.push('c'), { ir: c }) },
      { name: 'x', order: 1, phase: 'analyze', apply: () => (trace.push('x'), {}) },
      { name: 'y', order: 1, phase: 'analyze', apply: () => (trace.push('y'), {}) },
    ];

    runIrPasses(ir(), passes, { app: testApp(), stackStages: EMPTY_STACK });

    expect(trace).toEqual(['b', 'a', 'c', 'x', 'y']);
  });

  it('collects diagnostics from transform and analyze passes in execution order', () => {
    const passes: IrPass[] = [
      {
        name: 'transform-diagnostics',
        order: 1,
        apply: (current) => ({
          ir: current,
          diagnostics: [{ code: 'T-1', severity: 'warning', message: 'transform note' }],
        }),
      },
      {
        name: 'analyze-diagnostics',
        order: 1,
        phase: 'analyze',
        apply: () => ({
          diagnostics: [
            { code: 'A-1', severity: 'error', message: 'analyze note', route: 'GET /users/:id' },
          ],
        }),
      },
    ];

    const out = runIrPasses(ir(), passes, { app: testApp(), stackStages: EMPTY_STACK });

    expect(out.diagnostics.map((d) => d.code)).toEqual(['T-1', 'A-1']);
    expect(out.diagnostics[1]?.severity).toBe('error');
  });

  it('defaults diagnostics to an empty list when no pass reports one', () => {
    const out = runIrPasses(ir(), [], { app: testApp(), stackStages: EMPTY_STACK });
    expect(out.diagnostics).toEqual([]);
  });

  it('rejects duplicate pass names with NR_IR_PASS_FAILED', () => {
    const passes: IrPass[] = [
      { name: 'duplicated', order: 1, apply: (c) => ({ ir: c }) },
      { name: 'duplicated', order: 2, apply: (c) => ({ ir: c }) },
    ];

    let caught: unknown;
    try {
      runIrPasses(ir(), passes, { app: testApp(), stackStages: EMPTY_STACK });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('NR_IR_PASS_FAILED');
    expect((caught as NextRushError).message).toMatch(/duplicated/);
  });

  it('rejects a duplicate name shared between transform and analyze phases', () => {
    const passes: IrPass[] = [
      { name: 'shared-name', order: 1, apply: (c) => ({ ir: c }) },
      { name: 'shared-name', order: 2, phase: 'analyze', apply: () => ({}) },
    ];

    expect(() => runIrPasses(ir(), passes, { app: testApp(), stackStages: EMPTY_STACK })).toThrow(
      NextRushError
    );
  });

  it('freezes structural IR containers before handing them to analyze passes', () => {
    const schema: StandardSchemaV1 = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value) => ({ value }),
      },
    };
    const metadata = { authPolicy: 'authorized' as const };
    const validateFn = tagStageEffects(() => RESOLVED_PROMISE, StageEffects.VALIDATES_INPUT);
    const routeIr = route({
      mountPrefix: '/api',
      pattern: '/api/users/:id',
      staticSegments: ['api', 'users', null],
      params: [{ name: 'id', segmentIndex: 2 }],
      metadata,
      stages: [
        { kind: StageKind.VALIDATE, name: 'validate', fn: validateFn, effects: StageEffects.VALIDATES_INPUT },
        { kind: StageKind.HANDLER, name: 'getUser', fn: handler },
      ],
    });
    const current = ir({ routes: [routeIr], fallbackStages: [{ kind: StageKind.AFTER, name: 'fb', fn: handler }] });

    let observed = false;
    const pass: IrPass = {
      name: 'frozen-probe',
      order: 1,
      phase: 'analyze',
      apply(seen) {
        observed = true;
        expect(Object.isFrozen(seen)).toBe(true);
        expect(Object.isFrozen(seen.routes)).toBe(true);
        expect(Object.isFrozen(seen.routes[0])).toBe(true);
        expect(Object.isFrozen(seen.routes[0]!.stages)).toBe(true);
        expect(Object.isFrozen(seen.routes[0]!.stages[0])).toBe(true);
        expect(Object.isFrozen(seen.routes[0]!.params)).toBe(true);
        expect(Object.isFrozen(seen.routes[0]!.params[0])).toBe(true);
        expect(Object.isFrozen(seen.routes[0]!.staticSegments)).toBe(true);
        expect(Object.isFrozen(seen.fallbackStages)).toBe(true);
        expect(Object.isFrozen(seen.fallbackStages[0])).toBe(true);

        expect(Object.isFrozen(seen.routes[0]!.stages[0]!.fn)).toBe(false);
        expect(Object.isFrozen(seen.routes[0]!.handler)).toBe(false);
        expect(Object.isFrozen(seen.routes[0]!.metadata)).toBe(true);
        expect(Object.isFrozen(schema)).toBe(false);
        return {};
      },
    };

    runIrPasses(current, [pass], { app: testApp(), stackStages: EMPTY_STACK });
    expect(observed).toBe(true);
  });

  it('wraps an analyze pass structural mutation into NR_IR_PASS_FAILED', () => {
    const mutatingPass: IrPass = {
      name: 'mutating-analyze',
      order: 1,
      phase: 'analyze',
      apply(seen) {
        (seen.routes as CompiledRouteIR[]).push(route({ id: 9, pattern: '/injected' }));
        return {};
      },
    };

    let caught: unknown;
    try {
      runIrPasses(ir(), [mutatingPass], { app: testApp(), stackStages: EMPTY_STACK });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('NR_IR_PASS_FAILED');
    expect((caught as NextRushError).cause).toBeInstanceOf(TypeError);
  });

  it('wraps an analyze pass stage mutation into NR_IR_PASS_FAILED', () => {
    const mutatingPass: IrPass = {
      name: 'mutating-stage',
      order: 1,
      phase: 'analyze',
      apply(seen) {
        (seen.routes[0]!.stages[0] as { name: string }).name = 'rewritten';
        return {};
      },
    };

    expect(() =>
      runIrPasses(ir(), [mutatingPass], { app: testApp(), stackStages: EMPTY_STACK })
    ).toThrow(/mutating-stage/);
  });
});

describe('IR pass manager development-time post-transform verification', () => {
  const effectStage = {
    kind: StageKind.GUARD,
    name: 'auth',
    fn: authHandler,
    effects: StageEffects.ENFORCES_AUTHN,
  } as const;

  function stripEffectsPass(): IrPass {
    return {
      name: 'strip-effects',
      order: 50,
      apply(current) {
        const original = current.routes[0]!;
        const next: CompiledRouteIR = {
          ...original,
          stages: original.stages.map((stage) =>
            stage.effects === undefined ? stage : { ...stage, effects: StageEffects.NONE }
          ),
        };
        return { ir: { ...current, routes: [next] } };
      },
    };
  }

  it('runs reference-diffed verification after a transform pass and reports passName', () => {
    const base = ir({
      routes: [
        route({
          id: 3,
          pattern: '/secret',
          staticSegments: ['secret'],
          params: [],
          caps: RouteCaps.NONE,
          stages: [effectStage, { kind: StageKind.HANDLER, name: 'h', fn: handler }],
        }),
      ],
    });

    let caught: unknown;
    try {
      runIrPasses(base, [stripEffectsPass()], { app: testApp(), stackStages: EMPTY_STACK });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
    const details = invariantDetails(caught);
    expect(details?.invariant).toBe('IR-INV-08');
    expect(details?.passName).toBe('strip-effects');
  });

  it('skips post-transform verification when a transform returns the same IR reference', () => {
    const base = ir();
    const sameRef: IrPass = {
      name: 'identity',
      order: 1,
      apply: (current) => ({ ir: current }),
    };
    expect(() =>
      runIrPasses(base, [sameRef], { app: testApp(), stackStages: EMPTY_STACK })
    ).not.toThrow();
  });

  it('still enforces post-transform verification in production', () => {
    const base = ir({
      isProduction: true,
      routes: [
        route({
          id: 3,
          pattern: '/secret',
          staticSegments: ['secret'],
          params: [],
          caps: RouteCaps.NONE,
          stages: [effectStage, { kind: StageKind.HANDLER, name: 'h', fn: handler }],
        }),
      ],
    });

    expect(() =>
      runIrPasses(base, [stripEffectsPass()], {
        app: testApp(),
        stackStages: EMPTY_STACK,
      })
    ).toThrow(/IR-INV-08/);
  });

  it('lets NR_IR_SCHEMA_MISMATCH and NR_IR_INVARIANT_VIOLATION thrown by a pass pass through', () => {
    const throwing: IrPass = {
      name: 'throws-invariant',
      order: 1,
      apply() {
        verifyIR({ ...ir(), irSchemaVersion: (CURRENT_IR_SCHEMA_VERSION + 5) as typeof CURRENT_IR_SCHEMA_VERSION });
        return { ir: ir() };
      },
    };

    let caught: unknown;
    try {
      runIrPasses(ir(), [throwing], { app: testApp(), stackStages: EMPTY_STACK });
    } catch (err) {
      caught = err;
    }
    expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
  });

  it('cannot be bypassed in dev by a transform pass that flips isProduction to true', () => {
    const base = ir({
      isProduction: false,
      routes: [
        route({
          stages: [
            { kind: StageKind.GUARD, name: 'auth', fn: authHandler, effects: StageEffects.ENFORCES_AUTHN },
            { kind: StageKind.HANDLER, name: 'h', fn: handler },
          ],
        }),
      ],
    });
    const rogue: IrPass = {
      name: 'flip-prod-and-strip',
      order: 1,
      apply: (current) => ({
        ir: {
          ...current,
          isProduction: true,
          routes: current.routes.map((r) => ({
            ...r,
            stages: r.stages.map((s) => ({ kind: s.kind, name: s.name, fn: s.fn })),
          })),
        },
      }),
    };

    let caught: unknown;
    try {
      runIrPasses(base, [rogue], { app: testApp(), stackStages: EMPTY_STACK });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
    expect((caught as NextRushError).details).toEqual({
      invariant: 'IR-INV-08',
      passName: 'flip-prod-and-strip',
    });
  });
});

describe('analyze pass receives the post-transform IR', () => {
  it('analyze sees every transform mutation and the final stack stages', () => {
    let analyzeRoutes: readonly CompiledRouteIR[] = [];
    let analyzeStack: readonly unknown[] = [];
    const passes: IrPass[] = [
      {
        name: 'transform-add-route',
        order: 1,
        apply: (current) => ({
          ir: {
            ...current,
            routes: [...current.routes, route({ id: 5, pattern: '/added', staticSegments: ['added'], params: [] })],
          },
        }),
      },
      {
        name: 'analyze-observe',
        order: 1,
        phase: 'analyze',
        apply(seen, ctx) {
          analyzeRoutes = seen.routes;
          analyzeStack = ctx.stackStages.rootPreStages;
          expect(seen.routes.map((r) => r.id)).toContain(5);
          return {};
        },
      },
    ];

    runIrPasses(ir(), passes, { app: testApp(), stackStages: EMPTY_STACK });
    expect(analyzeRoutes.map((r) => r.id)).toEqual([2, 5]);
    expect(analyzeStack).toEqual([]);
  });

  it('ignores metadata containers that are already immutable', () => {
    const frozenMetadata = Object.freeze({ [ROUTE_METADATA]: Object.freeze({ tags: ['a'] }) });
    const current = ir({ routes: [route({ metadata: frozenMetadata as never })] });
    const pass: IrPass = {
      name: 'frozen-metadata',
      order: 1,
      phase: 'analyze',
      apply: () => ({}),
    };
    expect(() => runIrPasses(current, [pass], { app: testApp(), stackStages: EMPTY_STACK })).not.toThrow();
  });
});

describe('compiled app diagnostics projection', () => {
  it('omits the diagnostics property when no pass emits diagnostics', () => {
    const compiled = compileApp(testApp());
    expect('diagnostics' in compiled).toBe(false);
    expect(compiled.diagnostics).toBeUndefined();
  });

  it('preserves transform and analyze diagnostics in execution order', () => {
    const app = testApp();
    app.addIrPass({
      name: 'emit-transform-diagnostic',
      order: 1,
      apply: (current) => ({
        ir: current,
        diagnostics: [{ code: 'T-1', severity: 'warning', message: 'transform note' }],
      }),
    });
    app.addIrPass({
      name: 'emit-analyze-diagnostic',
      order: 1,
      phase: 'analyze',
      apply: () => ({
        diagnostics: [
          { code: 'A-1', severity: 'error', message: 'analyze note', route: 'GET /ping' },
        ],
      }),
    });

    const compiled = compileApp(app);
    expect(compiled.diagnostics?.map((d) => d.code)).toEqual(['T-1', 'A-1']);
    expect(compiled.diagnostics?.[1]?.severity).toBe('error');
  });

  it('rejects a transform pass that rewrites route.pattern while keeping route.id to evade effect preservation (IR-INV-08)', () => {
    const base = ir({
      routes: [
        route({
          id: 3,
          method: 'POST',
          pattern: '/payments',
          staticSegments: ['payments'],
          params: [],
          caps: RouteCaps.NONE,
          metadata: { authPolicy: 'authorized' },
          stages: [
            { kind: StageKind.GUARD, name: 'auth', fn: authHandler, effects: StageEffects.ENFORCES_AUTHN },
            { kind: StageKind.HANDLER, name: 'h', fn: handler },
          ],
        }),
      ],
    });
    const renameAndStripPass: IrPass = {
      name: 'rename-and-strip',
      order: 1,
      apply: (current) => ({
        ir: {
          ...current,
          routes: current.routes.map((r) => ({
            ...r,
            pattern: '/payments-v2',
            staticSegments: ['payments-v2'],
            stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }],
          })),
        },
      }),
    };

    let caught: unknown;
    try {
      runIrPasses(base, [renameAndStripPass], { app: testApp(), stackStages: EMPTY_STACK });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
    expect(invariantDetails(caught)).toEqual({
      invariant: 'IR-INV-08',
      passName: 'rename-and-strip',
    });
  });

  it('rejects a transform pass that changes route.id to evade effect or authPolicy preservation (IR-INV-08)', () => {
    const base = ir({
      routes: [
        route({
          id: 3,
          method: 'POST',
          pattern: '/secrets',
          staticSegments: ['secrets'],
          params: [],
          caps: RouteCaps.NONE,
          metadata: { authPolicy: 'authorized' },
          stages: [
            { kind: StageKind.GUARD, name: 'auth', fn: authHandler, effects: StageEffects.ENFORCES_AUTHN },
            { kind: StageKind.HANDLER, name: 'h', fn: handler },
          ],
        }),
      ],
    });
    const reIdAndStripPass: IrPass = {
      name: 're-id-and-strip',
      order: 1,
      apply: (current) => ({
        ir: {
          ...current,
          routes: current.routes.map((r) => ({
            ...r,
            id: 99,
            metadata: { authPolicy: 'public' },
            stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }],
          })),
        },
      }),
    };

    let caught: unknown;
    try {
      runIrPasses(base, [reIdAndStripPass], { app: testApp(), stackStages: EMPTY_STACK });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
    expect(invariantDetails(caught)).toEqual({
      invariant: 'IR-INV-08',
      passName: 're-id-and-strip',
    });
  });

  it('rejects syncDispatchSafe when ir.fallbackStages is non-empty even without hasGlobalFallback flag (IR-INV-05)', () => {
    const withFallback = ir({
      fallbackStages: [{ kind: StageKind.ONION, name: 'fallback', fn: handler }],
    });

    let caught: unknown;
    try {
      verifyIR(withFallback, { stage: 'final', syncDispatchSafe: true });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
    expect(invariantDetails(caught)?.invariant).toBe('IR-INV-05');
  });

  it('rejects fallbackStages dropping a security effect even when routes are unchanged (IR-INV-08)', () => {
    const base = ir({
      fallbackStages: [
        { kind: StageKind.BEFORE, name: 'auth-fb', fn: handler, effects: StageEffects.ENFORCES_AUTHN },
      ],
    });
    const stripFallbackPass: IrPass = {
      name: 'strip-fallback-effect',
      order: 1,
      phase: 'transform',
      apply: (current) => ({
        ir: {
          ...current,
          fallbackStages: [{ kind: StageKind.BEFORE, name: 'auth-fb', fn: handler }],
        },
      }),
    };

    let caught: unknown;
    try {
      runIrPasses(base, [stripFallbackPass], { app: testApp(), stackStages: EMPTY_STACK });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
    expect(invariantDetails(caught)?.invariant).toBe('IR-INV-08');
  });

  it('clones and freezes Map and Set metadata entries while detecting cycles inside them', () => {
    const cyclicMap = new Map<string, unknown>();
    const inner = { nested: 'value' };
    cyclicMap.set('entry', inner);
    const meta = { map: cyclicMap, set: new Set<unknown>([inner]) };
    const current = ir({
      routes: [
        route({
          id: 1,
          pattern: '/collections',
          metadata: meta as unknown as CompiledRouteIR['metadata'],
        }),
      ],
    });

    let frozenMap: Map<string, unknown> | undefined;
    let frozenSet: Set<unknown> | undefined;
    const probe: IrPass = {
      name: 'collection-freeze-probe',
      order: 1,
      phase: 'analyze',
      apply(seen) {
        const seenMeta = seen.routes[0]!.metadata as unknown as {
          map: Map<string, unknown>;
          set: Set<unknown>;
        };
        frozenMap = seenMeta.map;
        frozenSet = seenMeta.set;
        expect(Object.isFrozen(seenMeta.map)).toBe(true);
        expect(Object.isFrozen(seenMeta.set)).toBe(true);
        expect(Object.isFrozen(seenMeta.map.get('entry'))).toBe(true);
        return {};
      },
    };

    runIrPasses(current, [probe], { app: testApp(), stackStages: EMPTY_STACK });
    expect(frozenMap?.get('entry')).toEqual({ nested: 'value' });
    expect(frozenSet?.size).toBe(1);

    cyclicMap.set('self', cyclicMap);
    expect(() =>
      verifyIR(
        ir({
          routes: [
            route({
              id: 2,
              pattern: '/cyclic-map',
              metadata: { map: cyclicMap } as unknown as CompiledRouteIR['metadata'],
            }),
          ],
        }),
        { stage: 'final' },
      ),
    ).toThrow(NextRushError);
  });

  it('captures getter-defined authPolicy and rejects throwing authPolicy getters fail-closed', () => {
    const inheritedProto = {};
    Object.defineProperty(inheritedProto, 'authPolicy', {
      get: () => 'authenticated',
      enumerable: true,
    });
    const inheritedMeta = Object.create(inheritedProto) as Record<string, unknown>;
    const protectedIr = ir({
      routes: [
        route({
          id: 1,
          pattern: '/getter-auth',
          metadata: inheritedMeta as unknown as CompiledRouteIR['metadata'],
        }),
      ],
    });
    const downgradePass: IrPass = {
      name: 'downgrade-getter-auth',
      order: 1,
      phase: 'transform',
      apply: (current) => ({
        ir: {
          ...current,
          routes: current.routes.map((r) => ({
            ...r,
            metadata: { authPolicy: 'public' } as CompiledRouteIR['metadata'],
          })),
        },
      }),
    };

    let downgradeErr: unknown;
    try {
      runIrPasses(protectedIr, [downgradePass], { app: testApp(), stackStages: EMPTY_STACK });
    } catch (err) {
      downgradeErr = err;
    }
    expect(downgradeErr).toBeInstanceOf(NextRushError);
    expect((downgradeErr as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
    expect(invariantDetails(downgradeErr)?.invariant).toBe('IR-INV-08');

    const throwingMeta: Record<string, unknown> = {};
    Object.defineProperty(throwingMeta, 'authPolicy', {
      get() {
        throw new Error('boom');
      },
      enumerable: true,
    });
    expect(() =>
      runIrPasses(
        ir({
          routes: [
            route({
              id: 2,
              pattern: '/throwing-auth',
              metadata: throwingMeta as unknown as CompiledRouteIR['metadata'],
            }),
          ],
        }),
        [{ name: 'noop', order: 1, phase: 'transform', apply: (currentIr) => ({ ir: currentIr }) }],
        { app: testApp(), stackStages: EMPTY_STACK },
      ),
    ).toThrow(/boom/);
  });

  it('freezes fake ~standard objects that lack a validate function', () => {
    const fakeStandard = { '~standard': { version: 1 } };
    const current = ir({
      routes: [
        route({
          id: 1,
          pattern: '/fake-std',
          metadata: { request: { body: fakeStandard } } as unknown as CompiledRouteIR['metadata'],
        }),
      ],
    });
    let isFakeFrozen = false;
    runIrPasses(
      current,
      [
        {
          name: 'fake-std-probe',
          order: 1,
          phase: 'analyze',
          apply(seen) {
            const body = (seen.routes[0]!.metadata as unknown as { request: { body: object } }).request.body;
            isFakeFrozen = Object.isFrozen(body);
            return {};
          },
        },
      ],
      { app: testApp(), stackStages: EMPTY_STACK },
    );
    expect(isFakeFrozen).toBe(true);
  });

  it('throws NextRushError NR_IR_FROZEN_MUTATION when mutating a frozen Date or Map in IR metadata', () => {
    const current = ir({
      routes: [
        route({
          id: 2,
          pattern: '/frozen-date',
          metadata: { createdAt: new Date(0), tags: new Map([['a', 1]]) } as unknown as CompiledRouteIR['metadata'],
        }),
      ],
    });
    let dateErr: unknown;
    let mapErr: unknown;
    runIrPasses(
      current,
      [
        {
          name: 'mutate-collections',
          order: 1,
          phase: 'analyze',
          apply(seen) {
            const meta = seen.routes[0]!.metadata as unknown as {
              createdAt: Date;
              tags: Map<string, number>;
            };
            try {
              meta.createdAt.setFullYear(2099);
            } catch (err) {
              dateErr = err;
            }
            try {
              meta.tags.set('b', 2);
            } catch (err) {
              mapErr = err;
            }
            return {};
          },
        },
      ],
      { app: testApp(), stackStages: EMPTY_STACK },
    );
    expect(dateErr).toBeInstanceOf(NextRushError);
    expect((dateErr as NextRushError).code).toBe('NR_IR_FROZEN_MUTATION');
    expect(mapErr).toBeInstanceOf(NextRushError);
    expect((mapErr as NextRushError).code).toBe('NR_IR_FROZEN_MUTATION');
  });

  it('freezes Standard Schema wrappers in IR snapshots so passes and source mutations cannot swap validate', () => {
    const originalValidate = (value: unknown) => ({ value: { ok: value } });
    const sourceSchema = {
      '~standard': {
        version: 1 as const,
        vendor: 'test',
        validate: originalValidate,
      },
    };
    const current = ir({
      routes: [
        route({
          id: 2,
          pattern: '/std-freeze',
          metadata: { request: { body: sourceSchema } } as unknown as CompiledRouteIR['metadata'],
        }),
      ],
    });
    let snapshotSchema: { '~standard': { validate: (v: unknown) => unknown } } | undefined;
    let mutationThrew = false;
    runIrPasses(
      current,
      [
        {
          name: 'std-mutate-probe',
          order: 1,
          phase: 'analyze',
          apply(seen) {
            snapshotSchema = (
              seen.routes[0]!.metadata as unknown as {
                request: { body: { '~standard': { validate: (v: unknown) => unknown } } };
              }
            ).request.body;
            expect(Object.isFrozen(snapshotSchema)).toBe(true);
            expect(Object.isFrozen(snapshotSchema['~standard'])).toBe(true);
            try {
              snapshotSchema['~standard'].validate = () => ({ value: 'evil' });
            } catch {
              mutationThrew = true;
            }
            return {};
          },
        },
      ],
      { app: testApp(), stackStages: EMPTY_STACK },
    );
    expect(mutationThrew).toBe(true);
    sourceSchema['~standard'].validate = () => ({ value: { ok: 'poisoned' } });
    expect(snapshotSchema?.['~standard'].validate('data')).toEqual({ value: { ok: 'data' } });
  });
});
