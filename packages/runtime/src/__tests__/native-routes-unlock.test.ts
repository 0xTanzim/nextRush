import { describe, expect, it, vi } from 'vitest';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { CURRENT_IR_SCHEMA_VERSION, RouteCaps, StageKind } from '@nextrush/stage-meta';
import type { CompiledApp, CompiledRouteIR, Context } from '@nextrush/types';
import { buildNativeRouteTable, isNativeRouteEligible } from '../native-routes';
import { WebContextBase, type WebStreamRunnersOrLoader } from '../web-context-base';

class NativeTestContext extends WebContextBase {
  constructor(request: Request) {
    super(request, '', 'bun', (() => Promise.resolve({} as never)) as WebStreamRunnersOrLoader);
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
  it('accepts multi-stage and camelCase unconstrained params, and rejects constrained/non-ASCII/uppercase-static/onion routes', () => {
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
    expect(isNativeRouteEligible(makeRoute({ pattern: '/users/🚀/বাংলা/:id' }))).toBe(false);
    expect(isNativeRouteEligible(makeRoute({ caps: RouteCaps.HAS_ONION_WRAPPER }))).toBe(true);
    expect(isNativeRouteEligible(makeRoute({ isWildcard: true }))).toBe(false);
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
        makeContext: (req) => new NativeTestContext(req),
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
