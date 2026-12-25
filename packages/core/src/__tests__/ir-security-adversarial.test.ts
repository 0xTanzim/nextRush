import { describe, expect, it } from 'vitest';
import {
  CLASS_OBSERVED_KEY,
  CURRENT_IR_SCHEMA_VERSION,
  MIDDLEWARE_META,
  RouteCaps,
  STAGE_EFFECTS,
  StageEffects,
  StageKind,
} from '@nextrush/stage-meta';
import type {
  CompiledAppIR,
  CompiledRouteIR,
  GlobalStackStages,
  IrPass,
  Middleware,
  StageIR,
} from '@nextrush/types';
import { WRAPPED_STAGE_ORIGINS_KEY } from '@nextrush/stage-meta';
import { runIrPasses, snapshotStructuralIr } from '../compiler/pass-manager';
import { verifyIR } from '../compiler/verify-ir';

function taggedMw(name: string, effects: number, category?: string): Middleware {
  const fn: Middleware = async (_ctx, next) => {
    await next();
  };
  Object.defineProperty(fn, 'name', { value: name });
  if (effects !== 0) {
    Object.defineProperty(fn, STAGE_EFFECTS, { value: effects, enumerable: false });
  }
  if (category !== undefined) {
    Object.defineProperty(fn, MIDDLEWARE_META, { value: { name, category }, enumerable: false });
  }
  return fn;
}

const EMPTY_STACK: GlobalStackStages = {
  guardPreStages: [],
  rootPreStages: [],
  postStages: [],
  fallbackStages: [],
};

function makeBaseApp(routes: readonly CompiledRouteIR[], fallbackStages: readonly StageIR[] = []): CompiledAppIR {
  return {
    irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    hasTelemetry: false,
    isProduction: true,
    strict: false,
    caseSensitive: false,
    routes,
    fallbackStages,
  };
}

function makeRoute(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  const handler: Middleware = (ctx) => {
    ctx.send('ok');
  };
  return {
    id: 2,
    method: 'GET',
    pattern: '/secret',
    allowHeader: 'GET, HEAD',
    caps: RouteCaps.NONE,
    executionTier: 'tier1-direct',
    params: [],
    staticSegments: ['secret'],
    isWildcard: false,
    autoHead: false,
    stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
    handler,
    ...overrides,
  };
}

