import { ROUTE_PATH_RESTORE_KEY, type CompiledApp, type CompiledRouteIR, type Context, type RouteParams } from '@nextrush/types';
import { RESOLVED_PROMISE, settleHandlerReturn } from '@nextrush/shared/settle';
import { DEFAULT_TIMEOUT_MS } from './constants';
import { DeadlineScheduler } from './deadline-scheduler';
import { jsonErrorResponse } from './response-builder';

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
  makeContext(req: Request, server: unknown): Context;
  onError(err: unknown, ctx: Context): Promise<Response>;
  fallbackFetch?: NativeRouteHandlerFn;
  timeout?: number;
}

const nativeDeadlines = new DeadlineScheduler();
interface NativeSettleState {
  done: boolean;
  errorSettling: boolean;
  deadlineId: number;
  ctx: NativeContext;
  outerPath: string | undefined;
  options: NativeRouteTableOptions;
  usesExecuteRoute: boolean;
  resolve: (value: Response) => void;
  reject: (reason?: unknown) => void;
}

let capturedResolve: ((value: Response) => void) | undefined;
let capturedReject: ((reason?: unknown) => void) | undefined;

function captureSettleResolve(
  resolve: (value: Response) => void,
  reject: (reason?: unknown) => void
): void {
  capturedResolve = resolve;
  capturedReject = reject;
}

function cancelSettleDeadline(state: NativeSettleState): void {
  if (state.deadlineId !== 0) {
    nativeDeadlines.cancelId(state.deadlineId);
    state.deadlineId = 0;
  }
}

