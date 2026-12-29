import { HttpError, toErrorEnvelope } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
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
import { settleDispatch, type DispatchSink } from './settle-dispatch';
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
  _skipResponseCache?: () => void;
  _responseCacheOutcome?: () => number;
  triggerTimeout?: (reason?: unknown) => void;
  _readTextPromiseWithin?: (limit: number) => Promise<string> | undefined;
  _readTextFastWithin?: <T>(
    limit: number,
    transform: (text: string) => T | PromiseLike<T>,
    onReadError: (err: unknown) => never
  ) => Promise<T> | undefined;
};

interface RouteCacheState {
  misses: number;
  skip: number;
}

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

function finalizeNativeResponse(ctx: NativeContext, cacheState?: RouteCacheState): Response {
  if (!ctx.responded && ctx.status === 404) {
    if (ctx._commitStaticNotFound !== undefined) {
      ctx._commitStaticNotFound();
    } else {
      ctx.json(toErrorEnvelope(new HttpError(404, 'Not Found', { expose: true })));
    }
  }
  if (cacheState !== undefined && cacheState.skip > 0) {
    cacheState.skip -= 1;
    ctx._skipResponseCache?.();
    return ctx.getResponse();
  }
  const res = ctx.getResponse();
  if (cacheState !== undefined && ctx._responseCacheOutcome !== undefined) {
    const outcome = ctx._responseCacheOutcome();
    if (outcome === 1) {
      cacheState.misses = 0;
    } else if (outcome === 2 && ++cacheState.misses >= 4) {
      cacheState.skip = 64;
      cacheState.misses = 0;
    }
  }
  return res;
}

class NativeDeadlineState {
  done = false;
  err = false;
  id = 0;
  readonly ctx: NativeContext;
  readonly outerPath: string | undefined;
  readonly options: NativeRouteTableOptions;
  readonly scheduler: DeadlineScheduler;
  readonly finalizeTelemetry: ((ctx: Context, statusCode: number, error?: unknown) => void) | undefined;
  readonly cacheState: RouteCacheState | undefined;
  readonly resolve: (res: Response) => void;
  readonly reject: (err: unknown) => void;

  constructor(
    ctx: NativeContext,
    outerPath: string | undefined,
    options: NativeRouteTableOptions,
    scheduler: DeadlineScheduler,
    finalizeTelemetry: ((ctx: Context, statusCode: number, error?: unknown) => void) | undefined,
    cacheState: RouteCacheState | undefined,
    resolve: (res: Response) => void,
    reject: (err: unknown) => void
  ) {
    this.ctx = ctx;
    this.outerPath = outerPath;
    this.options = options;
    this.scheduler = scheduler;
    this.finalizeTelemetry = finalizeTelemetry;
    this.cacheState = cacheState;
    this.resolve = resolve;
    this.reject = reject;
  }
}

const NOOP_SETTLE = (): void => undefined;
let capturedNativeResolve: (res: Response) => void = NOOP_SETTLE;
let capturedNativeReject: (err: unknown) => void = NOOP_SETTLE;
function captureNativePromise(
  res: (value: Response) => void,
  rej: (reason?: unknown) => void
): void {
  capturedNativeResolve = res;
  capturedNativeReject = rej;
}

function cancelNativeDeadline(state: NativeDeadlineState): void {
  const id = state.id;
  if (id > 0) {
    state.id = 0;
    state.scheduler.cancelId(id);
  }
}

function failNativeFatal(state: NativeDeadlineState, handlerErr: unknown, originalErr: unknown): void {
  state.done = true;
  cancelNativeDeadline(state);
  if (state.outerPath !== undefined) (state.ctx as { path: string }).path = state.outerPath;
  reportFormatterError(state.options, handlerErr, originalErr);
  state.finalizeTelemetry?.(state.ctx, 500, originalErr);
  state.resolve(jsonErrorResponse(500, 'Internal Server Error'));
}

