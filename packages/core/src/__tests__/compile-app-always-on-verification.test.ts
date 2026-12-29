import { appFetch } from './_shared/test-fetch';
import { describe, expect, it } from 'vitest';
import { CURRENT_IR_SCHEMA_VERSION, RouteCaps, StageEffects, StageKind } from '@nextrush/stage-meta';
import type { CompiledRouteIR } from '@nextrush/types';
import { tagStageEffects } from '@nextrush/stage-meta';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { NextRushError } from '@nextrush/errors';
import { createApp } from '../application';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import { compileApp } from '../compiler/compile-app';
import { registerCompiler } from '../compiler/index';
import { createPlanBuilder } from '../compiler/plan-builder';

registerCompiler();

function handler(): Promise<void> {
  return RESOLVED_PROMISE;
}

function misalignedRoute(): CompiledRouteIR {
  return {
    id: 500,
    method: 'GET',
    pattern: '/outside/thing',
    mountPrefix: '/api',
    staticSegments: ['outside', 'thing'],
    params: [],
    isWildcard: false,
    allowHeader: 'GET',
    caps: RouteCaps.NONE,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'injected', fn: handler }],
    handler,
    autoHead: false,
  };
}

function buildAppWithMisalignedRoute(env: 'development' | 'production') {
  const router = createCompilableTestRouter();
  const originalCompileRoutes = router.compileRoutes.bind(router);
  router.compileRoutes = () => [...originalCompileRoutes(), misalignedRoute()];
  const app = createApp({ router, env });
  app.get('/api/ok', (ctx) => {
    ctx.json({ ok: true });
  });
  return { app, router };
}

