import { HttpError, toErrorEnvelope } from '@nextrush/errors';
import { isThenable, RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { resolveMountPathEquivalence } from '@nextrush/http-codec/text';
import { settleHandlerReturn } from '@nextrush/stage/exec';
import { JSON_FAST_STAGE_KEY, ROUTE_PATH_RESTORE_KEY, StageKind } from '@nextrush/stage-meta';
import type {
  CompiledApp,
  CompiledRouteIR,
  CompiledSlot,
  Context,
  HttpMethod,
  RouteParams,
} from '@nextrush/types';
import { DEFAULT_TIMEOUT_MS } from './constants';
import { DeadlineScheduler } from './deadline-scheduler';
import { parseTargetInto, TARGET_SLOT } from './request-target';
import {
  FLUSH_WITH_STATE,
  settleDispatch,
  SETTLE_TURNS,
  type DispatchSettleHooks,
  type DispatchSink,
  type DoneFlag,
} from './settle-dispatch';
import { markUnsafeNativeTargetRequest } from './web-context-base';
import { createWebServiceUnavailableResponse, jsonErrorResponse } from './web-response';

interface NativeJsonFastSpec {
  readonly limitBytes: number;
  readonly isMatch: (contentType: string | undefined) => boolean;
  readonly parse: (text: string) => unknown;
  readonly mapError: (err: unknown) => Error;
  readonly unsupportedEncoding: (raw: string) => Error;
}

type NativeContext = Context & {
  getResponse(): Response;
  _commitStaticNotFound?: () => void;
  triggerTimeout?: (reason?: unknown) => void;
  _readTextPromiseWithin?: (limit: number, reqHeaders?: Headers) => Promise<string> | undefined;
  _readTextFastWithin?: <T>(
    limit: number,
    transform: (text: string) => T | PromiseLike<T>,
    onReadError: (err: unknown) => never
  ) => Promise<T> | undefined;
};

export type NativeRouteHandlerFn = (
  req: Request,
  server?: unknown
) => Response | Promise<Response>;

export interface NativeRouteTableOptions {
  makeContext(req: Request, server: unknown, knownMethod?: HttpMethod, knownPath?: string): Context;
  onError(err: unknown, ctx: Context): Promise<Response>;
  handleErrorSync?: (err: unknown, ctx: Context) => Promise<void>;
  onFormatterError?: (formatterErr: unknown, originalErr: unknown) => void;
  beforeRoute?: (req: Request) => Response | undefined;
  fallbackFetch?: NativeRouteHandlerFn;
  excludePaths?: ReadonlySet<string> | readonly string[];
  timeout?: number;
  scheduler?: DeadlineScheduler;
}

export interface NativeRouteTable extends Record<
  string,
  Record<string, NativeRouteHandlerFn> | (() => void) | undefined
> {
  readonly dispose?: () => void;
}

function reportFormatterError(
  options: NativeRouteTableOptions,
  handlerErr: unknown,
  originalErr: unknown
): void {
  try {
    options.onFormatterError?.(handlerErr, originalErr);
  } catch {
    void 0;
  }
}

const NATIVE_ROUTE_METHODS: ReadonlySet<string> = new Set([
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'PATCH',
  'HEAD',
  'OPTIONS',
]);

const NOOP_NEXT_PROMISE = (): Promise<void> => RESOLVED_PROMISE;

function encodeNativeRoutePattern(pattern: string): string | undefined {
  let hasNonAscii = false;
  let inParam = false;
  for (let i = 0; i < pattern.length; i++) {
    const code = pattern.charCodeAt(i);
    if (code > 0x7f) {
      if (inParam) return undefined;
      hasNonAscii = true;
    } else if (code === 0x2f) {
      inParam = false;
    } else if (code === 0x3a) {
      inParam = true;
    } else if (!inParam && code >= 0x41 && code <= 0x5a) {
      return undefined;
    }
  }
  if (!hasNonAscii) return pattern;
  const parts = pattern.split('/');
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i]!;
    if (seg.length === 0 || seg.charCodeAt(0) === 0x3a) continue;
    let segNonAscii = false;
    for (let j = 0; j < seg.length; j++) {
      if (seg.charCodeAt(j) > 0x7f) {
        segNonAscii = true;
        break;
      }
    }
    if (segNonAscii) parts[i] = encodeURIComponent(seg);
  }
  return parts.join('/');
}

