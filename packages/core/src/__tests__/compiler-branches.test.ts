import { errorHandler } from '@nextrush/errors';
import {
  DISPATCH_SETTLED_SYNC,
  INSPECT_PROVIDER,
  ROUTE_METADATA,
  StageKind,
  type CompiledRouteIR,
  type Context,
  type Middleware,
  type StandardSchemaV1,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
import { doctor } from '../ax';
import { buildApplicationModel } from '../ax/model';
import {
  expandInlineContractEntries,
  isInlineRouteContract,
} from '../compiler/inline-contract';
import { compileStageExecutor, tagStage } from '../compiler/stage-executor';

function schemaOf<T>(
  check: (value: unknown) => value is T,
  issues: readonly { message: string }[] = [{ message: 'invalid' }]
): StandardSchemaV1<T, T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value: unknown) {
        return check(value) ? { value } : { issues };
      },
    },
  };
}

const stringSchema = schemaOf<string>((v): v is string => typeof v === 'string');
const transformingParamsSchema = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate(value: unknown) {
      const rec = value as Record<string, string>;
      if (typeof rec?.id === 'string' && rec.id.length > 0) {
        return { value: { id: rec.id, upper: rec.id.toUpperCase() } };
      }
      return { issues: [{ message: 'id required' }] };
    },
  },
} as unknown as StandardSchemaV1<Record<string, string>, Record<string, string>>;

function validateCtx(overrides: Record<string, unknown> = {}): Context & {
  status: number;
  responded: boolean;
  jsonOut: unknown;
} {
  const ctx = {
    status: 200,
    responded: false,
    params: {},
    query: 'ok',
    headers: {},
    body: undefined,
    jsonOut: undefined as unknown,
    json(v: unknown) {
      (this as { jsonOut: unknown }).jsonOut = v;
      (this as { responded: boolean }).responded = true;
    },
    ...overrides,
  };
  return ctx as unknown as Context & { status: number; responded: boolean; jsonOut: unknown };
}

describe('inline contract predicate and expansion', () => {
  it('classifies values by contract keys only', () => {
    expect(isInlineRouteContract(null)).toBe(false);
    expect(isInlineRouteContract(42)).toBe(false);
    expect(isInlineRouteContract('x')).toBe(false);
    expect(isInlineRouteContract(() => undefined)).toBe(false);
    expect(isInlineRouteContract({})).toBe(false);
    expect(isInlineRouteContract({ [ROUTE_METADATA]: {} })).toBe(false);
    expect(isInlineRouteContract({ body: stringSchema })).toBe(true);
    expect(isInlineRouteContract({ statusCode: 201 })).toBe(true);
  });

  it('passes through entries without a leading contract and expands full metadata', () => {
    const mw: Middleware = (_ctx, next) => next();
    expect(expandInlineContractEntries([])).toEqual([]);
    expect(expandInlineContractEntries([mw])).toEqual([mw]);

    const handler: Middleware = (ctx) => {
      ctx.json({ ok: true });
    };
    const out = expandInlineContractEntries([
      {
        summary: 's',
        description: 'd',
        tags: ['t'],
        deprecated: true,
        visibility: 'internal',
        acceptQuery: ['q'],
        body: stringSchema,
        query: stringSchema,
        params: stringSchema,
        headers: stringSchema,
        response: { 200: stringSchema },
        statusCode: 201,
      },
      handler,
    ]);
    const marker = out[0] as unknown as Record<symbol, Record<string, unknown>>;
    expect(Object.keys(marker[ROUTE_METADATA] as object).sort()).toEqual([
      'acceptQuery',
      'bodySchema',
      'deprecated',
      'description',
      'headersSchema',
      'paramsSchema',
      'querySchema',
      'responseSchemas',
      'statusCode',
      'summary',
      'tags',
      'visibility',
    ]);
    expect(out[1]).toBeTypeOf('function');
    expect(out[2]).toBe(handler);
  });

  it('validates params and query with transform and failure targets', async () => {
    const [stage] = expandInlineContractEntries([
      { params: transformingParamsSchema, query: stringSchema },
      (ctx) => ctx.json({ ok: true }),
    ]).filter((e) => typeof e === 'function' && e !== undefined).slice(0, 1) as Middleware[];
    const validate = stage as Middleware;

    const badParams = validateCtx({ params: {}, query: 'ok' });
    await validate(badParams, async () => {});
    expect(badParams.status).toBe(400);
    expect((badParams.jsonOut as { target: string }).target).toBe('params');

    const goodParams = validateCtx({ params: { id: 'ab' }, query: 'ok' });
    await validate(goodParams, async () => {});
    expect(goodParams.responded).toBe(false);
    expect(goodParams.params).toEqual({ id: 'ab', upper: 'AB' });

    const badQuery = validateCtx({ params: { id: 'ab' }, query: 42 });
    await validate(badQuery, async () => {});
    expect((badQuery.jsonOut as { target: string }).target).toBe('query');
  });

  it('validates headers and reads body via readBody fallback', async () => {
    const withBody = expandInlineContractEntries([
      { headers: stringSchema, body: transformingParamsSchema },
      (ctx) => ctx.json({ ok: true }),
    ]);
    const validate = withBody.find((e) => typeof e === 'function') as Middleware;

    const badHeaders = validateCtx({ headers: 42 });
    await validate(badHeaders, async () => {});
    expect((badHeaders.jsonOut as { target: string }).target).toBe('headers');

    const viaReadBody = validateCtx({
      headers: 'ok',
      body: undefined,
      readBody: async () => ({ id: 'zz' }),
    });
    await validate(viaReadBody, async () => {});
    expect(viaReadBody.body).toEqual({ id: 'zz', upper: 'ZZ' });
  });
});

