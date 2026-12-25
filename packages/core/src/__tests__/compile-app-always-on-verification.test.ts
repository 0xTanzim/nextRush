import { describe, expect, it } from 'vitest';
import { RouteCaps, StageEffects, StageKind } from '@nextrush/stage-meta';
import type { CompiledAppIR, CompiledRouteIR, IrPass } from '@nextrush/types';
import { tagStageEffects } from '@nextrush/stage-meta';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { NextRushError } from '@nextrush/errors';
import { createApp } from '../application';
import { createCompilableTestRouter } from './_shared/compilable-test-router';
import { compileApp } from '../compiler/compile-app';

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

const injectMisalignedRoute: IrPass = {
  name: 'inject-misaligned-route',
  order: 1_000,
  apply(current: CompiledAppIR) {
    return { ir: { ...current, routes: [...current.routes, misalignedRoute()] } };
  },
};

function buildApp(env: 'development' | 'production') {
  const router = createCompilableTestRouter();
  const app = createApp({ router, env });
  app.get('/api/ok', (ctx) => {
    ctx.json({ ok: true });
  });
  app.addIrPass(injectMisalignedRoute);
  return { app, router };
}

describe('compileApp verifies the compiled IR always, before building the dispatch plan', () => {
  for (const isProduction of [false, true]) {
    const env = isProduction ? 'production' : 'development';
    it(`fails closed on an invariant violation with isProduction=${String(isProduction)}`, () => {
      const { app } = buildApp(env);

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
      const { app } = buildApp(isProduction ? 'production' : 'development');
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
    const { app } = (() => {
      const router = createCompilableTestRouter();
      const prod = createApp({ router, env: 'production' });
      prod.get('/health', (ctx) => {
        ctx.json({ ok: true });
      });
      return { app: prod };
    })();

    const compiled = compileApp(app);
    expect(compiled.ir.isProduction).toBe(true);
    expect(compiled.syncDispatchSafe).toBe(true);
  });

  it('verifies trace opt-out routes end-to-end during compile', async () => {
    const { app } = (() => {
      const router = createCompilableTestRouter();
      const instance = createApp({ router });
      instance.get('/traced', (ctx) => {
        ctx.json({ ok: true });
      });
      return { app: instance };
    })();

    await app.ready();
    const compiled = compileApp(app);
    expect(compiled.ir.routes.every((r) => (r.metadata?.trace === false ? (r.caps & RouteCaps.HAS_TELEMETRY) === 0 : true))).toBe(true);
  });

  it('enforces IR-INV-08 effect preservation in production when a transform pass strips effects', () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router, env: 'production' });
    const guard = tagStageEffects(async (_ctx, next) => {
      await next();
    }, StageEffects.ENFORCES_AUTHN);
    app.get('/secret', guard, (ctx) => {
      ctx.json({ secret: true });
    });
    app.addIrPass({
      name: 'strip-effects-in-prod',
      order: 10,
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) => ({
            ...r,
            stages: r.stages.map((s) => ({ kind: s.kind, name: s.name, fn: s.fn })),
          })),
        },
      }),
    });

    let caught: unknown;
    try {
      compileApp(app);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NextRushError);
    expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
    expect((caught as NextRushError).details?.invariant).toBe('IR-INV-08');
  });

  it('preserves single-stage route HANDLER execution when a pass appends to stackStages (B-02)', async () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router });
    const trace: string[] = [];
    app.get('/ping', (ctx) => {
      trace.push('HANDLER');
      ctx.json({ ok: true });
    });
    app.addIrPass({
      name: 'append-root-pre-stage',
      order: 10,
      apply: (ir, ctx) => ({
        ir,
        stackStages: {
          ...ctx.stackStages,
          rootPreStages: [
            ...ctx.stackStages.rootPreStages,
            {
              kind: StageKind.BEFORE,
              name: 'injected',
              fn: async (_c, next) => {
                trace.push('INJECTED');
                await next();
              },
            },
          ],
        },
      }),
    });

    const res = await app.fetch(new Request('http://localhost/ping'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(trace).toEqual(['INJECTED', 'HANDLER']);
  });

  it('rejects contradictory fallbackStages vs stackModel.hasGlobalFallback (B-03 / IR-INV-12)', () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router });
    app.use(async (_ctx, next) => {
      await next();
    });
    app.get('/ok', (ctx) => ctx.json({ ok: true }));
    app.addIrPass({
      name: 'drop-fallback-only-in-stack',
      order: 10,
      apply: (ir, ctx) => ({
        ir,
        stackStages: {
          ...ctx.stackStages,
          fallbackStages: [],
        },
      }),
    });

    expect(() => compileApp(app)).toThrow(/IR-INV-12/);
  });

  it('blocks in-place IR mutation of stage effects and authPolicy in production (B-04)', () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router, env: 'production' });
    const guard = tagStageEffects(async (_ctx, next) => {
      await next();
    }, StageEffects.ENFORCES_AUTHN);
    app.get('/secret', guard, (ctx) => ctx.json({ ok: true }));
    app.addIrPass({
      name: 'mutate-in-place',
      order: 10,
      apply: (ir) => {
        for (const r of ir.routes) {
          for (const s of r.stages as unknown as { effects?: number }[]) {
            s.effects = StageEffects.NONE;
          }
        }
        return { ir };
      },
    });

    expect(() => compileApp(app)).toThrow(/IR-INV-08/);
  });

  it('blocks introducing an unauthenticated mutating route via IR pass (B-04)', () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router });
    app.get('/ok', (ctx) => ctx.json({ ok: true }));
    app.addIrPass({
      name: 'inject-unauth-mutation',
      order: 10,
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: [
            ...ir.routes,
            {
              ...ir.routes[0]!,
              id: 99,
              method: 'POST',
              pattern: '/injected',
              staticSegments: ['injected'],
              metadata: undefined,
              stages: [{ kind: StageKind.HANDLER, name: 'h', fn: (c) => c.json({ pwn: true }) }],
            },
          ],
        },
      }),
    });

    expect(() => compileApp(app)).toThrow(/IR-INV-08/);
  });

  it('rejects post-handler stages before HANDLER, pre-handler stages after HANDLER, and ENFORCES_AUTHN behind HANDLER (M-03)', () => {
    const router = createCompilableTestRouter();
    const app = createApp({ router });
    const guard = tagStageEffects(async (_ctx, next) => {
      await next();
    }, StageEffects.ENFORCES_AUTHN);
    app.get('/guarded', guard, (ctx) => ctx.json({ ok: true }));
    app.addIrPass({
      name: 'move-auth-behind-handler',
      order: 10,
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) => ({
            ...r,
            stages: [
              r.stages[r.stages.length - 1]!,
              { kind: StageKind.AFTER, name: 'late-auth', fn: r.stages[0]!.fn, effects: StageEffects.ENFORCES_AUTHN },
            ],
          })),
        },
      }),
    });

    expect(() => compileApp(app)).toThrow(/IR-INV-08/);
  });
});
