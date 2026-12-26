import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  CLASS_OBSERVED_KEY,
  classifySecurityCapabilities,
  classifyStageEffects,
  CURRENT_IR_SCHEMA_VERSION,
  recordWrappedStageOrigins,
  registerClassLoweredPreStages,
  ROUTE_METADATA,
  RouteCaps,
  StageEffects,
  StageKind,
  stageWrapsOrigin,
  tagSecurityCapabilities,
  tagStage,
  tagStageEffects,
} from '@nextrush/stage-meta';
import { NextRushError } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import type { CompiledAppIR, CompiledRouteIR, GlobalStackStages, Middleware, StageIR } from '@nextrush/types';
import { createApp } from '../application';
import { compileApp } from '../compiler/compile-app';
import {
  createPlanBuilder,
  extractClosedRouteMeta,
  runPlanObservers,
  type PlanObserver,
} from '../compiler/plan-builder';
import { buildAppManifest, projectCompiledManifest } from '../manifest';
import { verifyIR } from '../compiler/verify-ir';
import { telemetryPlanObserver } from '../compiler/telemetry-plan-observer';
import * as coreRoot from '../index';
import { createCompilableTestRouter } from './_shared/compilable-test-router';

const EMPTY_STACK: GlobalStackStages = {
  guardPreStages: [],
  rootPreStages: [],
  postStages: [],
  fallbackStages: [],
};

function makeRoute(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  const handler: Middleware = (ctx) => {
    ctx.json({ ok: true });
  };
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
    stages: [{ kind: StageKind.HANDLER, name: 'listItems', fn: handler }],
    handler,
    autoHead: true,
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

function expectErrorCode(fn: () => unknown, code: string): NextRushError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(NextRushError);
    expect((err as NextRushError).code).toBe(code);
    return err as NextRushError;
  }
  throw new Error(`Expected NextRushError with code ${code}`);
}