function hasConstrainedParams(route: CompiledRouteIR): boolean {
  for (const param of route.params) {
    if (param.constraint !== undefined) return true;
  }
  return false;
}

export function isNativeRouteEligible(route: CompiledRouteIR): boolean {
  return !(
    route.autoHead ||
    route.isWildcard ||
    route.stages.length < 1 ||
    hasConstrainedParams(route) ||
    route.pattern === '/.' ||
    route.pattern.includes('/./') ||
    route.pattern.endsWith('/.') ||
    route.pattern.includes('..') ||
    route.pattern.includes('%') ||
    route.pattern.includes('//') ||
    encodeNativeRoutePattern(route.pattern) === undefined ||
    !NATIVE_ROUTE_METHODS.has(route.method)
  );
}

function isSafePercentAt(url: string, idx: number, end: number): boolean {
  if (idx + 2 >= end) return false;
  const h1 = url.charCodeAt(idx + 1);
  const h2 = url.charCodeAt(idx + 2);
  const h1Ok =
    (h1 >= 0x38 && h1 <= 0x39) || (h1 >= 0x41 && h1 <= 0x46) || (h1 >= 0x61 && h1 <= 0x66);
  const h2Ok =
    (h2 >= 0x30 && h2 <= 0x39) || (h2 >= 0x41 && h2 <= 0x46) || (h2 >= 0x61 && h2 <= 0x66);
  return h1Ok && h2Ok;
}

function scanNativeRequestPath(url: string, allowUtf8Pct = false): string | undefined {
  const len = url.length;
  const schemeEnd =
    len > 7 && url.charCodeAt(4) === 0x3a && url.startsWith('http://')
      ? 7
      : len > 8 && url.charCodeAt(4) === 0x73 && url.startsWith('https://')
        ? 8
        : 0;
  if (schemeEnd === 0) return undefined;

  let pathStart = -1;
  for (let i = schemeEnd; i < len; i++) {
    const c = url.charCodeAt(i);
    if (c === 0x2f) {
      pathStart = i;
      break;
    }
    if (c === 0x40 || c === 0x25 || c === 0x5c || c === 0x00 || c === 0x23 || c === 0x3f) {
      return undefined;
    }
  }
  if (pathStart === -1) return undefined;

  let segStart = pathStart + 1;
  let pathEnd = len;
  for (let i = pathStart + 1; i < len; i++) {
    const c = url.charCodeAt(i);
    if (c === 0x3f) {
      pathEnd = i;
      break;
    }
    if (c === 0x25) {
      if (!allowUtf8Pct || !isSafePercentAt(url, i, len)) return undefined;
      i += 2;
      continue;
    }
    if (c === 0x5c || c === 0x00 || c === 0x23) return undefined;
    if (c === 0x2f) {
      const segLen = i - segStart;
      if (
        (segLen === 1 && url.charCodeAt(segStart) === 0x2e) ||
        (segLen === 2 && url.charCodeAt(segStart) === 0x2e && url.charCodeAt(segStart + 1) === 0x2e)
      ) {
        return undefined;
      }
      segStart = i + 1;
    }
  }
  const tailLen = pathEnd - segStart;
  if (
    (tailLen === 1 && url.charCodeAt(segStart) === 0x2e) ||
    (tailLen === 2 && url.charCodeAt(segStart) === 0x2e && url.charCodeAt(segStart + 1) === 0x2e)
  ) {
    return undefined;
  }
  return url.slice(pathStart, pathEnd);
}

function isUnsafeNativeParam(v: string): boolean {
  const len = v.length;
  if (len === 0) return false;
  let end = len;
  for (let i = 0; i < len; i++) {
    const c = v.charCodeAt(i);
    if (c === 0x23) {
      end = i;
      break;
    }
    if (c === 0x2f || c === 0x5c || c === 0x00) return true;
  }
  if (end === 1) return v.charCodeAt(0) === 0x2e;
  if (end === 2) return v.charCodeAt(0) === 0x2e && v.charCodeAt(1) === 0x2e;
  return false;
}

function finalizeNativeResponse(ctx: NativeContext): Response {
  if (!ctx.responded) {
    if (ctx.status === 404) {
      if (ctx._commitStaticNotFound !== undefined) {
        ctx._commitStaticNotFound();
      } else {
        ctx.json(toErrorEnvelope(new HttpError(404, 'Not Found', { expose: true })));
      }
    } else if (ctx.status === 405) {
      ctx.json(toErrorEnvelope(new HttpError(405, 'Method Not Allowed', { expose: true })));
    }
  }
  return ctx.getResponse();
}