function handleNativeDeadlineError(state: NativeDeadlineState, err: unknown): void {
  if (state.done || state.err) return;
  state.err = true;
  if (state.outerPath !== undefined) (state.ctx as { path: string }).path = state.outerPath;
  try {
    state.options.onError(err, state.ctx).then(
      (res) => {
        if (state.done) return;
        state.done = true;
        cancelNativeDeadline(state);
        state.finalizeTelemetry?.(state.ctx, res.status, err);
        state.resolve(res);
      },
      (handlerErr: unknown) => {
        if (state.done) return;
        failNativeFatal(state, handlerErr, err);
      }
    );
  } catch (handlerErr: unknown) {
    failNativeFatal(state, handlerErr, err);
  }
}

function completeNativeDeadline(state: NativeDeadlineState): void {
  if (state.done) return;
  let res: Response;
  try {
    if (state.outerPath !== undefined) (state.ctx as { path: string }).path = state.outerPath;
    res = finalizeNativeResponse(state.ctx, state.cacheState);
  } catch (err: unknown) {
    handleNativeDeadlineError(state, err);
    return;
  }
  state.done = true;
  cancelNativeDeadline(state);
  state.finalizeTelemetry?.(state.ctx, res.status);
  state.resolve(res);
}

function onNativeDeadlineTimeout(state: NativeDeadlineState): void {
  if (state.done) return;
  state.done = true;
  state.id = 0;
  try {
    state.ctx.triggerTimeout?.();
    if (state.outerPath !== undefined) (state.ctx as { path: string }).path = state.outerPath;
    const res = !state.ctx.responded
      ? jsonErrorResponse(504, 'Gateway Timeout')
      : finalizeNativeResponse(state.ctx, state.cacheState);
    state.finalizeTelemetry?.(state.ctx, res.status);
    state.resolve(res);
  } catch (err: unknown) {
    state.reject(err);
  }
}

function settleNativeAsync(
  pending: unknown,
  ctx: NativeContext,
  outerPath: string | undefined,
  options: NativeRouteTableOptions,
  usesExecuteRoute: boolean,
  timeoutMs: number,
  scheduler: DeadlineScheduler | undefined,
  finalizeTelemetry?: (ctx: Context, statusCode: number, error?: unknown) => void,
  cacheState?: RouteCacheState
): Promise<Response> {
  if (timeoutMs <= 0 || scheduler === undefined) {
    const handleErr = (err: unknown): Promise<Response> => {
      if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
      return options.onError(err, ctx).then(
        (res) => {
          finalizeTelemetry?.(ctx, res.status, err);
          return res;
        },
        (handlerErr: unknown) => {
          reportFormatterError(options, handlerErr, err);
          finalizeTelemetry?.(ctx, 500, err);
          return jsonErrorResponse(500, 'Internal Server Error');
        }
      );
    };
    const p = pending instanceof Promise ? pending : Promise.resolve(pending);
    return p.then((val) => {
      try {
        if (!usesExecuteRoute && !ctx.responded && val !== undefined) {
          const settled = settleHandlerReturn(ctx, val);
          if (settled !== undefined) {
            return settled.then(() => {
              if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
              const res = finalizeNativeResponse(ctx, cacheState);
              finalizeTelemetry?.(ctx, res.status);
              return res;
            }, handleErr);
          }
        }
        if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
        const res = finalizeNativeResponse(ctx, cacheState);
        finalizeTelemetry?.(ctx, res.status);
        return res;
      } catch (err: unknown) {
        return handleErr(err);
      }
    }, handleErr);
  }

  const promise = new Promise<Response>(captureNativePromise);
  const resolve = capturedNativeResolve;
  const reject = capturedNativeReject;
  capturedNativeResolve = NOOP_SETTLE;
  capturedNativeReject = NOOP_SETTLE;
  const state = new NativeDeadlineState(
    ctx,
    outerPath,
    options,
    scheduler,
    finalizeTelemetry,
    cacheState,
    resolve,
    reject
  );
  const p = pending instanceof Promise ? pending : Promise.resolve(pending);
  p.then(
    (val) => {
      if (state.done) return;
      try {
        if (!usesExecuteRoute && !ctx.responded && val !== undefined) {
          const settled = settleHandlerReturn(ctx, val);
          if (settled !== undefined) {
            settled.then(
              () => {
                completeNativeDeadline(state);
              },
              (err: unknown) => {
                handleNativeDeadlineError(state, err);
              }
            );
            return;
          }
        }
        completeNativeDeadline(state);
      } catch (err: unknown) {
        handleNativeDeadlineError(state, err);
      }
    },
    (err: unknown) => {
      handleNativeDeadlineError(state, err);
    }
  );
  const id = scheduler.tryRegisterArg(timeoutMs, onNativeDeadlineTimeout, state);
  if (id === -1) {
    if (!state.done) {
      state.done = true;
      if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
      finalizeTelemetry?.(ctx, 503);
      resolve(createWebServiceUnavailableResponse());
    }
    return promise;
  }
  state.id = id;
  return promise;
}

