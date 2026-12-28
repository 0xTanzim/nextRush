import type {
  CompiledApp,
  CompiledRouteIR,
  CompiledSlot,
  Context,
  HttpMethod,
  RouteParams,
} from '@nextrush/types';
import { HttpError, toErrorEnvelope } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { resolveMountPathEquivalence } from '@nextrush/http-codec/text';
import { settleHandlerReturn } from '@nextrush/stage/exec';
import { ROUTE_PATH_RESTORE_KEY, StageKind } from '@nextrush/stage-meta';
import { DEFAULT_TIMEOUT_MS } from './constants';
import { DeadlineScheduler } from './deadline-scheduler';
import { createServiceUnavailableResponse } from './load-shedder';
import { parseTargetInto, TARGET_SLOT } from './request-target';
import { jsonErrorResponse } from './response-builder';
import { markUnsafeNativeTargetRequest } from './web-context-base';

type NativeContext = Context & {
  getResponse(): Response;
  _commitStaticNotFound?: () => void;
  triggerTimeout?: (reason?: unknown) => void;
};

export type NativeRouteHandlerFn = (
  req: Request,
  server?: unknown
) => Response | Promise<Response>;

export interface NativeRouteTableOptions {
  makeContext(req: Request, server: unknown, knownMethod?: HttpMethod, knownPath?: string): Context;
  onError(err: unknown, ctx: Context): Promise<Response>;
  onFormatterError?: (formatterErr: unknown, originalErr: unknown) => void;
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

interface NativeSettleState {
  done: boolean;
  errorSettling: boolean;
  deadlineId: number;
  scheduler: DeadlineScheduler | undefined;
  ctx: NativeContext;
  outerPath: string | undefined;
  options: NativeRouteTableOptions;
  usesExecuteRoute: boolean;
  resolve: (value: Response) => void;
  reject: (reason?: unknown) => void;
}

function cancelSettleDeadline(state: NativeSettleState): void {
  if (state.deadlineId !== 0 && state.scheduler !== undefined) {
    state.scheduler.cancelId(state.deadlineId);
    state.deadlineId = 0;
  }
}

function onNativeDeadline(state: NativeSettleState): void {
  if (state.done) return;
  state.done = true;
  state.deadlineId = 0;
  if (state.outerPath !== undefined) {
    (state.ctx as { path: string }).path = state.outerPath;
  }
  try {
    state.ctx.triggerTimeout?.();
    const res = !state.ctx.responded
      ? jsonErrorResponse(504, 'Gateway Timeout')
      : finalizeNativeResponse(state.ctx);
    state.resolve(res);
  } catch (err: unknown) {
    state.reject(err);
  }
}

function initNativeSettleState(
  ctx: NativeContext,
  outerPath: string | undefined,
  options: NativeRouteTableOptions,
  usesExecuteRoute: boolean,
  timeoutMs: number,
  scheduler: DeadlineScheduler | undefined,
  allowUnscheduledError = false
): { promise: Promise<Response>; state: NativeSettleState } {
  let resolve!: (value: Response) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<Response>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  const state: NativeSettleState = {
    done: false,
    errorSettling: false,
    deadlineId: 0,
    scheduler,
    ctx,
    outerPath,
    options,
    usesExecuteRoute,
    resolve,
    reject,
  };

  if (timeoutMs > 0 && scheduler !== undefined) {
    const id = scheduler.tryRegisterArg(timeoutMs, onNativeDeadline, state);
    if (id === -1 && !allowUnscheduledError) {
      state.done = true;
      state.resolve(createServiceUnavailableResponse());
      return { promise, state };
    }
    if (id !== -1) state.deadlineId = id;
  }

  return { promise, state };
}

function settleNativeThrownError(
  err: unknown,
  ctx: NativeContext,
  outerPath: string | undefined,
  options: NativeRouteTableOptions,
  timeoutMs: number,
  scheduler: DeadlineScheduler | undefined
): Promise<Response> {
  const { promise, state } = initNativeSettleState(
    ctx, outerPath, options, false, timeoutMs, scheduler, true
  );
  settleErrorToNativeResponse(state, err);
  return promise;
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

function settleErrorToNativeResponse(state: NativeSettleState, err: unknown): void {
  if (state.done || state.errorSettling) return;
  state.errorSettling = true;
  if (state.outerPath !== undefined) {
    (state.ctx as { path: string }).path = state.outerPath;
  }
  try {
    Promise.resolve(state.options.onError(err, state.ctx)).then(
      (res) => {
        if (state.done) return;
        state.done = true;
        cancelSettleDeadline(state);
        state.resolve(res);
      },
      (handlerErr: unknown) => {
        if (state.done) return;
        state.done = true;
        cancelSettleDeadline(state);
        reportFormatterError(state.options, handlerErr, err);
        state.resolve(jsonErrorResponse(500, 'Internal Server Error'));
      }
    );
  } catch (handlerErr: unknown) {
    state.done = true;
    cancelSettleDeadline(state);
    reportFormatterError(state.options, handlerErr, err);
    state.resolve(jsonErrorResponse(500, 'Internal Server Error'));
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

function hasUppercaseOrNonAsciiStatic(pattern: string): boolean {
  let inParam = false;
  for (let i = 0; i < pattern.length; i++) {
    const code = pattern.charCodeAt(i);
    if (code > 0x7f) return true;
    if (code === 0x2f) {
      inParam = false;
    } else if (code === 0x3a) {
      inParam = true;
    } else if (!inParam && code >= 0x41 && code <= 0x5a) {
      return true;
    }
  }
  return false;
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
    hasUppercaseOrNonAsciiStatic(route.pattern) ||
    !NATIVE_ROUTE_METHODS.has(route.method)
  );
}

function scanNativeRequestPath(url: string): string | undefined {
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
    if (c === 0x25 || c === 0x5c || c === 0x00 || c === 0x23) return undefined;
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
    if (c === 0x5c || c === 0x00) return true;
  }
  if (end === 1) return v.charCodeAt(0) === 0x2e;
  if (end === 2) return v.charCodeAt(0) === 0x2e && v.charCodeAt(1) === 0x2e;
  return false;
}

function finalizeNativeResponse(ctx: NativeContext): Response {
  if (!ctx.responded && ctx.status === 404) {
    if (ctx._commitStaticNotFound !== undefined) {
      ctx._commitStaticNotFound();
    } else {
      ctx.json(toErrorEnvelope(new HttpError(404, 'Not Found', { expose: true })));
    }
  }
  return ctx.getResponse();
}

function finishSettleSuccess(state: NativeSettleState): void {
  if (state.done) return;
  const res = finalizeNativeResponse(state.ctx);
  state.done = true;
  cancelSettleDeadline(state);
  if (state.outerPath !== undefined) {
    (state.ctx as { path: string }).path = state.outerPath;
  }
  state.resolve(res);
}

function settleNativeAsync(
  pending: unknown,
  ctx: NativeContext,
  outerPath: string | undefined,
  options: NativeRouteTableOptions,
  usesExecuteRoute: boolean,
  timeoutMs: number,
  scheduler: DeadlineScheduler | undefined
): Promise<Response> {
  const { promise, state } = initNativeSettleState(
    ctx,
    outerPath,
    options,
    usesExecuteRoute,
    timeoutMs,
    scheduler
  );
  if (state.done) return promise;

  try {
    Promise.resolve(pending as PromiseLike<unknown>).then(
      (val) => {
        if (state.done) return;
        try {
          if (!state.usesExecuteRoute && !state.ctx.responded && val !== undefined) {
            const settled = settleHandlerReturn(state.ctx, val);
            if (settled !== undefined) {
              settled.then(
                () => {
                  try {
                    finishSettleSuccess(state);
                  } catch (err: unknown) {
                    settleErrorToNativeResponse(state, err);
                  }
                },
                (err: unknown) => {
                  settleErrorToNativeResponse(state, err);
                }
              );
              return;
            }
          }
          finishSettleSuccess(state);
        } catch (err: unknown) {
          settleErrorToNativeResponse(state, err);
        }
      },
      (err: unknown) => {
        settleErrorToNativeResponse(state, err);
      }
    );
  } catch (err: unknown) {
    settleErrorToNativeResponse(state, err);
  }

  return promise;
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
  const slotExec =
    slot !== undefined && !isSafeDirectHandlerBypass(route, slot, compiled) ? slot.exec : undefined;
  const directHandler =
    route.stages.length === 1 && route.stages[0]!.kind === StageKind.HANDLER
      ? route.stages[0]!.fn
      : route.handler;
  const hasParams = route.params.length > 0;
  const paramNames = hasParams ? route.params.map((p) => p.name) : undefined;
  const paramCount = paramNames !== undefined ? paramNames.length : 0;
  const mountPrefix = route.mountPrefix;
  const hasMount = slotExec === undefined && mountPrefix !== undefined && mountPrefix !== '/';
  const mountCaseSensitive = compiled?.ir.caseSensitive === true;
  const usesExecuteRoute =
    slotExec !== undefined || (route.stages.length > 1 && compiled !== undefined);
  const fallbackFetch = options.fallbackFetch;

  return (req: Request, server?: unknown): Response | Promise<Response> => {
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
      knownPath = scanNativeRequestPath(req.url);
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
      const res =
        slotExec !== undefined
          ? slotExec(ctx)
          : usesExecuteRoute
            ? compiled!.executeRoute(route, ctx)
            : (directHandler(ctx, NOOP_NEXT_PROMISE) as unknown);

      if (res === undefined || res === RESOLVED_PROMISE) {
        if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
        return finalizeNativeResponse(ctx);
      }

      if (
        typeof res === 'object' &&
        res !== null &&
        typeof (res as PromiseLike<unknown>).then === 'function'
      ) {
        return settleNativeAsync(res, ctx, outerPath, options, usesExecuteRoute, timeoutMs, activeScheduler);
      }

      if (!usesExecuteRoute && !ctx.responded) {
        const settled = settleHandlerReturn(ctx, res);
        if (settled !== undefined) {
          return settleNativeAsync(settled, ctx, outerPath, options, true, timeoutMs, activeScheduler);
        }
      }

      if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
      return finalizeNativeResponse(ctx);
    } catch (err) {
      return settleNativeThrownError(err, ctx, outerPath, options, timeoutMs, activeScheduler);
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
    if (excluded?.has(route.pattern)) continue;
    if ((familySizes.get(`${route.method} ${shapeOf(route.pattern)}`) ?? 0) > 1) continue;
    if (route.params.length > 0 && options.fallbackFetch === undefined) continue;
    if (route.method === 'GET' && explicitHeadPatterns.has(route.pattern)) continue;
    if (timeoutMs > 0) serverDeadlines ??= new DeadlineScheduler();
    let methodTable = routesTable[route.pattern];
    if (methodTable === undefined || typeof methodTable === 'function') {
      methodTable = Object.create(null) as Record<string, NativeRouteHandlerFn>;
      routesTable[route.pattern] = methodTable;
    }
    methodTable[route.method] = createNativeRouteHandlerInternal(route, options, compiled, serverDeadlines);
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