function restoreOuterPath(ctx: NativeContext, outerPath: string | undefined): void {
  if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
}

function nativeFallbackSinks(
  options: NativeRouteTableOptions,
  outerPath?: string
): Pick<
  DispatchSink<NativeContext, Response>,
  'onTimeout' | 'onCapacityExceeded' | 'onFatalError'
> {
  return {
    onTimeout: (c) => {
      restoreOuterPath(c, outerPath);
      return !c.responded ? jsonErrorResponse(504, 'Gateway Timeout') : finalizeNativeResponse(c);
    },
    onCapacityExceeded: (c) => {
      restoreOuterPath(c, outerPath);
      return createWebServiceUnavailableResponse();
    },
    onFatalError: (handlerErr, originalErr, c) => {
      restoreOuterPath(c, outerPath);
      reportFormatterError(options, handlerErr, originalErr);
      return jsonErrorResponse(500, 'Internal Server Error');
    },
  };
}

function createRouteDispatchSink(
  options: NativeRouteTableOptions,
  usesExecuteRoute: boolean,
  outerPath?: string
): DispatchSink<NativeContext, Response> {
  const flushDirect = (
    c: NativeContext,
    val?: unknown,
    state?: DoneFlag
  ): Response | Promise<Response> => {
    if (!c.responded && val !== undefined) {
      const settled = settleHandlerReturn(c, val);
      if (settled !== undefined) {
        return settled.then(() => {
          if (state?.done === true) return undefined as unknown as Response;
          restoreOuterPath(c, outerPath);
          return finalizeNativeResponse(c);
        });
      }
    }
    restoreOuterPath(c, outerPath);
    return finalizeNativeResponse(c);
  };
  const flushExec = (c: NativeContext): Response => {
    restoreOuterPath(c, outerPath);
    return finalizeNativeResponse(c);
  };
  return {
    flush: usesExecuteRoute ? flushExec : (c, val) => flushDirect(c, val),
    ...(usesExecuteRoute ? {} : { [FLUSH_WITH_STATE]: flushDirect }),
    onError: (err, c) => {
      restoreOuterPath(c, outerPath);
      return options.onError(err, c);
    },
    ...nativeFallbackSinks(options, outerPath),
  };
}

function createJsonDispatchSink(
  spec: NativeJsonFastSpec,
  handler: (ctx: Context, next: () => Promise<void>) => unknown,
  options: NativeRouteTableOptions
): DispatchSink<NativeContext, Response> {
  const flushJson = (
    c: NativeContext,
    text: unknown,
    state?: DoneFlag
  ): Response | Promise<Response> => {
    (c as { body: unknown }).body = spec.parse(text as string);
    const out = handler(c, NOOP_NEXT_PROMISE);
    if (out === undefined || out === RESOLVED_PROMISE) {
      return finalizeNativeResponse(c);
    }
    if (isThenable(out)) {
      const p = out instanceof Promise ? out : Promise.resolve(out);
      return p.then((val) => {
        if (state?.done === true) return undefined as unknown as Response;
        if (!c.responded && val !== undefined) {
          const settled = settleHandlerReturn(c, val);
          if (settled !== undefined) {
            return settled.then(() => {
              if (state?.done === true) return undefined as unknown as Response;
              return finalizeNativeResponse(c);
            });
          }
        }
        return finalizeNativeResponse(c);
      });
    }
    if (!c.responded) {
      const settled = settleHandlerReturn(c, out);
      if (settled !== undefined) {
        return settled.then(() => {
          if (state?.done === true) return undefined as unknown as Response;
          return finalizeNativeResponse(c);
        });
      }
    }
    return finalizeNativeResponse(c);
  };
  return {
    flush: (c, text) => flushJson(c, text),
    [FLUSH_WITH_STATE]: flushJson,
    onSourceError: (err) => spec.mapError(err),
    onError: (err, c) => options.onError(err, c),
    ...nativeFallbackSinks(options),
  };
}