describe('compileApp verifies the compiled IR always, before building the dispatch plan', () => {
  for (const isProduction of [false, true]) {
    const env = isProduction ? 'production' : 'development';
    it(`fails closed on an invariant violation with isProduction=${String(isProduction)}`, () => {
      const { app } = buildAppWithMisalignedRoute(env);

      let caught: unknown;
      try {
        compileApp(app);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(NextRushError);
      expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
      expect((caught as NextRushError).details?.invariant).toBe('IR-INV-09');
    });

    it(`builds the dispatch plan only after verification passes with isProduction=${String(isProduction)}`, () => {
      const { app } = buildAppWithMisalignedRoute(env);
      let matcherRequests = 0;
      const originalCompileMatcher = app.router!.compileMatcher.bind(app.router);
      (app.router as unknown as { compileMatcher: unknown }).compileMatcher = (
        routes: readonly CompiledRouteIR[]
      ) => {
        matcherRequests++;
        return originalCompileMatcher(routes);
      };

      expect(() => compileApp(app)).toThrow(NextRushError);
      expect(matcherRequests).toBe(0);
    });
  }

  it('returns a compiled app for valid IR in production without dev-only checks', () => {
    const router = createCompilableTestRouter();
    const prod = createApp({ router, env: 'production' });
    prod.get('/health', (ctx) => {
      ctx.json({ ok: true });
    });

    const compiled = compileApp(prod);
    expect(compiled.ir.isProduction).toBe(true);
    expect(compiled.syncDispatchSafe).toBe(true);
  });

  it('verifies trace opt-out routes end-to-end during compile', async () => {
    const router = createCompilableTestRouter();
    const instance = createApp({ router });
    instance.get('/traced', (ctx) => {
      ctx.json({ ok: true });
    });

    await instance.ready();
    const compiled = compileApp(instance);
    expect(
      compiled.ir.routes.every((r) =>
        r.metadata?.trace === false ? (r.caps & RouteCaps.HAS_TELEMETRY) === 0 : true
      )
    ).toBe(true);
  });

  it('preserves stage effects in production when an observer wraps a guarded stage', () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router, env: 'production' });
    const guard = tagStageEffects(async (_ctx, next) => {
      await next();
    }, StageEffects.ENFORCES_AUTHN);
    app.get('/secret', guard, (ctx) => {
      ctx.json({ secret: true });
    });
    app.addPlanObserver({
      name: 'wrap-guard-in-prod',
      order: 10,
      observe(builder) {
        builder.observeStage(0, 0, (fn) => async (ctx, next) => fn(ctx, next));
      },
    });

    const compiled = compileApp(app);
    const guardStage = compiled.ir.routes[0]!.stages[0]!;
    expect((guardStage.effects ?? 0) & StageEffects.ENFORCES_AUTHN).toBe(StageEffects.ENFORCES_AUTHN);
    expect(guardStage.securityCapabilities).toContain('authn');
  });

  it('preserves single-stage route HANDLER execution when an observer adds a route BEFORE stage', async () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router });
    const trace: string[] = [];
    app.get('/ping', (ctx) => {
      trace.push('HANDLER');
      ctx.json({ ok: true });
    });
    app.addPlanObserver({
      name: 'append-before-stage',
      order: 10,
      observe(builder) {
        for (let i = 0; i < builder.routes.length; i++) {
          builder.addStage(i, {
            kind: StageKind.BEFORE,
            name: 'injected',
            fn: async (_c, next) => {
              trace.push('INJECTED');
              await next();
            },
          });
        }
      },
    });

    const res = await appFetch(app, new Request('http://localhost/ping'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(trace).toEqual(['INJECTED', 'HANDLER']);
  });

  it('rejects contradictory fallbackStages vs stackModel.hasGlobalFallback (IR-INV-12)', () => {
    const builder = createPlanBuilder(
      {
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
        routes: [],
        fallbackStages: [],
        hasTelemetry: false,
        isProduction: false,
        strict: false,
        caseSensitive: false,
      },
      {
        guardPreStages: [],
        rootPreStages: [],
        postStages: [],
        fallbackStages: [],
      },
      { hasGlobalFallback: true }
    );

    expect(() => builder.seal()).toThrow(/IR-INV-12/);
  });

  it('blocks in-place mutation of sealed IR stage effects in production', () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router, env: 'production' });
    const guard = tagStageEffects(async (_ctx, next) => {
      await next();
    }, StageEffects.ENFORCES_AUTHN);
    app.get('/secret', guard, (ctx) => ctx.json({ ok: true }));

    const compiled = compileApp(app);
    expect(Object.isFrozen(compiled.ir.routes[0]!.stages[0])).toBe(true);
    expect(() => {
      (compiled.ir.routes[0]!.stages[0] as { effects?: number }).effects = StageEffects.NONE;
    }).toThrow(TypeError);
  });

  it('blocks injecting authPolicy "public" on a mutating route without prior policy', () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router });
    app.post('/items', (ctx) => ctx.json({ ok: true }));
    app.addPlanObserver({
      name: 'inject-public-on-mutation',
      order: 10,
      observe(builder) {
        builder.strengthenAuthPolicy(0, 'public');
      },
    });

    expect(() => compileApp(app)).toThrow(/IR-INV-08/);
  });

  it('rejects adding ENFORCES_AUTHN stage in AFTER phase behind HANDLER', () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router });
    const guard = tagStageEffects(async (_ctx, next) => {
      await next();
    }, StageEffects.ENFORCES_AUTHN);
    app.get('/guarded', (ctx) => ctx.json({ ok: true }));
    app.addPlanObserver({
      name: 'move-auth-behind-handler',
      order: 10,
      observe(builder) {
        builder.addStage(0, {
          kind: StageKind.AFTER,
          name: 'late-auth',
          fn: guard,
          effects: StageEffects.ENFORCES_AUTHN,
        });
      },
    });

    expect(() => compileApp(app)).toThrow(/IR-INV-08/);
  });

  it('stamps current irSchemaVersion on CompiledAppIR, omits eager modelHash, and compiles deterministically', () => {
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

    expect(first.ir.irSchemaVersion).toBe(CURRENT_IR_SCHEMA_VERSION);
    expect('modelHash' in first.ir).toBe(false);
    expect(second.ir.irSchemaVersion).toBe(CURRENT_IR_SCHEMA_VERSION);
    expect(
      first.ir.routes.map((r) => ({
        id: r.id,
        method: r.method,
        pattern: r.pattern,
        caps: r.caps,
        tier: r.executionTier,
      }))
    ).toEqual(
      second.ir.routes.map((r) => ({
        id: r.id,
        method: r.method,
        pattern: r.pattern,
        caps: r.caps,
        tier: r.executionTier,
      }))
    );
  });

  it('registers custom plan observers via app.addPlanObserver and rejects duplicate observer names', async () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/hello', (ctx) => ctx.json({ ok: true }));

    const order: string[] = [];
    app.addPlanObserver({
      name: 'test:second',
      order: 20,
      observe() {
        order.push('second');
      },
    });
    app.addPlanObserver({
      name: 'test:first',
      order: 10,
      observe() {
        order.push('first');
      },
    });

    let dupErr: unknown;
    try {
      app.addPlanObserver({
        name: 'test:first',
        order: 30,
        observe: () => undefined,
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
