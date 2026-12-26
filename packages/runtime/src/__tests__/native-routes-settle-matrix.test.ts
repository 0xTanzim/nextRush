import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { CURRENT_IR_SCHEMA_VERSION, StageKind } from '@nextrush/stage-meta';
import type { CompiledApp, CompiledRouteIR, Context } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { buildNativeRouteTable } from '../native-routes';
import { WebContextBase, type WebStreamRunnersOrLoader } from '../web-context-base';

class MatrixTestContext extends WebContextBase {
  constructor(request: Request) {
    super(request, '', 'bun', (() => Promise.resolve({} as never)) as WebStreamRunnersOrLoader);
  }
}

function makeMatrixRoute(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  const handler =
    overrides.handler ??
    ((ctx: Context) => {
      ctx.json({ direct: true });
      return RESOLVED_PROMISE;
    });
  return {
    id: 2,
    method: 'GET',
    pattern: '/items',
    staticSegments: ['items'],
    params: [],
    isWildcard: false,
    allowHeader: 'GET, HEAD',
    caps: 0,
    executionTier: 'route-first-lean',
    stages: [{ kind: StageKind.HANDLER, name: 'handler', fn: handler as never }],
    handler: handler as never,
    autoHead: false,
    ...overrides,
  };
}


function routeGet(table: Record<string, unknown> | undefined, path: string, method = 'GET'): ((req: Request, ...args: unknown[]) => Response | Promise<Response>) | undefined {
  const entry = table?.[path];
  return typeof entry === 'object' && entry !== null ? (entry as Record<string, (req: Request, ...args: unknown[]) => Response | Promise<Response>>)[method] : undefined;
}