function settleNativeThrownError(
  err: unknown,
  ctx: NativeContext,
  outerPath: string | undefined,
  options: NativeRouteTableOptions,
  hooks: DispatchSettleHooks<NativeContext, Response>,
  fallbackSink: DispatchSink<NativeContext, Response>,
  finalizeTelemetry?: (ctx: Context, statusCode: number, error?: unknown) => void
): Response | Promise<Response> {
  if (options.handleErrorSync === undefined) {
    return settleDispatch<NativeContext, Response>(
      ctx,
      () => {
        throw err;
      },
      fallbackSink,
      hooks
    );
  }

  let pending: Promise<void>;
  try {
    pending = options.handleErrorSync(err, ctx);
    if (pending === RESOLVED_PROMISE) {
      restoreOuterPath(ctx, outerPath);
      const res = finalizeNativeResponse(ctx);
      finalizeTelemetry?.(ctx, res.status, err);
      return res;
    }
  } catch (handlerErr: unknown) {
    restoreOuterPath(ctx, outerPath);
    reportFormatterError(options, handlerErr, err);
    finalizeTelemetry?.(ctx, 500, err);
    return jsonErrorResponse(500, 'Internal Server Error');
  }

  const sink: DispatchSink<NativeContext, Response> = {
    flush: (c) => {
      restoreOuterPath(c, outerPath);
      return finalizeNativeResponse(c);
    },
    onError: (error, c) => {
      restoreOuterPath(c, outerPath);
      reportFormatterError(options, error, err);
      return jsonErrorResponse(500, 'Internal Server Error');
    },
    ...nativeFallbackSinks(options, outerPath),
  };

  const errHooks: DispatchSettleHooks<NativeContext, Response> =
    finalizeTelemetry !== undefined
      ? {
          ...hooks,
          onFinally: (c, res) => {
            if (res !== undefined) finalizeTelemetry(c, res.status, err);
          },
        }
      : hooks;

  return settleDispatch<NativeContext, Response>(ctx, pending, sink, errHooks);
}

function freezeCompiledSlotTable(compiled: CompiledApp | undefined): void {
  const slotsById = compiled?.slotsById;
  if (slotsById === undefined) return;
  for (const entry of slotsById) {
    if (entry !== undefined && !Object.isFrozen(entry)) {
      Object.freeze(entry);
    }
  }
  if (!Object.isFrozen(slotsById)) {
    Object.freeze(slotsById);
  }
}

function isSafeDirectHandlerBypass(
  route: CompiledRouteIR,
  slot: CompiledSlot,
  compiled: CompiledApp | undefined
): boolean {
  if (slot.directHandlerOnly !== true) return false;
  if (slot.route !== route) return false;
  if (compiled?.hasTelemetry === true) return false;
  if (route.mountPrefix !== undefined && route.mountPrefix !== '/') return false;
  if (route.stages.length !== 1) return false;
  const onlyStage = route.stages[0]!;
  if (onlyStage.kind !== StageKind.HANDLER) return false;
  if (onlyStage.skipOnBodyless === true) return false;
  return onlyStage.fn === route.handler;
}

interface SharedNativeRouteSinks {
  readonly settleHooks: DispatchSettleHooks<NativeContext, Response>;
  readonly settleHooksBodyless: DispatchSettleHooks<NativeContext, Response>;
  readonly routeSinkExec: DispatchSink<NativeContext, Response>;
  readonly routeSinkDirect: DispatchSink<NativeContext, Response>;
  readonly finalizeTelemetry:
    | ((ctx: Context, statusCode: number, error?: unknown) => void)
    | undefined;
}

function createSharedNativeRouteSinks(
  options: NativeRouteTableOptions,
  compiled: CompiledApp | undefined,
  scheduler: DeadlineScheduler | undefined,
  timeoutMs: number
): SharedNativeRouteSinks {
  const finalizeTelemetry =
    compiled?.hasTelemetry === true
      ? (ctx: Context, statusCode: number, error?: unknown): void => {
          compiled.finalizeTelemetry?.(ctx, statusCode, error);
        }
      : undefined;
  const onFinally =
    finalizeTelemetry !== undefined
      ? (c: NativeContext, res: Response | undefined, error?: unknown): void => {
          if (res !== undefined) finalizeTelemetry(c, res.status, error);
        }
      : undefined;
  const settleHooks: DispatchSettleHooks<NativeContext, Response> = {
    scheduler,
    timeoutMs,
    rejectOnTimeoutError: true,
    onFinally,
  };
  return {
    settleHooks,
    settleHooksBodyless: { ...settleHooks, settleTurns: SETTLE_TURNS },
    routeSinkExec: createRouteDispatchSink(options, true),
    routeSinkDirect: createRouteDispatchSink(options, false),
    finalizeTelemetry,
  };
}