describe('stage executor settlement branches', () => {
  function executorCtx() {
    const headers = new Map<string, string>();
    const ctx: Record<string, unknown> = {
      method: 'GET',
      path: '/t',
      status: 200,
      responded: false,
      body: undefined,
      params: {},
      state: {},
      set(k: string, v: string) {
        headers.set(k.toLowerCase(), v);
      },
      json(v: unknown) {
        ctx['body'] = v;
        ctx['responded'] = true;
      },
      send(v: unknown) {
        ctx['body'] = v;
        ctx['responded'] = true;
      },
    };
    return ctx as unknown as Context & { body: unknown; status: number };
  }

  it('settles handler-returned null, binary, and Response values through the shared settler', async () => {
    const nullExec = compileStageExecutor(
      [{ kind: StageKind.HANDLER, name: 'h', fn: (() => null) as unknown as Middleware }],
      { warnDoubleResponse: false }
    );
    const nullCtx = executorCtx();
    await nullExec(nullCtx);
    expect(nullCtx.body).toBeNull();

    const bytes = new Uint8Array([1, 2, 3]);
    const binExec = compileStageExecutor(
      [{ kind: StageKind.HANDLER, name: 'h', fn: (() => bytes) as unknown as Middleware }],
      { warnDoubleResponse: false }
    );
    const binCtx = executorCtx();
    await binExec(binCtx);
    expect(binCtx.body).toBe(bytes);

    const resExec = compileStageExecutor(
      [{ kind: StageKind.HANDLER, name: 'h', fn: (async () => new Response('hi', { status: 202, headers: { 'x-a': '1' } })) as unknown as Middleware }],
      { warnDoubleResponse: false }
    );
    const resCtx = executorCtx();
    await resExec(resCtx);
    expect(resCtx.status).toBe(202);
    expect(new TextDecoder().decode(resCtx.body as Uint8Array)).toBe('hi');
  });

  it('resumes direct stages after a value-returning handler', async () => {
    const trace: string[] = [];
    const after = tagStage((_ctx: Context) => {
      trace.push('after');
    }, StageKind.AFTER);
    const exec = compileStageExecutor(
      [
        {
          kind: StageKind.HANDLER,
          name: 'h',
          fn: (() => {
            trace.push('handler');
            return { v: 1 };
          }) as unknown as Middleware,
        },
        { kind: StageKind.AFTER, name: 'after', fn: after },
      ],
      { warnDoubleResponse: false }
    );
    const ctx = executorCtx();
    await exec(ctx);
    expect(trace).toEqual(['handler', 'after']);
    expect(ctx.body).toEqual({ v: 1 });
  });
});

