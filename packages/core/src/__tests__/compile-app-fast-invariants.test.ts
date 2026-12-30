import { appFetch } from './_shared/test-fetch';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { NextRushError } from '@nextrush/errors';
import * as httpCodecSymbols from '@nextrush/http-codec/symbols';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import {
  RouteCaps,
  SKIP_ON_BODYLESS,
  StageEffects,
  StageKind,
  tagSecurityCapabilities,
  tagStageEffects,
} from '@nextrush/stage-meta';
import type { CompiledRouteIR, Context, Middleware, StageIR } from '@nextrush/types';
import { createApp } from '../application';
import { compileApp } from '../compiler/compile-app';
import * as mountSeqDispatch from '../compiler/mount-seq-dispatch';
import { registerCompiler } from '../compiler/index';
import * as planBuilder from '../compiler/plan-builder';

registerCompiler();
import { compileTeardownGraph, type TeardownRegistration } from '../lifecycle';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

function okHandler(ctx: Context): void {
  ctx.json({ ok: true });
}

function makeRoute(overrides: Partial<CompiledRouteIR> & { id: number; pattern: string }): CompiledRouteIR {
  const fn: Middleware = async () => RESOLVED_PROMISE;
  const handlerStage: StageIR = { kind: StageKind.HANDLER, name: 'h', fn };
  return {
    method: 'GET',
    staticSegments: overrides.pattern === '/' ? [] : overrides.pattern.split('/').filter(Boolean),
    params: [],
    isWildcard: false,
    allowHeader: 'GET',
    caps: RouteCaps.NONE,
    executionTier: 'route-first-lean',
    stages: [handlerStage],
    handler: fn,
    autoHead: false,
    ...overrides,
  };
}

function expectIrInvariant(fn: () => unknown, invariant: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(NextRushError);
  expect((caught as NextRushError).code).toBe('NR_IR_INVARIANT_VIOLATION');
  expect((caught as NextRushError).details?.invariant).toBe(invariant);
}

