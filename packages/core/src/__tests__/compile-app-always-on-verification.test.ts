import { describe, expect, it } from 'vitest';
import {
  RouteCaps,
  StageEffects,
  StageKind,
  type CompiledAppIR,
  type CompiledRouteIR,
  type IrPass,
} from '@nextrush/types';
import { tagStageEffects } from '@nextrush/shared/executor';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';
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
      const { app } = buildApp(isProduction);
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
});