function createNativeRouteHandlerInternal(
  route: CompiledRouteIR,
  options: NativeRouteTableOptions,
  compiled?: CompiledApp,
  scheduler?: DeadlineScheduler,
  sharedSinks?: SharedNativeRouteSinks
): NativeRouteHandlerFn {
  const timeoutMs = options.timeout ?? DEFAULT_TIMEOUT_MS;
  const activeScheduler =
    scheduler ?? options.scheduler ?? (timeoutMs > 0 ? new DeadlineScheduler() : undefined);
  const sinks =
    sharedSinks ?? createSharedNativeRouteSinks(options, compiled, activeScheduler, timeoutMs);
  const finalizeTelemetry = sinks.finalizeTelemetry;
  const rawSlot = route.id >= 2 ? compiled?.slotsById?.[route.id] : undefined;
  const slot = rawSlot?.route === route ? rawSlot : undefined;
  const wrapTelemetry = compiled?.hasTelemetry === true ? compiled.wrapTelemetry : undefined;
  const baseSlotExec =
    slot !== undefined && !isSafeDirectHandlerBypass(route, slot, compiled) ? slot.exec : undefined;
  const directHandler =
    route.stages.length === 1 && route.stages[0]!.kind === StageKind.HANDLER
      ? route.stages[0]!.fn
      : route.handler;
  const slotExec =
    wrapTelemetry !== undefined
      ? wrapTelemetry(
          baseSlotExec ??
            (compiled !== undefined
              ? (ctx: Context) => compiled.executeRoute(route, ctx)
              : (ctx: Context) =>
                  Promise.resolve(directHandler(ctx, NOOP_NEXT_PROMISE) as unknown).then(() => undefined))
        )
      : baseSlotExec;
  const nativePattern = encodeNativeRoutePattern(route.pattern) ?? route.pattern;
  const allowUtf8Pct = nativePattern !== route.pattern;
  const hasParams = route.params.length > 0;
  const paramNames = hasParams ? route.params.map((p) => p.name) : undefined;
  const paramCount = paramNames !== undefined ? paramNames.length : 0;
  const mountPrefix = route.mountPrefix;
  const hasMount = slotExec === undefined && mountPrefix !== undefined && mountPrefix !== '/';
  const mountCaseSensitive = compiled?.ir.caseSensitive === true;
  const jsonFastSpec =
    wrapTelemetry === undefined &&
    !hasMount &&
    route.stages.length === 2 &&
    route.stages[1]!.kind === StageKind.HANDLER &&
    route.method !== 'GET' &&
    route.method !== 'HEAD' &&
    route.method !== 'OPTIONS' &&
    route.method !== 'TRACE'
      ? (route.stages[0]!.fn as unknown as Record<symbol, NativeJsonFastSpec | undefined>)[
          JSON_FAST_STAGE_KEY
        ]
      : undefined;
  const jsonFastHandler = jsonFastSpec !== undefined ? route.stages[1]!.fn : undefined;
  const usesExecuteRoute =
    slotExec !== undefined || (route.stages.length > 1 && compiled !== undefined);
  const fallbackFetch = options.fallbackFetch;
  const beforeRoute = options.beforeRoute;

  const isBodylessRoute =
    route.method === 'GET' ||
    route.method === 'HEAD' ||
    route.method === 'OPTIONS' ||
    route.method === 'TRACE';
  const settleHooks = isBodylessRoute ? sinks.settleHooksBodyless : sinks.settleHooks;
  const sharedRouteSink = usesExecuteRoute ? sinks.routeSinkExec : sinks.routeSinkDirect;
  const sharedSettledSink = sinks.routeSinkExec;
  const sharedJsonSink =
    jsonFastSpec !== undefined && jsonFastHandler !== undefined
      ? createJsonDispatchSink(jsonFastSpec, jsonFastHandler, options)
      : undefined;

  return (req: Request, server?: unknown): Response | Promise<Response> => {
    if (beforeRoute !== undefined) {
      const early = beforeRoute(req);
      if (early !== undefined) return early;
    }
    const rawParams = hasParams ? (req as Request & { params?: RouteParams }).params : undefined;
    let safeParams: Record<string, string> | undefined;
    if (rawParams !== undefined && paramNames !== undefined) {
      safeParams = Object.create(null) as Record<string, string>;
      for (let i = 0; i < paramCount; i++) {
        const name = paramNames[i]!;
        if (!Object.hasOwn(rawParams, name)) continue;
        const value = rawParams[name];
        if (value === undefined) continue;
        if (typeof value === 'string' && isUnsafeNativeParam(value)) {
          if (fallbackFetch !== undefined) {
            const hashIdx = value.indexOf('#');
            markUnsafeNativeTargetRequest(req, hashIdx === -1 ? value : value.slice(0, hashIdx));
            return fallbackFetch(req, server);
          }
          return jsonErrorResponse(400, 'Bad Request');
        }
        safeParams[name] = value;
      }
    }

    let knownPath: string | undefined;
    if (hasParams) {
      knownPath = scanNativeRequestPath(req.url, allowUtf8Pct);
      if (knownPath === undefined && fallbackFetch !== undefined) {
        return fallbackFetch(req, server);
      }
    }

    const rawMethod = req.method;
    const reqMethod = (
      rawMethod === route.method
        ? route.method
        : rawMethod === 'HEAD'
          ? 'HEAD'
          : rawMethod.toUpperCase()
    ) as HttpMethod;

    const ctx = hasParams
      ? (options.makeContext(req, server, reqMethod, knownPath) as NativeContext)
      : (options.makeContext(req, server, reqMethod, route.pattern) as NativeContext);
    if (safeParams !== undefined) {
      ctx.params = safeParams;
    }

    let outerPath: string | undefined;
    if (mountPrefix !== undefined && mountPrefix !== '/') {
      parseTargetInto(req.url);
      (ctx as { originalPath: string }).originalPath = TARGET_SLOT.path;
    }
    if (hasMount) {
      const stripped = resolveMountPathEquivalence(ctx.path, mountPrefix, mountCaseSensitive);
      if (stripped !== undefined) {
        outerPath = ctx.path;
        (ctx as { path: string }).path = stripped;
        const restoredPath = outerPath;
        (ctx as unknown as Record<symbol, (() => void) | undefined>)[ROUTE_PATH_RESTORE_KEY] =
          (): void => {
            (ctx as { path: string }).path = restoredPath;
          };
      }
    }

    try {
      if (
        jsonFastSpec !== undefined &&
        sharedJsonSink !== undefined &&
        ctx.body === undefined &&
        ctx._readTextPromiseWithin !== undefined
      ) {
        const reqHeaders = req.headers;
        const ct = reqHeaders.get('content-type') ?? undefined;
        const isJson =
          ct === 'application/json' ||
          ct === 'application/json; charset=utf-8' ||
          jsonFastSpec.isMatch(ct);
        if (isJson) {
          const ce = reqHeaders.get('content-encoding');
          if (ce !== null && ce !== '' && ce !== 'identity') {
            const trimmed = ce.trim().toLowerCase();
            if (trimmed !== '' && trimmed !== 'identity') {
              return settleNativeThrownError(
                jsonFastSpec.unsupportedEncoding(ce),
                ctx,
                undefined,
                options,
                settleHooks,
                sharedRouteSink,
                undefined
              );
            }
          }
          let rawText: Promise<string> | undefined;
          try {
            rawText = ctx._readTextPromiseWithin(jsonFastSpec.limitBytes, reqHeaders);
          } catch (err: unknown) {
            return settleNativeThrownError(
              jsonFastSpec.mapError(err),
              ctx,
              undefined,
              options,
              settleHooks,
              sharedRouteSink,
              undefined
            );
          }
          if (rawText !== undefined) {
            return settleDispatch<NativeContext, Response>(ctx, rawText, sharedJsonSink, settleHooks);
          }
        }
      }

      const res =
        slotExec !== undefined
          ? slotExec(ctx)
          : usesExecuteRoute
            ? compiled!.executeRoute(route, ctx)
            : (directHandler(ctx, NOOP_NEXT_PROMISE) as unknown);

      if (res === undefined || res === RESOLVED_PROMISE) {
        restoreOuterPath(ctx, outerPath);
        const built = finalizeNativeResponse(ctx);
        finalizeTelemetry?.(ctx, built.status);
        return built;
      }

      if (isThenable(res)) {
        const sink =
          outerPath === undefined
            ? sharedRouteSink
            : createRouteDispatchSink(options, usesExecuteRoute, outerPath);
        return settleDispatch<NativeContext, Response>(ctx, res, sink, settleHooks);
      }

      if (!usesExecuteRoute && !ctx.responded) {
        const settled = settleHandlerReturn(ctx, res);
        if (settled !== undefined) {
          const sink =
            outerPath === undefined
              ? sharedSettledSink
              : createRouteDispatchSink(options, true, outerPath);
          return settleDispatch<NativeContext, Response>(ctx, settled, sink, settleHooks);
        }
      }

      restoreOuterPath(ctx, outerPath);
      const built = finalizeNativeResponse(ctx);
      finalizeTelemetry?.(ctx, built.status);
      return built;
    } catch (err) {
      const sink =
        outerPath === undefined
          ? sharedRouteSink
          : createRouteDispatchSink(options, usesExecuteRoute, outerPath);
      return settleNativeThrownError(
        err,
        ctx,
        outerPath,
        options,
        settleHooks,
        sink,
        finalizeTelemetry
      );
    }
  };
}