describe('Phase 0c-1 — native-routes boot-resolved slot.exec & single-Promise settleNativeAsync matrix', () => {
  it('resolves compiled.slotsById[route.id].exec at boot without per-request matchRouteId or double mount strip', async () => {
    const observedPaths: string[] = [];
    const route = makeMatrixRoute({
      id: 4,
      pattern: '/api/hello',
      mountPrefix: '/api',
    });

    const slotExec = vi.fn((ctx: Context) => {
      observedPaths.push(ctx.path);
      const outer = ctx.path;
      (ctx as { path: string }).path = outer.slice('/api'.length) || '/';
      ctx.json({ inside: ctx.path, outer });
      (ctx as { path: string }).path = outer;
      return RESOLVED_PROMISE;
    });

    const matchRouteIdSpy = vi.fn(() => 4);
    const executeRouteSpy = vi.fn(() => RESOLVED_PROMISE);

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
      matcher: {
        matchRouteId: matchRouteIdSpy,
        match: vi.fn(() => null),
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      },
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: false,
      slotsById: [undefined, undefined, undefined, undefined, { route, exec: slotExec }],
      execute: async () => undefined,
      executeRoute: executeRouteSpy,
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };

    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new MatrixTestContext(req),
      onError: async (err) => new Response(String(err), { status: 500 }),
    });

    const handler = routeGet(table, '/api/hello', 'GET');
    expect(handler).toBeDefined();

    const res = handler!(new Request('http://localhost/api/hello')) as Response;
    expect(res).toBeInstanceOf(Response);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ inside: '/hello', outer: '/api/hello' });
    expect(observedPaths).toEqual(['/api/hello']);
    expect(slotExec).toHaveBeenCalledTimes(1);
    expect(executeRouteSpy).not.toHaveBeenCalled();
    expect(matchRouteIdSpy).not.toHaveBeenCalled();
  });

  it('settles plain-object and Promise-returned objects once without double-settlement on fallback single-stage path', async () => {
    let syncReturnCalls = 0;
    const syncPlainRoute = makeMatrixRoute({
      id: 2,
      pattern: '/plain-sync',
      handler: (() => {
        syncReturnCalls++;
        return { kind: 'plain-sync', n: syncReturnCalls };
      }) as never,
    });

    const asyncPlainRoute = makeMatrixRoute({
      id: 3,
      pattern: '/plain-async',
      handler: (async () => ({ kind: 'plain-async' })) as never,
    });

    const compiled: CompiledApp = {
      ir: {
        routes: [syncPlainRoute, asyncPlainRoute],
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

    const jsonSpies: number[] = [];
    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => {
        const ctx = new MatrixTestContext(req);
        const origJson = ctx.json.bind(ctx);
        ctx.json = ((data: unknown, status?: number) => {
          jsonSpies.push(1);
          return origJson(data, status);
        }) as typeof ctx.json;
        return ctx;
      },
      onError: async (err) => new Response(String(err), { status: 500 }),
    });

    const syncRes = routeGet(table, '/plain-sync', 'GET')?.(
      new Request('http://localhost/plain-sync')
    ) as Response;
    expect(syncRes).toBeInstanceOf(Response);
    expect(await syncRes.json()).toEqual({ kind: 'plain-sync', n: 1 });
    expect(jsonSpies).toHaveLength(1);

    const asyncRes = await (routeGet(table, '/plain-async', 'GET')?.(
      new Request('http://localhost/plain-async')
    ) as Promise<Response>);
    expect(asyncRes).toBeInstanceOf(Response);
    expect(await asyncRes.json()).toEqual({ kind: 'plain-async' });
    expect(jsonSpies).toHaveLength(2);
  });

  it('handles async resolve, async throw, timeout 504 with abort + late rejection zero unhandledRejection, and pre-timeout commit survival', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    try {
      const okRoute = makeMatrixRoute({ id: 2, pattern: '/async-ok' });
      const errRoute = makeMatrixRoute({ id: 3, pattern: '/async-err' });
      const timeoutRoute = makeMatrixRoute({ id: 4, pattern: '/timeout-late-reject' });
      const commitBeforeTimeoutRoute = makeMatrixRoute({ id: 5, pattern: '/commit-then-hang' });

      const slotById: Record<number, (ctx: Context) => Promise<void>> = {
        2: async (ctx) => {
          await new Promise((r) => setTimeout(r, 5));
          ctx.json({ ok: true });
        },
        3: async () => {
          await new Promise((r) => setTimeout(r, 5));
          throw new Error('async-boom');
        },
        4: async () => {
          await new Promise((r) => setTimeout(r, 45));
          throw new Error('late-after-timeout');
        },
        5: async (ctx) => {
          await new Promise((r) => setTimeout(r, 5));
          ctx.json({ saved: true });
          await new Promise((r) => setTimeout(r, 45));
        },
      };

      const routes = [okRoute, errRoute, timeoutRoute, commitBeforeTimeoutRoute];
      const compiled: CompiledApp = {
        ir: {
          routes,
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
        slotsById: [
          undefined,
          undefined,
          { route: okRoute, exec: slotById[2]! },
          { route: errRoute, exec: slotById[3]! },
          { route: timeoutRoute, exec: slotById[4]! },
          { route: commitBeforeTimeoutRoute, exec: slotById[5]! },
        ],
        execute: async () => undefined,
        executeRoute: async () => undefined,
        executeFallback: async () => undefined,
        handleError: async () => undefined,
      };

      let timeoutCtxRef: Context | undefined;
      let onErrorCalls = 0;
      const table = buildNativeRouteTable(compiled, {
        timeout: 20,
        makeContext: (req) => {
          const ctx = new MatrixTestContext(req);
          if (req.url.endsWith('/timeout-late-reject')) timeoutCtxRef = ctx;
          return ctx;
        },
        onError: async (err) => {
          onErrorCalls++;
          return new Response(
            JSON.stringify({ message: err instanceof Error ? err.message : String(err) }),
            { status: 500, headers: { 'content-type': 'application/json' } }
          );
        },
      });

      const okRes = await routeGet(table, '/async-ok', 'GET')!(new Request('http://localhost/async-ok'));
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toEqual({ ok: true });

      const errRes = await routeGet(table, '/async-err', 'GET')!(new Request('http://localhost/async-err'));
      expect(errRes.status).toBe(500);
      expect(await errRes.json()).toEqual({ message: 'async-boom' });
      expect(onErrorCalls).toBe(1);

      const timeoutRes = await routeGet(table, '/timeout-late-reject', 'GET')!(
        new Request('http://localhost/timeout-late-reject')
      );
      expect(timeoutRes.status).toBe(504);
      expect(timeoutCtxRef?.signal.aborted).toBe(true);

      const committedRes = await routeGet(table, '/commit-then-hang', 'GET')!(
        new Request('http://localhost/commit-then-hang')
      );
      expect(committedRes.status).toBe(200);
      expect(await committedRes.json()).toEqual({ saved: true });

      await new Promise((r) => setTimeout(r, 70));
      expect(onErrorCalls).toBe(1);
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('delegates single-dot (/./, trailing /.) and unsafe path characters on param native routes to fallbackFetch', async () => {
    const paramRoute = makeMatrixRoute({
      id: 2,
      pattern: '/users/:id',
      params: [{ name: 'id', segmentIndex: 2 }],
      staticSegments: ['users', null],
      handler: (ctx) => ctx.json({ id: ctx.params.id }),
    });
    const dotfileStatic = makeMatrixRoute({
      id: 3,
      pattern: '/.well-known/health',
      staticSegments: ['.well-known', 'health'],
      handler: (ctx) => ctx.json({ ok: true }),
    });

    const fallbackSeen: string[] = [];
    const compiled: CompiledApp = {
      ir: {
        routes: [paramRoute, dotfileStatic],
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
      makeContext: (req) => new MatrixTestContext(req),
      onError: async (err) => new Response(String(err), { status: 500 }),
      fallbackFetch: (req) => {
        fallbackSeen.push(req.url);
        return new Response('fallback-400', { status: 400 });
      },
    });

    const paramHandler = routeGet(table, '/users/:id', 'GET')!;
    for (const url of [
      'http://localhost/users/.',
      'http://localhost/users/.?a=1',
      'http://localhost/users/./x',
      'http://localhost/users/..',
      'http://localhost/users/%2e',
      'http://localhost/users\\x',
      'http://localhost/users/\0x',
    ]) {
      const res = await paramHandler({
        url,
        method: 'GET',
        headers: new Headers(),
      } as unknown as Request);
      expect(res.status).toBe(400);
    }
    expect(fallbackSeen).toHaveLength(7);

    const safeRes = await routeGet(table, '/.well-known/health', 'GET')!(
      new Request('http://localhost/.well-known/health')
    );
    expect(safeRes.status).toBe(200);
    expect(await safeRes.json()).toEqual({ ok: true });
    expect(fallbackSeen).toHaveLength(7);
  });

  it('routes response construction errors to onError, rejects on invalid timed-out committed status, and enforces timeout while onError hangs', async () => {
    const invalidFinishRoute = makeMatrixRoute({
      id: 2,
      pattern: '/invalid-finish',
      handler: async (ctx) => {
        await Promise.resolve();
        ctx.status = 101;
      },
    });
    const invalidCommittedTimeoutRoute = makeMatrixRoute({
      id: 3,
      pattern: '/invalid-committed-timeout',
      handler: async (ctx) => {
        ctx.status = 101;
        ctx.json({ ok: true });
        await new Promise<void>(() => undefined);
      },
    });
    const hangingErrorRoute = makeMatrixRoute({
      id: 4,
      pattern: '/hanging-error',
      handler: async () => {
        await Promise.resolve();
        throw new Error('trigger-hanging-error-handler');
      },
    });

    const onErrorCalls: string[] = [];
    const compiled: CompiledApp = {
      ir: {
        routes: [invalidFinishRoute, invalidCommittedTimeoutRoute, hangingErrorRoute],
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

    let finishOnError = false;
    const tableErr = buildNativeRouteTable(compiled, {
      makeContext: (req) => new MatrixTestContext(req),
      timeout: 20,
      onError: async (err, ctx) => {
        onErrorCalls.push(err instanceof Error ? err.message : String(err));
        if (ctx.path === '/hanging-error') {
          await new Promise<void>(() => undefined);
        }
        finishOnError = true;
        return new Response('recovered-from-build-error', { status: 500 });
      },
    });

    const finishRes = await routeGet(tableErr, '/invalid-finish', 'GET')!(
      new Request('http://localhost/invalid-finish')
    );
    expect(finishRes.status).toBe(500);
    expect(await finishRes.text()).toBe('recovered-from-build-error');
    expect(finishOnError).toBe(true);
    expect(onErrorCalls.length).toBeGreaterThanOrEqual(1);

    await expect(
      routeGet(tableErr, '/invalid-committed-timeout', 'GET')!(
        new Request('http://localhost/invalid-committed-timeout')
      )
    ).rejects.toThrow();

    const hangRes = await routeGet(tableErr, '/hanging-error', 'GET')!(
      new Request('http://localhost/hanging-error')
    );
    expect(hangRes.status).toBe(504);
  });

  it('bypasses slot.exec on directHandlerOnly slots while preserving non-direct slot.exec calls', async () => {
    const directSyncRoute = makeMatrixRoute({
      id: 2,
      pattern: '/direct-sync',
      handler: ((ctx: Context) => {
        ctx.json({ directSync: true });
      }) as never,
    });
    const directPlainRoute = makeMatrixRoute({
      id: 3,
      pattern: '/direct-plain',
      handler: (() => ({ directPlain: 42 })) as never,
    });
    const directAsyncRoute = makeMatrixRoute({
      id: 4,
      pattern: '/direct-async',
      handler: (async (ctx: Context) => {
        await Promise.resolve();
        ctx.json({ directAsync: true });
      }) as never,
    });
    const directThrowRoute = makeMatrixRoute({
      id: 5,
      pattern: '/direct-throw',
      handler: (() => {
        throw new Error('direct-boom');
      }) as never,
    });
    const wrappedRoute = makeMatrixRoute({
      id: 6,
      pattern: '/wrapped',
    });

    const skippedSlotExec = vi.fn(() => RESOLVED_PROMISE);
    const wrappedSlotExec = vi.fn((ctx: Context) => {
      ctx.json({ wrapped: true });
      return RESOLVED_PROMISE;
    });

    const compiled: CompiledApp = {
      ir: {
        routes: [
          directSyncRoute,
          directPlainRoute,
          directAsyncRoute,
          directThrowRoute,
          wrappedRoute,
        ],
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
      slotsById: [
        undefined,
        undefined,
        { route: directSyncRoute, exec: skippedSlotExec, directHandlerOnly: true },
        { route: directPlainRoute, exec: skippedSlotExec, directHandlerOnly: true },
        { route: directAsyncRoute, exec: skippedSlotExec, directHandlerOnly: true },
        { route: directThrowRoute, exec: skippedSlotExec, directHandlerOnly: true },
        { route: wrappedRoute, exec: wrappedSlotExec },
      ],
      execute: async () => undefined,
      executeRoute: async () => undefined,
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };

    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new MatrixTestContext(req),
      onError: async (err) => new Response(err instanceof Error ? err.message : String(err), { status: 500 }),
    });

    const syncRes = routeGet(table, '/direct-sync', 'GET')!(new Request('http://localhost/direct-sync')) as Response;
    expect(await syncRes.json()).toEqual({ directSync: true });

    const plainRes = routeGet(table, '/direct-plain', 'GET')!(new Request('http://localhost/direct-plain')) as Response;
    expect(await plainRes.json()).toEqual({ directPlain: 42 });

    const asyncRes = await routeGet(table, '/direct-async', 'GET')!(new Request('http://localhost/direct-async'));
    expect(await asyncRes.json()).toEqual({ directAsync: true });

    const throwRes = await routeGet(table, '/direct-throw', 'GET')!(new Request('http://localhost/direct-throw'));
    expect(throwRes.status).toBe(500);
    expect(await throwRes.text()).toBe('direct-boom');

    expect(skippedSlotExec).not.toHaveBeenCalled();

    const wrappedRes = routeGet(table, '/wrapped', 'GET')!(new Request('http://localhost/wrapped')) as Response;
    expect(await wrappedRes.json()).toEqual({ wrapped: true });
    expect(wrappedSlotExec).toHaveBeenCalledTimes(1);
  });

  it('arms the native deadline on synchronous throws in directHandlerOnly routes when onError stalls', async () => {
    const syncThrowRoute = makeMatrixRoute({
      id: 2,
      pattern: '/sync-throw-hang',
      handler: (() => {
        throw new Error('sync-boom');
      }) as never,
    });
    const compiled: CompiledApp = {
      ir: {
        routes: [syncThrowRoute],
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
      slotsById: [
        undefined,
        undefined,
        { route: syncThrowRoute, exec: () => RESOLVED_PROMISE, directHandlerOnly: true },
      ],
      execute: async () => undefined,
      executeRoute: async () => undefined,
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };

    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new MatrixTestContext(req),
      onError: () => new Promise<Response>(() => {}),
      timeout: 25,
    });

    const outcome = await Promise.race([
      Promise.resolve(routeGet(table, '/sync-throw-hang', 'GET')!(new Request('http://localhost/sync-throw-hang'))).then(
        (res) => ({ kind: 'response' as const, status: res.status })
      ),
      new Promise<{ kind: 'timeout' }>((resolve) => {
        setTimeout(() => resolve({ kind: 'timeout' }), 150);
      }),
    ]);

    expect(outcome).toEqual({ kind: 'response', status: 504 });
  });

  it('restores stripped mountPrefix ctx.path before onError observes an async mounted slot rejection', async () => {
    let seenInsideRoute: string | undefined;
    let seenInOnError: string | undefined;
    const mountedRoute = makeMatrixRoute({
      id: 2,
      pattern: '/api/v1/orders/:id',
      mountPrefix: '/api/v1',
      handler: (async (ctx: Context) => {
        seenInsideRoute = ctx.path;
        await Promise.resolve();
        throw new Error(`boom:${ctx.path}`);
      }) as never,
    });

    const slotExec = async (ctx: Context): Promise<void> => {
      const outer = ctx.path;
      (ctx as { path: string }).path = outer.slice('/api/v1'.length) || '/';
      try {
        await mountedRoute.handler(ctx, async () => undefined);
      } finally {
        (ctx as { path: string }).path = outer;
      }
    };

    const compiled: CompiledApp = {
      ir: {
        routes: [mountedRoute],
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
      slotsById: [undefined, undefined, { route: mountedRoute, exec: slotExec }],
      execute: async () => undefined,
      executeRoute: async () => undefined,
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };

    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new MatrixTestContext(req),
      onError: async (err, ctx) => {
        seenInOnError = ctx.path;
        return new Response(JSON.stringify({ observedPath: ctx.path, err: (err as Error).message }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    const handler = routeGet(table, '/api/v1/orders/:id', 'GET');
    expect(handler).toBeDefined();
    const res = await handler!(new Request('http://localhost/api/v1/orders/99'));
    expect(res.status).toBe(500);
    expect(seenInsideRoute).toBe('/orders/99');
    expect(seenInOnError).toBe('/api/v1/orders/99');
    expect(await res.json()).toEqual({
      observedPath: '/api/v1/orders/99',
      err: 'boom:/orders/99',
    });
  });

  it('catches synchronous throws and rejections from onError formatter when timeout is 0 and invokes onFormatterError', async () => {
    const route = makeMatrixRoute({
      id: 9,
      pattern: '/sync-boom',
      staticSegments: ['sync-boom'],
      handler: (() => {
        throw new Error('handler-crash');
      }) as never,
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
      matcher: {
        matchRouteId: () => 9,
        match: () => null,
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      },
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: false,
      slotsById: [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { route, exec: () => { throw new Error('handler-crash'); } }],
      execute: async () => undefined,
      executeRoute: async () => undefined,
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };

    const syncFormatterErr = vi.fn();
    const syncTable = buildNativeRouteTable(compiled, {
      makeContext: (req) => new MatrixTestContext(req),
      timeout: 0,
      onError: () => {
        throw new Error('formatter-sync-crash');
      },
      onFormatterError: syncFormatterErr,
    });
    const syncRes = await routeGet(syncTable, '/sync-boom', 'GET')!(new Request('http://localhost/sync-boom'));
    expect(syncRes.status).toBe(500);
    expect(await syncRes.json()).toMatchObject({
      schema: 'nextrush.error.v1',
      error: 'HttpError',
      code: 'INTERNAL_SERVER_ERROR',
      status: 500,
    });
    expect(syncFormatterErr).toHaveBeenCalledTimes(1);

    const asyncFormatterErr = vi.fn();
    const asyncTable = buildNativeRouteTable(compiled, {
      makeContext: (req) => new MatrixTestContext(req),
      timeout: 0,
      onError: async () => {
        throw new Error('formatter-async-crash');
      },
      onFormatterError: asyncFormatterErr,
    });
    const asyncRes = await routeGet(asyncTable, '/sync-boom', 'GET')!(new Request('http://localhost/sync-boom'));
    expect(asyncRes.status).toBe(500);
    expect(asyncFormatterErr).toHaveBeenCalledTimes(1);
  });

  it('copies only own param properties from req.params without reading Object.prototype keys', async () => {
    let observedParams: Record<string, string> | undefined;
    const route = makeMatrixRoute({
      id: 10,
      pattern: '/proto/:toString',
      staticSegments: ['proto', null],
      params: [{ name: 'toString', segmentIndex: 1 }],
      handler: ((ctx: Context) => {
        observedParams = ctx.params;
        ctx.json({ hasToString: 'toString' in ctx.params });
        return RESOLVED_PROMISE;
      }) as never,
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
      matcher: {
        matchRouteId: () => 10,
        match: () => null,
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      },
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: false,
      slotsById: [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { route, exec: (ctx) => { observedParams = ctx.params; ctx.json({ hasToString: 'toString' in ctx.params }); return RESOLVED_PROMISE; } }],
      execute: async () => undefined,
      executeRoute: async () => undefined,
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };

    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new MatrixTestContext(req),
      fallbackFetch: () => new Response('fallback', { status: 404 }),
      onError: async () => new Response('err', { status: 500 }),
    });
    const req = new Request('http://localhost/proto/x') as Request & { params?: Record<string, string> };
    req.params = {};
    const res = await routeGet(table, '/proto/:toString', 'GET')!(req);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hasToString: false });
    expect(observedParams?.['toString']).toBeUndefined();
  });
});
