import { describe, expect, it, vi } from 'vitest';
import { CURRENT_IR_SCHEMA_VERSION, JSON_FAST_STAGE_KEY, StageKind } from '@nextrush/stage-meta';
import type { CompiledApp, CompiledRouteIR, Context } from '@nextrush/types';
import { DeadlineScheduler } from '../deadline-scheduler';
import { buildNativeRouteTable, createNativeRouteHandler } from '../native-routes';
import { settleDispatch } from '../settle-dispatch';
import { WebContextBase } from '../web-context-base';

class TestWebContext extends WebContextBase {
  constructor(request: Request) {
    super(request, '', 'bun');
  }
}

function makeRoute(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  return {
    id: 1,
    method: 'GET',
    pattern: '/test',
    staticSegments: ['test'],
    params: [],
    isWildcard: false,
    allowHeader: 'GET, HEAD',
    caps: 0,
    executionTier: 'route-first-lean',
    stages: [],
    handler: (() => undefined) as never,
    autoHead: false,
    ...overrides,
  };
}

describe('native-routes non-Error throws, onSourceError guard, and outer path telemetry ordering', () => {
  it('delivers sync and async non-Error thrown values verbatim to onError without string coercion', async () => {
    const customObj = { code: 'CUSTOM_NON_ERROR', detail: 42 };
    const syncReceived: unknown[] = [];
    const asyncReceived: unknown[] = [];

    const syncRoute = makeRoute({
      pattern: '/sync-non-error',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'sync-throw',
          fn: () => {
            throw customObj;
          },
        },
      ],
    });
    const asyncRoute = makeRoute({
      pattern: '/async-non-error',
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'async-throw',
          fn: () => Promise.reject(customObj),
        },
      ],
    });

    const syncHandler = createNativeRouteHandler(syncRoute, {
      makeContext: (req) => new TestWebContext(req),
      onError: async (err) => {
        syncReceived.push(err);
        return new Response('err', { status: 500 });
      },
      timeout: 0,
    });
    const asyncHandler = createNativeRouteHandler(asyncRoute, {
      makeContext: (req) => new TestWebContext(req),
      onError: async (err) => {
        asyncReceived.push(err);
        return new Response('err', { status: 500 });
      },
      timeout: 0,
    });

    await syncHandler(new Request('http://localhost/sync-non-error'));
    await asyncHandler(new Request('http://localhost/async-non-error'));

    expect(syncReceived).toHaveLength(1);
    expect(asyncReceived).toHaveLength(1);
    expect(syncReceived[0]).toBe(customObj);
    expect(asyncReceived[0]).toBe(customObj);
  });

  it('catches synchronous throws from sink.onSourceError in settleDispatch and routes them to sink.onError immediately', async () => {
    const mappedBoom = new Error('source-error-mapper-threw');
    const onError = vi.fn((err: unknown) => err);
    const onTimeout = vi.fn(() => new Error('timed-out'));

    const result = await settleDispatch(
      { responded: false, status: 200 },
      Promise.reject(new Error('raw-source-failure')),
      {
        flush: () => new Error('should-not-flush'),
        onSourceError: () => {
          throw mappedBoom;
        },
        onError,
        onTimeout,
      },
      { timeoutMs: 200 }
    );

    expect(result).toBe(mappedBoom);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBe(mappedBoom);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  it('restores outer mount path before finalizeTelemetry in formatOnly async handleErrorSync flush', async () => {
    const telemetryPaths: string[] = [];
    const route = makeRoute({
      id: 2,
      pattern: '/api/v1/boom',
      mountPrefix: '/api/v1',
      staticSegments: ['api', 'v1', 'boom'],
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'boom',
          fn: () => {
            throw new Error('mounted-boom');
          },
        },
      ],
    });

    const compiled: CompiledApp = {
      ir: {
        routes: [route],
        fallbackStages: [],
        hasTelemetry: true,
        isProduction: true,
        strict: false,
        caseSensitive: false,
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      },
      matcher: null,
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: true,
      finalizeTelemetry: (ctx: Context) => {
        telemetryPaths.push(ctx.path);
      },
      execute: async () => undefined,
      executeRoute: () => {
        throw new Error('mounted-boom');
      },
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };

    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new TestWebContext(req),
      handleErrorSync: (_err, ctx) =>
        Promise.resolve().then(() => {
          ctx.status = 500;
          ctx.json({ error: 'formatted' });
        }),
      onError: async () => new Response('unused', { status: 500 }),
      timeout: 100,
    });

    const methodTable = table?.['/api/v1/boom'] as Record<string, (req: Request) => Response | Promise<Response>>;
    const res = await methodTable.GET!(new Request('http://localhost/api/v1/boom'));
    expect(res.status).toBe(500);
    expect(telemetryPaths).toEqual(['/api/v1/boom']);
  });

  it('does not double-fire onFatalError or onFinally when a pending onError rejects after deadline timeout', async () => {
    let rejectLate!: (reason: unknown) => void;
    const onFatalError = vi.fn(() => 'fatal');
    const onFinally = vi.fn();

    const result = await settleDispatch<TestWebContext, string>(
      new TestWebContext(new Request('http://localhost/late-fatal')),
      () => {
        throw new Error('sync-boom');
      },
      {
        flush: () => 'ok',
        onError: () =>
          new Promise<string>((_res, rej) => {
            rejectLate = rej;
          }),
        onTimeout: () => '504',
        onFatalError,
      },
      { timeoutMs: 20, onFinally }
    );

    expect(result).toBe('504');
    expect(onFinally).toHaveBeenCalledTimes(1);
    expect(onFatalError).not.toHaveBeenCalled();

    rejectLate(new Error('late-formatter-boom'));
    await new Promise((r) => setTimeout(r, 20));
    expect(onFatalError).not.toHaveBeenCalled();
    expect(onFinally).toHaveBeenCalledTimes(1);
  });

  it('fires onFormatterError and finalizeTelemetry exactly once (504) when native onError times out then rejects', async () => {
    for (const isAsync of [false, true]) {
      let rejectLate!: (reason: unknown) => void;
      const telemetryStatuses: number[] = [];
      const onFormatterError = vi.fn();

      const route = makeRoute({
        id: isAsync ? 4 : 3,
        pattern: isAsync ? '/async-late-rej' : '/sync-late-rej',
        staticSegments: [isAsync ? 'async-late-rej' : 'sync-late-rej'],
        stages: [
          {
            kind: StageKind.HANDLER,
            name: 'boom',
            fn: () => (isAsync ? Promise.reject(new Error('async-boom')) : (() => { throw new Error('sync-boom'); })()),
          },
        ],
      });

      const compiled: CompiledApp = {
        ir: {
          routes: [route],
          fallbackStages: [],
          hasTelemetry: true,
          isProduction: true,
          strict: false,
          caseSensitive: false,
          irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
        },
        matcher: null,
        syncDispatchSafe: true,
        hasGlobalFallback: false,
        hasTelemetry: true,
        finalizeTelemetry: (_ctx, status) => {
          telemetryStatuses.push(status);
        },
        execute: async () => undefined,
        executeRoute: () => {
          throw new Error('unused');
        },
        executeFallback: async () => undefined,
        handleError: async () => undefined,
      };

      const handler = createNativeRouteHandler(
        route,
        {
          makeContext: (req) => new TestWebContext(req),
          onError: () =>
            new Promise<Response>((_res, rej) => {
              rejectLate = rej;
            }),
          onFormatterError,
          timeout: 20,
        },
        compiled
      );

      const res = await handler(new Request(`http://localhost${route.pattern}`));
      expect(res.status).toBe(504);
      expect(telemetryStatuses).toEqual([504]);

      rejectLate(new Error('late-formatter-rej'));
      await new Promise((r) => setTimeout(r, 20));
      expect(onFormatterError).not.toHaveBeenCalled();
      expect(telemetryStatuses).toEqual([504]);
    }
  });

  it('fires finalizeTelemetry exactly once (504) when native onError times out then resolves late', async () => {
    let resolveLate!: (res: Response) => void;
    const telemetryStatuses: number[] = [];

    const route = makeRoute({
      id: 5,
      pattern: '/late-res',
      staticSegments: ['late-res'],
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'boom',
          fn: () => Promise.reject(new Error('route-boom')),
        },
      ],
    });

    const compiled: CompiledApp = {
      ir: {
        routes: [route],
        fallbackStages: [],
        hasTelemetry: true,
        isProduction: true,
        strict: false,
        caseSensitive: false,
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      },
      matcher: null,
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: true,
      finalizeTelemetry: (_ctx, status) => {
        telemetryStatuses.push(status);
      },
      execute: async () => undefined,
      executeRoute: () => Promise.resolve(),
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };

    const handler = createNativeRouteHandler(
      route,
      {
        makeContext: (req) => new TestWebContext(req),
        onError: () =>
          new Promise<Response>((res) => {
            resolveLate = res;
          }),
        timeout: 20,
      },
      compiled
    );

    const res = await handler(new Request('http://localhost/late-res'));
    expect(res.status).toBe(504);
    expect(telemetryStatuses).toEqual([504]);

    resolveLate(new Response('late-500', { status: 500 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(telemetryStatuses).toEqual([504]);
  });

  it('fires finalizeTelemetry once (504) and skips late finalizeNativeResponse when async flush settles after timeout', async () => {
    const telemetryStatuses: number[] = [];
    let getResponseCalls = 0;

    const slowBody = new ReadableStream<Uint8Array>({
      start(controller) {
        setTimeout(() => {
          controller.enqueue(new TextEncoder().encode('late-201'));
          controller.close();
        }, 60);
      },
    });

    const route = makeRoute({
      id: 6,
      pattern: '/slow-flush',
      staticSegments: ['slow-flush'],
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'slow-return',
          fn: ((ctx: Context) => {
            ctx.set('x-prevent-adopt', '1');
            return Promise.resolve(new Response(slowBody, { status: 201 }));
          }) as never,
        },
      ],
    });

    const compiled: CompiledApp = {
      ir: {
        routes: [route],
        fallbackStages: [],
        hasTelemetry: true,
        isProduction: true,
        strict: false,
        caseSensitive: false,
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      },
      matcher: null,
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: true,
      finalizeTelemetry: (_ctx, status) => {
        telemetryStatuses.push(status);
      },
      execute: async () => undefined,
      executeRoute: () => Promise.resolve(),
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };

    const handler = createNativeRouteHandler(
      route,
      {
        makeContext: (req) => {
          const ctx = new TestWebContext(req);
          const orig = ctx.getResponse.bind(ctx);
          ctx.getResponse = () => {
            getResponseCalls += 1;
            return orig();
          };
          return ctx;
        },
        onError: async () => new Response('err', { status: 500 }),
        timeout: 20,
      },
      compiled
    );

    const res = await handler(new Request('http://localhost/slow-flush'));
    expect(res.status).toBe(504);
    expect(telemetryStatuses).toEqual([504]);
    const callsAtTimeout = getResponseCalls;

    await new Promise((r) => setTimeout(r, 80));
    expect(telemetryStatuses).toEqual([504]);
    expect(getResponseCalls).toBe(callsAtTimeout);
  });

  it('runs sync onError normally without hijacking to capacity 503 when DeadlineScheduler is full', async () => {
    const fullScheduler = new DeadlineScheduler();
    vi.spyOn(fullScheduler, 'tryRegisterArg').mockReturnValue(-1);
    const capSpy = vi.fn(() => 'cap-503');
    const onError = vi.fn(() => 'sync-err-handled');
    try {
      const out = await settleDispatch(
        { responded: false, status: 200 },
        () => {
          throw new Error('sync-boom');
        },
        {
          flush: () => 'ok',
          onError,
          onTimeout: () => '504',
          onCapacityExceeded: capSpy,
        },
        { scheduler: fullScheduler, timeoutMs: 200 }
      );

      expect(out).toBe('sync-err-handled');
      expect(onError).toHaveBeenCalledTimes(1);
      expect(capSpy).toHaveBeenCalledTimes(0);
    } finally {
      fullScheduler.dispose();
    }
  });

  it('passes originalErr (not formatterErr) to finalizeTelemetry when onFatalError recovers after async onError rejection', async () => {
    const originalErr = new Error('async-original-error');
    const formatterErr = new Error('async-formatter-error');
    const telemetryCalls: { status: number; err: unknown }[] = [];

    const route = makeRoute({
      id: 7,
      pattern: '/fatal-orig-err',
      staticSegments: ['fatal-orig-err'],
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'boom',
          fn: () => Promise.reject(originalErr),
        },
      ],
    });

    const compiled: CompiledApp = {
      ir: {
        routes: [route],
        fallbackStages: [],
        hasTelemetry: true,
        isProduction: true,
        strict: false,
        caseSensitive: false,
        irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
      },
      matcher: null,
      syncDispatchSafe: true,
      hasGlobalFallback: false,
      hasTelemetry: true,
      finalizeTelemetry: (_ctx, status, err) => {
        telemetryCalls.push({ status, err });
      },
      execute: async () => undefined,
      executeRoute: () => Promise.resolve(),
      executeFallback: async () => undefined,
      handleError: async () => undefined,
    };

    const handler = createNativeRouteHandler(
      route,
      {
        makeContext: (req) => new TestWebContext(req),
        onError: () => Promise.reject(formatterErr),
        onFormatterError: () => undefined,
        timeout: 100,
      },
      compiled
    );

    const res = await handler(new Request('http://localhost/fatal-orig-err'));
    expect(res.status).toBe(500);
    expect(telemetryCalls).toHaveLength(1);
    expect(telemetryCalls[0]?.status).toBe(500);
    expect(telemetryCalls[0]?.err).toBe(originalErr);
  });

  it('skips mutating ctx and calling getResponse when a POST JSON-fast route resolves after timeout', async () => {
    let resolveLate!: (val: unknown) => void;
    let getResponseCalls = 0;
    let capturedCtx: TestWebContext | undefined;

    const jsonFastStage = Object.assign(() => Promise.resolve(), {
      [JSON_FAST_STAGE_KEY]: {
        limitBytes: 1024,
        isMatch: (ct: string | undefined) => ct === 'application/json',
        parse: (text: string) => JSON.parse(text),
        mapError: (err: unknown) => (err instanceof Error ? err : new Error('bad')),
        unsupportedEncoding: (raw: string) => new Error(`unsupported:${raw}`),
      },
    });

    const route = makeRoute({
      id: 8,
      method: 'POST',
      pattern: '/json-fast-timeout',
      staticSegments: ['json-fast-timeout'],
      stages: [
        {
          kind: StageKind.BEFORE,
          name: 'json-fast',
          fn: jsonFastStage as never,
        },
        {
          kind: StageKind.HANDLER,
          name: 'slow-handler',
          fn: (() =>
            new Promise((resolve) => {
              resolveLate = resolve;
            })) as never,
        },
      ],
    });

    const handler = createNativeRouteHandler(route, {
      makeContext: (req) => {
        const ctx = new TestWebContext(req);
        const orig = ctx.getResponse.bind(ctx);
        ctx.getResponse = () => {
          getResponseCalls += 1;
          return orig();
        };
        capturedCtx = ctx;
        return ctx;
      },
      onError: async () => new Response('err', { status: 500 }),
      timeout: 20,
    });

    const body = '{"ok":true}';
    const res = await handler(
      new Request('http://localhost/json-fast-timeout', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(body.length),
        },
        body,
      })
    );

    expect(res.status).toBe(504);
    expect(capturedCtx?.responded).toBe(false);
    expect(getResponseCalls).toBe(0);

    resolveLate({ late: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(capturedCtx?.responded).toBe(false);
    expect(getResponseCalls).toBe(0);
  });
});
