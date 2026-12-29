import { describe, expect, it, vi } from 'vitest';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { CURRENT_IR_SCHEMA_VERSION, RouteCaps, StageKind } from '@nextrush/stage-meta';
import type { CompiledApp, CompiledRouteIR, Context } from '@nextrush/types';
import {
  buildNativeRouteTable,
  createNativeRouteHandler,
  isNativeRouteEligible,
} from '../native-routes';
import { WebContextBase } from '../web-context-base';

class NativeTestContext extends WebContextBase {
  constructor(request: Request, knownMethod?: Context['method'], knownPath?: string) {
    super(request, '', 'bun', undefined, undefined, knownMethod, knownPath);
  }
}

function makeRoute(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  const handler = () => RESOLVED_PROMISE;
  return {
    id: 1,
    method: 'GET',
    pattern: '/users/:userId',
    staticSegments: [null, 'users', null],
    params: [{ name: 'userId', segmentIndex: 1 }],
    isWildcard: false,
    allowHeader: 'GET, HEAD',
    caps: 0,
    executionTier: 'route-first-lean',
    stages: [
      { kind: StageKind.BEFORE, name: 'mw', fn: async () => undefined },
      { kind: StageKind.HANDLER, name: 'handler', fn: handler as never },
    ],
    handler: handler as never,
    autoHead: false,
    ...overrides,
  };
}


function routeGet(table: Record<string, unknown> | undefined, path: string, method = 'GET'): ((req: Request, ...args: unknown[]) => Response | Promise<Response>) | undefined {
  const entry = table?.[path];
  return typeof entry === 'object' && entry !== null ? (entry as Record<string, (req: Request, ...args: unknown[]) => Response | Promise<Response>>)[method] : undefined;
}