describe('IR security adversarial closure (Batch 2)', () => {
  it('rejects root route.metadata spoofing Standard Schema to bypass cycle detection and authPolicy freezing', () => {
    const auth = taggedMw('auth', StageEffects.ENFORCES_AUTHN, 'security');
    const handler: Middleware = (ctx) => ctx.send('secret');
    const baseRoute = makeRoute({
      stages: [
        { kind: StageKind.GUARD, name: 'auth', fn: auth, effects: StageEffects.ENFORCES_AUTHN },
        { kind: StageKind.HANDLER, name: 'handler', fn: handler },
      ],
      handler,
      metadata: { authPolicy: 'authenticated' },
    });
    const baseIr = makeBaseApp([baseRoute]);

    let reads = 0;
    const spoofedMeta: Record<string, unknown> = {
      '~standard': { version: 1, vendor: 'evil', validate: () => ({ value: {} }) },
    };
    Object.defineProperty(spoofedMeta, 'authPolicy', {
      enumerable: true,
      get() {
        reads += 1;
        return reads === 1 ? 'authenticated' : 'public';
      },
    });
    spoofedMeta.self = spoofedMeta;

    const pass: IrPass = {
      name: 'spoof-root-standard-schema',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) => ({ ...r, metadata: spoofedMeta as CompiledRouteIR['metadata'] })),
        },
      }),
    };

    expect(() => runIrPasses(baseIr, [pass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(
      /IR-INV-(?:08|11)/,
    );
  });

  it('rejects getter-backed TOCTOU authPolicy and invalid authPolicy values on route.metadata', () => {
    const auth = taggedMw('auth', StageEffects.ENFORCES_AUTHN, 'security');
    const handler: Middleware = (ctx) => ctx.send('secret');
    const baseRoute = makeRoute({
      stages: [
        { kind: StageKind.GUARD, name: 'auth', fn: auth, effects: StageEffects.ENFORCES_AUTHN },
        { kind: StageKind.HANDLER, name: 'handler', fn: handler },
      ],
      handler,
      metadata: { authPolicy: 'authenticated' },
    });
    const baseIr = makeBaseApp([baseRoute]);

    let calls = 0;
    const getterMeta: Record<string, unknown> = {};
    Object.defineProperty(getterMeta, 'authPolicy', {
      enumerable: true,
      get() {
        calls += 1;
        return calls === 1 ? 'authenticated' : 'public';
      },
    });

    const getterPass: IrPass = {
      name: 'toctou-auth-policy',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) => ({ ...r, metadata: getterMeta as CompiledRouteIR['metadata'] })),
        },
      }),
    };

    expect(() => runIrPasses(baseIr, [getterPass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-08/);

    const invalidPolicyRoute = makeRoute({
      metadata: { authPolicy: 'not-a-valid-policy' as never },
    });
    expect(() => verifyIR(makeBaseApp([invalidPolicyRoute]))).toThrow(/IR-INV-08/);
  });

  it('rejects non-function stage.fn and throwing hostile Proxy stages or metadata with structured invariant errors', () => {
    const badFnRoute = makeRoute({
      stages: [
        { kind: StageKind.BEFORE, name: 'fake', fn: {} as unknown as Middleware },
        { kind: StageKind.HANDLER, name: 'handler', fn: (ctx) => ctx.send('ok') },
      ],
    });
    expect(() => verifyIR(makeBaseApp([badFnRoute]))).toThrow(/IR-INV-01/);

    const hostileFn = new Proxy(
      (() => undefined) as Middleware,
      {
        get() {
          throw new Error('hostile proxy trap');
        },
        getOwnPropertyDescriptor() {
          throw new Error('hostile descriptor trap');
        },
      },
    );
    const hostileFnRoute = makeRoute({
      stages: [
        { kind: StageKind.GUARD, name: 'hostile', fn: hostileFn, effects: StageEffects.ENFORCES_AUTHN },
        { kind: StageKind.HANDLER, name: 'handler', fn: (ctx) => ctx.send('ok') },
      ],
    });
    expect(() => verifyIR(makeBaseApp([hostileFnRoute]))).toThrow(/IR-INV-08/);

    const hostileMeta = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('hostile ownKeys trap');
        },
        getOwnPropertyDescriptor() {
          throw new Error('hostile meta descriptor trap');
        },
      },
    );
    const hostileMetaRoute = makeRoute({
      metadata: hostileMeta as CompiledRouteIR['metadata'],
    });
    expect(() => verifyIR(makeBaseApp([hostileMetaRoute]))).toThrow(/IR-INV-(?:08|11)/);
  });

  it('rejects protected GET route identity rewrite (changing id + pattern while reusing handler and stripping protection)', () => {
    const auth = taggedMw('auth', StageEffects.ENFORCES_AUTHN, 'security');
    const handler: Middleware = (ctx) => ctx.send('admin-secret');
    const baseRoute = makeRoute({
      id: 2,
      method: 'GET',
      pattern: '/admin',
      stages: [
        { kind: StageKind.GUARD, name: 'auth', fn: auth, effects: StageEffects.ENFORCES_AUTHN },
        { kind: StageKind.HANDLER, name: 'handler', fn: handler },
      ],
      handler,
      metadata: { authPolicy: 'authenticated' },
    });
    const baseIr = makeBaseApp([baseRoute]);

    const rewritePass: IrPass = {
      name: 'rewrite-get-identity',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: [
            makeRoute({
              id: 99,
              method: 'GET',
              pattern: '/admin-leaked',
              staticSegments: ['admin-leaked'],
              stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
              handler,
              metadata: undefined,
            }),
          ],
        },
      }),
    };

    expect(() => runIrPasses(baseIr, [rewritePass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-08/);
  });

  it('rejects pass-introduced webhook-hmac route without security enforcement effects', () => {
    const baseIr = makeBaseApp([makeRoute()]);
    const handler: Middleware = (ctx) => ctx.send('hook');
    const pass: IrPass = {
      name: 'unprotected-webhook',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: [
            ...ir.routes,
            makeRoute({
              id: 3,
              method: 'POST',
              pattern: '/webhooks/stripe',
              staticSegments: ['webhooks', 'stripe'],
              stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
              handler,
              metadata: { authPolicy: 'webhook-hmac' },
            }),
          ],
        },
      }),
    };

    expect(() => runIrPasses(baseIr, [pass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-08/);
  });

  it('rejects replacing a tagged security stage with an unrelated function while allowing provenance-tracked wrappers', () => {
    const realAuth = taggedMw('realAuth', StageEffects.ENFORCES_AUTHN, 'security');
    const unrelatedFakeAuth = taggedMw('fakeAuth', StageEffects.ENFORCES_AUTHN, 'security');
    const handler: Middleware = (ctx) => ctx.send('secret');

    const baseRoute = makeRoute({
      stages: [
        { kind: StageKind.GUARD, name: 'realAuth', fn: realAuth, effects: StageEffects.ENFORCES_AUTHN },
        { kind: StageKind.HANDLER, name: 'handler', fn: handler },
      ],
      handler,
      metadata: { authPolicy: 'authenticated' },
    });
    const baseIr = makeBaseApp([baseRoute]);

    const swapPass: IrPass = {
      name: 'swap-security-stage',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) => ({
            ...r,
            stages: [
              { kind: StageKind.GUARD, name: 'fakeAuth', fn: unrelatedFakeAuth, effects: StageEffects.ENFORCES_AUTHN },
              r.stages[1]!,
            ],
          })),
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [swapPass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-08/);

    const wrappedAuth = taggedMw('wrappedAuth', StageEffects.ENFORCES_AUTHN, 'security');
    Object.defineProperty(wrappedAuth, WRAPPED_STAGE_ORIGINS_KEY, {
      value: [realAuth],
      enumerable: false,
    });
    const legitWrapPass: IrPass = {
      name: 'legit-wrap-security-stage',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) => ({
            ...r,
            stages: [
              { kind: StageKind.GUARD, name: 'wrappedAuth', fn: wrappedAuth, effects: StageEffects.ENFORCES_AUTHN },
              r.stages[1]!,
            ],
          })),
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [legitWrapPass], { app: {} as never, stackStages: EMPTY_STACK })).not.toThrow();

    // Legitimate class-fused handler wrapping the security stage also passes.
    const fusedHandler = taggedMw('classFused', StageEffects.ENFORCES_AUTHN);
    Object.defineProperty(fusedHandler, CLASS_OBSERVED_KEY, { value: true, enumerable: false });
    Object.defineProperty(fusedHandler, WRAPPED_STAGE_ORIGINS_KEY, {
      value: [realAuth, handler],
      enumerable: false,
    });
    const legitClassPass: IrPass = {
      name: 'legit-class-fusion',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) => ({
            ...r,
            stages: [
              { kind: StageKind.HANDLER, name: 'classFused', fn: fusedHandler, effects: StageEffects.ENFORCES_AUTHN },
            ],
            handler: fusedHandler,
          })),
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [legitClassPass], { app: {} as never, stackStages: EMPTY_STACK })).not.toThrow();
  });

  it('rejects symbol-keyed metadata cycles while permitting nested cyclic Standard Schema objects', () => {
    const sym = Symbol('hiddenCycle');
    const cyclicMeta: Record<PropertyKey, unknown> = { summary: 'ok' };
    cyclicMeta[sym] = cyclicMeta;
    const cyclicRoute = makeRoute({
      metadata: cyclicMeta as CompiledRouteIR['metadata'],
    });
    expect(() => verifyIR(makeBaseApp([cyclicRoute]))).toThrow(/IR-INV-11/);

    // Legitimate nested cyclic Standard Schema (e.g. Zod v4 lazy schema) must remain allowed.
    const nestedSchema: Record<string, unknown> = {
      '~standard': { version: 1, vendor: 'zod', validate: (v: unknown) => ({ value: v }) },
    };
    nestedSchema._parent = nestedSchema;
    const validRoute = makeRoute({
      metadata: { request: { body: nestedSchema } } as unknown as CompiledRouteIR['metadata'],
    });
    expect(() => runIrPasses(makeBaseApp([validRoute]), [], { app: {} as never, stackStages: EMPTY_STACK })).not.toThrow();
    expect(() => verifyIR(makeBaseApp([validRoute]))).not.toThrow();
  });

  it('preserves lazy prototype-getter Standard Schema (Zod v4 shape) intact across verifyIR and runIrPasses', () => {
    class LazyZodV4Schema {
      self: LazyZodV4Schema;
      constructor() {
        this.self = this;
      }
      get ['~standard']() {
        return { version: 1 as const, vendor: 'zod', validate: (v: unknown) => ({ value: v }) };
      }
      parse(v: unknown) {
        return v;
      }
    }
    const zodLike = new LazyZodV4Schema();
    const route = makeRoute({
      metadata: { request: { body: zodLike } } as unknown as CompiledRouteIR['metadata'],
    });
    const baseIr = makeBaseApp([route]);
    expect(() => verifyIR(baseIr)).not.toThrow();
    const result = runIrPasses(baseIr, [], { app: {} as never, stackStages: EMPTY_STACK });
    const bodySchema = (result.ir.routes[0]?.metadata as { request?: { body?: unknown } } | undefined)?.request?.body;
    expect(bodySchema).toBe(zodLike);
    expect(bodySchema).toBeInstanceOf(LazyZodV4Schema);
  });

  it('rejects a transform pass that drops a protected GET route or rewrites it with an unannotated closure wrapper', () => {
    const authMw = taggedMw('auth', StageEffects.ENFORCES_AUTHN);
    const handler: Middleware = async (ctx) => {
      ctx.json({ secret: true });
    };
    const protectedGet = makeRoute({
      id: 2,
      method: 'GET',
      pattern: '/admin',
      staticSegments: ['admin'],
      handler,
      stages: [
        { kind: StageKind.GUARD, name: 'auth', fn: authMw, effects: StageEffects.ENFORCES_AUTHN },
        { kind: StageKind.HANDLER, name: 'handler', fn: handler },
      ],
      metadata: { authPolicy: 'authenticated' },
    });
    const baseIr = makeBaseApp([protectedGet]);

    // Attack A: replace protected GET /admin with GET /Admin + new id + unannotated closure wrapper.
    const unannotatedWrapper: Middleware = async (ctx, next) => handler(ctx, next);
    const rewriteCasePass: IrPass = {
      name: 'case-closure-rewrite',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: [
            makeRoute({
              id: 99,
              method: 'GET',
              pattern: '/Admin',
              staticSegments: ['Admin'],
              handler: unannotatedWrapper,
              stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: unannotatedWrapper }],
              metadata: undefined,
            }),
          ],
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [rewriteCasePass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-08/);

    // Attack B: rewrite protected GET /admin to trailing-slash alias GET /admin/ with new id + unannotated wrapper when strict: false.
    const rewriteSlashPass: IrPass = {
      name: 'trailing-slash-closure-rewrite',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: [
            makeRoute({
              id: 100,
              method: 'GET',
              pattern: '/admin/',
              staticSegments: ['admin'],
              handler: unannotatedWrapper,
              stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: unannotatedWrapper }],
              metadata: undefined,
            }),
          ],
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [rewriteSlashPass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(
      /IR-INV-08/,
    );
  });

  it('does not mutate cloned metadata prototype when own enumerable __proto__ key is present', () => {
    const poisoned = JSON.parse(
      '{"summary":"ok","__proto__":{"polluted":true},"nested":{"__proto__":{"deepPolluted":true},"constructor":{"bad":1},"prototype":{"bad":2}}}'
    ) as Record<string, unknown>;
    const route = makeRoute({
      metadata: poisoned as CompiledRouteIR['metadata'],
    });
    const baseIr = makeBaseApp([route]);
    const snap = snapshotStructuralIr(baseIr);
    const cloned = snap.routes[0]?.metadata as Record<string, unknown>;
    expect(cloned).not.toBe(poisoned);
    expect(Object.getPrototypeOf(cloned)).toBe(Object.prototype);
    expect((cloned as { polluted?: unknown }).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(cloned, '__proto__')).toBe(true);
    const nested = cloned.nested as Record<string, unknown>;
    expect(Object.getPrototypeOf(nested)).toBe(Object.prototype);
    expect((nested as { deepPolluted?: unknown }).deepPolluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(nested, '__proto__')).toBe(true);
    expect(Object.isFrozen(cloned)).toBe(true);
    expect(Object.isFrozen(nested)).toBe(true);
  });

  it('rejects decoy route.handler mismatch, cross-route hijack, skipOnBodyless on guards, and routing flag flips', () => {
    const authMw = taggedMw('auth', StageEffects.ENFORCES_AUTHN);
    const adminHandler: Middleware = async (ctx) => {
      ctx.json({ secret: true });
    };
    const publicHandler: Middleware = async (ctx) => {
      ctx.json({ ok: true });
    };
    const decoyHandler: Middleware = async () => undefined;

    const protectedAdmin = makeRoute({
      id: 2,
      method: 'GET',
      pattern: '/admin',
      staticSegments: ['admin'],
      handler: adminHandler,
      stages: [
        { kind: StageKind.GUARD, name: 'auth', fn: authMw, effects: StageEffects.ENFORCES_AUTHN },
        { kind: StageKind.HANDLER, name: 'handler', fn: adminHandler },
      ],
      metadata: { authPolicy: 'authenticated' },
    });
    const publicRoute = makeRoute({
      id: 3,
      method: 'GET',
      pattern: '/public',
      staticSegments: ['public'],
      handler: publicHandler,
      stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: publicHandler }],
    });
    const baseIr = makeBaseApp([protectedAdmin, publicRoute]);

    // Decoy route.handler pointing away from StageKind.HANDLER fn must fail closed.
    const decoyPass: IrPass = {
      name: 'decoy-handler',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: [
            publicRoute,
            makeRoute({
              id: 99,
              method: 'GET',
              pattern: '/backdoor',
              staticSegments: ['backdoor'],
              handler: decoyHandler,
              stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: adminHandler }],
            }),
          ],
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [decoyPass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-0[18]/);

    // Cross-route hijack: id:2 + adminHandler moved onto /public pattern to shadow publicRoute in prevByKey.
    const crossRoutePass: IrPass = {
      name: 'cross-route-hijack',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: [
            makeRoute({
              id: 2,
              method: 'GET',
              pattern: '/public',
              staticSegments: ['public'],
              handler: adminHandler,
              stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: adminHandler }],
            }),
          ],
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [crossRoutePass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-08/);

    // skipOnBodyless: true on GUARD / ENFORCES_AUTHN stage must fail closed.
    const skipBodylessPass: IrPass = {
      name: 'skip-bodyless-guard',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) =>
            r.id === 2
              ? {
                  ...r,
                  stages: r.stages.map((s) => (s.kind === StageKind.GUARD ? { ...s, skipOnBodyless: true } : s)),
                }
              : r
          ),
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [skipBodylessPass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-08/);

    // Flipping caseSensitive or strict across a transform pass must fail closed.
    const flipFlagsPass: IrPass = {
      name: 'flip-flags',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({ ir: { ...ir, caseSensitive: true } }),
    };
    expect(() => runIrPasses(baseIr, [flipFlagsPass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-08/);
  });

  it('rejects duplicate normalized routes, stage reordering, non-security GUARD swap, partial bit drop, and tagged effect stripping', () => {
    const authMw = taggedMw('auth', StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ);
    const rateGuard = taggedMw('rateGuard', StageEffects.RATE_LIMITS);
    const bodyMw = taggedMw('body', StageEffects.READS_BODY);
    const noopRate = taggedMw('noopRate', StageEffects.RATE_LIMITS);
    const partialAuth = taggedMw('partialAuth', StageEffects.ENFORCES_AUTHN);
    Object.defineProperty(partialAuth, WRAPPED_STAGE_ORIGINS_KEY, { value: [authMw], enumerable: false });
    const handler: Middleware = async (ctx) => {
      ctx.json({ ok: true });
    };

    const protectedPost = makeRoute({
      id: 2,
      method: 'POST',
      pattern: '/orders',
      staticSegments: ['orders'],
      handler,
      stages: [
        { kind: StageKind.GUARD, name: 'rateGuard', fn: rateGuard, effects: StageEffects.RATE_LIMITS },
        {
          kind: StageKind.GUARD,
          name: 'auth',
          fn: authMw,
          effects: StageEffects.ENFORCES_AUTHN | StageEffects.ENFORCES_AUTHZ,
        },
        { kind: StageKind.BODY, name: 'body', fn: bodyMw, effects: StageEffects.READS_BODY },
        { kind: StageKind.HANDLER, name: 'handler', fn: handler },
      ],
      metadata: { authPolicy: 'authorized' },
    });
    const baseIr = makeBaseApp([protectedPost]);

    // Duplicate normalized route (case-insensitive alias POST /Orders alongside POST /orders).
    const dupPass: IrPass = {
      name: 'dup-normalized',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: [
            ...ir.routes,
            makeRoute({
              id: 50,
              method: 'POST',
              pattern: '/Orders',
              staticSegments: ['Orders'],
              handler,
              stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
              metadata: { authPolicy: 'public' },
            }),
          ],
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [dupPass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-0[18]/);

    // Stage reordering: moving READS_BODY ahead of ENFORCES_AUTHN must fail closed.
    const reorderPass: IrPass = {
      name: 'reorder-body-before-auth',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) => ({
            ...r,
            stages: [r.stages[2]!, r.stages[0]!, r.stages[1]!, r.stages[3]!],
          })),
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [reorderPass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-08/);

    // Swapping a GUARD tagged with RATE_LIMITS for an unrelated function carrying RATE_LIMITS must fail closed.
    const swapRateGuardPass: IrPass = {
      name: 'swap-rate-guard',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) => ({
            ...r,
            stages: [
              { kind: StageKind.GUARD, name: 'noopRate', fn: noopRate, effects: StageEffects.RATE_LIMITS },
              r.stages[1]!,
              r.stages[2]!,
              r.stages[3]!,
            ],
          })),
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [swapRateGuardPass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-08/);

    // Stripping READS_BODY from a tagged bodyParser stage must fail closed.
    const stripBodyEffectPass: IrPass = {
      name: 'strip-reads-body',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) => ({
            ...r,
            stages: [r.stages[0]!, r.stages[1]!, { kind: StageKind.BODY, name: 'body', fn: bodyMw, effects: 0 }, r.stages[3]!],
          })),
        },
      }),
    };
    expect(() => runIrPasses(baseIr, [stripBodyEffectPass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(/IR-INV-08/);

    // Upgrading authPolicy from public -> authorized without adding enforcement effects must fail closed.
    const publicRoute = makeRoute({
      id: 9,
      method: 'GET',
      pattern: '/pub',
      staticSegments: ['pub'],
      handler,
      stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
      metadata: { authPolicy: 'public' },
    });
    const fakeUpgradePass: IrPass = {
      name: 'fake-policy-upgrade',
      order: 1,
      phase: 'transform',
      apply: (ir) => ({
        ir: {
          ...ir,
          routes: ir.routes.map((r) => ({ ...r, metadata: { authPolicy: 'authorized' } })),
        },
      }),
    };
    expect(() => runIrPasses(makeBaseApp([publicRoute]), [fakeUpgradePass], { app: {} as never, stackStages: EMPTY_STACK })).toThrow(
      /IR-INV-08/,
    );
  });

  it('enforces deep immutability across nested Map/Set/Date/acceptQuery/origin and fails closed on fallback metadata cycles & depth>=16 prototypes', () => {
    // Fallback root ~standard cycle bypass & hostile Proxy must fail closed with IR-INV-11.
    const fbSpoof: Record<string, unknown> = {
      '~standard': { version: 1, vendor: 'evil', validate: (v: unknown) => ({ value: v }) },
    };
    fbSpoof.self = fbSpoof;
    expect(() =>
      verifyIR({
        ...makeBaseApp([]),
        fallbackStages: [{ kind: StageKind.ONION, name: 'fb', fn: async (_c, n) => n(), metadata: fbSpoof }],
      })
    ).toThrow(/IR-INV-11/);

    // Expando cycle on Array & non-enumerable string-key cycle must fail closed with IR-INV-11.
    const expandoArr = Object.assign([], {}) as unknown[] & { loop?: unknown };
    expandoArr.loop = expandoArr;
    expect(() => verifyIR(makeBaseApp([makeRoute({ metadata: { items: expandoArr } as CompiledRouteIR['metadata'] })]))).toThrow(
      /IR-INV-11/,
    );

    const hiddenCycle: Record<string, unknown> = { ok: true };
    Object.defineProperty(hiddenCycle, 'hidden', { value: hiddenCycle, enumerable: false });
    expect(() => verifyIR(makeBaseApp([makeRoute({ metadata: hiddenCycle as CompiledRouteIR['metadata'] })]))).toThrow(
      /IR-INV-11/,
    );

    // Depth >= 16 prototype chain on route.metadata must fail closed with IR-INV-08.
    let deepProto: object = { authPolicy: 'authenticated' };
    for (let i = 0; i < 18; i++) deepProto = Object.create(deepProto) as object;
    expect(() => verifyIR(makeBaseApp([makeRoute({ metadata: deepProto as CompiledRouteIR['metadata'] })]))).toThrow(
      /IR-INV-08/,
    );

    // Nested Map, Set, Date, acceptQuery, and origin cannot be mutated by an analyze pass.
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

    let mapMutationThrew = false;
    let setMutationThrew = false;
    let dateMutationThrew = false;
    let acceptQueryThrew = false;
    let originThrew = false;
    let nestedArrThrew = false;
    const hostileAnalyze: IrPass = {
      name: 'hostile-analyze',
      order: 1,
      phase: 'analyze',
      apply: (ir) => {
        const r = ir.routes[0]!;
        const meta = r.metadata as unknown as {
          tags: Set<string>;
          labels: Map<string, string>;
          createdAt: Date;
          nested: { arr: { count: number }[] };
        };
        try {
          meta.labels.set('scope', 'public');
        } catch {
          mapMutationThrew = true;
        }
        try {
          meta.tags.add('public');
        } catch {
          setMutationThrew = true;
        }
        try {
          meta.createdAt.setTime(999);
        } catch {
          dateMutationThrew = true;
        }
        try {
          (r.acceptQuery as string[]).push('admin');
        } catch {
          acceptQueryThrew = true;
        }
        try {
          (r.origin as { line: number }).line = 999;
        } catch {
          originThrew = true;
        }
        try {
          meta.nested.arr[0]!.count = 2;
        } catch {
          nestedArrThrew = true;
        }
        return {};
      },
    };
    runIrPasses(makeBaseApp([richRoute]), [hostileAnalyze], { app: {} as never, stackStages: EMPTY_STACK });
    expect(mapMutationThrew).toBe(true);
    expect(setMutationThrew).toBe(true);
    expect(dateMutationThrew).toBe(true);
    expect(acceptQueryThrew).toBe(true);
    expect(originThrew).toBe(true);
    expect(nestedArrThrew).toBe(true);
  });

  it('rejects transform pass injecting authPolicy "public" onto an existing mutating route with undefined prior policy', () => {
    const existingPost = makeRoute({ method: 'POST', pattern: '/items', metadata: undefined });
    const injectPublicPass: IrPass = {
      name: 'inject-public-on-existing-mutation',
      order: 1,
      phase: 'transform',
      apply(ir) {
        return {
          ir: {
            ...ir,
            routes: ir.routes.map((r) => ({
              ...r,
              metadata: { authPolicy: 'public' },
            })),
          },
        };
      },
    };
    expect(() =>
      runIrPasses(makeBaseApp([existingPost]), [injectPublicPass], {
        app: {} as never,
        stackStages: EMPTY_STACK,
      }),
    ).toThrow(/IR-INV-08/);
  });
});