describe('compileApp fast safety path (0 observers, 0 telemetry)', () => {
  it('skips PlanBuilder for a plain 0-observer, 0-telemetry app', () => {
    const spy = vi.spyOn(planBuilder, 'runPlanObservers');
    try {
      const router = createCompilableTestRouter();
      const app = createApp({ router, env: 'production' });
      app.get('/ping', okHandler);

      const compiled = compileApp(app);
      expect(spy).not.toHaveBeenCalled();
      expect(compiled.ir.routes.filter((r) => !r.autoHead)).toHaveLength(1);
      expect(Object.isFrozen(compiled.ir.routes[0]!.stages[0])).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('fails closed on IR-INV-01 for invalid stage shape and duplicate route IDs without PlanBuilder', () => {
    const spy = vi.spyOn(planBuilder, 'runPlanObservers');
    try {
      const routerBadStage = createCompilableTestRouter();
      routerBadStage.compileRoutes = () => [
        makeRoute({
          id: 10,
          pattern: '/bad',
          stages: [{ kind: 99 as StageIR['kind'], name: 'bad', fn: async () => RESOLVED_PROMISE }],
        }),
      ];
      expectIrInvariant(() => compileApp(createApp({ router: routerBadStage })), 'IR-INV-01');

      const routerDupId = createCompilableTestRouter();
      routerDupId.compileRoutes = () => [
        makeRoute({ id: 42, pattern: '/a' }),
        makeRoute({ id: 42, pattern: '/b' }),
      ];
      expectIrInvariant(() => compileApp(createApp({ router: routerDupId })), 'IR-INV-01');

      const routerNoHandler = createCompilableTestRouter();
      routerNoHandler.compileRoutes = () => [
        makeRoute({
          id: 43,
          pattern: '/no-handler',
          stages: [{ kind: StageKind.BEFORE, name: 'onlyBefore', fn: async (_c, next) => next() }],
        }),
      ];
      expectIrInvariant(() => compileApp(createApp({ router: routerNoHandler })), 'IR-INV-01');

      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('fails closed on IR-INV-07 when multiple guard segments claim ownership of the same route', () => {
    const planSpy = vi.spyOn(planBuilder, 'runPlanObservers');
    const ownsSpy = vi.spyOn(mountSeqDispatch, 'routeOwner').mockReturnValue(-2);
    try {
      const router = createCompilableTestRouter();
      router.compileRoutes = () => [
        makeRoute({ id: 100, pattern: '/api/dup', mountPrefix: '/api' }),
      ];
      const app = createApp({ router });
      const segs = (app as unknown as { _segments: unknown[] })._segments;
      segs.push(
        {
          kind: 'baked-mount',
          prefixes: ['/api'],
          mountPath: '/api',
          router,
          patterns: ['/api/dup'],
          seq: 1,
        },
        {
          kind: 'baked-mount',
          prefixes: ['/api'],
          mountPath: '/api',
          router,
          patterns: ['/api/other'],
          seq: 2,
        }
      );
      expectIrInvariant(() => compileApp(app), 'IR-INV-07');
      expect(planSpy).not.toHaveBeenCalled();
    } finally {
      ownsSpy.mockRestore();
      planSpy.mockRestore();
    }
  });

  it('fails closed on IR-INV-08 for authz-before-authn and post-handler security effects with zero authPolicy', () => {
    const spy = vi.spyOn(planBuilder, 'runPlanObservers');
    try {
      const authnFn = tagSecurityCapabilities(
        tagStageEffects(async (_c, next) => next(), StageEffects.ENFORCES_AUTHN),
        ['authn']
      );
      const authzFn = tagSecurityCapabilities(
        tagStageEffects(async (_c, next) => next(), StageEffects.ENFORCES_AUTHZ),
        ['authz']
      );
      const hFn: Middleware = async () => RESOLVED_PROMISE;

      const routerAzBeforeAn = createCompilableTestRouter();
      routerAzBeforeAn.compileRoutes = () => [
        makeRoute({
          id: 20,
          pattern: '/az-first',
          handler: hFn,
          stages: [
            {
              kind: StageKind.GUARD,
              name: 'authz',
              fn: authzFn,
              effects: StageEffects.ENFORCES_AUTHZ,
              securityCapabilities: ['authz'],
            },
            {
              kind: StageKind.GUARD,
              name: 'authn',
              fn: authnFn,
              effects: StageEffects.ENFORCES_AUTHN,
              securityCapabilities: ['authn'],
            },
            { kind: StageKind.HANDLER, name: 'h', fn: hFn },
          ],
        }),
      ];
      expectIrInvariant(() => compileApp(createApp({ router: routerAzBeforeAn })), 'IR-INV-08');

      const routerPostSec = createCompilableTestRouter();
      routerPostSec.compileRoutes = () => [
        makeRoute({
          id: 21,
          pattern: '/post-sec',
          handler: hFn,
          stages: [
            { kind: StageKind.HANDLER, name: 'h', fn: hFn },
            {
              kind: StageKind.AFTER,
              name: 'late-authn',
              fn: authnFn,
              effects: StageEffects.ENFORCES_AUTHN,
              securityCapabilities: ['authn'],
            },
          ],
        }),
      ];
      expectIrInvariant(() => compileApp(createApp({ router: routerPostSec })), 'IR-INV-08');

      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('fails closed on IR-INV-09 for misaligned mountPrefix without PlanBuilder', () => {
    const spy = vi.spyOn(planBuilder, 'runPlanObservers');
    try {
      const router = createCompilableTestRouter();
      router.compileRoutes = () => [
        makeRoute({ id: 30, pattern: '/outside/path', mountPrefix: '/api' }),
      ];
      expectIrInvariant(() => compileApp(createApp({ router })), 'IR-INV-09');
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('bodyless-aware directStaticGet', () => {
  it('keeps directStaticGet active with SKIP_ON_BODYLESS global middleware while still running it on POST', async () => {
    const parserCalls: string[] = [];
    const bodyParserLike: Middleware = Object.assign(
      async (ctx: Context, next: () => Promise<void>) => {
        parserCalls.push(`${ctx.method} ${ctx.path}`);
        const reqBody = await ctx.readBody();
        ctx.body = reqBody;
        await next();
      },
      { [SKIP_ON_BODYLESS]: true }
    );

    const router = createCompilableTestRouter();
    const origCompileMatcher = router.compileMatcher.bind(router);
    router.compileMatcher = (routes) => {
      const base = origCompileMatcher(routes);
      return {
        ...base,
        forEachStaticKey(fn: (method: import('@nextrush/types').HttpMethod, key: string, routeId: number) => void) {
          for (const r of routes ?? []) {
            if (!r.isWildcard && r.params.length === 0) {
              fn(r.method, r.pattern, r.id);
            }
          }
        },
      };
    };
    const app = createApp({ router });
    app.use(bodyParserLike);
    app.get('/ping', (ctx) => ctx.json({ pong: true }));
    app.post('/items', (ctx) => ctx.json({ received: (ctx as { body?: unknown }).body ?? 'parsed' }));

    await app.ready();
    const compiled = app.compile();
    expect(compiled.directStaticGet).toBeDefined();
    expect(compiled.directStaticGet?.handlers.has('/ping')).toBe(true);

    const getRes = await appFetch(app, new Request('http://localhost/ping'));
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual({ pong: true });
    expect(parserCalls).toEqual([]);

    const nonCanonicalRouter = createCompilableTestRouter({ strict: false });
    const ncOrigCompileMatcher = nonCanonicalRouter.compileMatcher.bind(nonCanonicalRouter);
    nonCanonicalRouter.compileMatcher = (routes) => {
      const m = ncOrigCompileMatcher(routes);
      return {
        ...m,
        publishCanonicalPath(ctx) {
          if (ctx.path.length > 1 && ctx.path.endsWith('/')) {
            (ctx as { path: string }).path = ctx.path.slice(0, -1);
          }
          return true;
        },
        forEachStaticKey(fn: (method: import('@nextrush/types').HttpMethod, key: string, routeId: number) => void) {
          for (const r of routes ?? []) {
            if (r.params.length === 0 && !r.isWildcard && !r.autoHead) {
              fn(r.method, r.pattern, r.id);
            }
          }
        },
      };
    };
    const ncApp = createApp({ router: nonCanonicalRouter });
    ncApp.use(bodyParserLike);
    ncApp.get('/ping', (ctx) => ctx.json({ pong: true }));
    ncApp.post('/items', (ctx) => ctx.json({ ok: true }));
    await ncApp.ready();
    expect(ncApp.compile().directStaticGet).toBeDefined();
    const trailingRes = await appFetch(ncApp, new Request('http://localhost/ping/'));
    expect(trailingRes.status).toBe(200);
    expect(parserCalls).toEqual([]);

    const postRes = await appFetch(app, 
      new Request('http://localhost/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'widget' }),
      })
    );
    expect(postRes.status).toBe(200);
    expect(parserCalls).toEqual(['POST /items']);
  });

  it('enforces full seal parity (IR-INV-02/03/04/08/10/11 and frozen params/staticSegments/acceptQuery) on 0-observer apps', () => {
    const compileRoutesWith = (routes: CompiledRouteIR[]) => {
      const r = createCompilableTestRouter();
      r.compileRoutes = () => routes;
      return compileApp(createApp({ router: r }));
    };

    const validRoute = makeRoute({
      id: 20,
      pattern: '/valid/:id',
      staticSegments: ['valid', null],
      params: [{ name: 'id', segmentIndex: 1 }],
      acceptQuery: ['application/json'],
    });
    const compiled = compileRoutesWith([validRoute]);
    const out = compiled.ir.routes[0]!;
    expect(Object.isFrozen(out.params)).toBe(true);
    expect(Object.isFrozen(out.params[0])).toBe(true);
    expect(Object.isFrozen(out.staticSegments)).toBe(true);
    expect(Object.isFrozen(out.acceptQuery)).toBe(true);

    expectIrInvariant(
      () =>
        compileRoutesWith([
          makeRoute({
            id: 21,
            pattern: '/bad-param/:id',
            staticSegments: ['bad-param', 'literal'],
            params: [{ name: 'id', segmentIndex: 1 }],
          }),
        ]),
      'IR-INV-02'
    );

    expectIrInvariant(
      () =>
        compileRoutesWith([
          makeRoute({
            id: 22,
            pattern: '/bad-caps',
            caps: -1 as unknown as CompiledRouteIR['caps'],
          }),
        ]),
      'IR-INV-03'
    );

    expectIrInvariant(
      () =>
        compileRoutesWith([
          makeRoute({
            id: 23,
            pattern: '/bad-any',
            isAnyMethod: true,
            allowHeader: '',
          }),
        ]),
      'IR-INV-04'
    );

    expectIrInvariant(
      () =>
        compileRoutesWith([
          makeRoute({
            id: 24,
            pattern: '/bad-policy',
            metadata: { authPolicy: 'bogus-policy' as unknown as 'public' },
          }),
        ]),
      'IR-INV-08'
    );

    expectIrInvariant(
      () =>
        compileRoutesWith([
          makeRoute({
            id: 25,
            pattern: '/bad-trace',
            caps: RouteCaps.HAS_TELEMETRY,
            metadata: { trace: false },
          }),
        ]),
      'IR-INV-10'
    );

    const cyclicStageMeta: Record<string, unknown> = {};
    cyclicStageMeta.self = cyclicStageMeta;
    expectIrInvariant(
      () =>
        compileRoutesWith([
          makeRoute({
            id: 26,
            pattern: '/cyclic-stage-meta',
            stages: [
              {
                kind: StageKind.HANDLER,
                name: 'ok',
                fn: okHandler,
                metadata: cyclicStageMeta as StageIR['metadata'],
              },
            ],
          }),
        ]),
      'IR-INV-11'
    );

    const throwingStage = Object.defineProperty(
      { kind: StageKind.HANDLER, name: 'ok', fn: okHandler },
      'metadata',
      {
        enumerable: true,
        get() {
          throw new Error('getter-boom');
        },
      }
    ) as unknown as StageIR;
    expectIrInvariant(
      () =>
        compileRoutesWith([
          makeRoute({
            id: 27,
            pattern: '/throwing-stage-meta',
            stages: [throwingStage],
          }),
        ]),
      'IR-INV-08'
    );
  });

  it('disables directStaticGet when a non-bodyless global middleware is registered', async () => {
    const calls: string[] = [];
    const router = createCompilableTestRouter();
    const app = createApp({ router });
    app.use(async (ctx, next) => {
      calls.push(`${ctx.method} ${ctx.path}`);
      await next();
    });
    app.get('/ping', (ctx) => ctx.json({ pong: true }));

    await app.ready();
    const compiled = app.compile();
    expect(compiled.directStaticGet).toBeUndefined();

    const getRes = await appFetch(app, new Request('http://localhost/ping'));
    expect(getRes.status).toBe(200);
    expect(calls).toEqual(['GET /ping']);
  });
});

describe('HostInspectionPort and @nextrush/core/compiler subpath', () => {
  it('exports HOST_INSPECTION_PORT from @nextrush/http-codec/symbols and implements it on Application', async () => {
    const sym = (httpCodecSymbols as Record<string, unknown>).HOST_INSPECTION_PORT;
    expect(typeof sym).toBe('symbol');

    const router = createCompilableTestRouter({ caseSensitive: true, strict: true });
    const app = createApp({ router });
    app.get('/hello', okHandler);
    await app.ready();

    const portFn = (app as unknown as Record<symbol, unknown>)[sym as symbol];
    expect(typeof portFn).toBe('function');

    const port = (portFn as () => {
      routerOptions: { prefix: string; caseSensitive: boolean; strict: boolean; decode: boolean };
      telemetryObserver: unknown;
      getCompiledRoutes(): readonly CompiledRouteIR[];
      compileWithObservers(extra?: readonly unknown[]): { ir: { routes: readonly CompiledRouteIR[] } };
    }).call(app);

    expect(port.routerOptions).toEqual({
      prefix: '',
      caseSensitive: true,
      strict: true,
      decode: true,
    });
    expect(port.telemetryObserver).toBeUndefined();
    expect(port.getCompiledRoutes().filter((r) => !r.autoHead)).toHaveLength(1);

    const observed: string[] = [];
    const customCompiled = port.compileWithObservers([
      {
        name: 'host-port-test-observer',
        order: 10,
        observe() {
          observed.push('ran');
        },
      },
    ]);
    expect(customCompiled.ir.routes.filter((r) => !r.autoHead)).toHaveLength(1);
    expect(observed).toEqual(['ran']);
  });

  it('declares @nextrush/core/compiler subpath in package.json exports', () => {
    const pkgRaw = readFileSync(resolve(process.cwd(), 'package.json'), 'utf8');
    const pkg = JSON.parse(pkgRaw) as { exports: Record<string, unknown> };
    expect(pkg.exports['./compiler']).toBeDefined();
  });

  it('migrates class, ax, telemetry, and openapi away from private _segments/_compiledApp/_telemetryObserver casts', () => {
    const repoRoot = resolve(process.cwd(), '../..');
    const targets = [
      'packages/class/src/module-bootstrap.ts',
      'packages/ax/src/model.ts',
      'packages/ax/src/runtime.ts',
      'packages/telemetry/src/core/telemetry.ts',
      'packages/middleware/openapi/src/generate.ts',
    ];
    for (const rel of targets) {
      const src = readFileSync(resolve(repoRoot, rel), 'utf8');
      expect(src).not.toMatch(/\._segments\b/);
      expect(src).not.toMatch(/\._compiledApp\b/);
      expect(src).not.toMatch(/\._telemetryObserver\b/);
    }
  });
});

describe('lifecycle teardown single cycle detection', () => {
  it('detects direct, passthrough, and barrier cycles cleanly', () => {
    const directRegs: TeardownRegistration[] = [
      { kind: 'extension', name: 'a', needs: ['b'], extension: { name: 'a', setup: () => {} }, hasDestroy: true, run: () => {}, ownedCloseHooks: [] },
      { kind: 'extension', name: 'b', needs: ['a'], extension: { name: 'b', setup: () => {} }, hasDestroy: true, run: () => {}, ownedCloseHooks: [] },
    ];
    const directGraph = compileTeardownGraph(directRegs);
    expect(directGraph.cycleNodes).toBeDefined();
    expect(new Set(directGraph.cycleNodes)).toEqual(new Set(['a', 'b']));

    const passthroughRegs: TeardownRegistration[] = [
      { kind: 'extension', name: 'a', needs: ['mid'], extension: { name: 'a', setup: () => {} }, hasDestroy: true, run: () => {}, ownedCloseHooks: [] },
      { kind: 'extension', name: 'mid', needs: ['a'], extension: { name: 'mid', setup: () => {} }, hasDestroy: false, run: () => {}, ownedCloseHooks: [] },
    ];
    const ptGraph = compileTeardownGraph(passthroughRegs);
    expect(ptGraph.cycleNodes).toBeDefined();
    expect(new Set(ptGraph.cycleNodes)).toEqual(new Set(['a', 'mid']));

    const acyclicRegs: TeardownRegistration[] = [
      { kind: 'extension', name: 'db', needs: [], extension: { name: 'db', setup: () => {} }, hasDestroy: true, run: () => {}, ownedCloseHooks: [] },
      { kind: 'extension', name: 'api', needs: ['db'], extension: { name: 'api', setup: () => {} }, hasDestroy: true, run: () => {}, ownedCloseHooks: [] },
    ];
    const acyclicGraph = compileTeardownGraph(acyclicRegs);
    expect(acyclicGraph.cycleNodes).toBeUndefined();
  });
});

describe('multi-stage AuthN ordering across READS_BODY and AuthZ (zero observers)', () => {
  it('permits step-up AuthN after AuthN+AuthZ and READS_BODY while rejecting unguarded AuthZ before AuthN', () => {
    const spy = vi.spyOn(planBuilder, 'runPlanObservers');
    try {
      const authnFn = tagSecurityCapabilities(
        tagStageEffects(async (_c, next) => next(), StageEffects.ENFORCES_AUTHN),
        ['authn']
      );
      const authnAuthzFn = tagSecurityCapabilities(
        tagStageEffects(
          async (_c, next) => next(),
          StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ
        ),
        ['authn', 'authz']
      );
      const bodyFn = tagStageEffects(async (_c, next) => next(), StageEffects.READS_BODY);
      const authzFn = tagSecurityCapabilities(
        tagStageEffects(async (_c, next) => next(), StageEffects.ENFORCES_AUTHZ),
        ['authz']
      );
      const hFn: Middleware = async () => RESOLVED_PROMISE;

      const routerStepUp = createCompilableTestRouter();
      routerStepUp.compileRoutes = () => [
        makeRoute({
          id: 40,
          method: 'POST',
          pattern: '/step-up',
          handler: hFn,
          stages: [
            {
              kind: StageKind.GUARD,
              name: 'outer-auth',
              fn: authnAuthzFn,
              effects: StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
              securityCapabilities: ['authn', 'authz'],
            },
            {
              kind: StageKind.ONION,
              name: 'json',
              fn: bodyFn,
              effects: StageEffects.READS_BODY,
            },
            {
              kind: StageKind.GUARD,
              name: 'step-up-authn',
              fn: authnFn,
              effects: StageEffects.ENFORCES_AUTHN,
              securityCapabilities: ['authn'],
            },
            { kind: StageKind.HANDLER, name: 'h', fn: hFn },
          ],
        }),
      ];
      const compiled = compileApp(createApp({ router: routerStepUp }));
      expect(compiled.ir.routes[0]?.stages.map((s) => s.name)).toEqual([
        'outer-auth',
        'json',
        'step-up-authn',
        'h',
      ]);

      const routerAuthzFirst = createCompilableTestRouter();
      routerAuthzFirst.compileRoutes = () => [
        makeRoute({
          id: 41,
          method: 'POST',
          pattern: '/az-only-before-an',
          handler: hFn,
          stages: [
            {
              kind: StageKind.GUARD,
              name: 'authz',
              fn: authzFn,
              effects: StageEffects.ENFORCES_AUTHZ,
              securityCapabilities: ['authz'],
            },
            {
              kind: StageKind.GUARD,
              name: 'step-up-authn',
              fn: authnFn,
              effects: StageEffects.ENFORCES_AUTHN,
              securityCapabilities: ['authn'],
            },
            { kind: StageKind.HANDLER, name: 'h', fn: hFn },
          ],
        }),
      ];
      expectIrInvariant(() => compileApp(createApp({ router: routerAuthzFirst })), 'IR-INV-08');
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});
