import { describe, expect, it } from 'vitest';
import {
  INSPECT_PROVIDER,
  MIDDLEWARE_META,
  STAGE_EFFECTS,
  StageEffects,
  StageKind,
  type CompiledRouteIR,
  type Context,
  type HttpMethod,
  type Middleware,
  type ParamDescriptorIR,
  type Router,
} from '@nextrush/types';
import { createApp } from '@nextrush/core';
import { tagSecurityCapabilities } from '@nextrush/shared/executor';
import { CAPABILITIES, buildApplicationModel, computeRouteSemanticHash, doctor, snapshot } from '../index';
import { withCompileContract } from './_shared/compilable-test-router';

function createMockRouter(routes: { method: string; path: string; handler: (ctx: Context) => unknown }[]) {
  const mw: Middleware = async (ctx, next) => {
    const found = routes.find((r) => r.method === ctx.method && r.path === ctx.path);
    if (found) {
      await found.handler(ctx);
      return;
    }
    await next();
  };
  return withCompileContract({
    routes: () => mw,
    [INSPECT_PROVIDER]: () => ({
      routes: routes.map((r) => ({ method: r.method, path: r.path, state: 'declared' as const, middleware: [] })),
    }),
  });
}

describe('Wave 4 Task 5.1: CAPABILITIES & buildApplicationModel', () => {
  it('exposes CAPABILITIES with nextrush.capability.v1 contracts', () => {
    expect(CAPABILITIES.length).toBeGreaterThanOrEqual(10);
    for (const cap of CAPABILITIES) {
      expect(cap.schema).toBe('nextrush.capability.v1');
      expect(cap.id.length).toBeGreaterThan(0);
      expect(cap.supportedRuntimes.length).toBeGreaterThan(0);
    }
    const ids = CAPABILITIES.map((c) => c.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'tree',
        'inspect',
        'middleware',
        'doctor',
        'explain',
        'context',
        'trace',
        'batch',
        'snapshot',
        'createReceipt',
      ]),
    );
  });

  it('buildApplicationModel builds nextrush.model.v1 without invoking async app.ready()', () => {
    let booted = false;
    const router = createMockRouter([
      { method: 'GET', path: '/users/:id', handler: (ctx) => ctx.json({ id: '1' }) },
      { method: 'POST', path: '/users', handler: (ctx) => ctx.json({ created: true }) },
    ]);

    const app = createApp({ router: router as never });
    app.extend({
      name: 'db-extension',
      setup() {
        booted = true;
      },
    });
    app.use((_ctx, next) => next());

    const model = buildApplicationModel(app);
    expect(booted).toBe(false);
    expect(model.schema).toBe('nextrush.model.v1');
    expect(model.ready).toBe(false);
    expect(model.routes.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /users/:id', 'POST /users']);
    expect(model.extensions).toContain('db-extension');
    expect(model.middleware.length).toBe(1);
    expect(model.middleware[0]?.state).toBe('unknown');
    expect(model.hashes.hashAlgorithm).toBe('sha256');
    expect(model.hashes.semanticHash).toMatch(/^[0-9a-f]{64}$/);
    expect(model.hashes.planHash).toMatch(/^[0-9a-f]{64}$/);
    expect(model.hashes.apiHash).toMatch(/^[0-9a-f]{64}$/);
    expect(model.hashes.topologyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(model.hashes.securityHash).toMatch(/^[0-9a-f]{64}$/);
    expect(model.hashes.modelHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('produces independent hashes: adding a route changes apiHash without changing securityHash', () => {
    const r1 = createMockRouter([{ method: 'GET', path: '/health', handler: (ctx) => ctx.json({ ok: true }) }]);
    const a1 = createApp({ router: r1 as never });

    const r2 = createMockRouter([
      { method: 'GET', path: '/health', handler: (ctx) => ctx.json({ ok: true }) },
      { method: 'GET', path: '/metrics', handler: (ctx) => ctx.json({ ok: true }) },
    ]);
    const a2 = createApp({ router: r2 as never });

    const m1 = buildApplicationModel(a1);
    const m2 = buildApplicationModel(a2);

    expect(m1.hashes.apiHash).not.toBe(m2.hashes.apiHash);
    expect(m1.hashes.modelHash).not.toBe(m2.hashes.modelHash);
    expect(m1.hashes.securityHash).toBe(m2.hashes.securityHash);
  });

  it('attaches compiled route fields from the compiled IR onto model routes', async () => {
    const authMw: Middleware = async (_ctx, next) => {
      await next();
    };
    Object.defineProperty(authMw, 'name', { value: 'verifyJwt' });
    (authMw as unknown as Record<symbol, unknown>)[STAGE_EFFECTS] = StageEffects.ENFORCES_AUTHN;
    const param: ParamDescriptorIR = {
      name: 'id',
      segmentIndex: 1,
      constraint: { kind: 'int', raw: 'int' },
    };
    const itemHandler = ((ctx: Context) => ctx.json({ ok: true })) as never;
    const compiledRoute: CompiledRouteIR = {
      id: 2,
      method: 'GET',
      pattern: '/items/:id<int>',
      handler: itemHandler,
      staticSegments: ['items', null],
      params: [param],
      isWildcard: false,
      autoHead: false,
      caps: 0 as CompiledRouteIR['caps'],
      executionTier: 'tier1-direct',
      allowHeader: 'GET',
      metadata: { authPolicy: 'authenticated' },
      stages: [
        { kind: StageKind.BEFORE, name: 'verifyJwt', fn: authMw, effects: StageEffects.ENFORCES_AUTHN },
        { kind: StageKind.HANDLER, name: 'handler', fn: itemHandler },
      ],
    };
    const router = withCompileContract(
      {
        routes: (): Middleware => async (_ctx, next) => {
          await next();
        },
        [INSPECT_PROVIDER]: () => ({
          routes: [
            {
              method: 'GET',
              path: '/items/:id<int>',
              state: 'declared' as const,
              middleware: [authMw],
              metadata: { authPolicy: 'authenticated' },
            },
          ],
        }),
      },
      () => [compiledRoute],
    ) as unknown as Router;
    const app = createApp({ router });
    await app.ready();
    const model = buildApplicationModel(app);
    expect(model.ready).toBe(true);
    const compiledFromApp = app.compile().ir.routes[0]!;
    expect(model.routes[0]).toMatchObject({
      method: 'GET',
      path: '/items/:id<int>',
      executionTier: 'route-first-lean',
      params: [param],
      effects: StageEffects.ENFORCES_AUTHN,
      authPolicy: 'authenticated',
      routeSemanticHash: computeRouteSemanticHash(compiledFromApp),
    });
    expect(model.routes[0]?.routeSemanticHash).toMatch(/^[0-9a-f]{64}$/);
    await app.close();
  });

  it('derives security entries from StageEffects and security metadata rather than function names', async () => {
    const makeApp = (
      name: string,
      options: { effects?: number; category?: string; authPolicy?: 'authenticated' } = {},
    ) => {
      const mw: Middleware = async (_ctx, next) => next();
      Object.defineProperty(mw, 'name', { value: name });
      if (options.effects !== undefined) {
        (mw as unknown as Record<symbol, unknown>)[STAGE_EFFECTS] = options.effects;
      }
      if (options.category !== undefined) {
        (mw as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = { name, category: options.category };
      }
      const router = withCompileContract({
        routes: (): Middleware => async (_ctx, next) => next(),
        [INSPECT_PROVIDER]: () => ({
          routes: [
            {
              method: 'GET',
              path: '/probe',
              state: 'declared' as const,
              middleware: [mw],
              ...(options.authPolicy !== undefined ? { metadata: { authPolicy: options.authPolicy } } : {}),
            },
          ],
        }),
      }) as unknown as Router;
      return createApp({ router });
    };

    const plain = buildApplicationModel(makeApp('authGuard'));
    const disguisedSecurityName = buildApplicationModel(makeApp('requireAuthJwt', { category: 'custom' }));
    const enforced = buildApplicationModel(makeApp('innocentLogger', { effects: StageEffects.ENFORCES_AUTHN }));
    const policy = buildApplicationModel(makeApp('innocentLogger', { authPolicy: 'authenticated' }));

    expect(disguisedSecurityName.hashes.securityHash).toBe(plain.hashes.securityHash);
    expect(enforced.hashes.securityHash).not.toBe(plain.hashes.securityHash);
    expect(policy.hashes.securityHash).not.toBe(plain.hashes.securityHash);

    const capOnlyFn: Middleware = async (_ctx, next) => next();
    const probeHandler = () => {};
    tagSecurityCapabilities(capOnlyFn, ['webhook-hmac']);
    const capOnlyApp = createApp({
      router: withCompileContract(
        {
          routes: (): Middleware => async (_ctx, next) => next(),
          [INSPECT_PROVIDER]: () => ({
            routes: [{ method: 'POST', path: '/probe', state: 'declared' as const, middleware: [] }],
          }),
        },
        (): readonly CompiledRouteIR[] => [
          {
            id: 2,
            method: 'POST',
            pattern: '/probe',
            staticSegments: ['probe'],
            params: [],
            isWildcard: false,
            allowHeader: 'POST',
            caps: 0,
            executionTier: 'tier1-onion',
            stages: [
              { kind: StageKind.GUARD, name: 'hmac', fn: capOnlyFn, securityCapabilities: ['webhook-hmac'] },
              { kind: StageKind.HANDLER, name: 'h', fn: probeHandler },
            ],
            handler: probeHandler,
            autoHead: false,
          },
        ],
      ) as unknown as Router,
    });
    const plainPostApp = createApp({
      router: withCompileContract(
        {
          routes: (): Middleware => async (_ctx, next) => next(),
          [INSPECT_PROVIDER]: () => ({
            routes: [{ method: 'POST', path: '/probe', state: 'declared' as const, middleware: [] }],
          }),
        },
        (): readonly CompiledRouteIR[] => [
          {
            id: 2,
            method: 'POST',
            pattern: '/probe',
            staticSegments: ['probe'],
            params: [],
            isWildcard: false,
            allowHeader: 'POST',
            caps: 0,
            executionTier: 'tier1-onion',
            stages: [{ kind: StageKind.HANDLER, name: 'h', fn: probeHandler }],
            handler: probeHandler,
            autoHead: false,
          },
        ],
      ) as unknown as Router,
    });
    await capOnlyApp.ready();
    await plainPostApp.ready();
    const capModel = buildApplicationModel(capOnlyApp);
    const plainModel = buildApplicationModel(plainPostApp);
    expect(capModel.routes[0]?.routeSemanticHash).toMatch(/^[0-9a-f]{64}$/);
    expect(plainModel.routes[0]?.routeSemanticHash).toMatch(/^[0-9a-f]{64}$/);
    expect(capModel.hashes.securityHash).not.toBe(plainModel.hashes.securityHash);
    await capOnlyApp.close();
    await plainPostApp.close();
  });

  it('promotes structural doctor checks to error severity with high confidence', () => {
    const api = withCompileContract({
      routes: (): Middleware => async (_ctx, next) => next(),
      [INSPECT_PROVIDER]: () => ({
        routes: [
          { method: 'GET', path: '/files/*', state: 'declared' as const },
          { method: 'GET', path: '/files/logo', state: 'declared' as const },
        ],
      }),
    }) as unknown as Router;
    const app = createApp({ router: api });
    const errorHandlerMw: Middleware = async (_ctx, next) => next();
    (errorHandlerMw as unknown as Record<symbol, unknown>)[MIDDLEWARE_META] = {
      name: 'errorHandler',
      category: 'error-handling',
    };
    app.use(errorHandlerMw);

    const model = buildApplicationModel(app);
    const shadowed = model.checks.find((c) => c.code === 'NR_RTR_SHADOWED_ROUTE');
    expect(shadowed).toMatchObject({ severity: 'error', confidence: 'high' });
  });

  it('wires the security analyzer into doctor() with profile and strict options', async () => {
    const orderHandler = ((ctx: Context) => ctx.json({ ok: true })) as never;
    const postRouter = withCompileContract(
      {
        routes: (): Middleware => async (_ctx, next) => next(),
        [INSPECT_PROVIDER]: () => ({
          routes: [{ method: 'POST', path: '/orders', state: 'declared' as const }],
        }),
      },
      () => [
        {
          id: 2,
          method: 'POST',
          pattern: '/orders',
          handler: orderHandler,
          staticSegments: ['orders'],
          params: [],
          isWildcard: false,
          autoHead: false,
          caps: 0 as CompiledRouteIR['caps'],
          executionTier: 'tier1-direct',
          allowHeader: 'POST',
          stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: orderHandler }],
        },
      ],
    ) as unknown as Router;
    const app = createApp({ router: postRouter });
    await app.ready();

    const defaultDoc = doctor(app);
    const unauthCheck = defaultDoc.checks.find((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION');
    expect(unauthCheck?.severity).toBe('warning');
    expect(unauthCheck?.fix).toContain('ENFORCES_AUTHN');
    expect(defaultDoc.status).toBe('degraded');

    const strictDoc = doctor(app, { strict: true });
    expect(strictDoc.checks.find((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION')?.severity).toBe('error');
    expect(strictDoc.status).toBe('unhealthy');

    const webhookDoc = doctor(app, { profile: 'public-webhook' });
    expect(webhookDoc.checks.find((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION')?.fix).toContain('webhook-hmac');

    const snap = await snapshot(app, { profile: 'public-webhook' });
    expect(snap.doctor.checks.find((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION')?.fix).toContain('webhook-hmac');

    await app.close();
  });

  it('skips the analyzer gracefully when compile reports APP_NOT_READY on an unbooted app', () => {
    const postRouter = withCompileContract(
      {
        routes: (): Middleware => async (_ctx, next) => next(),
        [INSPECT_PROVIDER]: () => ({
          routes: [{ method: 'POST', path: '/orders', state: 'declared' as const }],
        }),
      },
      () => [],
    ) as unknown as Router;
    const app = createApp({ router: postRouter });
    const doc = doctor(app);
    expect(doc.checks.some((c) => c.code === 'NR_SEC_UNAUTHENTICATED_MUTATION')).toBe(false);
    expect(buildApplicationModel(app).hashes.modelHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('router INSPECT_PROVIDER receiver binding', () => {
  it('reads routes from a class-based router whose provider depends on this', () => {
    class ClassRouter {
      private readonly opts = { prefix: '' };

      compileRoutes() {
        return [];
      }

      compileMatcher() {
        return {
          match: () => null,
          findAllowed: () => ({ allowed: [], allowHeader: '' }),
        };
      }

      [INSPECT_PROVIDER](): {
        providerId: string;
        data: { prefix: string; registrations: { method: string; path: string; middleware: [] }[] };
      } {
        return {
          providerId: 'nextrush.router',
          data: {
            prefix: this.opts.prefix,
            registrations: [{ method: 'GET', path: '/health', middleware: [] }],
          },
        };
      }
    }

    const app = createApp({ router: new ClassRouter() as never });
    const model = buildApplicationModel(app);

    expect(model.routes).toEqual([expect.objectContaining({ method: 'GET', path: '/health' })]);
    expect(model.missingProviders).not.toContain('router');
  });

  it('includes sorted route-level securityCapabilities in ApplicationModel and snapshot() output', async () => {
    const orderHandler = ((ctx: Context) => ctx.json({ ok: true })) as never;
    const csrfGuard = tagSecurityCapabilities(
      async (_ctx, next) => {
        await next();
      },
      ['csrf'],
    );
    const corsGuard = tagSecurityCapabilities(
      async (_ctx, next) => {
        await next();
      },
      ['cors'],
    );

    const postRouter = withCompileContract(
      {
        routes: (): Middleware => async (_ctx, next) => next(),
        [INSPECT_PROVIDER]: () => ({
          routes: [{ method: 'POST', path: '/orders', state: 'declared' as const }],
        }),
      },
      () => [
        {
          id: 1,
          method: 'POST',
          pattern: '/orders',
          handler: orderHandler,
          staticSegments: ['orders'],
          params: [],
          isWildcard: false,
          autoHead: false,
          caps: 0 as CompiledRouteIR['caps'],
          executionTier: 'tier1-direct',
          allowHeader: 'POST',
          stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: orderHandler }],
        },
      ],
    ) as unknown as Router;

    const app = createApp({ router: postRouter });
    app.use(csrfGuard);
    app.use(corsGuard);

    const snap = await snapshot(app);
    const orderRoute = snap.model.routes.find((r) => r.method === 'POST' && r.path === '/orders');
    expect(orderRoute?.securityCapabilities).toEqual(['cors', 'csrf']);
  });
});