describe('Monotone PlanBuilder and closed scalar RouteMeta', () => {
  it('extracts only closed scalar RouteMeta fields and drops arbitrary extra keys', () => {
    const poisoned = JSON.parse(
      '{"authPolicy":"authenticated","summary":"List items","description":"All items","tags":["items"],"bodyLimit":1024,"deprecated":true,"visibility":"internal","trace":false,"acceptQuery":["limit"],"__proto__":{"polluted":true},"extraSecret":"drop-me"}'
    ) as Record<string, unknown>;
    const closed = extractClosedRouteMeta(poisoned as never);
    expect(closed).toBeDefined();
    expect(closed).toEqual({
      authPolicy: 'authenticated',
      summary: 'List items',
      description: 'All items',
      tags: ['items'],
      bodyLimit: 1024,
      deprecated: true,
      visibility: 'internal',
      trace: false,
      acceptQuery: ['limit'],
    });
    expect('extraSecret' in closed!).toBe(false);
    expect((closed as { polluted?: unknown }).polluted).toBeUndefined();
    expect(Object.isFrozen(closed)).toBe(true);
    expect(Object.isFrozen(closed?.tags)).toBe(true);
    expect(Object.isFrozen(closed?.acceptQuery)).toBe(true);
  });

  it('preserves originStageId, wrapped origins, StageEffects, and SecurityCapability across observeStage and observeAllStages', () => {
    const authGuard = tagSecurityCapabilities(
      tagStageEffects(
        tagStage(async (_ctx, next) => {
          await next();
        }, StageKind.GUARD),
        StageEffects.ENFORCES_AUTHN
      ),
      ['authn', 'csrf']
    );
    const handler: Middleware = (ctx) => {
      ctx.json({ ok: true });
    };
    const globalMw = tagStageEffects(
      tagStage(async (_ctx, next) => {
        await next();
      }, StageKind.BEFORE),
      StageEffects.HARDENS_HTTP
    );
    const route = makeRoute({
      stages: [
        {
          kind: StageKind.BEFORE,
          name: 'globalMw',
          fn: globalMw,
          effects: StageEffects.HARDENS_HTTP,
        },
        {
          kind: StageKind.GUARD,
          name: 'authGuard',
          fn: authGuard,
          effects: StageEffects.ENFORCES_AUTHN,
          securityCapabilities: ['authn', 'csrf'],
        },
        { kind: StageKind.HANDLER, name: 'h', fn: handler },
      ],
      handler,
    });
    const stackStages: GlobalStackStages = {
      guardPreStages: [],
      rootPreStages: [route.stages[0]!],
      postStages: [],
      fallbackStages: [route.stages[0]!],
    };

    const builder = createPlanBuilder(makeIr([route], [route.stages[0]!]), stackStages);
    const guardOriginBefore = builder.getOriginStageId(0, 1);
    const globalOriginBefore = builder.getOriginStageId('rootPre', 0);
    expect(Number.isInteger(guardOriginBefore)).toBe(true);
    expect(Number.isInteger(globalOriginBefore)).toBe(true);

    const seenIds: number[] = [];
    builder.observeStage(0, 1, (fn, _stage, originId) => {
      seenIds.push(originId);
      const wrapped: Middleware = async (ctx, next) => fn(ctx, next);
      return wrapped;
    });
    expect(seenIds).toEqual([guardOriginBefore]);
    expect(builder.getOriginStageId(0, 1)).toBe(guardOriginBefore);

    let globalWrapCount = 0;
    builder.observeAllStages((fn, _stage, _originId, targetRoute) => {
      if (targetRoute === undefined) globalWrapCount++;
      const wrapped: Middleware = async (ctx, next) => fn(ctx, next);
      return wrapped;
    });
    expect(globalWrapCount).toBeLessThanOrEqual(2);

    const sealed = builder.seal();
    const sealedGuard = sealed.ir.routes[0]!.stages[1]!;
    expect(stageWrapsOrigin(sealedGuard.fn, authGuard)).toBe(true);
    expect((sealedGuard.effects ?? 0) & StageEffects.ENFORCES_AUTHN).toBe(StageEffects.ENFORCES_AUTHN);
    expect(sealedGuard.securityCapabilities).toEqual(expect.arrayContaining(['authn', 'csrf']));
    expect(classifyStageEffects(sealedGuard.fn) & StageEffects.ENFORCES_AUTHN).toBe(
      StageEffects.ENFORCES_AUTHN
    );
    expect(classifySecurityCapabilities(sealedGuard.fn)).toEqual(
      expect.arrayContaining(['authn', 'csrf'])
    );
    expect(Object.isFrozen(sealed)).toBe(true);
    expect(Object.isFrozen(sealed.ir)).toBe(true);
    expect(Object.isFrozen(sealed.ir.routes)).toBe(true);
  });

  it('fuses subsumed local pre-stages monotonically via wrapHandler without losing effects or capabilities', () => {
    const preGuard = tagSecurityCapabilities(
      tagStageEffects(
        tagStage(async (_ctx, next) => {
          await next();
        }, StageKind.GUARD),
        StageEffects.ENFORCES_AUTHN
      ),
      ['authn', 'authz']
    );
    const leafHandler: Middleware = (ctx) => {
      ctx.json({ secret: true });
    };
    const route = makeRoute({
      stages: [
        {
          kind: StageKind.GUARD,
          name: 'preGuard',
          fn: preGuard,
          effects: StageEffects.ENFORCES_AUTHN,
          securityCapabilities: ['authn', 'authz'],
        },
        { kind: StageKind.HANDLER, name: 'leaf', fn: leafHandler },
      ],
      handler: leafHandler,
      metadata: { authPolicy: 'authorized' },
    });
    registerClassLoweredPreStages(leafHandler, [preGuard]);
    const builder = createPlanBuilder(makeIr([route]), EMPTY_STACK);
    const fused: Middleware = async (ctx) => {
      ctx.json({ fused: true });
    };
    Object.defineProperty(fused, CLASS_OBSERVED_KEY, { value: true });
    tagStageEffects(fused, StageEffects.ENFORCES_AUTHZ);
    builder.wrapHandler(0, () => fused, {
      name: 'fusedClassHandler',
      subsumedPreStages: [preGuard],
    });

    const sealed = builder.seal();
    const sealedRoute = sealed.ir.routes[0]!;
    expect(sealedRoute.stages).toHaveLength(1);
    const only = sealedRoute.stages[0]!;
    expect(only.kind).toBe(StageKind.HANDLER);
    expect(only.name).toBe('fusedClassHandler');
    expect(sealedRoute.handler).toBe(fused);
    expect(stageWrapsOrigin(only.fn, preGuard)).toBe(true);
    expect(stageWrapsOrigin(only.fn, leafHandler)).toBe(true);
    expect((only.effects ?? 0) & (StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ)).toBe(
      StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ
    );
    expect(only.securityCapabilities).toEqual(expect.arrayContaining(['authn', 'authz']));
  });

  it('rejects phase inversions, authPolicy downgrades, duplicate observers, and double envelopeHooks', () => {
    const authnMw = tagStageEffects(
      tagStage(async (_c, next) => next(), StageKind.GUARD),
      StageEffects.ENFORCES_AUTHN
    );
    const authzMw = tagStageEffects(
      tagStage(async (_c, next) => next(), StageKind.GUARD),
      StageEffects.ENFORCES_AUTHZ
    );
    const bodyMw = tagStageEffects(
      tagStage(async (_c, next) => next(), StageKind.BODY),
      StageEffects.READS_BODY
    );
    const beforeMw = tagStage(async (_c, next) => next(), StageKind.BEFORE);
    const afterMw = tagStage(async (_c, next) => next(), StageKind.AFTER);
    const handler: Middleware = () => RESOLVED_PROMISE;

    const baseRoute = makeRoute({
      method: 'POST',
      stages: [
        { kind: StageKind.GUARD, name: 'authn', fn: authnMw, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'] },
        { kind: StageKind.BODY, name: 'body', fn: bodyMw, effects: StageEffects.READS_BODY },
        { kind: StageKind.HANDLER, name: 'h', fn: handler },
      ],
      handler,
      metadata: { authPolicy: 'authorized' },
    });

    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([baseRoute]), EMPTY_STACK);
      b.addStage(0, { kind: StageKind.BEFORE, name: 'lateBefore', fn: beforeMw }, 1);
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([baseRoute]), EMPTY_STACK);
      b.addStage(0, { kind: StageKind.GUARD, name: 'guardAfterBody', fn: authzMw }, 2);
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([baseRoute]), EMPTY_STACK);
      b.addStage(0, { kind: StageKind.AFTER, name: 'earlyAfter', fn: afterMw }, 0);
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([baseRoute]), EMPTY_STACK);
      b.addStage(0, { kind: StageKind.HANDLER, name: 'secondHandler', fn: handler });
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([baseRoute]), EMPTY_STACK);
      b.addStage(0, { kind: StageKind.GUARD, name: 'authzFirst', fn: authzMw, effects: StageEffects.ENFORCES_AUTHZ }, 0);
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([baseRoute]), EMPTY_STACK);
      b.strengthenAuthPolicy(0, 'authenticated');
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([baseRoute]), EMPTY_STACK);
      b.strengthenAuthPolicy(0, 'public');
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectErrorCode(() => {
      const pubRoute = makeRoute({
        metadata: { authPolicy: 'public' },
      });
      const b = createPlanBuilder(makeIr([pubRoute]), EMPTY_STACK);
      b.strengthenAuthPolicy(0, 'authenticated');
      b.seal();
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([baseRoute]), EMPTY_STACK);
      b.setEnvelopeHooks({ runInContext: (_t, run) => run() });
      b.setEnvelopeHooks({ runInContext: (_t, run) => run() });
    }, 'NR_IR_PASS_FAILED');

    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/ok', (ctx) => ctx.json({ ok: true }));
    const obs: PlanObserver = {
      name: 'dup-observer',
      order: 10,
      observe: () => undefined,
    };
    app.addPlanObserver(obs);
    expectErrorCode(() => app.addPlanObserver({ ...obs }), 'NR_IR_PASS_FAILED');

    expectErrorCode(() => {
      const analyzer: PlanObserver = {
        name: 'mutating-analyzer',
        order: 10,
        phase: 'analyze',
        observe(b) {
          b.setRouteTraceDisabled(0);
        },
      };
      runPlanObservers(makeIr([makeRoute()]), [analyzer], { app: {}, stackStages: EMPTY_STACK });
    }, 'NR_IR_INVARIANT_VIOLATION');
  });

  it('seals and compiles large route tables in linear time (R=1200 vs R=4800)', () => {
    const buildLargeApp = (count: number) => {
      const app = createApp({ router: createCompilableTestRouter() });
      app.use(async (_ctx, next) => next());
      for (let i = 0; i < count; i++) {
        app.post(`/api/v1/resource/${String(i)}`, (ctx) => {
          ctx.json({ i });
        });
      }
      return app;
    };

    compileApp(buildLargeApp(600));

    const measure = (count: number) => {
      const app = buildLargeApp(count);
      const t0 = performance.now();
      const cpu0 = process.cpuUsage();
      const compiled = compileApp(app);
      const cpu = process.cpuUsage(cpu0);
      return {
        wallMs: performance.now() - t0,
        cpuMs: (cpu.user + cpu.system) / 1000,
        routes: compiled.ir.routes.length,
      };
    };

    const small: number[] = [];
    const large: number[] = [];
    const wallSmall: number[] = [];
    let routesSmall = 0;
    let routesLarge = 0;
    for (let s = 0; s < 3; s++) {
      const rs = measure(1200);
      const rl = measure(4800);
      small.push(rs.cpuMs);
      large.push(rl.cpuMs);
      wallSmall.push(rs.wallMs);
      routesSmall = rs.routes;
      routesLarge = rl.routes;
    }
    const tSmall = Math.min(...small);
    const tLarge = Math.min(...large);
    const ratio = tLarge / Math.max(tSmall, 0.001);
    console.info(
      `[plan-builder scaling] cpu T(1200)=${tSmall.toFixed(2)}ms T(4800)=${tLarge.toFixed(2)}ms ratio=${ratio.toFixed(2)}x (linear≈4x, quadratic≈16x)`
    );

    expect(routesSmall).toBe(1200);
    expect(routesLarge).toBe(4800);
    expect(Math.min(...wallSmall)).toBeLessThan(500);
    expect(ratio).toBeLessThanOrEqual(8);
  });

  it('isolates routes, observers, diagnostics, and manifests across independent apps under property testing', async () => {
    const routePathArb = fc
      .stringMatching(/^[a-z]{1,8}$/)
      .map((seg) => `/${seg}`);
    const policyArb = fc.constantFrom<'public' | 'authenticated' | 'authorized'>(
      'public',
      'authenticated',
      'authorized'
    );

    await fc.assert(
      fc.property(
        fc.uniqueArray(routePathArb, { minLength: 1, maxLength: 6 }),
        fc.uniqueArray(routePathArb, { minLength: 1, maxLength: 6 }),
        fc.array(policyArb, { minLength: 1, maxLength: 6 }),
        fc.boolean(),
        (pathsA, pathsB, policies, attachObserverA) => {
          const appA = createApp({ router: createCompilableTestRouter() });
          const appB = createApp({ router: createCompilableTestRouter() });

          for (let i = 0; i < pathsA.length; i++) {
            const policy = policies[i % policies.length]!;
            const marker = { [ROUTE_METADATA]: { authPolicy: policy, tags: ['app-a'] } };
            appA.get(pathsA[i]!, marker, (ctx) => ctx.json({ app: 'a' }));
          }
          for (const pathB of pathsB) {
            const marker = { [ROUTE_METADATA]: { authPolicy: 'public' as const, tags: ['app-b'] } };
            appB.get(pathB, marker, (ctx) => ctx.json({ app: 'b' }));
          }
          if (attachObserverA) {
            appA.addPlanObserver({
              name: 'obs-a',
              order: 1,
              observe(builder) {
                builder.addDiagnostic({ code: 'OBS_A', severity: 'warning', message: 'only A' });
              },
            });
          }

          const compiledA = compileApp(appA);
          const compiledB = compileApp(appB);
          const manifestA = buildAppManifest(appA);
          const manifestB = buildAppManifest(appB);

          expect(compiledB.diagnostics).toBeUndefined();
          if (attachObserverA) {
            expect(compiledA.diagnostics?.map((d) => d.code)).toEqual(['OBS_A']);
          }
          expect(manifestA.routes.filter((r) => !r.autoHead).map((r) => r.pattern)).toEqual(pathsA);
          expect(manifestB.routes.filter((r) => !r.autoHead).map((r) => r.pattern)).toEqual(pathsB);
          expect(manifestA.routes.every((r) => r.metadata?.tags?.includes('app-a') ?? true)).toBe(true);
          expect(manifestB.routes.every((r) => r.metadata?.tags?.includes('app-b') ?? true)).toBe(true);
          expect(Object.isFrozen(manifestA)).toBe(true);
          expect(Object.isFrozen(manifestB)).toBe(true);
        }
      ),
      { seed: 42_047, numRuns: 30 }
    );
  });

  it('exposes a deeply frozen deterministic manifest subpath without leaking into root exports or private symbols', () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.use(async (_ctx, next) => next());
    app.get('/health', { [ROUTE_METADATA]: { summary: 'Health', tags: ['ops'] } }, (ctx) => {
      ctx.json({ ok: true });
    });

    const compiled = compileApp(app);
    const fromApp = buildAppManifest(app);
    const fromCompiled = projectCompiledManifest(compiled);

    expect(fromApp.schema).toBe('nextrush.manifest.v1');
    expect(fromApp.irSchemaVersion).toBe(CURRENT_IR_SCHEMA_VERSION);
    expect(fromApp.segments).toBeDefined();
    expect(fromApp.segments!.length).toBeGreaterThan(0);
    expect(fromCompiled.routes).toEqual(fromApp.routes);
    expect(fromCompiled.fallbackStages).toEqual(fromApp.fallbackStages);
    expect(Object.isFrozen(fromApp)).toBe(true);
    expect(Object.isFrozen(fromApp.routes)).toBe(true);
    expect(Object.isFrozen(fromApp.routes[0])).toBe(true);
    expect(Object.isFrozen(fromApp.routes[0]!.stages)).toBe(true);
    expect(Object.isFrozen(fromApp.segments)).toBe(true);

    expect((app as unknown as Partial<Record<symbol, unknown>>)[Symbol.for('nextrush.app.pipelineSegments')]).toBeUndefined();
    expect('buildAppManifest' in coreRoot).toBe(false);
    expect('projectCompiledManifest' in coreRoot).toBe(false);
  });

  it('preserves route-local GUARD when addGlobalStage adds to rootPre', async () => {
    const calls: string[] = [];
    const localGuard = tagSecurityCapabilities(
      tagStageEffects(
        tagStage(async (ctx, next) => {
          calls.push('localGuard');
          if (ctx.headers['x-allow'] !== '1') {
            ctx.status = 401;
            ctx.json({ error: 'denied' });
            return;
          }
          await next();
        }, StageKind.GUARD),
        StageEffects.ENFORCES_AUTHN
      ),
      ['authn']
    );
    const extraGlobal = tagStage(async (_ctx, next) => {
      calls.push('extraGlobal');
      await next();
    }, StageKind.BEFORE);

    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/secure', localGuard, (ctx) => {
      calls.push('handler');
      ctx.json({ ok: true });
    });
    app.addPlanObserver({
      name: 'add-root-pre',
      order: 10,
      observe(builder) {
        builder.addGlobalStage('rootPre', {
          kind: StageKind.BEFORE,
          name: 'extraGlobal',
          fn: extraGlobal,
        });
      },
    });
    const denied = await app.fetch(new Request('http://localhost/secure'));
    expect(denied.status).toBe(401);
    expect(calls).toEqual(['extraGlobal', 'localGuard']);

    calls.length = 0;
    const allowed = await app.fetch(
      new Request('http://localhost/secure', {
        headers: { 'x-allow': '1' },
      })
    );
    expect(allowed.status).toBe(200);
    expect(calls).toEqual(['extraGlobal', 'localGuard', 'handler']);
  });

  it('rejects seal when route pre-stages drift from stackModel', () => {
    const preFn = tagStage(async (_ctx, next) => next(), StageKind.BEFORE);
    const preStage: StageIR = { kind: StageKind.BEFORE, name: 'pre', fn: preFn };
    const handler: Middleware = (ctx) => {
      ctx.json({ ok: true });
    };
    const brokenRoute = makeRoute({
      stages: [{ kind: StageKind.HANDLER, name: 'h', fn: handler }],
      handler,
    });
    const stackModel = {
      guardSegments: [],
      rootPreStages: [preStage],
      postStages: [],
      fallbackStages: [preStage],
      hasGlobalFallback: true,
      hasUnbakedMounts: false,
    };
    const builder = createPlanBuilder(
      makeIr([brokenRoute], [preStage]),
      { guardPreStages: [], rootPreStages: [preStage], postStages: [], fallbackStages: [preStage] },
      { stackModel }
    );
    const err = expectErrorCode(() => builder.seal(), 'NR_IR_INVARIANT_VIOLATION');
    expect(err.details?.invariant).toBe('IR-INV-12');
  });

  it('keeps builder views and analyze-phase snapshots deeply immutable', () => {
    const fbStage: StageIR = {
      kind: StageKind.BEFORE,
      name: 'fb',
      fn: tagStage(async (_ctx, next) => next(), StageKind.BEFORE),
    };
    const route = makeRoute({
      metadata: { authPolicy: 'authenticated' },
    });
    const stackStages: GlobalStackStages = {
      guardPreStages: [[fbStage]],
      rootPreStages: [fbStage],
      postStages: [fbStage],
      fallbackStages: [fbStage],
    };

    const analyzer: PlanObserver = {
      name: 'hostile-analyzer',
      order: 1,
      phase: 'analyze',
      observe(b) {
        expect(() => {
          (b.routes as CompiledRouteIR[]).length = 0;
        }).toThrow(TypeError);
        expect(() => {
          (b.routes[0]!.stages as StageIR[]).splice(0, 1);
        }).toThrow(TypeError);
        expect(() => {
          (b.routes[0]!.metadata as Record<string, unknown>).authPolicy = 'public';
        }).toThrow(TypeError);
        expect(() => {
          (b.stackStages.fallbackStages as StageIR[]).length = 0;
        }).toThrow(TypeError);
        expect(() => {
          (b.stackStages.guardPreStages[0]! as StageIR[]).length = 0;
        }).toThrow(TypeError);
      },
    };
    const sealed = runPlanObservers(makeIr([route], [fbStage]), [analyzer], {
      app: {},
      stackStages,
    });
    expect(sealed.ir.routes).toHaveLength(1);
    expect(sealed.ir.routes[0]!.stages).toHaveLength(1);
    expect(sealed.ir.routes[0]!.metadata?.authPolicy).toBe('authenticated');
    expect(sealed.stackStages.fallbackStages).toHaveLength(1);
    expect(Object.isFrozen(sealed.stackStages)).toBe(true);
    expect(Object.isFrozen(sealed.stackStages.guardPreStages)).toBe(true);
    expect(Object.isFrozen(sealed.stackStages.guardPreStages[0])).toBe(true);
    expect(Object.isFrozen(sealed.stackStages.rootPreStages)).toBe(true);
    expect(Object.isFrozen(sealed.stackStages.postStages)).toBe(true);
    expect(Object.isFrozen(sealed.stackStages.fallbackStages)).toBe(true);
  });

  it('blocks wrapHandler option forgery, unauthorized fusion, and unchanged-handler pollution', () => {
    const preGuard = tagSecurityCapabilities(
      tagStageEffects(
        tagStage(async (_ctx, next) => next(), StageKind.GUARD),
        StageEffects.ENFORCES_AUTHN
      ),
      ['authn']
    );
    const sharedHandler: Middleware = (ctx) => {
      ctx.json({ ok: true });
    };
    const route = makeRoute({
      stages: [
        { kind: StageKind.GUARD, name: 'g', fn: preGuard, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'] },
        { kind: StageKind.HANDLER, name: 'h', fn: sharedHandler },
      ],
      handler: sharedHandler,
    });

    const forgedBuilder = createPlanBuilder(makeIr([makeRoute({ handler: sharedHandler, stages: [{ kind: StageKind.HANDLER, name: 'h', fn: sharedHandler }] })]), EMPTY_STACK);
    const forgedFn: Middleware = (ctx) => {
      ctx.json({ forged: true });
    };
    forgedBuilder.wrapHandler(0, () => forgedFn, {
      extraEffects: StageEffects.ENFORCES_AUTHN,
      extraCapabilities: ['authn'],
    } as never);
    const forgedSealed = forgedBuilder.seal().ir.routes[0]!.stages[0]!;
    expect((forgedSealed.effects ?? 0) & StageEffects.ENFORCES_AUTHN).toBe(0);
    expect(forgedSealed.securityCapabilities).toBeUndefined();

    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([route]), EMPTY_STACK);
      const unauthorized: Middleware = async (ctx) => {
        ctx.json({ bypass: true });
      };
      b.wrapHandler(0, () => unauthorized, { subsumedPreStages: [route.stages[0]!.fn] });
    }, 'NR_IR_INVARIANT_VIOLATION');

    const rootPreStage: StageIR = {
      kind: StageKind.BEFORE,
      name: 'rp',
      fn: tagStage(async (_ctx, next) => next(), StageKind.BEFORE),
    };
    expectErrorCode(() => {
      const r = makeRoute({
        stages: [rootPreStage, { kind: StageKind.HANDLER, name: 'h', fn: sharedHandler }],
        handler: sharedHandler,
      });
      const b = createPlanBuilder(makeIr([r]), {
        guardPreStages: [],
        rootPreStages: [rootPreStage],
        postStages: [],
        fallbackStages: [],
      });
      const observed: Middleware = async (ctx) => {
        ctx.json({ obs: true });
      };
      Object.defineProperty(observed, CLASS_OBSERVED_KEY, { value: true });
      b.wrapHandler(0, () => observed, { subsumedPreStages: [rootPreStage.fn] });
    }, 'NR_IR_INVARIANT_VIOLATION');

    const rA = makeRoute({ id: 2, pattern: '/a', stages: [{ kind: StageKind.HANDLER, name: 'h', fn: sharedHandler }], handler: sharedHandler });
    const rB = makeRoute({ id: 3, pattern: '/b', stages: [{ kind: StageKind.HANDLER, name: 'h', fn: sharedHandler }], handler: sharedHandler });
    const unchangedBuilder = createPlanBuilder(makeIr([rA, rB]), EMPTY_STACK);
    unchangedBuilder.wrapHandler(0, (fn) => fn);
    expect(stageWrapsOrigin(sharedHandler, sharedHandler)).toBe(true);
    expect(classifyStageEffects(sharedHandler)).toBe(0);
  });

  it('rejects READS_BODY before security stages and AUTHN after AUTHZ in addStage and seal', () => {
    const bodyOnion = tagStageEffects(
      tagStage(async (_c, next) => next(), StageKind.ONION),
      StageEffects.READS_BODY
    );
    const csrfGuard = tagSecurityCapabilities(
      tagStage(async (_c, next) => next(), StageKind.GUARD),
      ['csrf']
    );
    const rateLimitMw = tagSecurityCapabilities(
      tagStageEffects(
        tagStage(async (_c, next) => next(), StageKind.BEFORE),
        StageEffects.RATE_LIMITS
      ),
      ['rate-limit']
    );
    const authnMw = tagSecurityCapabilities(
      tagStageEffects(
        tagStage(async (_c, next) => next(), StageKind.GUARD),
        StageEffects.ENFORCES_AUTHN
      ),
      ['authn']
    );
    const authzMw = tagSecurityCapabilities(
      tagStageEffects(
        tagStage(async (_c, next) => next(), StageKind.GUARD),
        StageEffects.ENFORCES_AUTHZ
      ),
      ['authz']
    );
    const handler: Middleware = () => RESOLVED_PROMISE;

    const onionRoute = makeRoute({
      method: 'POST',
      stages: [
        { kind: StageKind.ONION, name: 'bodyOnion', fn: bodyOnion, effects: StageEffects.READS_BODY },
        { kind: StageKind.HANDLER, name: 'h', fn: handler },
      ],
      handler,
    });
    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([onionRoute]), EMPTY_STACK);
      b.addStage(0, { kind: StageKind.GUARD, name: 'csrf', fn: csrfGuard, securityCapabilities: ['csrf'] }, 1);
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([onionRoute]), EMPTY_STACK);
      b.addStage(0, { kind: StageKind.BEFORE, name: 'rl', fn: rateLimitMw, effects: StageEffects.RATE_LIMITS, securityCapabilities: ['rate-limit'] }, 1);
    }, 'NR_IR_INVARIANT_VIOLATION');

    const authzRoute = makeRoute({
      stages: [
        { kind: StageKind.GUARD, name: 'authz', fn: authzMw, effects: StageEffects.ENFORCES_AUTHZ, securityCapabilities: ['authz'] },
        { kind: StageKind.HANDLER, name: 'h', fn: handler },
      ],
      handler,
    });
    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([authzRoute]), EMPTY_STACK);
      b.addStage(0, { kind: StageKind.GUARD, name: 'authn', fn: authnMw, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'] }, 1);
    }, 'NR_IR_INVARIANT_VIOLATION');

    const hmacWebhookRoute = makeRoute({
      method: 'POST',
      caps: RouteCaps.HAS_ONION_WRAPPER,
      executionTier: 'tier1-onion',
      stages: [
        { kind: StageKind.ONION, name: 'bodyOnion', fn: bodyOnion, effects: StageEffects.READS_BODY },
        { kind: StageKind.GUARD, name: 'hmacAuth', fn: authnMw, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'] },
        { kind: StageKind.HANDLER, name: 'h', fn: handler },
      ],
      handler,
    });
    expect(() => createPlanBuilder(makeIr([hmacWebhookRoute]), EMPTY_STACK).seal()).not.toThrow();

    const invertedAuthzBeforeAuthn = makeRoute({
      method: 'POST',
      stages: [
        { kind: StageKind.GUARD, name: 'authz', fn: authzMw, effects: StageEffects.ENFORCES_AUTHZ, securityCapabilities: ['authz'] },
        { kind: StageKind.GUARD, name: 'authn', fn: authnMw, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'] },
        { kind: StageKind.HANDLER, name: 'h', fn: handler },
      ],
      handler,
    });
    expectErrorCode(() => {
      createPlanBuilder(makeIr([invertedAuthzBeforeAuthn]), EMPTY_STACK).seal();
    }, 'NR_IR_INVARIANT_VIOLATION');
  });

  it('tracks guardPreStages prefixes accurately when stackModel is omitted', () => {
    const g0: StageIR = { kind: StageKind.BEFORE, name: 'g0', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const r0: StageIR = { kind: StageKind.BEFORE, name: 'r0', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) };
    const h: Middleware = () => RESOLVED_PROMISE;
    const rootRoute = makeRoute({ id: 2, pattern: '/root', stages: [r0, { kind: StageKind.HANDLER, name: 'h', fn: h }], handler: h });
    const guardAndRootRoute = makeRoute({ id: 3, pattern: '/both', stages: [g0, r0, { kind: StageKind.HANDLER, name: 'h', fn: h }], handler: h });
    const guardOnlyRoute = makeRoute({ id: 4, pattern: '/guard', stages: [g0, { kind: StageKind.HANDLER, name: 'h', fn: h }], handler: h });

    const builder = createPlanBuilder(
      makeIr([guardAndRootRoute, guardOnlyRoute, rootRoute]),
      { guardPreStages: [[g0]], rootPreStages: [r0], postStages: [], fallbackStages: [] }
    );
    expect(builder.getRoutePreStageCount(0)).toBe(2);
    expect(builder.getRoutePreStageCount(1)).toBe(1);
    expect(builder.getRoutePreStageCount(2)).toBe(0);
    expectErrorCode(() => {
      builder.addStage(0, { kind: StageKind.BEFORE, name: 'x', fn: tagStage(async (_c, next) => next(), StageKind.BEFORE) }, 0);
    }, 'NR_IR_INVARIANT_VIOLATION');
  });

  it('deep-clones and freezes RouteMeta schemas, rejects accessor authPolicy, and hardens string/descriptor reads', () => {
    const responseDescriptions: Record<number, string> = { 200: 'ok' };
    const headerEntry: { description?: string } = { description: 'req id' };
    const responseHeaders: Record<number, Record<string, { description?: string }>> = {
      200: { 'x-request-id': headerEntry },
    };
    const fakeSchema = {
      '~standard': {
        version: 1 as const,
        vendor: 'test',
        validate: (v: unknown) => ({ value: v }),
      },
    };
    const request = { body: fakeSchema };
    const responses = { 200: fakeSchema };
    const meta = { request, responses, responseDescriptions, responseHeaders };
    const closed = extractClosedRouteMeta(meta as never);
    expect(closed?.schemas).toBeDefined();

    responseDescriptions[200] = 'mutated';
    headerEntry.description = 'mutated';
    (request as Record<string, unknown>).body = undefined;
    (responses as Record<number, unknown>)[200] = undefined;

    expect(closed!.schemas!.responseDescriptions![200]).toBe('ok');
    expect(closed!.schemas!.responseHeaders![200]!['x-request-id']!.description).toBe('req id');
    expect(closed!.schemas!.request!.body).toBeDefined();
    expect(closed!.schemas!.responses![200]).toBeDefined();
    expect(Object.isFrozen(closed!.schemas)).toBe(true);
    expect(Object.isFrozen(closed!.schemas!.responseDescriptions)).toBe(true);
    expect(Object.isFrozen(closed!.schemas!.responseHeaders)).toBe(true);
    expect(Object.isFrozen(closed!.schemas!.request)).toBe(true);
    expect(Object.isFrozen(closed!.schemas!.responses)).toBe(true);

    const emptySchemas = extractClosedRouteMeta({ responseDescriptions: { 200: 123 as never } } as never);
    expect(emptySchemas).toBeUndefined();

    const accessorMeta = {};
    Object.defineProperty(accessorMeta, 'authPolicy', {
      get: () => 'public',
      enumerable: true,
    });
    expectErrorCode(() => extractClosedRouteMeta(accessorMeta as never), 'NR_IR_INVARIANT_VIOLATION');

    const poisonedTags = ['a', 123, 'b'];
    Object.defineProperty(poisonedTags, 'filter', {
      value: () => {
        throw new Error('poisoned filter invoked');
      },
    });
    const tagClosed = extractClosedRouteMeta({ tags: poisonedTags } as never);
    expect(tagClosed?.tags).toEqual(['a', 'b']);

    const hostileProxy = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('hostile descriptor');
        },
      }
    );
    expectErrorCode(() => extractClosedRouteMeta(hostileProxy as never), 'NR_IR_INVARIANT_VIOLATION');
  });

  it('maps null metadata, throwing getters, and hostile Proxies to NR_IR_INVARIANT_VIOLATION in seal', () => {
    const nullMetaRoute = makeRoute({ metadata: null as never });
    expectErrorCode(() => createPlanBuilder(makeIr([nullMetaRoute]), EMPTY_STACK).seal(), 'NR_IR_INVARIANT_VIOLATION');

    const throwingRoute = makeRoute();
    Object.defineProperty(throwingRoute, 'metadata', {
      get() {
        throw new Error('boom');
      },
      enumerable: true,
    });
    expectErrorCode(() => createPlanBuilder(makeIr([throwingRoute]), EMPTY_STACK).seal(), 'NR_IR_INVARIANT_VIOLATION');

    const hostileProxyMeta = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('proxy trap boom');
        },
      }
    );
    const proxyRoute = makeRoute({ metadata: hostileProxyMeta as never });
    expectErrorCode(() => createPlanBuilder(makeIr([proxyRoute]), EMPTY_STACK).seal(), 'NR_IR_INVARIANT_VIOLATION');

    const badFallback: StageIR = {
      kind: StageKind.BEFORE,
      name: 'badFb',
      fn: tagStage(async (_c, next) => next(), StageKind.BEFORE),
      metadata: null as never,
    };
    expectErrorCode(
      () =>
        createPlanBuilder(makeIr([makeRoute()], [badFallback]), {
          guardPreStages: [],
          rootPreStages: [],
          postStages: [],
          fallbackStages: [badFallback],
        }).seal(),
      'NR_IR_INVARIANT_VIOLATION'
    );
  });

  it('validates ordering and invariants on all global stage lists during seal', () => {
    const authn: StageIR = {
      kind: StageKind.GUARD,
      name: 'authn',
      fn: tagSecurityCapabilities(
        tagStageEffects(tagStage(async (_c, next) => next(), StageKind.GUARD), StageEffects.ENFORCES_AUTHN),
        ['authn']
      ),
      effects: StageEffects.ENFORCES_AUTHN,
      securityCapabilities: ['authn'],
    };
    const authz: StageIR = {
      kind: StageKind.GUARD,
      name: 'authz',
      fn: tagSecurityCapabilities(
        tagStageEffects(tagStage(async (_c, next) => next(), StageKind.GUARD), StageEffects.ENFORCES_AUTHZ),
        ['authz']
      ),
      effects: StageEffects.ENFORCES_AUTHZ,
      securityCapabilities: ['authz'],
    };
    expectErrorCode(() => {
      createPlanBuilder(makeIr([makeRoute()]), {
        guardPreStages: [[authz, authn]],
        rootPreStages: [],
        postStages: [],
        fallbackStages: [],
      }).seal();
    }, 'NR_IR_INVARIANT_VIOLATION');

    const bodyStage: StageIR = {
      kind: StageKind.ONION,
      name: 'body',
      fn: tagStageEffects(tagStage(async (_c, next) => next(), StageKind.ONION), StageEffects.READS_BODY),
      effects: StageEffects.READS_BODY,
    };
    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([makeRoute({ stages: [authn, { kind: StageKind.HANDLER, name: 'h', fn: () => RESOLVED_PROMISE }] })]), {
        guardPreStages: [],
        rootPreStages: [],
        postStages: [],
        fallbackStages: [],
      });
      b.addGlobalStage('rootPre', bodyStage);
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectErrorCode(() => {
      createPlanBuilder(makeIr([makeRoute()]), {
        guardPreStages: [],
        rootPreStages: [],
        postStages: [authz, authn],
        fallbackStages: [],
      }).seal();
    }, 'NR_IR_INVARIANT_VIOLATION');
  });

  it('recomputes effectiveHasTelemetry and syncDispatchSafe after plan observers run in compileApp', () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.get('/ping', (ctx) => ctx.json({ ok: true }));
    app.addPlanObserver({
      name: 'enable-telemetry',
      order: 1,
      observe(builder) {
        builder.setHasTelemetry(true);
      },
    });
    const compiled = compileApp(app);
    expect(compiled.hasTelemetry).toBe(true);
    expect(compiled.syncDispatchSafe).toBe(false);
    expect(compiled.directStaticGet).toBeUndefined();
  });

  it('hardens legacy telemetryPlanObserver metadata reads and syncs unwrapped stackStages when stackStages is omitted', () => {
    const preFn = tagStage(async (_c, next) => next(), StageKind.BEFORE);
    const wrappedPreFn = tagStage(async (_c, next) => next(), StageKind.BEFORE);
    const preStage: StageIR = { kind: StageKind.BEFORE, name: 'pre', fn: preFn };
    const handler: Middleware = () => RESOLVED_PROMISE;
    const route = makeRoute({
      stages: [preStage, { kind: StageKind.HANDLER, name: 'h', fn: handler }],
      handler,
    });
    const stackStages: GlobalStackStages = {
      guardPreStages: [],
      rootPreStages: [preStage],
      postStages: [],
      fallbackStages: [preStage],
    };

    const throwingObs = {
      irPass(ir: CompiledAppIR) {
        const badRoute = { ...ir.routes[0]! };
        Object.defineProperty(badRoute, 'metadata', {
          get() {
            throw new Error('getter explosion');
          },
          enumerable: true,
        });
        return { ir: { ...ir, routes: [badRoute] } };
      },
    };
    expectErrorCode(() => {
      runPlanObservers(makeIr([route], [preStage]), [telemetryPlanObserver], {
        app: { _telemetryObserver: throwingObs },
        stackStages,
      });
    }, 'NR_IR_INVARIANT_VIOLATION');

    const syncObs = {
      irPass(ir: CompiledAppIR) {
        const nextPre = { ...preStage, fn: wrappedPreFn };
        return {
          ir: {
            ...ir,
            fallbackStages: [nextPre],
            routes: [{ ...ir.routes[0]!, stages: [nextPre, ir.routes[0]!.stages[1]!] }],
          },
        };
      },
    };
    const sealed = runPlanObservers(makeIr([route], [preStage]), [telemetryPlanObserver], {
      app: { _telemetryObserver: syncObs },
      stackStages,
    });
    expect(sealed.stackStages.rootPreStages[0]!.fn).toBe(wrappedPreFn);
    expect(sealed.stackStages.fallbackStages[0]!.fn).toBe(wrappedPreFn);
  });

  it('assigns identical originStageId to shared global stages across fallbackStages and routes in manifest', () => {
    const app = createApp({ router: createCompilableTestRouter() });
    app.use(async (_ctx, next) => next());
    app.get('/a', (ctx) => ctx.json({ a: 1 }));
    app.get('/b', (ctx) => ctx.json({ b: 2 }));
    const manifest = buildAppManifest(app);
    const fbOid = manifest.fallbackStages[0]!.originStageId;
    const routeAOid = manifest.routes.find((r) => r.pattern === '/a' && r.method === 'GET')!.stages[0]!.originStageId;
    const routeBOid = manifest.routes.find((r) => r.pattern === '/b' && r.method === 'GET')!.stages[0]!.originStageId;
    expect(fbOid).toBeDefined();
    expect(routeAOid).toBe(fbOid);
    expect(routeBOid).toBe(fbOid);
  });

  it('keeps rootPre and fallback wrappers isolated when they share the same initial StageIR instance', () => {
    const calls: string[] = [];
    const sharedFn = tagStage(async (_ctx, next) => {
      calls.push('orig');
      await next();
    }, StageKind.BEFORE);
    const sharedStage: StageIR = { kind: StageKind.BEFORE, name: 'shared', fn: sharedFn };
    const handler: Middleware = (ctx) => {
      calls.push('handler');
      ctx.json({ ok: true });
    };
    const route = makeRoute({
      stages: [sharedStage, { kind: StageKind.HANDLER, name: 'h', fn: handler }],
      handler,
    });
    const stackStages: GlobalStackStages = {
      guardPreStages: [],
      rootPreStages: [sharedStage],
      postStages: [],
      fallbackStages: [sharedStage],
    };
    const stackModel = {
      guardSegments: [],
      rootPreStages: [sharedStage],
      postStages: [],
      fallbackStages: [sharedStage],
      hasGlobalFallback: true,
      hasUnbakedMounts: false,
    };

    const builder = createPlanBuilder(makeIr([route], [sharedStage]), stackStages, { stackModel });
    const rootWrapFn: Middleware = async (ctx, next) => {
      calls.push('rootWrap');
      return sharedFn(ctx, next);
    };
    const fbWrapFn: Middleware = async (ctx, next) => {
      calls.push('fbWrap');
      return sharedFn(ctx, next);
    };

    builder.observeStage('rootPre', 0, () => rootWrapFn);
    builder.observeStage('fallback', 0, () => fbWrapFn);

    const sealed = builder.seal();
    expect(sealed.stackStages.rootPreStages[0]!.fn).toBe(rootWrapFn);
    expect(sealed.stackStages.fallbackStages[0]!.fn).toBe(fbWrapFn);
    expect(sealed.ir.routes[0]!.stages[0]!.fn).toBe(rootWrapFn);
    expect(stageWrapsOrigin(sealed.ir.routes[0]!.stages[0]!.fn, sealed.stackStages.rootPreStages[0]!.fn)).toBe(true);

    const builder2 = createPlanBuilder(makeIr([route], [sharedStage]), stackStages, { stackModel });
    builder2.observeStage('fallback', 0, () => fbWrapFn);
    builder2.observeStage('rootPre', 0, () => rootWrapFn);
    builder2.observeAllStages((fn) => {
      const next: Middleware = async (ctx, n) => fn(ctx, n);
      return next;
    });
    const sealed2 = builder2.seal();
    expect(stageWrapsOrigin(sealed2.stackStages.fallbackStages[0]!.fn, fbWrapFn)).toBe(true);
    expect(stageWrapsOrigin(sealed2.stackStages.rootPreStages[0]!.fn, rootWrapFn)).toBe(true);
    expect(stageWrapsOrigin(sealed2.ir.routes[0]!.stages[0]!.fn, rootWrapFn)).toBe(true);
    expect(stageWrapsOrigin(sealed2.ir.routes[0]!.stages[0]!.fn, fbWrapFn)).toBe(false);
  });

  it('keeps the analyze-phase proxy sealed across addDiagnostic chaining, deleteProperty, and setPrototypeOf', () => {
    expectErrorCode(() => {
      const analyzer: PlanObserver = {
        name: 'chaining-mutator',
        order: 1,
        phase: 'analyze',
        observe(b) {
          const returned = b.addDiagnostic({
            code: 'INFO',
            severity: 'info',
            message: 'inspect',
          });
          returned.setRouteTraceDisabled(0);
        },
      };
      runPlanObservers(makeIr([makeRoute()]), [analyzer], { app: {}, stackStages: EMPTY_STACK });
    }, 'NR_IR_INVARIANT_VIOLATION');

    const trapAnalyzer: PlanObserver = {
      name: 'trap-analyzer',
      order: 2,
      phase: 'analyze',
      observe(b) {
        expect(() => {
          delete (b as unknown as Record<string, unknown>).routes;
        }).toThrow(TypeError);
        expect(() => {
          Object.setPrototypeOf(b, {});
        }).toThrow(TypeError);
      },
    };
    runPlanObservers(makeIr([makeRoute()]), [trapAnalyzer], { app: {}, stackStages: EMPTY_STACK });
  });

  it('composes route-local and later global pre-stage wrappers without dropping either wrapper', async () => {
    const trace: string[] = [];
    const origFn = tagStage(async (_ctx, next) => {
      trace.push('orig');
      await next();
    }, StageKind.BEFORE);
    const preStage: StageIR = { kind: StageKind.BEFORE, name: 'pre', fn: origFn };
    const handler: Middleware = () => {
      trace.push('handler');
      return RESOLVED_PROMISE;
    };
    const route = makeRoute({
      stages: [preStage, { kind: StageKind.HANDLER, name: 'h', fn: handler }],
      handler,
    });
    const otherRoute = makeRoute({
      id: 3,
      pattern: '/other',
      stages: [preStage, { kind: StageKind.HANDLER, name: 'h2', fn: handler }],
      handler,
    });
    const stackStages: GlobalStackStages = {
      guardPreStages: [],
      rootPreStages: [preStage],
      postStages: [],
      fallbackStages: [preStage],
    };
    const stackModel = {
      guardSegments: [],
      rootPreStages: [preStage],
      postStages: [],
      fallbackStages: [preStage],
      hasGlobalFallback: true,
      hasUnbakedMounts: false,
    };

    const builder = createPlanBuilder(makeIr([route, otherRoute], [preStage]), stackStages, { stackModel });
    let routeWrappedRef: Middleware | undefined;
    builder.observeStage(0, 0, (fn) => {
      const wrapped: Middleware = async (ctx, next) => {
        trace.push('routeWrap');
        await fn(ctx, next);
      };
      routeWrappedRef = wrapped;
      return wrapped;
    });
    builder.observeStage('rootPre', 0, (fn) => {
      const wrapped: Middleware = async (ctx, next) => {
        trace.push('globalWrap');
        await fn(ctx, next);
      };
      return wrapped;
    });

    const sealed = builder.seal();
    const r0Pre = sealed.ir.routes[0]!.stages[0]!;
    const r1Pre = sealed.ir.routes[1]!.stages[0]!;
    const globalPre = sealed.stackStages.rootPreStages[0]!;

    expect(stageWrapsOrigin(r0Pre.fn, globalPre.fn)).toBe(true);
    expect(stageWrapsOrigin(r0Pre.fn, routeWrappedRef)).toBe(true);
    expect(stageWrapsOrigin(r0Pre.fn, origFn)).toBe(true);
    expect(r1Pre.fn).toBe(globalPre.fn);

    await r0Pre.fn({} as never, () => {
      trace.push('next');
      return RESOLVED_PROMISE;
    });
    expect(trace).toEqual(['globalWrap', 'routeWrap', 'orig', 'next']);
  });

  it('rejects accessor or inherited CLASS_OBSERVED_KEY and forbids subsuming BODY/AFTER/FILTER stages', () => {
    const handler: Middleware = () => RESOLVED_PROMISE;
    const preGuard = tagSecurityCapabilities(
      tagStageEffects(tagStage(async (_c, next) => next(), StageKind.GUARD), StageEffects.ENFORCES_AUTHN),
      ['authn']
    );
    const guardRoute = makeRoute({
      stages: [
        { kind: StageKind.GUARD, name: 'g', fn: preGuard, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'] },
        { kind: StageKind.HANDLER, name: 'h', fn: handler },
      ],
      handler,
    });

    registerClassLoweredPreStages(handler, [preGuard]);
    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([guardRoute]), EMPTY_STACK);
      const getterFn: Middleware = () => RESOLVED_PROMISE;
      Object.defineProperty(getterFn, CLASS_OBSERVED_KEY, { get: () => true });
      b.wrapHandler(0, () => getterFn, { subsumedPreStages: [preGuard] });
    }, 'NR_IR_INVARIANT_VIOLATION');

    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([guardRoute]), EMPTY_STACK);
      const proto = Object.create(Function.prototype) as Record<symbol, unknown>;
      proto[CLASS_OBSERVED_KEY] = true;
      const inheritedFn: Middleware = () => RESOLVED_PROMISE;
      Object.setPrototypeOf(inheritedFn, proto);
      b.wrapHandler(0, () => inheritedFn, { subsumedPreStages: [preGuard] });
    }, 'NR_IR_INVARIANT_VIOLATION');

    const bodyHandler: Middleware = () => RESOLVED_PROMISE;
    const bodyMw = tagStageEffects(tagStage(async (_c, next) => next(), StageKind.BODY), StageEffects.READS_BODY);
    registerClassLoweredPreStages(bodyHandler, [bodyMw]);
    const bodyRoute = makeRoute({
      method: 'POST',
      stages: [
        { kind: StageKind.BODY, name: 'body', fn: bodyMw, effects: StageEffects.READS_BODY },
        { kind: StageKind.HANDLER, name: 'h', fn: bodyHandler },
      ],
      handler: bodyHandler,
    });
    expectErrorCode(() => {
      const b = createPlanBuilder(makeIr([bodyRoute]), EMPTY_STACK);
      const fused: Middleware = () => RESOLVED_PROMISE;
      Object.defineProperty(fused, CLASS_OBSERVED_KEY, { value: true });
      b.wrapHandler(0, () => fused, { subsumedPreStages: [bodyMw] });
    }, 'NR_IR_INVARIANT_VIOLATION');
  });

  it('rejects null, throwing, and cyclic metadata on route stages during seal', () => {
    const handler: Middleware = () => RESOLVED_PROMISE;

    const nullStage: StageIR = {
      kind: StageKind.BEFORE,
      name: 'nullMeta',
      fn: tagStage(async (_c, next) => next(), StageKind.BEFORE),
      metadata: null as never,
    };
    expectErrorCode(() => {
      createPlanBuilder(
        makeIr([makeRoute({ stages: [nullStage, { kind: StageKind.HANDLER, name: 'h', fn: handler }], handler })]),
        EMPTY_STACK
      ).seal();
    }, 'NR_IR_INVARIANT_VIOLATION');

    const throwingStage: StageIR = {
      kind: StageKind.BEFORE,
      name: 'throwMeta',
      fn: tagStage(async (_c, next) => next(), StageKind.BEFORE),
    };
    Object.defineProperty(throwingStage, 'metadata', {
      get() {
        throw new Error('stage meta getter boom');
      },
      enumerable: true,
    });
    expectErrorCode(() => {
      createPlanBuilder(
        makeIr([makeRoute({ stages: [throwingStage, { kind: StageKind.HANDLER, name: 'h', fn: handler }], handler })]),
        EMPTY_STACK
      ).seal();
    }, 'NR_IR_INVARIANT_VIOLATION');

    const cyclicMeta: Record<string, unknown> = {};
    cyclicMeta.self = cyclicMeta;
    const cyclicStage: StageIR = {
      kind: StageKind.BEFORE,
      name: 'cyclicMeta',
      fn: tagStage(async (_c, next) => next(), StageKind.BEFORE),
      metadata: cyclicMeta as never,
    };
    const err = expectErrorCode(() => {
      createPlanBuilder(
        makeIr([makeRoute({ stages: [cyclicStage, { kind: StageKind.HANDLER, name: 'h', fn: handler }], handler })]),
        EMPTY_STACK
      ).seal();
    }, 'NR_IR_INVARIANT_VIOLATION');
    expect(err.details?.invariant).toBe('IR-INV-11');
  });

  it('enforces phase monotonicity on routes during seal (except ONION/AFTER) and atomically in addGlobalStage', () => {
    const handler: Middleware = () => RESOLVED_PROMISE;
    const guardMw = tagStage(async (_c, next) => next(), StageKind.GUARD);
    const validateMw = tagStage(async (_c, next) => next(), StageKind.VALIDATE);
    const afterMw = tagStage(async (_c, next) => next(), StageKind.AFTER);

    const invertedRoute = makeRoute({
      stages: [
        { kind: StageKind.VALIDATE, name: 'validate', fn: validateMw },
        { kind: StageKind.GUARD, name: 'guard', fn: guardMw },
        { kind: StageKind.HANDLER, name: 'h', fn: handler },
      ],
      handler,
    });
    expectErrorCode(() => {
      createPlanBuilder(makeIr([invertedRoute]), EMPTY_STACK).seal();
    }, 'NR_IR_INVARIANT_VIOLATION');

    const validRoute = makeRoute({
      stages: [
        { kind: StageKind.GUARD, name: 'guard', fn: guardMw },
        { kind: StageKind.HANDLER, name: 'h', fn: handler },
      ],
      handler,
    });
    const b = createPlanBuilder(makeIr([validRoute]), EMPTY_STACK);
    expectErrorCode(() => {
      b.addGlobalStage('rootPre', { kind: StageKind.AFTER, name: 'lateGlobal', fn: afterMw });
    }, 'NR_IR_INVARIANT_VIOLATION');
    expect(b.stackStages.rootPreStages).toHaveLength(0);
    expect(b.routes[0]!.stages).toHaveLength(2);
  });

  it('rejects own accessor metadata in setRouteTraceDisabled and strengthenAuthPolicy with NR_IR_INVARIANT_VIOLATION', () => {
    const throwingMeta: Record<string, unknown> = {};
    Object.defineProperty(throwingMeta, 'summary', {
      enumerable: true,
      get() {
        throw new Error('raw getter boom');
      },
    });
    const route = makeRoute({ metadata: throwingMeta as never });

    const err1 = expectErrorCode(() => {
      createPlanBuilder(makeIr([route]), EMPTY_STACK).setRouteTraceDisabled(0);
    }, 'NR_IR_INVARIANT_VIOLATION');
    expect(err1.details?.invariant).toBe('IR-INV-08');

    const err2 = expectErrorCode(() => {
      createPlanBuilder(makeIr([route]), EMPTY_STACK).strengthenAuthPolicy(0, 'authenticated');
    }, 'NR_IR_INVARIANT_VIOLATION');
    expect(err2.details?.invariant).toBe('IR-INV-08');
  });

  it('clones and freezes route metadata on sealed IR routes', () => {
    const originalMeta = { summary: 'List items', authPolicy: 'authenticated' as const, tags: ['public'], extra: { nested: ['a'] } };
    const route = makeRoute({ metadata: originalMeta as never });
    const sealed = createPlanBuilder(makeIr([route]), EMPTY_STACK).seal();
    const sealedMeta = sealed.ir.routes[0]!.metadata as Record<string, unknown>;

    expect(Object.isFrozen(sealedMeta)).toBe(true);
    expect(Object.isFrozen(sealedMeta.tags)).toBe(true);
    expect(Object.isFrozen(sealedMeta.extra)).toBe(true);
    originalMeta.summary = 'Mutated externally';
    originalMeta.tags.push('injected');
    expect(sealedMeta.summary).toBe('List items');
    expect(sealedMeta.tags).toEqual(['public']);
    expect(() => {
      sealedMeta.authPolicy = 'public';
    }).toThrow(TypeError);

    const nestedAccessorMeta: Record<string, unknown> = { nested: {} };
    Object.defineProperty(nestedAccessorMeta.nested, 'boom', {
      enumerable: true,
      get() {
        throw new Error('nested-boom');
      },
    });
    expectErrorCode(() => {
      createPlanBuilder(makeIr([makeRoute({ metadata: nestedAccessorMeta as never })]), EMPTY_STACK).seal();
    }, 'NR_IR_INVARIANT_VIOLATION');
  });

  it('prevents analyze-phase observers from extracting mutators via property descriptors', () => {
    const analyzer: PlanObserver = {
      name: 'descriptor-inspector',
      order: 1,
      phase: 'analyze',
      observe(b) {
        const setTraceDesc = Object.getOwnPropertyDescriptor(b, 'setRouteTraceDisabled');
        expect(typeof setTraceDesc?.value).toBe('function');
        expectErrorCode(() => {
          (setTraceDesc!.value as (i: number) => unknown)(0);
        }, 'NR_IR_INVARIANT_VIOLATION');
        const sealDesc = Object.getOwnPropertyDescriptor(b, 'seal');
        expect(typeof sealDesc?.value).toBe('function');
        expectErrorCode(() => {
          (sealDesc!.value as () => unknown)();
        }, 'NR_IR_INVARIANT_VIOLATION');
        const allDescs = Object.getOwnPropertyDescriptors(b);
        expectErrorCode(() => {
          (allDescs.setHasTelemetry.value as (v: boolean) => unknown)(true);
        }, 'NR_IR_INVARIANT_VIOLATION');
      },
    };
    const sealed = runPlanObservers(makeIr([makeRoute()]), [analyzer], { app: {}, stackStages: EMPTY_STACK });
    expect(sealed.ir.hasTelemetry).toBe(false);
    expect(sealed.ir.routes[0]?.metadata?.trace).toBeUndefined();
  });

  it('rejects global wrapper that returns cur.fn unchanged after a route-local pre-stage wrap', () => {
    const origFn = tagStage(async (_ctx, next) => next(), StageKind.BEFORE);
    const preStage: StageIR = { kind: StageKind.BEFORE, name: 'pre', fn: origFn };
    const handler: Middleware = () => RESOLVED_PROMISE;
    const route = makeRoute({ stages: [preStage, { kind: StageKind.HANDLER, name: 'h', fn: handler }], handler });
    const stackModel = {
      guardSegments: [],
      rootPreStages: [preStage],
      postStages: [],
      fallbackStages: [],
      hasGlobalFallback: false,
    };
    const b = createPlanBuilder(makeIr([route]), {
      guardPreStages: [],
      rootPreStages: [preStage],
      postStages: [],
      fallbackStages: [],
    }, { stackModel });
    b.observeStage(0, 0, (fn) => async (ctx, next) => fn(ctx, next));
    b.observeStage('rootPre', 0, (fn, _s, _oid, routeView) =>
      routeView ? fn : async (ctx, next) => fn(ctx, next)
    );
    expectErrorCode(() => b.seal(), 'NR_IR_INVARIANT_VIOLATION');
  });

  it('targets the exact pre-stage slot when guardPre and rootPre share a StageIR instance', () => {
    const sharedFn = tagStage(async (_ctx, next) => next(), StageKind.BEFORE);
    const sharedStage: StageIR = { kind: StageKind.BEFORE, name: 'shared', fn: sharedFn };
    const handler: Middleware = () => RESOLVED_PROMISE;
    const route = makeRoute({
      stages: [sharedStage, sharedStage, { kind: StageKind.HANDLER, name: 'h', fn: handler }],
      handler,
    });
    const stackModel = {
      guardSegments: [
        {
          assignment: { spec: { index: 0, prefixes: ['/api'] }, patterns: undefined, routeIds: new Set<number>() },
          preStages: [sharedStage],
        },
      ],
      rootPreStages: [sharedStage],
      postStages: [],
      fallbackStages: [],
      hasGlobalFallback: false,
    };
    const b = createPlanBuilder(makeIr([route]), {
      guardPreStages: [[sharedStage]],
      rootPreStages: [sharedStage],
      postStages: [],
      fallbackStages: [],
    }, { stackModel });
    const gWrap: Middleware = async (ctx, next) => sharedFn(ctx, next);
    const rWrap: Middleware = async (ctx, next) => sharedFn(ctx, next);
    b.observeStage({ guardSegment: 0 }, 0, () => gWrap);
    b.observeStage('rootPre', 0, () => rWrap);
    const sealed = b.seal();
    expect(sealed.ir.routes[0]!.stages[0]!.fn).toBe(gWrap);
    expect(sealed.ir.routes[0]!.stages[1]!.fn).toBe(rWrap);
  });

  it('rejects READS_BODY, non-class forged CLASS_OBSERVED_KEY, and observer-injected ONION subsumption while allowing registered class middleware fusion', async () => {
    const onionBody = tagStageEffects(tagStage(async (_ctx, next) => next(), StageKind.ONION), StageEffects.READS_BODY);
    const bodyHandler: Middleware = () => RESOLVED_PROMISE;
    registerClassLoweredPreStages(bodyHandler, [onionBody]);
    const route = makeRoute({
      caps: RouteCaps.HAS_ONION_WRAPPER,
      executionTier: 'tier1-onion',
      stages: [
        { kind: StageKind.ONION, name: 'bodyOnion', fn: onionBody, effects: StageEffects.READS_BODY },
        { kind: StageKind.HANDLER, name: 'h', fn: bodyHandler },
      ],
      handler: bodyHandler,
    });
    const b = createPlanBuilder(makeIr([route]), EMPTY_STACK);
    expectErrorCode(() => {
      b.wrapHandler(0, (fn) => {
        const w: Middleware = async (ctx, next) => fn(ctx, next);
        Object.defineProperty(w, CLASS_OBSERVED_KEY, { value: true });
        return w;
      }, { subsumedPreStages: [onionBody] });
    }, 'NR_IR_INVARIANT_VIOLATION');

    const authOnion = tagSecurityCapabilities(
      tagStageEffects(tagStage(async (_ctx, next) => next(), StageKind.ONION), StageEffects.ENFORCES_AUTHN),
      ['authn']
    );
    const plainHandler: Middleware = () => RESOLVED_PROMISE;
    const nonClassRoute = makeRoute({
      caps: RouteCaps.HAS_ONION_WRAPPER,
      executionTier: 'tier1-onion',
      stages: [
        { kind: StageKind.ONION, name: 'authOnion', fn: authOnion, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'] },
        { kind: StageKind.HANDLER, name: 'h', fn: plainHandler },
      ],
      handler: plainHandler,
    });
    const bForged = createPlanBuilder(makeIr([nonClassRoute]), EMPTY_STACK);
    expectErrorCode(() => {
      bForged.wrapHandler(0, () => {
        const bypass: Middleware = () => RESOLVED_PROMISE;
        Object.defineProperty(bypass, CLASS_OBSERVED_KEY, { value: true });
        return bypass;
      }, { subsumedPreStages: [authOnion] });
    }, 'NR_IR_INVARIANT_VIOLATION');

    const events: string[] = [];
    const classMw = tagStageEffects(
      tagStage(async (_ctx, next) => {
        events.push('mw-before');
        await next();
        events.push('mw-after');
      }, StageKind.ONION),
      StageEffects.HARDENS_HTTP
    );
    const classHandler: Middleware = async () => {
      events.push('handler');
    };
    registerClassLoweredPreStages(classHandler, [classMw]);
    const classRoute = makeRoute({
      caps: RouteCaps.HAS_ONION_WRAPPER,
      executionTier: 'tier1-onion',
      stages: [
        { kind: StageKind.ONION, name: 'classMw', fn: classMw, effects: StageEffects.HARDENS_HTTP },
        { kind: StageKind.HANDLER, name: 'h', fn: classHandler },
      ],
      handler: classHandler,
    });

    const bInjected = createPlanBuilder(makeIr([classRoute]), EMPTY_STACK);
    const injectedSecOnion = tagSecurityCapabilities(
      tagStageEffects(tagStage(async (_ctx, next) => next(), StageKind.ONION), StageEffects.ENFORCES_AUTHN),
      ['authn']
    );
    bInjected.addStage(
      0,
      { kind: StageKind.ONION, name: 'injectedSec', fn: injectedSecOnion, effects: StageEffects.ENFORCES_AUTHN, securityCapabilities: ['authn'] },
      1
    );
    expectErrorCode(() => {
      bInjected.wrapHandler(0, (fn) => {
        const w: Middleware = async (ctx, next) => classMw(ctx, async () => { await fn(ctx, next); });
        Object.defineProperty(w, CLASS_OBSERVED_KEY, { value: true });
        return w;
      }, { subsumedPreStages: [classMw] });
    }, 'NR_IR_INVARIANT_VIOLATION');

    const b2 = createPlanBuilder(makeIr([classRoute]), EMPTY_STACK);
    b2.wrapHandler(0, (fn) => {
      const w: Middleware = async (ctx, next) => classMw(ctx, async () => { await fn(ctx, next); });
      Object.defineProperty(w, CLASS_OBSERVED_KEY, { value: true });
      return w;
    }, { subsumedPreStages: [classMw] });
    const sealed = b2.seal();
    expect(sealed.ir.routes[0]!.stages).toHaveLength(1);
    expect((sealed.ir.routes[0]!.stages[0]!.effects ?? 0) & StageEffects.HARDENS_HTTP).toBe(StageEffects.HARDENS_HTTP);
    expect(sealed.ir.routes[0]!.caps & RouteCaps.HAS_ONION_WRAPPER).toBe(0);
    expect(sealed.ir.routes[0]!.executionTier).toBe('tier1-direct');
    await sealed.ir.routes[0]!.handler({} as never, () => RESOLVED_PROMISE);
    expect(events).toEqual(['mw-before', 'handler', 'mw-after']);

    const classSecMw = tagSecurityCapabilities(
      tagStageEffects(tagStage(async (_ctx, next) => next(), StageKind.ONION), StageEffects.ENFORCES_AUTHN),
      ['authn']
    );
    const classSecHandler: Middleware = async () => {};
    registerClassLoweredPreStages(classSecHandler, [classSecMw]);
    const classSecRoute = makeRoute({
      caps: RouteCaps.HAS_ONION_WRAPPER,
      executionTier: 'tier1-onion',
      stages: [
        {
          kind: StageKind.ONION,
          name: 'classSecMw',
          fn: classSecMw,
          effects: StageEffects.ENFORCES_AUTHN,
          securityCapabilities: ['authn'],
        },
        { kind: StageKind.HANDLER, name: 'h', fn: classSecHandler },
      ],
      handler: classSecHandler,
    });

    const validFused: Middleware = async (ctx, next) => classSecMw(ctx, async () => { await classSecHandler(ctx, next); });
    Object.defineProperty(validFused, CLASS_OBSERVED_KEY, { value: true });
    recordWrappedStageOrigins(validFused, [classSecHandler, classSecMw], StageEffects.ENFORCES_AUTHN, ['authn']);
    const validRoute = makeRoute({
      caps: 0,
      executionTier: 'tier1-direct',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'h',
          fn: validFused,
          effects: StageEffects.ENFORCES_AUTHN,
          securityCapabilities: ['authn'],
        },
      ],
      handler: validFused,
    });
    expect(() => verifyIR(makeIr([validRoute]), { prevIr: makeIr([classSecRoute]) })).not.toThrow();

    const getterFused: Middleware = async (ctx, next) => classSecMw(ctx, async () => { await classSecHandler(ctx, next); });
    Object.defineProperty(getterFused, CLASS_OBSERVED_KEY, { get: () => true });
    recordWrappedStageOrigins(getterFused, [classSecHandler, classSecMw], StageEffects.ENFORCES_AUTHN, ['authn']);
    const getterRoute = makeRoute({
      caps: 0,
      executionTier: 'tier1-direct',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'h',
          fn: getterFused,
          effects: StageEffects.ENFORCES_AUTHN,
          securityCapabilities: ['authn'],
        },
      ],
      handler: getterFused,
    });
    const getterErr = expectErrorCode(
      () => verifyIR(makeIr([getterRoute]), { prevIr: makeIr([classSecRoute]) }),
      'NR_IR_INVARIANT_VIOLATION'
    );
    expect(getterErr.message).toContain('IR-INV-08');

    const inheritedProto = Object.create(Function.prototype) as Record<PropertyKey, unknown>;
    inheritedProto[CLASS_OBSERVED_KEY] = true;
    const inheritedFused: Middleware = async (ctx, next) => classSecMw(ctx, async () => { await classSecHandler(ctx, next); });
    Object.setPrototypeOf(inheritedFused, inheritedProto);
    recordWrappedStageOrigins(inheritedFused, [classSecHandler, classSecMw], StageEffects.ENFORCES_AUTHN, ['authn']);
    const inheritedRoute = makeRoute({
      caps: 0,
      executionTier: 'tier1-direct',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'h',
          fn: inheritedFused,
          effects: StageEffects.ENFORCES_AUTHN,
          securityCapabilities: ['authn'],
        },
      ],
      handler: inheritedFused,
    });
    const inheritedErr = expectErrorCode(
      () => verifyIR(makeIr([inheritedRoute]), { prevIr: makeIr([classSecRoute]) }),
      'NR_IR_INVARIANT_VIOLATION'
    );
    expect(inheritedErr.message).toContain('IR-INV-08');
  });
});