describe('compileApp structure and doctor sequence ordering', () => {
  it('builds global fallback stages and matches compiled routes', async () => {
    const app = createApp();
    app.use((_ctx, next) => next());
    await app.ready();
    const compiled = app.compile();
    expect(compiled.hasGlobalFallback).toBe(true);
    expect(compiled.ir.fallbackStages).toHaveLength(1);
    expect(compiled.matcher).toBeNull();
    const ctx = executorCtxForFallback();
    await compiled.executeFallback(ctx);
    expect(ctx.body).toBeUndefined();
  });

  function executorCtxForFallback(): Context {
    return {
      method: 'GET',
      path: '/missing',
      status: 200,
      responded: false,
      params: {},
      state: {},
      set: () => undefined,
      json: () => undefined,
      send: () => undefined,
    } as unknown as Context;
  }

  it('doctor flags errorHandler registered after a baked mount via ledger sequence', async () => {
    const sub = {
      compileRoutes: (): readonly CompiledRouteIR[] => [],
      mount: () => undefined,
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    };
    const main = {
      mount: () => undefined,
      compileRoutes: (): readonly CompiledRouteIR[] => [],
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      get: () => main,
    };
    const badApp = createApp({ router: main as never });
    badApp.route('/api', sub as never);
    badApp.use(errorHandler());
    expect(doctor(badApp).checks.some((c) => c.code === 'ERROR_HANDLER_AFTER_ROUTES')).toBe(true);

    const goodApp = createApp({ router: main as never });
    goodApp.use(errorHandler());
    goodApp.route('/api', sub as never);
    expect(doctor(goodApp).checks.some((c) => c.code === 'ERROR_HANDLER_AFTER_ROUTES')).toBe(false);
  });

  it('buildApplicationModel deduplicates baked mount routes already present at root', () => {
    const childRouter = {
      compileRoutes: (): readonly CompiledRouteIR[] => [],
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]: () => ({
        routes: [{ method: 'GET', path: '/v1/ping', state: 'declared' }],
      }),
    };
    const mainRouter = {
      mount: () => undefined,
      compileRoutes: (): readonly CompiledRouteIR[] => [],
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      [INSPECT_PROVIDER]: () => ({
        routes: [{ method: 'GET', path: '/api/v1/ping', state: 'declared' }],
      }),
    };
    const app = createApp({ router: mainRouter as never });
    app.route('/api', childRouter as never);
    const model = buildApplicationModel(app);
    expect(model.routes.filter((r) => r.path === '/api/v1/ping')).toHaveLength(1);
    expect(model.mounts[0]?.childrenCount).toBe(1);
  });

  it('records increasing ledger sequence for array-prefix baked mounts', () => {
    const sub = {
      compileRoutes: (): readonly CompiledRouteIR[] => [],
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
    };
    const main = {
      mount: () => undefined,
      compileRoutes: (): readonly CompiledRouteIR[] => [],
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      get: () => main,
    };
    const app = createApp({ router: main as never });
    app.use((_ctx, next) => next());
    app.route(['/a', '/b'], sub as never);
    const ledger = app[INSPECT_PROVIDER]();
    expect(ledger.middleware[0]?.seq).toBe(1);
    expect(ledger.mounts.map((m) => m.seq)).toEqual([2, 3]);
  });
});

