import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { CURRENT_IR_SCHEMA_VERSION, StageKind } from '@nextrush/stage-meta';
import type {
  CompiledApp,
  CompiledRouteIR,
  CompiledSlot,
  Context,
  StageIR,
} from '@nextrush/types';
import { buildNativeRouteTable, createNativeRouteHandler } from '../native-routes';
import { WebContextBase, type WebStreamRunnersOrLoader } from '../web-context-base';

class SlotHardeningContext extends WebContextBase {
  constructor(request: Request) {
    super(request, '', 'bun', (() => Promise.resolve({} as never)) as WebStreamRunnersOrLoader);
  }
}

function makeRoute(overrides: Partial<CompiledRouteIR> = {}): CompiledRouteIR {
  const handler =
    overrides.handler ??
    ((ctx: Context) => {
      ctx.json({ source: 'raw-handler' });
      return RESOLVED_PROMISE;
    });
  return {
    id: 2,
    method: 'GET',
    pattern: '/protected',
    staticSegments: ['protected'],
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

function makeCompiledApp(
  routes: CompiledRouteIR[],
  slotsById: (CompiledSlot | undefined)[],
  overrides: Partial<CompiledApp> = {}
): CompiledApp {
  return {
    ir: {
      routes,
      fallbackStages: [],
      hasTelemetry: overrides.hasTelemetry === true,
      isProduction: true,
      strict: false,
      caseSensitive: false,
      irSchemaVersion: CURRENT_IR_SCHEMA_VERSION,
    },
    matcher: null,
    syncDispatchSafe: true,
    hasGlobalFallback: false,
    hasTelemetry: overrides.hasTelemetry === true,
    slotsById,
    execute: async () => undefined,
    executeRoute: async () => undefined,
    executeFallback: async () => undefined,
    handleError: async () => undefined,
    ...overrides,
  };
}


function routeGet(table: Record<string, unknown> | undefined, path: string, method = 'GET'): ((req: Request, ...args: unknown[]) => Response | Promise<Response>) | undefined {
  const entry = table?.[path];
  return typeof entry === 'object' && entry !== null ? (entry as Record<string, (req: Request, ...args: unknown[]) => Response | Promise<Response>>)[method] : undefined;
}

describe('native-routes compiled slot freezing and directHandlerOnly safety', () => {
  it('freezes compiled.slotsById, individual slot entries, per-pattern method tables, and the returned native route table', () => {
    const route = makeRoute({ id: 2, pattern: '/items' });
    const slot: CompiledSlot = {
      route,
      exec: (ctx) => {
        ctx.json({ source: 'slot-exec' });
        return RESOLVED_PROMISE;
      },
      directHandlerOnly: true,
    };
    const slotsById: (CompiledSlot | undefined)[] = [undefined, undefined, slot];
    const compiled = makeCompiledApp([route], slotsById);

    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new SlotHardeningContext(req),
      onError: async (err) => new Response(String(err), { status: 500 }),
    });

    expect(table).toBeDefined();
    expect(Object.isFrozen(table)).toBe(true);
    expect(Object.isFrozen(table!['/items'])).toBe(true);
    expect(Object.isFrozen(slotsById)).toBe(true);
    expect(Object.isFrozen(slot)).toBe(true);

    expect(() => {
      (table as Record<string, unknown>)['/backdoor'] = {};
    }).toThrow(TypeError);
    expect(() => {
      (table!['/items'] as Record<string, unknown>)['GET'] = () => new Response('hijacked');
    }).toThrow(TypeError);
    expect(() => {
      (slotsById as unknown[])[2] = undefined;
    }).toThrow(TypeError);
    expect(() => {
      (slot as { directHandlerOnly?: boolean }).directHandlerOnly = false;
    }).toThrow(TypeError);
  });

  it('freezes compiled.slotsById and slot entries when createNativeRouteHandler is invoked directly', () => {
    const route = makeRoute({ id: 2, pattern: '/direct-entry' });
    const slot: CompiledSlot = {
      route,
      exec: (ctx) => {
        ctx.json({ source: 'slot-exec' });
        return RESOLVED_PROMISE;
      },
      directHandlerOnly: true,
    };
    const slotsById: (CompiledSlot | undefined)[] = [undefined, undefined, slot];
    const compiled = makeCompiledApp([route], slotsById);

    createNativeRouteHandler(
      route,
      {
        makeContext: (req) => new SlotHardeningContext(req),
        onError: async (err) => new Response(String(err), { status: 500 }),
      },
      compiled
    );

    expect(Object.isFrozen(slotsById)).toBe(true);
    expect(Object.isFrozen(slot)).toBe(true);
  });

  it('does not bypass slot.exec when directHandlerOnly is set on an IR-pass-wrapped handler stage', async () => {
    const rawHandler = vi.fn((ctx: Context) => {
      ctx.json({ source: 'raw-unwrapped' });
      return RESOLVED_PROMISE;
    });
    const wrappedStageFn = vi.fn((ctx: Context) => {
      ctx.json({ source: 'ir-wrapped' });
      return RESOLVED_PROMISE;
    });
    const route = makeRoute({
      id: 2,
      pattern: '/wrapped-stage',
      handler: rawHandler as never,
      stages: [{ kind: StageKind.HANDLER, name: 'wrapped', fn: wrappedStageFn as never }],
    });
    const slotExec = vi.fn((ctx: Context) => {
      ctx.json({ source: 'slot-exec-wrapped' });
      return RESOLVED_PROMISE;
    });
    const compiled = makeCompiledApp([route], [
      undefined,
      undefined,
      { route, exec: slotExec, directHandlerOnly: true },
    ]);

    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new SlotHardeningContext(req),
      onError: async (err) => new Response(String(err), { status: 500 }),
    });

    const res = await routeGet(table, '/wrapped-stage', 'GET')!(
      new Request('http://localhost/wrapped-stage')
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ source: 'slot-exec-wrapped' });
    expect(slotExec).toHaveBeenCalledTimes(1);
    expect(rawHandler).not.toHaveBeenCalled();
  });

  it('does not bypass slot.exec when directHandlerOnly is set on a multi-stage route, mounted route, telemetry-enabled app, or non-HANDLER/skipOnBodyless stage', async () => {
    const rawHandler = vi.fn((ctx: Context) => {
      ctx.json({ source: 'raw-bypass' });
      return RESOLVED_PROMISE;
    });

    const multiStageRoute = makeRoute({
      id: 2,
      pattern: '/multi',
      handler: rawHandler as never,
      stages: [
        { kind: StageKind.GUARD, name: 'auth', fn: (async () => undefined) as never },
        { kind: StageKind.HANDLER, name: 'handler', fn: rawHandler as never },
      ],
    });
    const mountedRoute = makeRoute({
      id: 3,
      pattern: '/api/mounted',
      mountPrefix: '/api',
      handler: rawHandler as never,
    });
    const nonHandlerStageRoute = makeRoute({
      id: 4,
      pattern: '/non-handler',
      handler: rawHandler as never,
      stages: [{ kind: StageKind.BEFORE, name: 'direct', fn: rawHandler as never }],
    });
    const bodylessSkipRoute = makeRoute({
      id: 5,
      pattern: '/bodyless-skip',
      handler: rawHandler as never,
      stages: [
        {
          kind: StageKind.HANDLER,
          name: 'handler',
          fn: rawHandler as never,
          skipOnBodyless: true,
        },
      ],
    });

    const calledSlots: string[] = [];
    const makeSlotExec = (label: string) =>
      vi.fn((ctx: Context) => {
        calledSlots.push(label);
        ctx.json({ source: label, path: ctx.path });
        return RESOLVED_PROMISE;
      });

    const multiExec = makeSlotExec('multi-slot');
    const mountedExec = makeSlotExec('mounted-slot');
    const nonHandlerExec = makeSlotExec('non-handler-slot');
    const bodylessExec = makeSlotExec('bodyless-slot');
    const executeRouteSpy = vi.fn(() => RESOLVED_PROMISE);

    const compiled = makeCompiledApp(
      [multiStageRoute, mountedRoute, nonHandlerStageRoute, bodylessSkipRoute],
      [
        undefined,
        undefined,
        { route: multiStageRoute, exec: multiExec, directHandlerOnly: true },
        { route: mountedRoute, exec: mountedExec, directHandlerOnly: true },
        { route: nonHandlerStageRoute, exec: nonHandlerExec, directHandlerOnly: true },
        { route: bodylessSkipRoute, exec: bodylessExec, directHandlerOnly: true },
      ],
      { executeRoute: executeRouteSpy }
    );

    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new SlotHardeningContext(req),
      onError: async (err) => new Response(String(err), { status: 500 }),
    });

    const multiRes = await routeGet(table, '/multi', 'GET')!(new Request('http://localhost/multi'));
    expect(await multiRes.json()).toEqual({ source: 'multi-slot', path: '/multi' });

    const mountedRes = await routeGet(table, '/api/mounted', 'GET')!(
      new Request('http://localhost/api/mounted')
    );
    expect(await mountedRes.json()).toEqual({ source: 'mounted-slot', path: '/api/mounted' });

    const nonHandlerRes = await routeGet(table, '/non-handler', 'GET')!(
      new Request('http://localhost/non-handler')
    );
    expect(await nonHandlerRes.json()).toEqual({ source: 'non-handler-slot', path: '/non-handler' });

    const bodylessRes = await routeGet(table, '/bodyless-skip', 'GET')!(
      new Request('http://localhost/bodyless-skip')
    );
    expect(await bodylessRes.json()).toEqual({
      source: 'bodyless-slot',
      path: '/bodyless-skip',
    });

    expect(calledSlots).toEqual([
      'multi-slot',
      'mounted-slot',
      'non-handler-slot',
      'bodyless-slot',
    ]);
    expect(rawHandler).not.toHaveBeenCalled();
    expect(executeRouteSpy).not.toHaveBeenCalled();

    const telemetryRoute = makeRoute({ id: 2, pattern: '/telemetry', handler: rawHandler as never });
    const telemetryExec = makeSlotExec('telemetry-slot');
    const telemetryCompiled = makeCompiledApp(
      [telemetryRoute],
      [undefined, undefined, { route: telemetryRoute, exec: telemetryExec, directHandlerOnly: true }],
      { hasTelemetry: true }
    );
    const telemetryTable = buildNativeRouteTable(telemetryCompiled, {
      makeContext: (req) => new SlotHardeningContext(req),
      onError: async (err) => new Response(String(err), { status: 500 }),
    });
    const telemetryRes = await routeGet(telemetryTable, '/telemetry', 'GET')!(
      new Request('http://localhost/telemetry')
    );
    expect(await telemetryRes.json()).toEqual({ source: 'telemetry-slot', path: '/telemetry' });
    expect(telemetryExec).toHaveBeenCalledTimes(1);
    expect(rawHandler).not.toHaveBeenCalled();
  });

  it('ignores a mismatched slotsById entry whose slot.route does not match the target route', async () => {
    const targetRoute = makeRoute({
      id: 2,
      pattern: '/target',
      handler: ((ctx: Context) => {
        ctx.json({ source: 'target-handler' });
        return RESOLVED_PROMISE;
      }) as never,
    });
    const unrelatedRoute = makeRoute({ id: 2, pattern: '/other' });
    const wrongExec = vi.fn((ctx: Context) => {
      ctx.json({ source: 'wrong-slot' });
      return RESOLVED_PROMISE;
    });
    const compiled = makeCompiledApp([targetRoute], [
      undefined,
      undefined,
      { route: unrelatedRoute, exec: wrongExec },
    ]);

    const table = buildNativeRouteTable(compiled, {
      makeContext: (req) => new SlotHardeningContext(req),
      onError: async (err) => new Response(String(err), { status: 500 }),
    });

    const res = await routeGet(table, '/target', 'GET')!(new Request('http://localhost/target'));
    expect(await res.json()).toEqual({ source: 'target-handler' });
    expect(wrongExec).not.toHaveBeenCalled();
  });

  it('property: directHandlerOnly bypasses slot.exec if and only if every safety invariant holds', async () => {
    await fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        async (
          hasExtraStage,
          isWrappedStageFn,
          hasMountPrefix,
          hasTelemetry,
          nonHandlerKind,
          skipOnBodyless
        ) => {
          const rawHandler = vi.fn((ctx: Context) => {
            ctx.json({ path: 'direct' });
            return RESOLVED_PROMISE;
          });
          const wrappedFn = vi.fn((ctx: Context) => {
            ctx.json({ path: 'wrapped' });
            return RESOLVED_PROMISE;
          });
          const primaryStage: StageIR = {
            kind: nonHandlerKind ? StageKind.BEFORE : StageKind.HANDLER,
            name: 'primary',
            fn: (isWrappedStageFn ? wrappedFn : rawHandler) as never,
            ...(skipOnBodyless ? { skipOnBodyless: true } : {}),
          };
          const stages: StageIR[] = hasExtraStage
            ? [{ kind: StageKind.GUARD, name: 'guard', fn: (async () => undefined) as never }, primaryStage]
            : [primaryStage];

          const route = makeRoute({
            id: 2,
            pattern: hasMountPrefix ? '/api/prop' : '/prop',
            mountPrefix: hasMountPrefix ? '/api' : undefined,
            handler: rawHandler as never,
            stages,
          });
          const slotExec = vi.fn((ctx: Context) => {
            ctx.json({ path: 'slot-exec' });
            return RESOLVED_PROMISE;
          });
          const compiled = makeCompiledApp(
            [route],
            [undefined, undefined, { route, exec: slotExec, directHandlerOnly: true }],
            { hasTelemetry }
          );

          const table = buildNativeRouteTable(compiled, {
            makeContext: (req) => new SlotHardeningContext(req),
            onError: async (err) => new Response(String(err), { status: 500 }),
          });
          const handler = routeGet(table, route.pattern, 'GET')!;
          const res = await handler(new Request(`http://localhost${route.pattern}`));
          const body = (await res.json()) as { path: string };

          const shouldBypass =
            !hasExtraStage &&
            !isWrappedStageFn &&
            !hasMountPrefix &&
            !hasTelemetry &&
            !nonHandlerKind &&
            !skipOnBodyless;

          if (shouldBypass) {
            expect(body).toEqual({ path: 'direct' });
            expect(rawHandler).toHaveBeenCalledTimes(1);
            expect(slotExec).not.toHaveBeenCalled();
          } else {
            expect(body).toEqual({ path: 'slot-exec' });
            expect(slotExec).toHaveBeenCalledTimes(1);
            expect(rawHandler).not.toHaveBeenCalled();
          }
        }
      ),
      { seed: 0x51a70001, numRuns: 64 }
    );
  });
});
