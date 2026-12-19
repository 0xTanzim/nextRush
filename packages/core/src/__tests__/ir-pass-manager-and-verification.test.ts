import { describe, expect, it } from 'vitest';
import { RouteCaps, StageKind, type CompiledAppIR, type CompiledRouteIR, type IrPass } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';
import { NextRushError } from '@nextrush/errors';
import { createApp } from '../application';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import { compileApp } from '../compiler/compile-app';
import { PASS_REGISTRY, runIrPasses } from '../compiler/pass-manager';
import { verifyIR } from '../compiler/verify-ir';

function makeValidRoute(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  const handler = () => RESOLVED_PROMISE;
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

function makeValidIR(overrides: Partial<CompiledAppIR> = {}): CompiledAppIR {
  return {
    irSchemaVersion: 1,
    routes: [makeValidRoute()],
    fallbackStages: [],
    hasTelemetry: false,
    isProduction: false,
    strict: false,
    caseSensitive: false,
    ...overrides,
  };
}

describe('Compiled application IR schema, PassManager, and structural verification', () => {
  it('stamps irSchemaVersion 1 on CompiledAppIR, omits eager modelHash, and compiles deterministically', () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.use(async (_ctx, next) => next());
    app.get('/health', (ctx) => {
      ctx.json({ ok: true });
    });
    app.get('/users/:id<int>', (ctx) => {
      ctx.json({ id: ctx.params.id });
    });

    const first = compileApp(app);
    const second = compileApp(app);

    expect(first.ir.irSchemaVersion).toBe(1);
    expect('modelHash' in first.ir).toBe(false);
    expect(second.ir.irSchemaVersion).toBe(1);
    expect(first.ir.routes.map((r) => ({ id: r.id, method: r.method, pattern: r.pattern, caps: r.caps, tier: r.executionTier }))).toEqual(
      second.ir.routes.map((r) => ({ id: r.id, method: r.method, pattern: r.pattern, caps: r.caps, tier: r.executionTier }))
    );
    expect(PASS_REGISTRY.some((p) => p.name === 'telemetry')).toBe(true);
  });

  it('sorts and executes passes deterministically by (order, registrationIndex)', () => {
    const trace: string[] = [];
    const passes: IrPass[] = [
      {
        name: 'late-b',
        order: 20,
        apply(ir) {
          trace.push('late-b');
          return { ir };
        },
      },
      {
        name: 'early',
        order: 5,
        apply(ir) {
          trace.push('early');
          return { ir };
        },
      },
      {
        name: 'late-a',
        order: 20,
        apply(ir) {
          trace.push('late-a');
          return { ir };
        },
      },
    ];

    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/ping', (ctx) => {
      ctx.json({ pong: true });
    });
    const ir = makeValidIR();
    const out = runIrPasses(ir, passes, {
      app,
      stackStages: {
        guardPreStages: [],
        rootPreStages: [],
        postStages: [],
        fallbackStages: [],
      },
    });

    expect(trace).toEqual(['early', 'late-b', 'late-a']);
    expect(out.ir.irSchemaVersion).toBe(1);
  });

  it('fails closed with NR_IR_SCHEMA_MISMATCH when irSchemaVersion is not 1', () => {
    const app = createApp({ router: createCompilableTestRouter() });
    const badIr = { ...makeValidIR(), irSchemaVersion: 99 } as unknown as CompiledAppIR;

    expect(() =>
      runIrPasses(badIr, [], {
        app,
        stackStages: {
          guardPreStages: [],
          rootPreStages: [],
          postStages: [],
          fallbackStages: [],
        },
      })
    ).toThrowError(NextRushError);

    try {
      runIrPasses(badIr, [], {
        app,
        stackStages: {
          guardPreStages: [],
          rootPreStages: [],
          postStages: [],
          fallbackStages: [],
        },
      });
    } catch (err) {
      expect((err as NextRushError).code).toBe('NR_IR_SCHEMA_MISMATCH');
    }
  });

  it('fails closed with NR_IR_PASS_FAILED when a pass throws and caches no partial dispatch plan', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/boom', (ctx) => {
      ctx.json({ ok: true });
    });
    app.setTelemetryObserver({
      onRequestStart: () => ({}),
      onRequestEnd: () => undefined,
      irPass: () => {
        throw new Error('synthetic telemetry pass failure');
      },
    });

    let caught: unknown;
    try {
      await app.ready();
      app.compile();
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('NR_IR_PASS_FAILED');
    expect((app as unknown as { _compiledApp?: unknown })._compiledApp).toBeUndefined();
  });

  it('verifies all 6 structural invariants on valid IR and rejects each deliberate invariant violation', () => {
    const valid = makeValidIR();
    expect(() => verifyIR(valid, { syncDispatchSafe: true, hasGlobalFallback: false })).not.toThrow();

    const assertViolation = (fn: () => void) => {
      let caught: unknown;
      try {
        fn();
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(NextRushError);
      expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
    };

    assertViolation(() =>
      verifyIR(
        makeValidIR({
          routes: [
            makeValidRoute({
              stages: [{ kind: StageKind.BEFORE, name: 'noHandler', fn: (_c, next) => next() }],
            }),
          ],
        })
      )
    );

    assertViolation(() =>
      verifyIR(
        makeValidIR({
          routes: [
            makeValidRoute({
              staticSegments: ['users', null],
              params: [{ name: 'id', segmentIndex: 5 }],
            }),
          ],
        })
      )
    );

    assertViolation(() =>
      verifyIR(
        makeValidIR({
          routes: [
            makeValidRoute({
              caps: RouteCaps.HAS_ONION_WRAPPER,
              executionTier: 'route-first-lean',
            }),
          ],
        })
      )
    );

    assertViolation(() =>
      verifyIR(
        makeValidIR({
          routes: [
            makeValidRoute({
              isAnyMethod: true,
              method: 'GET',
              allowHeader: '',
            }),
          ],
        })
      )
    );

    assertViolation(() =>
      verifyIR(makeValidIR({ hasTelemetry: true }), {
        syncDispatchSafe: true,
        hasGlobalFallback: false,
      })
    );

    assertViolation(() =>
      verifyIR({ ...makeValidIR(), irSchemaVersion: 2 as 1 })
    );
  });

  it('registers custom IR passes via app.addIrPass and rejects duplicate pass names', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/hello', (ctx) => ctx.json({ ok: true }));

    const order: string[] = [];
    app.addIrPass({
      name: 'test:second',
      order: 20,
      apply(ir) {
        order.push('second');
        return { ir };
      },
    });
    app.addIrPass({
      name: 'test:first',
      order: 10,
      apply(ir) {
        order.push('first');
        return { ir };
      },
    });

    let dupErr: unknown;
    try {
      app.addIrPass({
        name: 'test:first',
        order: 30,
        apply: (ir) => ({ ir }),
      });
    } catch (err) {
      dupErr = err;
    }
    expect(dupErr).toBeInstanceOf(NextRushError);
    expect((dupErr as NextRushError).code).toBe('NR_IR_PASS_FAILED');

    await app.ready();
    app.compile();
    expect(order).toEqual(['first', 'second']);
  });
});