describe('compileApp with a compiled-route router double', () => {
  interface MockCtx {
    method: string;
    path: string;
    status: number;
    responded: boolean;
    params: Record<string, string>;
    state: Record<string, unknown>;
    body: unknown;
    headersSent: boolean;
    set(key: string, value: string): void;
    json(value: unknown): void;
    send(value: unknown): void;
  }

  function mockCtx(method: string, path: string, params: Record<string, string> = {}): MockCtx {
    const ctx: MockCtx = {
      method,
      path,
      status: 200,
      responded: false,
      params,
      state: {},
      body: undefined,
      headersSent: false,
      set() {},
      json(v: unknown) {
        ctx.body = v;
        ctx.responded = true;
      },
      send(v: unknown) {
        ctx.body = v;
        ctx.responded = true;
      },
    };
    return ctx;
  }

  function routeIR(
    id: number,
    method: CompiledRouteIR['method'],
    pattern: string,
    handler: Middleware
  ): CompiledRouteIR {
    const segments = pattern.split('/').filter((s) => s.length > 0);
    return {
      id,
      method,
      pattern,
      staticSegments: segments.map((s) => (s.startsWith(':') ? null : s)),
      params: segments.flatMap((s, i) =>
        s.startsWith(':') ? [{ name: s.slice(1), segmentIndex: i }] : []
      ),
      isWildcard: false,
      allowHeader: method,
      caps: 0 as CompiledRouteIR['caps'],
      executionTier: 'tier1-direct',
      stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler }],
      handler,
      autoHead: false,
    };
  }

  function fakeRouter(routes: readonly CompiledRouteIR[]): unknown {
    const fake: Record<string, unknown> = {
      compileRoutes: () => routes,
      compileMatcher: (compiled: readonly CompiledRouteIR[]) => ({
        match(method: string, path: string) {
          const pathSegs = path.split('/').filter((s) => s.length > 0);
          for (const route of compiled) {
            if (route.method !== method) continue;
            const patSegs = route.pattern.split('/').filter((s) => s.length > 0);
            if (patSegs.length !== pathSegs.length) continue;
            const params: Record<string, string> = {};
            let ok = true;
            for (let i = 0; i < patSegs.length; i++) {
              const pat = patSegs[i]!;
              if (pat.startsWith(':')) params[pat.slice(1)] = pathSegs[i]!;
              else if (pat !== pathSegs[i]) {
                ok = false;
                break;
              }
            }
            if (ok) return { route, params };
          }
          return null;
        },
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      }),
      routes: () => async (_ctx: Context, next: () => Promise<void>) => next(),
      seal: () => fake,
      mount: () => fake,
    };
    return fake;
  }

  it('compiles routes with global stages, matcher, and bodyless executor selection', async () => {
    const { SKIP_ON_BODYLESS } = await import('../application-pipeline');
    const trace: string[] = [];
    const skipMw = Object.assign(
      (_ctx: Context, next: () => Promise<void>) => {
        trace.push('skip');
        return next();
      },
      { [SKIP_ON_BODYLESS]: true }
    ) as Middleware;
    const router = fakeRouter([
      routeIR(1, 'GET', '/users/:id', (ctx) => {
        trace.push('handler');
        ctx.json({ id: ctx.params.id });
      }),
      routeIR(2, 'POST', '/items', (ctx) => {
        trace.push('create');
        ctx.status = 201;
        ctx.json({ ok: true });
      }),
    ]);
    const app = createApp({ router: router as never });
    app.use(async (ctx, next) => {
      trace.push('global');
      ctx.set('x-global', '1');
      await next();
    });
    app.use(skipMw);
    await app.ready();

    const compiled = app.compile();
    const getRoute = compiled.ir.routes.find((r) => r.method === 'GET' && r.pattern === '/users/:id');
    expect(getRoute).toBeDefined();
    expect(compiled.hasGlobalFallback).toBe(true);
    expect(compiled.matcher?.match('GET', '/users/42')?.route.id).toBe(getRoute!.id);

    const getCtx = mockCtx('GET', '/users/42', { id: '42' });
    await compiled.executeRoute(getRoute!, getCtx as unknown as Context);
    expect(trace).toEqual(['global', 'handler']);
    expect(getCtx.body).toEqual({ id: '42' });

    const postRoute = compiled.ir.routes.find((r) => r.method === 'POST' && r.pattern === '/items')!;
    trace.length = 0;
    await compiled.executeRoute(postRoute, mockCtx('GET', '/items') as unknown as Context);
    expect(trace).toEqual(['global', 'create']);

    trace.length = 0;
    await compiled.executeRoute(postRoute, mockCtx('POST', '/items') as unknown as Context);
    expect(trace).toEqual(['global', 'skip', 'create']);
  });

  it('executeRoute error precedence: default format, onError passthrough, custom handler wins', async () => {
    const router1 = fakeRouter([
      routeIR(11, 'GET', '/boom', () => {
        throw new Error('kaboom-default');
      }),
    ]);
    const app1 = createApp({ router: router1 as never });
    await app1.ready();
    const route1 = app1.compile().ir.routes.find((r) => r.pattern === '/boom')!;
    const ctx1 = mockCtx('GET', '/boom');
    await app1.compile().executeRoute(route1, ctx1 as unknown as Context);
    expect(ctx1.status).toBe(500);
    expect((ctx1.body as { status: number }).status).toBe(500);

    const router2 = fakeRouter([
      routeIR(12, 'GET', '/boom', () => {
        throw new Error('kaboom-passthrough');
      }),
    ]);
    const app2 = createApp({
      router: router2 as never,
      fetch: { onError: () => new Response('custom', { status: 599 }) },
    });
    await app2.ready();
    const route2 = app2.compile().ir.routes.find((r) => r.pattern === '/boom')!;
    await expect(
      app2.compile().executeRoute(route2, mockCtx('GET', '/boom') as unknown as Context)
    ).rejects.toThrow('kaboom-passthrough');

    const router3 = fakeRouter([
      routeIR(13, 'GET', '/boom', () => {
        throw new Error('kaboom-custom');
      }),
    ]);
    const app3 = createApp({
      router: router3 as never,
      fetch: { onError: () => new Response('custom', { status: 599 }) },
    });
    app3.setErrorHandler((err, ctx) => {
      ctx.status = 503;
      ctx.json({ custom: err.message });
    });
    await app3.ready();
    const route3 = app3.compile().ir.routes.find((r) => r.pattern === '/boom')!;
    const ctx3 = mockCtx('GET', '/boom');
    await app3.compile().executeRoute(route3, ctx3 as unknown as Context);
    expect(ctx3.status).toBe(503);
    expect(ctx3.body).toEqual({ custom: 'kaboom-custom' });
  });

  it('direct executor resumes after async stages and still runs AFTER stages', async () => {
    const trace: string[] = [];
    const exec = compileStageExecutor(
      [
        {
          kind: StageKind.GUARD,
          name: 'guard',
          fn: tagStage(async (_ctx: Context) => {
            await Promise.resolve();
            trace.push('guard');
          }, StageKind.GUARD),
        },
        {
          kind: StageKind.HANDLER,
          name: 'handler',
          fn: ((_ctx: Context) => {
            trace.push('handler');
            return { v: 2 };
          }) as never,
        },
        {
          kind: StageKind.AFTER,
          name: 'after',
          fn: tagStage((_ctx: Context) => {
            trace.push('after');
          }, StageKind.AFTER),
        },
      ],
      { warnDoubleResponse: false }
    );
    const ctx = mockCtx('GET', '/direct-after');
    await exec(ctx as unknown as Context);
    expect(trace).toEqual(['guard', 'handler', 'after']);
    expect(ctx.body).toEqual({ v: 2 });
  });

  it('empty stage list executor marks sync settled', async () => {
    const exec = compileStageExecutor([], { warnDoubleResponse: false });
    const ctx = mockCtx('GET', '/empty') as unknown as Context & Record<symbol, unknown>;
    await exec(ctx);
    expect(ctx[DISPATCH_SETTLED_SYNC]).toBe(true);
  });
});
