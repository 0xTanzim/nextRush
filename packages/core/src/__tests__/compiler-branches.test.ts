import {
  DISPATCH_SETTLED_SYNC,
  ROUTE_METADATA,
  StageKind,
  type CompiledRouteIR,
  type Context,
  type Middleware,
  type StandardSchemaV1,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createApp } from '../application';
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

describe('compileApp fallback structure', () => {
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