function settleNativeThrownError(
  err: unknown,
  ctx: NativeContext,
  outerPath: string | undefined,
  options: NativeRouteTableOptions,
  timeoutMs: number,
  scheduler: DeadlineScheduler | undefined,
  finalizeTelemetry?: (ctx: Context, statusCode: number, error?: unknown) => void
): Response | Promise<Response> {
  const restorePath = (): void => {
    if (outerPath !== undefined) {
      (ctx as { path: string }).path = outerPath;
    }
  };
  let pending: Promise<void>;
  let formatOnly = false;
  if (options.handleErrorSync !== undefined) {
    formatOnly = true;
    try {
      pending = options.handleErrorSync(err, ctx);
      if (pending === RESOLVED_PROMISE) {
        restorePath();
        const res = finalizeNativeResponse(ctx);
        finalizeTelemetry?.(ctx, res.status, err);
        return res;
      }
    } catch (handlerErr: unknown) {
      restorePath();
      reportFormatterError(options, handlerErr, err);
      finalizeTelemetry?.(ctx, 500, err);
      return jsonErrorResponse(500, 'Internal Server Error');
    }
  } else {
    pending = Promise.reject(err instanceof Error ? err : new Error(String(err)));
  }

  const sink: DispatchSink<NativeContext, Response> = {
    flush: (c) => {
      const res = finalizeNativeResponse(c);
      finalizeTelemetry?.(c, res.status, formatOnly ? err : undefined);
      restorePath();
      return res;
    },
    onError: (error, c) => {
      restorePath();
      if (formatOnly) {
        reportFormatterError(options, error, err);
        finalizeTelemetry?.(c, 500, err);
        return jsonErrorResponse(500, 'Internal Server Error');
      }
      return options.onError(error, c).then((res) => {
        finalizeTelemetry?.(c, res.status, error);
        return res;
      });
    },
    onTimeout: (c) => {
      restorePath();
      const res = !c.responded ? jsonErrorResponse(504, 'Gateway Timeout') : finalizeNativeResponse(c);
      finalizeTelemetry?.(c, res.status, formatOnly ? err : undefined);
      return res;
    },
    onFatalError: (handlerErr, originalErr, c) => {
      restorePath();
      reportFormatterError(options, handlerErr, originalErr);
      finalizeTelemetry?.(c, 500, originalErr);
      return jsonErrorResponse(500, 'Internal Server Error');
    },
  };

  return Promise.resolve(
    settleDispatch<NativeContext, Response>(ctx, pending, sink, {
      scheduler,
      timeoutMs,
      rejectOnTimeoutError: true,
    })
  );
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

function formatNativeJsonError(
  err: unknown,
  ctx: NativeContext,
  options: NativeRouteTableOptions
): Promise<Response> {
  try {
    return options.onError(err, ctx).then(
      (res) => res,
      (handlerErr: unknown) => {
        reportFormatterError(options, handlerErr, err);
        return jsonErrorResponse(500, 'Internal Server Error');
      }
    );
  } catch (handlerErr: unknown) {
    reportFormatterError(options, handlerErr, err);
    return Promise.resolve(jsonErrorResponse(500, 'Internal Server Error'));
  }
}

interface NativeJsonRouteConfig {
  readonly spec: NativeJsonFastSpec;
  readonly handler: (ctx: Context, next: () => Promise<void>) => unknown;
  readonly options: NativeRouteTableOptions;
  readonly scheduler: DeadlineScheduler;
  readonly cacheState: RouteCacheState;
}

class NativeJsonDeadlineState {
  flags = 0;
  id = 0;
  readonly ctx: NativeContext;
  readonly route: NativeJsonRouteConfig;
  readonly resolve: (res: Response) => void;

  constructor(
    ctx: NativeContext,
    route: NativeJsonRouteConfig,
    resolve: (res: Response) => void
  ) {
    this.ctx = ctx;
    this.route = route;
    this.resolve = resolve;
  }
}

function cancelNativeJsonDeadline(state: NativeJsonDeadlineState): void {
  const id = state.id;
  if (id > 0) {
    state.id = 0;
    state.route.scheduler.cancelId(id);
  }
}

function finishNativeJsonState(state: NativeJsonDeadlineState): void {
  if ((state.flags & 1) !== 0) return;
  let res: Response;
  try {
    res = finalizeNativeResponse(state.ctx, state.route.cacheState);
  } catch (err: unknown) {
    handleNativeJsonError(state, err);
    return;
  }
  state.flags |= 1;
  cancelNativeJsonDeadline(state);
  state.resolve(res);
}

function handleNativeJsonError(state: NativeJsonDeadlineState, err: unknown): void {
  if ((state.flags & 3) !== 0) return;
  state.flags |= 2;
  try {
    state.route.options.onError(err, state.ctx).then(
      (res) => {
        if ((state.flags & 1) !== 0) return;
        state.flags |= 1;
        cancelNativeJsonDeadline(state);
        state.resolve(res);
      },
      (handlerErr: unknown) => {
        if ((state.flags & 1) !== 0) return;
        state.flags |= 1;
        cancelNativeJsonDeadline(state);
        reportFormatterError(state.route.options, handlerErr, err);
        state.resolve(jsonErrorResponse(500, 'Internal Server Error'));
      }
    );
  } catch (handlerErr: unknown) {
    if ((state.flags & 1) !== 0) return;
    state.flags |= 1;
    cancelNativeJsonDeadline(state);
    reportFormatterError(state.route.options, handlerErr, err);
    state.resolve(jsonErrorResponse(500, 'Internal Server Error'));
  }
}

function onNativeJsonTimeout(state: NativeJsonDeadlineState): void {
  if ((state.flags & 1) !== 0) return;
  state.flags |= 1;
  state.id = 0;
  try {
    state.ctx.triggerTimeout?.();
    const res = !state.ctx.responded
      ? jsonErrorResponse(504, 'Gateway Timeout')
      : finalizeNativeResponse(state.ctx, state.route.cacheState);
    state.resolve(res);
  } catch {
    state.resolve(jsonErrorResponse(500, 'Internal Server Error'));
  }
}

function executeNativeJsonDeadline(
  rawText: Promise<string>,
  ctx: NativeContext,
  route: NativeJsonRouteConfig,
  timeoutMs: number
): Promise<Response> {
  const promise = new Promise<Response>(captureNativePromise);
  const resolve = capturedNativeResolve;
  capturedNativeResolve = NOOP_SETTLE;
  capturedNativeReject = NOOP_SETTLE;
  const state = new NativeJsonDeadlineState(ctx, route, resolve);
  rawText.then(
    (text) => {
      if ((state.flags & 1) !== 0) return;
      let out: unknown;
      try {
        ctx.body = route.spec.parse(text);
        out = route.handler(ctx, NOOP_NEXT_PROMISE);
      } catch (err: unknown) {
        handleNativeJsonError(state, err);
        return;
      }
      if (out === undefined || out === RESOLVED_PROMISE) {
        finishNativeJsonState(state);
        return;
      }
      if (
        typeof out === 'object' &&
        out !== null &&
        typeof (out as PromiseLike<unknown>).then === 'function'
      ) {
        const p = out instanceof Promise ? out : Promise.resolve(out);
        p.then(
          (val) => {
            if ((state.flags & 1) !== 0) return;
            try {
              if (!ctx.responded && val !== undefined) {
                const settled = settleHandlerReturn(ctx, val);
                if (settled !== undefined) {
                  settled.then(
                    () => {
                      finishNativeJsonState(state);
                    },
                    (err: unknown) => {
                      handleNativeJsonError(state, err);
                    }
                  );
                  return;
                }
              }
              finishNativeJsonState(state);
            } catch (err: unknown) {
              handleNativeJsonError(state, err);
            }
          },
          (err: unknown) => {
            handleNativeJsonError(state, err);
          }
        );
        return;
      }
      try {
        if (!ctx.responded) {
          const settled = settleHandlerReturn(ctx, out);
          if (settled !== undefined) {
            settled.then(
              () => {
                finishNativeJsonState(state);
              },
              (err: unknown) => {
                handleNativeJsonError(state, err);
              }
            );
            return;
          }
        }
        finishNativeJsonState(state);
      } catch (err: unknown) {
        handleNativeJsonError(state, err);
      }
    },
    (err: unknown) => {
      handleNativeJsonError(state, route.spec.mapError(err));
    }
  );
  const id = route.scheduler.tryRegisterArg(timeoutMs, onNativeJsonTimeout, state);
  if (id === -1) {
    if ((state.flags & 1) === 0) {
      state.flags |= 1;
      resolve(createWebServiceUnavailableResponse());
    }
    return promise;
  }
  state.id = id;
  return promise;
}

function createNativeRouteHandlerInternal(
  route: CompiledRouteIR,
  options: NativeRouteTableOptions,
  compiled?: CompiledApp,
  scheduler?: DeadlineScheduler
): NativeRouteHandlerFn {
  const timeoutMs = options.timeout ?? DEFAULT_TIMEOUT_MS;
  const activeScheduler = scheduler ?? (timeoutMs > 0 ? new DeadlineScheduler() : undefined);
  const rawSlot = route.id >= 2 ? compiled?.slotsById?.[route.id] : undefined;
  const slot = rawSlot?.route === route ? rawSlot : undefined;
  const wrapTelemetry = compiled?.hasTelemetry === true ? compiled.wrapTelemetry : undefined;
  const finalizeTelemetry =
    compiled?.hasTelemetry === true
      ? (ctx: Context, statusCode: number, error?: unknown): void => {
          compiled.finalizeTelemetry?.(ctx, statusCode, error);
        }
      : undefined;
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
              : (ctx: Context) => Promise.resolve(directHandler(ctx, NOOP_NEXT_PROMISE) as unknown).then(() => undefined))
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
  const cacheState: RouteCacheState = { misses: 0, skip: 0 };
  const jsonRouteConfig: NativeJsonRouteConfig | undefined =
    jsonFastSpec !== undefined && jsonFastHandler !== undefined && activeScheduler !== undefined
      ? {
          spec: jsonFastSpec,
          handler: jsonFastHandler,
          options,
          scheduler: activeScheduler,
          cacheState,
        }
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
        jsonFastHandler !== undefined &&
        ctx.body === undefined &&
        ctx._readTextPromiseWithin !== undefined
      ) {
        const ct = req.headers.get('content-type') ?? undefined;
        const isJson =
          ct === 'application/json' ||
          ct === 'application/json; charset=utf-8' ||
          jsonFastSpec.isMatch(ct);
        if (isJson) {
          const ce = req.headers.get('content-encoding');
          if (ce !== null && ce !== '' && ce !== 'identity') {
            const trimmed = ce.trim().toLowerCase();
            if (trimmed !== '' && trimmed !== 'identity') {
              return settleNativeThrownError(
                jsonFastSpec.unsupportedEncoding(ce),
                ctx,
                undefined,
                options,
                timeoutMs,
                activeScheduler,
                undefined
              );
            }
          }
          let rawText: Promise<string> | undefined;
          try {
            rawText = ctx._readTextPromiseWithin(jsonFastSpec.limitBytes);
          } catch (err: unknown) {
            return settleNativeThrownError(
              jsonFastSpec.mapError(err),
              ctx,
              undefined,
              options,
              timeoutMs,
              activeScheduler,
              undefined
            );
          }
          if (rawText !== undefined) {
            if (jsonRouteConfig !== undefined) {
              return executeNativeJsonDeadline(rawText, ctx, jsonRouteConfig, timeoutMs);
            }
            return rawText.then(
              (text): Response | Promise<Response> => {
                try {
                  (ctx as { body: unknown }).body = jsonFastSpec.parse(text);
                  const out = jsonFastHandler(ctx, NOOP_NEXT_PROMISE) as unknown;
                  if (out === undefined || out === RESOLVED_PROMISE) {
                    return finalizeNativeResponse(ctx, cacheState);
                  }
                  if (
                    typeof out === 'object' &&
                    out !== null &&
                    typeof (out as PromiseLike<unknown>).then === 'function'
                  ) {
                    return (out instanceof Promise ? out : Promise.resolve(out)).then(
                      (val) => {
                        if (!ctx.responded && val !== undefined) {
                          const settled = settleHandlerReturn(ctx, val);
                          if (settled !== undefined) {
                            return settled.then(
                              () => finalizeNativeResponse(ctx, cacheState),
                              (err: unknown) => formatNativeJsonError(err, ctx, options)
                            );
                          }
                        }
                        return finalizeNativeResponse(ctx, cacheState);
                      },
                      (err: unknown) => formatNativeJsonError(err, ctx, options)
                    );
                  }
                  if (!ctx.responded) {
                    const settled = settleHandlerReturn(ctx, out);
                    if (settled !== undefined) {
                      return settled.then(
                        () => finalizeNativeResponse(ctx, cacheState),
                        (err: unknown) => formatNativeJsonError(err, ctx, options)
                      );
                    }
                  }
                  return finalizeNativeResponse(ctx, cacheState);
                } catch (err: unknown) {
                  return formatNativeJsonError(err, ctx, options);
                }
              },
              (err: unknown) => formatNativeJsonError(jsonFastSpec.mapError(err), ctx, options)
            );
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
        if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
        const built = finalizeNativeResponse(ctx, cacheState);
        finalizeTelemetry?.(ctx, built.status);
        return built;
      }

      if (
        typeof res === 'object' &&
        res !== null &&
        typeof (res as PromiseLike<unknown>).then === 'function'
      ) {
        return settleNativeAsync(
          res,
          ctx,
          outerPath,
          options,
          usesExecuteRoute,
          timeoutMs,
          activeScheduler,
          finalizeTelemetry,
          cacheState
        );
      }

      if (!usesExecuteRoute && !ctx.responded) {
        const settled = settleHandlerReturn(ctx, res);
        if (settled !== undefined) {
          return settleNativeAsync(
            settled,
            ctx,
            outerPath,
            options,
            true,
            timeoutMs,
            activeScheduler,
            finalizeTelemetry,
            cacheState
          );
        }
      }

      if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
      const built = finalizeNativeResponse(ctx, cacheState);
      finalizeTelemetry?.(ctx, built.status);
      return built;
    } catch (err) {
      return settleNativeThrownError(
        err,
        ctx,
        outerPath,
        options,
        timeoutMs,
        activeScheduler,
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
    let methodTable = routesTable[nativePattern];
    if (methodTable === undefined || typeof methodTable === 'function') {
      methodTable = Object.create(null) as Record<string, NativeRouteHandlerFn>;
      routesTable[nativePattern] = methodTable;
    }
    methodTable[route.method] = createNativeRouteHandlerInternal(
      route,
      options,
      compiled,
      serverDeadlines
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