describe('Unlock A — native-routes multi-stage and unconstrained param eligibility + fallback safety', () => {
  it('accepts multi-stage, Unicode static, and camelCase unconstrained params, and rejects constrained/uppercase-static/non-ASCII-param/wildcard routes', () => {
    expect(isNativeRouteEligible(makeRoute())).toBe(true);
    expect(
      isNativeRouteEligible(
        makeRoute({
          pattern: '/api/v1/tenants/:tenantId/orders/:orderId',
          params: [
            { name: 'tenantId', segmentIndex: 3 },
            { name: 'orderId', segmentIndex: 5 },
          ],
        })
      )
    ).toBe(true);

    expect(
      isNativeRouteEligible(
        makeRoute({
          params: [{ name: 'id', segmentIndex: 1, constraint: { kind: 'int', raw: 'int' } }],
        })
      )
    ).toBe(false);
    expect(isNativeRouteEligible(makeRoute({ pattern: '/API/users/:id' }))).toBe(false);
    expect(isNativeRouteEligible(makeRoute({ pattern: '/users/🚀/বাংলা/:id' }))).toBe(true);
    expect(isNativeRouteEligible(makeRoute({ pattern: '/users/:🚀' }))).toBe(false);
    expect(isNativeRouteEligible(makeRoute({ caps: RouteCaps.HAS_ONION_WRAPPER }))).toBe(true);
    expect(isNativeRouteEligible(makeRoute({ isWildcard: true }))).toBe(false);
  });

  it('lowers non-ASCII static Unicode routes as percent-encoded keys and rejects encoded traversal/slash params', async () => {
    const unicodeRoute = makeRoute({
      pattern: '/users/🚀/বাংলা/:id',
      params: [{ name: 'id', segmentIndex: 3 }],
    });
    const table = buildNativeRouteTable(
      {
        ir: {
          irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
          routes: [unicodeRoute],
          fallbackStages: [],
          hasTelemetry: false,
          isProduction: false,
          strict: false,
          caseSensitive: false,
        },
        matcher: null,
        syncDispatchSafe: true,
        hasGlobalFallback: false,
        hasTelemetry: false,
        executeRoute: (_r, ctx) => {
          ctx.json({ id: ctx.params.id, path: ctx.path });
          return RESOLVED_PROMISE;
        },
        executeFallback: () => RESOLVED_PROMISE,
        dispatch: () => RESOLVED_PROMISE,
        execute: () => RESOLVED_PROMISE,
        handleError: () => RESOLVED_PROMISE,
      },
      {
        makeContext: (req, _srv, knownMethod, knownPath) =>
          new NativeTestContext(req, knownMethod, knownPath),
        onError: async () => new Response('err', { status: 500 }),
        fallbackFetch: () => new Response('fallback', { status: 200 }),
      }
    );
    const encodedKey = '/users/%F0%9F%9A%80/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/:id';
    const methodTable = table?.[encodedKey] as Record<string, (req: Request) => Response | Promise<Response>>;
    expect(methodTable?.GET).toBeDefined();

    const okReq = new Request(
      'http://127.0.0.1/users/%F0%9F%9A%80/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/user_%F0%9F%94%A5_99'
    ) as Request & { params?: Record<string, string> };
    okReq.params = { id: 'user_🔥_99' };
    const okRes = await methodTable.GET!(okReq);
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      id: 'user_🔥_99',
      path: '/users/%F0%9F%9A%80/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/user_%F0%9F%94%A5_99',
    });

    const badSlashReq = new Request(
      'http://127.0.0.1/users/%F0%9F%9A%80/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/..%2Fadmin'
    ) as Request & { params?: Record<string, string> };
    badSlashReq.params = { id: '../admin' };
    const badRes = await methodTable.GET!(badSlashReq);
    expect(await badRes.text()).toBe('fallback');
  });

  it('returns synchronously on sync handleErrorSync throws and safely reports async/sync formatter throws', async () => {
    let formatterErrors = 0;
    let mode: 'sync' | 'sync-throw' | 'async' | 'async-throw' = 'sync';
    const boomRoute = makeRoute({
      pattern: '/boom',
      params: [],
      handler: () => {
        throw new Error('route-boom');
      },
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'boom',
          fn: () => {
            throw new Error('route-boom');
          },
        },
      ],
    });
    const directHandler = createNativeRouteHandler(boomRoute, {
      makeContext: (req) => new NativeTestContext(req),
      onError: async () => new Response('unused', { status: 500 }),
      handleErrorSync: (_err, ctx) => {
        if (mode === 'sync') {
          ctx.status = 500;
          ctx.json({ error: 'sync-handled' });
          return RESOLVED_PROMISE;
        }
        if (mode === 'sync-throw') {
          throw new Error('formatter-sync-boom');
        }
        if (mode === 'async') {
          return Promise.resolve().then(() => {
            ctx.status = 502;
            ctx.json({ error: 'async-handled' });
          });
        }
        return Promise.reject(new Error('formatter-async-boom'));
      },
      onFormatterError: () => {
        formatterErrors += 1;
      },
    });

    mode = 'sync';
    const rSync = directHandler(new Request('http://127.0.0.1/boom'));
    expect(rSync).toBeInstanceOf(Response);
    expect((rSync as Response).status).toBe(500);
    expect(await (rSync as Response).json()).toEqual({ error: 'sync-handled' });

    mode = 'sync-throw';
    const rSyncThrow = directHandler(new Request('http://127.0.0.1/boom'));
    expect(rSyncThrow).toBeInstanceOf(Response);
    expect((rSyncThrow as Response).status).toBe(500);

    mode = 'async';
    const rAsync = await directHandler(new Request('http://127.0.0.1/boom'));
    expect(rAsync.status).toBe(502);
    expect(await rAsync.json()).toEqual({ error: 'async-handled' });

    mode = 'async-throw';
    const rAsyncThrow = await directHandler(new Request('http://127.0.0.1/boom'));
    expect(rAsyncThrow.status).toBe(500);
    expect(formatterErrors).toBe(2);
  });

  it('delegates encoded/dot-segment param requests to fallbackFetch, strips/restores mountPrefix, and reuses executeRoute', async () => {
    const route = makeRoute({
      pattern: '/api/v1/items/:itemId',
      mountPrefix: '/api/v1',
      params: [{ name: 'itemId', segmentIndex: 3 }],
    });

    const fallbackFetch = vi.fn(() => new Response('fallback-hit', { status: 200 }));
    let observedPathInStage = '';
    let observedParamInStage = '';
    let shouldThrow = false;
    let shouldBeAsync = false;

    const executeRoute = vi.fn((_r: CompiledRouteIR, ctx: Context) => {
      observedPathInStage = ctx.path;
      observedParamInStage = ctx.params.itemId ?? '';
      if (shouldThrow) {
        return Promise.reject(new Error('boom'));
      }
      if (shouldBeAsync) {
        return new Promise<void>((resolve) => {
          setTimeout(() => {
            ctx.json({ path: ctx.path, itemId: ctx.params.itemId });
            resolve();
          }, 1);
        });
      }
      ctx.json({ path: ctx.path, itemId: ctx.params.itemId });
      return RESOLVED_PROMISE;
    });

    const compiled: CompiledApp = {
      ir: {
        routes: [route],
        fallbackStages: [],
        hasTelemetry: false,
        isProduction: true,
        strict: false,
        caseSensitive: false,
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      },
      matcher: null,
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: false,
      execute: async () => undefined,
      executeRoute,
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };

    expect(
      buildNativeRouteTable(compiled, {
        makeContext: (req, _srv, knownMethod, knownPath) =>
          new NativeTestContext(req, knownMethod, knownPath),
        onError: async () => new Response('err', { status: 500 }),
      })
    ).toBeUndefined();

    const table = buildNativeRouteTable(compiled, {
      fallbackFetch,
      makeContext: (req) => new NativeTestContext(req),
      onError: async (_err, ctx) => new Response(`err:${ctx.path}`, { status: 500 }),
    });
    const handler = routeGet(table, '/api/v1/items/:itemId', 'GET');
    expect(handler).toBeDefined();

    const encodedRes = await handler!(new Request('http://localhost/api/v1/items/a%2Fb'));
    expect(await encodedRes.text()).toBe('fallback-hit');
    expect(fallbackFetch).toHaveBeenCalledTimes(1);

    const dotRes = await handler!({
      url: 'http://localhost/api/v1/items/../secret',
      method: 'GET',
      headers: new Headers(),
      signal: new AbortController().signal,
    } as unknown as Request);
    expect(await dotRes.text()).toBe('fallback-hit');
    expect(fallbackFetch).toHaveBeenCalledTimes(2);

    const reqSync = Object.assign(new Request('http://localhost/api/v1/items/42'), {
      params: { itemId: '42' },
    });
    let syncCtxRef: Context | undefined;
    const tableWithCtxCapture = buildNativeRouteTable(compiled, {
      fallbackFetch,
      makeContext: (req) => {
        syncCtxRef = new NativeTestContext(req);
        return syncCtxRef;
      },
      onError: async (_err, ctx) => new Response(`err:${ctx.path}`, { status: 500 }),
    });
    const captureHandler = routeGet(tableWithCtxCapture, '/api/v1/items/:itemId', 'GET')!;

    const syncRes = captureHandler(reqSync) as Response;
    expect(syncRes).toBeInstanceOf(Response);
    expect(observedPathInStage).toBe('/items/42');
    expect(observedParamInStage).toBe('42');
    expect(syncCtxRef?.path).toBe('/api/v1/items/42');
    expect(syncCtxRef?.originalPath).toBe('/api/v1/items/42');
    expect(await syncRes.json()).toEqual({ path: '/items/42', itemId: '42' });

    shouldBeAsync = true;
    const reqAsync = Object.assign(new Request('http://localhost/api/v1/items/77'), {
      params: { itemId: '77' },
    });
    const asyncRes = await captureHandler(reqAsync);
    expect(syncCtxRef?.path).toBe('/api/v1/items/77');
    expect(await asyncRes.json()).toEqual({ path: '/items/77', itemId: '77' });

    shouldBeAsync = false;
    shouldThrow = true;
    const reqErr = Object.assign(new Request('http://localhost/api/v1/items/99'), {
      params: { itemId: '99' },
    });
    const errRes = await captureHandler(reqErr);
    expect(errRes.status).toBe(500);
    expect(await errRes.text()).toBe('err:/api/v1/items/99');
  });

  it('excludes overlapping param families when a constrained sibling exists', () => {
    const constrained = makeRoute({
      pattern: '/users/:id<int>',
      params: [{ name: 'id', segmentIndex: 2, constraint: { kind: 'int', raw: 'int' } }],
    });
    const plain = makeRoute({
      id: 2,
      pattern: '/users/:raw',
      params: [{ name: 'raw', segmentIndex: 2 }],
    });
    const compiled: CompiledApp = {
      ir: {
        routes: [constrained, plain],
        fallbackStages: [],
        hasTelemetry: false,
        isProduction: true,
        strict: false,
        caseSensitive: false,
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      },
      matcher: null,
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: false,
      execute: async () => undefined,
      executeRoute: async () => undefined,
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };
    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new NativeTestContext(req),
      onError: async () => new Response('err', { status: 500 }),
      fallbackFetch: async () => new Response('fallback', { status: 200 }),
    });
    expect(table).toBeUndefined();
  });

  it('routes async settlement failures through onError', async () => {
    const failingHandler = async () => ({ value: BigInt(1) });
    const route = makeRoute({
      pattern: '/bigint',
      params: [],
      stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: failingHandler as never }],
      handler: failingHandler as never,
    });
    const compiled: CompiledApp = {
      ir: {
        routes: [route],
        fallbackStages: [],
        hasTelemetry: false,
        isProduction: true,
        strict: false,
        caseSensitive: false,
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      },
      matcher: null,
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: false,
      execute: async () => undefined,
      executeRoute: async () => undefined,
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };
    let onErrorCalls = 0;
    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new NativeTestContext(req),
      onError: async () => {
        onErrorCalls++;
        return new Response('handled', { status: 500 });
      },
      timeout: 0,
    });
    const handler = routeGet(table, '/bigint', 'GET');
    expect(handler).toBeDefined();
    const res = await handler!(new Request('http://localhost/bigint'));
    expect(res.status).toBe(500);
    expect(await res.text()).toBe('handled');
    expect(onErrorCalls).toBe(1);
  });

  it('enforces the effective timeout on async lowered routes with a 504', async () => {
    const route = makeRoute({ pattern: '/slow/:id', params: [{ name: 'id', segmentIndex: 2 }] });
    const compiled: CompiledApp = {
      ir: {
        routes: [route],
        fallbackStages: [],
        hasTelemetry: false,
        isProduction: true,
        strict: false,
        caseSensitive: false,
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      },
      matcher: null,
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: false,
      execute: async () => undefined,
      executeRoute: (_route: CompiledRouteIR, ctx: Context) => {
        ctx.set('x-ctx', 'leaked');
        return new Promise<void>(() => undefined);
      },
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };
    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new NativeTestContext(req),
      onError: async () => new Response('err', { status: 500 }),
      fallbackFetch: async () => new Response('fallback', { status: 200 }),
      timeout: 50,
    });
    const handler = routeGet(table, '/slow/:id', 'GET');
    expect(handler).toBeDefined();
    const req = Object.assign(new Request('http://localhost/slow/1'), { params: { id: '1' } });
    const started = Date.now();
    const res = await handler!(req);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(res.status).toBe(504);
    expect(res.headers.get('x-ctx')).toBeNull();
    expect(await res.json()).toEqual({
        schema: 'nextrush.error.v1',
        error: 'HttpError',
        code: 'GATEWAY_TIMEOUT',
        message: 'Gateway Timeout',
        status: 504,
      });
  });

  it('does not invoke onError for a rejection that lands after the deadline', async () => {
    const route = makeRoute({ pattern: '/slow/:id', params: [{ name: 'id', segmentIndex: 2 }] });
    let onErrorCalls = 0;
    const compiled: CompiledApp = {
      ir: {
        routes: [route],
        fallbackStages: [],
        hasTelemetry: false,
        isProduction: true,
        strict: false,
        caseSensitive: false,
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      },
      matcher: null,
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: false,
      execute: async () => undefined,
      executeRoute: () =>
        new Promise<void>((_resolve, reject) => {
          setTimeout(() => reject(new Error('late boom')), 80);
        }),
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };
    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new NativeTestContext(req),
      onError: async () => {
        onErrorCalls++;
        return new Response('err', { status: 500 });
      },
      fallbackFetch: async () => new Response('fallback', { status: 200 }),
      timeout: 50,
    });
    const handler = routeGet(table, '/slow/:id', 'GET');
    expect(handler).toBeDefined();
    const req = Object.assign(new Request('http://localhost/slow/1'), { params: { id: '1' } });
    const res = await handler!(req);
    expect(res.status).toBe(504);
    await new Promise((resolve) => setTimeout(resolve, 160));
    expect(onErrorCalls).toBe(0);
  });
});