function onNativeDeadline(state: NativeSettleState): void {
  if (state.done) return;
  state.done = true;
  state.deadlineId = 0;
  state.ctx.triggerTimeout?.();
  try {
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
  timeoutMs: number
): { promise: Promise<Response>; state: NativeSettleState } {
  const promise = new Promise<Response>(captureSettleResolve);
  const resolve = capturedResolve!;
  const reject = capturedReject!;
  capturedResolve = undefined;
  capturedReject = undefined;

  const state: NativeSettleState = {
    done: false,
    errorSettling: false,
    deadlineId: 0,
    ctx,
    outerPath,
    options,
    usesExecuteRoute,
    resolve,
    reject,
  };

  if (timeoutMs > 0) {
    state.deadlineId = nativeDeadlines.registerArg(timeoutMs, onNativeDeadline, state);
  }

  return { promise, state };
}

function settleNativeThrownError(
  err: unknown,
  ctx: NativeContext,
  outerPath: string | undefined,
  options: NativeRouteTableOptions,
  timeoutMs: number
): Promise<Response> {
  const { promise, state } = initNativeSettleState(ctx, outerPath, options, false, timeoutMs);
  settleErrorToNativeResponse(state, err);
  return promise;
}

function settleErrorToNativeResponse(state: NativeSettleState, err: unknown): void {
  if (state.done || state.errorSettling) return;
  state.errorSettling = true;
  if (state.outerPath !== undefined) {
    (state.ctx as { path: string }).path = state.outerPath;
  }
  try {
    state.options.onError(err, state.ctx).then(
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
        state.resolve(jsonErrorResponse(500, 'Internal Server Error'));
        void handlerErr;
      }
    );
  } catch (handlerErr: unknown) {
    state.done = true;
    cancelSettleDeadline(state);
    state.resolve(jsonErrorResponse(500, 'Internal Server Error'));
    void handlerErr;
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

function hasUnsafeNativeUrl(url: string): boolean {
  return (
    url.includes('%') ||
    url.includes('..') ||
    url.includes('/./') ||
    url.includes('\\') ||
    url.includes('\0') ||
    url.endsWith('/.') ||
    url.includes('/.?') ||
    url.includes('#')
  );
}

function hasUnsafeNativeParams(
  rawParams: RouteParams,
  paramNames: readonly string[]
): boolean {
  for (const name of paramNames) {
    const v = rawParams[name];
    if (typeof v !== 'string') continue;
    const hashIdx = v.indexOf('#');
    const seg = hashIdx === -1 ? v : v.slice(0, hashIdx);
    if (seg === '.' || seg === '..' || seg.includes('\\') || seg.includes('\0')) {
      return true;
    }
  }
  return false;
}

function stripMountPrefix(ctx: Context, prefix: string): string | undefined {
  const path = ctx.path;
  const foldedPrefix = prefix.toLowerCase();
  if (
    path.length < foldedPrefix.length ||
    path.slice(0, foldedPrefix.length).toLowerCase() !== foldedPrefix ||
    (path.length > foldedPrefix.length && path.charCodeAt(foldedPrefix.length) !== 0x2f)
  ) {
    return undefined;
  }
  if (ctx.originalPath === path) {
    (ctx as { originalPath: string }).originalPath = path;
  }
  (ctx as { path: string }).path = path.slice(foldedPrefix.length) || '/';
  return path;
}

function finalizeNativeResponse(ctx: NativeContext): Response {
  if (!ctx.responded && ctx.status === 404) {
    if (ctx._commitStaticNotFound !== undefined) {
      ctx._commitStaticNotFound();
    } else {
      ctx.json({ error: 'Not Found' });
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
  timeoutMs: number
): Promise<Response> {
  const { promise, state } = initNativeSettleState(
    ctx,
    outerPath,
    options,
    usesExecuteRoute,
    timeoutMs
  );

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

  return promise;
}

export function createNativeRouteHandler(
  route: CompiledRouteIR,
  options: NativeRouteTableOptions,
  compiled?: CompiledApp
): NativeRouteHandlerFn {
  const slot = compiled?.slotsById?.[route.id];
  const slotExec = slot?.directHandlerOnly === true ? undefined : slot?.exec;
  const hasParams = route.params.length > 0;
  const paramNames = hasParams ? route.params.map((p) => p.name) : undefined;
  const mountPrefix = route.mountPrefix;
  const hasMount = slotExec === undefined && mountPrefix !== undefined && mountPrefix !== '/';
  const usesExecuteRoute =
    slotExec !== undefined || (route.stages.length > 1 && compiled !== undefined);
  const fallbackFetch = options.fallbackFetch;
  const timeoutMs = options.timeout ?? DEFAULT_TIMEOUT_MS;

  return (req: Request, server?: unknown): Response | Promise<Response> => {
    const rawParams = hasParams ? (req as Request & { params?: RouteParams }).params : undefined;
    if (rawParams !== undefined && paramNames !== undefined && hasUnsafeNativeParams(rawParams, paramNames)) {
      return jsonErrorResponse(400, 'Bad Request');
    }

    if (hasParams && fallbackFetch !== undefined && hasUnsafeNativeUrl(req.url)) {
      return fallbackFetch(req, server);
    }

    const ctx = options.makeContext(req, server) as NativeContext;
    if (rawParams !== undefined) {
      const safeParams = Object.create(null) as Record<string, string>;
      for (const key of Object.keys(rawParams)) {
        safeParams[key] = rawParams[key]!;
      }
      ctx.params = safeParams;
    }

    let outerPath: string | undefined;
    if (hasMount) {
      outerPath = stripMountPrefix(ctx, mountPrefix);
      if (outerPath !== undefined) {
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
            : (route.handler(ctx, NOOP_NEXT_PROMISE) as unknown);

      if (res === undefined || res === RESOLVED_PROMISE) {
        if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
        return finalizeNativeResponse(ctx);
      }

      if (
        typeof res === 'object' &&
        res !== null &&
        typeof (res as PromiseLike<unknown>).then === 'function'
      ) {
        return settleNativeAsync(res, ctx, outerPath, options, usesExecuteRoute, timeoutMs);
      }

      if (!usesExecuteRoute && !ctx.responded) {
        const settled = settleHandlerReturn(ctx, res);
        if (settled !== undefined) {
          return settleNativeAsync(settled, ctx, outerPath, options, true, timeoutMs);
        }
      }

      if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
      return finalizeNativeResponse(ctx);
    } catch (err) {
      if (timeoutMs > 0) {
        return settleNativeThrownError(err, ctx, outerPath, options, timeoutMs);
      }
      if (outerPath !== undefined) (ctx as { path: string }).path = outerPath;
      return options.onError(err, ctx);
    }
  };
}

export function buildNativeRouteTable(
  compiled: CompiledApp,
  options: NativeRouteTableOptions
): Record<string, Record<string, NativeRouteHandlerFn>> | undefined {
  const explicitHeadPatterns = new Set<string>();
  for (const route of compiled.ir.routes) {
    if (route.method === 'HEAD' && !route.autoHead) explicitHeadPatterns.add(route.pattern);
  }
  const routesTable = Object.create(null) as Record<string, Record<string, NativeRouteHandlerFn>>;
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
  let loweredCount = 0;
  for (const route of compiled.ir.routes) {
    if (!isNativeRouteEligible(route)) continue;
    if ((familySizes.get(`${route.method} ${shapeOf(route.pattern)}`) ?? 0) > 1) continue;
    if (route.params.length > 0 && options.fallbackFetch === undefined) continue;
    if (route.method === 'GET' && explicitHeadPatterns.has(route.pattern)) continue;
    (routesTable[route.pattern] ??= Object.create(null) as Record<string, NativeRouteHandlerFn>)[
      route.method
    ] = createNativeRouteHandler(route, options, compiled);
    loweredCount++;
  }
  return loweredCount > 0 ? routesTable : undefined;
}