export function createNativeRouteHandler(
  route: CompiledRouteIR,
  options: NativeRouteTableOptions,
  compiled?: CompiledApp,
  scheduler?: DeadlineScheduler
): NativeRouteHandlerFn {
  freezeCompiledSlotTable(compiled);
  return createNativeRouteHandlerInternal(route, options, compiled, scheduler);
}

export function buildNativeRouteTable(
  compiled: CompiledApp,
  options: NativeRouteTableOptions
): NativeRouteTable | undefined {
  freezeCompiledSlotTable(compiled);
  const excluded =
    options.excludePaths === undefined
      ? undefined
      : options.excludePaths instanceof Set
        ? options.excludePaths
        : new Set(options.excludePaths);
  const explicitHeadPatterns = new Set<string>();
  for (const route of compiled.ir.routes) {
    if (route.method === 'HEAD' && !route.autoHead) explicitHeadPatterns.add(route.pattern);
  }
  const routesTable = Object.create(null) as NativeRouteTable;
  const shapeOf = (pattern: string): string =>
    pattern
      .split('/')
      .map((seg) => (seg.startsWith(':') ? ':' : seg))
      .join('/');
  const familySizes = new Map<string, number>();
  for (const route of compiled.ir.routes) {
    const key = `${route.method} ${shapeOf(route.pattern)}`;
    familySizes.set(key, (familySizes.get(key) ?? 0) + 1);
  }
  const ownsScheduler = options.scheduler === undefined;
  const timeoutMs = options.timeout ?? DEFAULT_TIMEOUT_MS;
  let serverDeadlines = options.scheduler;
  let sharedSinks: SharedNativeRouteSinks | undefined;
  let loweredCount = 0;
  for (const route of compiled.ir.routes) {
    if (!isNativeRouteEligible(route)) continue;
    const nativePattern = encodeNativeRoutePattern(route.pattern);
    if (nativePattern === undefined) continue;
    if (excluded?.has(route.pattern) || excluded?.has(nativePattern)) continue;
    if ((familySizes.get(`${route.method} ${shapeOf(route.pattern)}`) ?? 0) > 1) continue;
    if (route.params.length > 0 && options.fallbackFetch === undefined) continue;
    if (route.method === 'GET' && explicitHeadPatterns.has(route.pattern)) continue;
    if (timeoutMs > 0) serverDeadlines ??= new DeadlineScheduler();
    sharedSinks ??= createSharedNativeRouteSinks(options, compiled, serverDeadlines, timeoutMs);
    let methodTable = routesTable[nativePattern];
    if (methodTable === undefined || typeof methodTable === 'function') {
      methodTable = Object.create(null) as Record<string, NativeRouteHandlerFn>;
      routesTable[nativePattern] = methodTable;
    }
    methodTable[route.method] = createNativeRouteHandlerInternal(
      route,
      options,
      compiled,
      serverDeadlines,
      sharedSinks
    );
    loweredCount++;
  }
  if (loweredCount === 0) return undefined;
  for (const pattern in routesTable) {
    const methodTable = routesTable[pattern];
    if (methodTable !== undefined && typeof methodTable !== 'function') {
      Object.freeze(methodTable);
    }
  }
  if (ownsScheduler && serverDeadlines !== undefined) {
    Object.defineProperty(routesTable, 'dispose', {
      configurable: false,
      enumerable: false,
      value: () => {
        serverDeadlines.dispose();
      },
      writable: false,
    });
  }
  return Object.freeze(routesTable);
}
