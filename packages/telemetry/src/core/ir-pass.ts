import { describeThrown } from './span-record';
import {
  MIDDLEWARE_NAME_KEY,
  RESOLVED_PROMISE,
  RouteCaps,
  STREAM_OBSERVER_KEY,
  TELEMETRY_CONTEXT_KEY,
  type CompiledAppIR,
  type CompiledRouteIR,
  type Context,
  type Middleware,
  type RouteHandler,
  type TelemetryObserver,
} from '@nextrush/types';

export interface TelemetryIRPassResult {
  readonly ir: CompiledAppIR;
  readonly routeCount: number;
  readonly tracedRouteCount: number;
}

export interface CoreCompilerHelpers<TState extends { readonly isProduction: boolean }> {
  readonly skipOnBodylessSymbol: symbol;
  readonly handleError: (state: TState, error: unknown, ctx: Context) => Promise<void>;
  readonly isDirectRouter: (mw: Middleware | undefined) => boolean;
  readonly composePipeline: (
    middleware: Middleware[],
    warnDoubleResponse: boolean,
    terminalLast: boolean
  ) => (ctx: Context) => Promise<void>;
  readonly rejectSyncError: (error: unknown) => Promise<never>;
}

export interface StreamTelemetryBridge {
  readonly observer: TelemetryObserver;
  readonly token: unknown;
  readonly startMs: number;
  owned: boolean;
  claimOwnership(): void;
}

const INGRESS_TIME_KEY = Symbol.for('nr.ingressMs');
const CAUGHT_ERROR_KEY = Symbol.for('nr.caughtError');
const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');
const TELEMETRY_UNSAMPLE_MAP_KEY = Symbol.for('nr.telemetryUnsampledCarrierMap');
const UNSAMPLE_CARRIER_MAP: WeakMap<
  object,
  { readonly observer: TelemetryObserver; readonly token: unknown }
> =
  ((globalThis as Record<symbol, unknown>)[TELEMETRY_UNSAMPLE_MAP_KEY] as
    | WeakMap<object, { readonly observer: TelemetryObserver; readonly token: unknown }>
    | undefined) ??
  (((globalThis as Record<symbol, unknown>)[TELEMETRY_UNSAMPLE_MAP_KEY] = new WeakMap()) as WeakMap<
    object,
    { readonly observer: TelemetryObserver; readonly token: unknown }
  >);
const TELEMETRY_RUN_IN_CONTEXT_KEY = Symbol.for('nr.telemetryRunInContext');
const CLASS_OBSERVED_KEY = Symbol.for('nr.classObserved');
const RAW_ABORTED_KEY = Symbol.for('nr.rawAborted');
const RAW_SIGNAL_KEY = Symbol.for('nr.rawSignal');
const RAW_CLOSE_TARGET_KEY = Symbol.for('nr.rawCloseTarget');

interface CloseTarget {
  once(event: 'close', fn: () => void): void;
  off?(event: 'close', fn: () => void): void;
  removeListener?(event: 'close', fn: () => void): void;
}

interface ObservedEntryLike {
  readonly handler: RouteHandler;
  readonly middleware: Middleware[];
  readonly metadata?: { readonly trace?: false | string };
  readonly routePattern: string;
}

type FunctionalRouteDispatcher = (
  ctx: Context,
  entry: ObservedEntryLike,
  invokeEntry: (ctx: Context, entry: ObservedEntryLike, hasOuterNext: boolean) => Promise<void>,
  invokeHandler: (ctx: Context, handler: RouteHandler, markSync: boolean) => Promise<void>,
  hasOuterNext: boolean
) => Promise<void>;

export function applyTelemetryIRPass(
  ir: CompiledAppIR,
  _observer: TelemetryObserver | undefined
): TelemetryIRPassResult {
  if (_observer === undefined) {
    return { ir, routeCount: ir.routes.length, tracedRouteCount: 0 };
  }

  let tracedRouteCount = 0;
  const routes: CompiledRouteIR[] = new Array<CompiledRouteIR>(ir.routes.length);
  for (let i = 0; i < ir.routes.length; i++) {
    const r = ir.routes[i]!;
    const traceDisabled =
      r.metadata !== undefined &&
      (r.metadata as unknown as Record<string, unknown>).trace === false;
    if (traceDisabled) {
      routes[i] = (r.caps & RouteCaps.HAS_TELEMETRY) !== 0
        ? { ...r, caps: r.caps & ~RouteCaps.HAS_TELEMETRY }
        : r;
      continue;
    }
    tracedRouteCount++;
    routes[i] = {
      ...r,
      caps: r.caps | RouteCaps.HAS_TELEMETRY,
      executionTier:
        r.executionTier === 'bun-native' || r.executionTier === 'route-first-lean'
          ? 'tier1-direct'
          : r.executionTier,
    };
  }

  return {
    ir: { ...ir, hasTelemetry: true, routes },
    routeCount: routes.length,
    tracedRouteCount,
  };
}

function readHandledServerError(ctx: Context, status: number): unknown {
  if (status < 500) return undefined;
  return (ctx as unknown as Record<symbol, unknown>)[CAUGHT_ERROR_KEY];
}

function nowMs(): number {
  if (
    typeof globalThis.performance !== 'undefined' &&
    typeof globalThis.performance.now === 'function'
  ) {
    return globalThis.performance.now();
  }
  return Date.now();
}

function readReqContentLength(ctx: Context): number {
  const fastLen = (ctx as { readonly bodyLength?: number }).bodyLength;
  if (typeof fastLen === 'number') return fastLen;
  if ('bodyLength' in ctx) return 0;
  const raw = ctx.get('content-length');
  if (raw === undefined || raw.length === 0) return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function createFunctionalRouteDispatcher(
  observer: TelemetryObserver
): FunctionalRouteDispatcher | undefined {
  if (observer.onStageStart === undefined) return undefined;
  return (ctx, entry, invokeEntry, invokeHandler, hasOuterNext): Promise<void> => {
    const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
    const carrier = (rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY]) as
      | { readonly token?: unknown }
      | undefined;
    const token = carrier?.token;
    if (
      (token as { readonly traceCtx?: { readonly sampled?: boolean } } | undefined)?.traceCtx
        ?.sampled !== true ||
      (entry.handler as unknown as Partial<Record<symbol, boolean>>)[CLASS_OBSERVED_KEY] === true ||
      entry.metadata?.trace === false
    ) {
      return invokeEntry(ctx, entry, hasOuterNext);
    }

    const mws = entry.middleware;
    const traceMeta = entry.metadata?.trace;
    const handlerLabel =
      typeof traceMeta === 'string' && traceMeta.length > 0
        ? traceMeta
        : entry.handler.name || entry.routePattern;

    const runStage = (stage: 'middleware' | 'handler', name: string, fn: () => unknown): Promise<void> => {
      const st = observer.onStageStart?.(token, stage, name);
      try {
        const out = fn();
        if (
          out !== RESOLVED_PROMISE &&
          out !== null &&
          typeof out === 'object' &&
          typeof (out as PromiseLike<void>).then === 'function'
        ) {
          return Promise.resolve(out as PromiseLike<void>).then(
            () => {
              observer.onStageEnd?.(token, st);
            },
            (err: unknown) => {
              observer.onStageEnd?.(token, st, err);
              throw err;
            }
          );
        }
        observer.onStageEnd?.(token, st);
        return RESOLVED_PROMISE;
      } catch (err: unknown) {
        observer.onStageEnd?.(token, st, err);
        return Promise.reject(err instanceof Error ? err : new Error(describeThrown(err).message));
      }
    };

    if (mws.length === 0) {
      return runStage('handler', handlerLabel, () => invokeEntry(ctx, entry, hasOuterNext));
    }

    let idx = 0;
    const dispatchAt = (): Promise<void> => {
      if (idx >= mws.length) {
        return runStage('handler', handlerLabel, () => invokeHandler(ctx, entry.handler, false));
      }
      const mw = mws[idx++];
      if (mw === undefined) return dispatchAt();
      const customName = (mw as unknown as Partial<Record<symbol, string>>)[MIDDLEWARE_NAME_KEY];
      const mwName = customName ?? (mw.name || `middleware#${String(idx - 1)}`);
      return runStage('middleware', mwName, () => mw(ctx, dispatchAt));
    };
    return dispatchAt();
  };
}

class StreamBridgeImpl implements StreamTelemetryBridge {
  observer: TelemetryObserver;
  token: unknown;
  startMs: number;
  dispatchRoute: FunctionalRouteDispatcher | undefined;
  owned = false;

  constructor(
    observer: TelemetryObserver,
    token: unknown,
    startMs: number,
    dispatchRoute: FunctionalRouteDispatcher | undefined
  ) {
    this.observer = observer;
    this.token = token;
    this.startMs = startMs;
    this.dispatchRoute = dispatchRoute;
  }

  claimOwnership(): void {
    this.owned = true;
  }
}

const MAX_BRIDGE_POOL = 64;
const BRIDGE_POOL: StreamBridgeImpl[] = [];

function acquireBridge(
  observer: TelemetryObserver,
  token: unknown,
  startMs: number,
  dispatchRoute: FunctionalRouteDispatcher | undefined
): StreamBridgeImpl {
  const b = BRIDGE_POOL.pop();
  if (b !== undefined) {
    b.observer = observer;
    b.token = token;
    b.startMs = startMs;
    b.dispatchRoute = dispatchRoute;
    b.owned = false;
    return b;
  }
  return new StreamBridgeImpl(observer, token, startMs, dispatchRoute);
}

function releaseBridge(ctx: Context, bridge: StreamBridgeImpl): void {
  if (bridge.owned) return;
  const rec = ctx as unknown as Record<symbol, unknown>;
  rec[TELEMETRY_CARRIER_KEY] = undefined;
  rec[STREAM_OBSERVER_KEY] = undefined;
  bridge.token = undefined;
  bridge.dispatchRoute = undefined;
  if (BRIDGE_POOL.length < MAX_BRIDGE_POOL) {
    BRIDGE_POOL.push(bridge);
  }
}

function resolveMiddlewareName(mw: Middleware, index: number): string {
  const customName = (mw as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY];
  if (typeof customName === 'string' && customName.length > 0) return customName;
  if (typeof mw.name === 'string' && mw.name.length > 0) return mw.name;
  return `middleware#${String(index)}`;
}

function wrapMiddlewareForTelemetry(
  mw: Middleware,
  name: string,
  observer: TelemetryObserver,
  rejectSyncError: (error: unknown) => Promise<never>
): Middleware {
  if (observer.onStageStart === undefined && observer.onStageEnd === undefined) {
    return mw;
  }
  return (ctx: Context, next: () => Promise<void>): Promise<void> => {
    const rec = ctx as unknown as Record<symbol, unknown>;
    const carrier = (rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY]) as
      | { readonly token?: unknown }
      | undefined;
    const reqToken = carrier?.token;
    if (
      reqToken === undefined ||
      (reqToken as { readonly traceCtx?: { readonly sampled?: boolean } }).traceCtx?.sampled === false
    ) {
      return mw(ctx, next) as Promise<void>;
    }
    const stageToken = observer.onStageStart?.(reqToken, 'middleware', name);
    let settled = false;
    const endStage = (err?: unknown): void => {
      if (settled) return;
      settled = true;
      observer.onStageEnd?.(reqToken, stageToken, err);
    };

    try {
      const res = mw(ctx, next) as unknown;
      if (
        res === RESOLVED_PROMISE ||
        res === undefined ||
        typeof (res as PromiseLike<void>).then !== 'function'
      ) {
        endStage();
        return RESOLVED_PROMISE;
      }
      return (res as Promise<void>).then(
        () => {
          endStage();
        },
        (err: unknown) => {
          endStage(err);
          throw err;
        }
      );
    } catch (err: unknown) {
      endStage(err);
      return rejectSyncError(err);
    }
  };
}

function instrumentStack(
  stack: Middleware[],
  root: Middleware | undefined,
  observer: TelemetryObserver,
  rejectSyncError: (error: unknown) => Promise<never>
): Middleware[] {
  if (observer.onStageStart === undefined && observer.onStageEnd === undefined) {
    return stack;
  }
  const out: Middleware[] = new Array<Middleware>(stack.length);
  for (let i = 0; i < stack.length; i++) {
    const mw = stack[i];
    if (mw === undefined) continue;
    out[i] =
      mw === root
        ? mw
        : wrapMiddlewareForTelemetry(mw, resolveMiddlewareName(mw, i), observer, rejectSyncError);
  }
  return out;
}

function settleTelemetryError<TState extends { readonly isProduction: boolean }>(
  err: unknown,
  ctx: Context,
  state: TState,
  helpers: CoreCompilerHelpers<TState>,
  onDone: (finalErr: unknown) => void
): Promise<void> {
  return helpers.handleError(state, err, ctx).then(
    () => {
      onDone(err);
    },
    (rethrowErr: unknown) => {
      onDone(rethrowErr);
      return helpers.rejectSyncError(rethrowErr);
    }
  );
}

function compileInstrumentedStack<TState extends { readonly isProduction: boolean }>(
  stack: Middleware[],
  root: Middleware | undefined,
  warnDoubleResponse: boolean,
  state: TState,
  observer: TelemetryObserver,
  helpers: CoreCompilerHelpers<TState>
): (ctx: Context) => Promise<void> {
  const wrappedStack = instrumentStack(stack, root, observer, helpers.rejectSyncError);
  const terminalLast =
    root !== undefined &&
    wrappedStack.length > 0 &&
    wrappedStack[wrappedStack.length - 1] === root &&
    helpers.isDirectRouter(root);

  const fn =
    wrappedStack.length === 1 && terminalLast
      ? (ctx: Context): Promise<void> => root(ctx, undefined as never) as Promise<void>
      : helpers.composePipeline(wrappedStack, warnDoubleResponse, terminalLast);
  const dispatchRoute = createFunctionalRouteDispatcher(observer);

  return (ctx: Context): Promise<void> => {
    const rec = ctx as unknown as Partial<Record<symbol, unknown>>;
    const ingressMs = rec[INGRESS_TIME_KEY];
    const startMs = typeof ingressMs === 'number' && ingressMs >= 0 ? ingressMs : nowMs();
    const token = observer.onRequestStart(ctx, startMs * 1_000_000);
    const traceSampled = (token as { readonly traceCtx?: { readonly sampled?: boolean } } | undefined)
      ?.traceCtx?.sampled;
    const sampled = traceSampled === true;
    const unsampled = traceSampled === false;
    const bridge = unsampled
      ? undefined
      : acquireBridge(observer, token, startMs, sampled ? dispatchRoute : undefined);
    if (bridge !== undefined) {
      const symRec = ctx as unknown as Record<symbol, unknown>;
      symRec[TELEMETRY_CARRIER_KEY] = bridge;
      symRec[STREAM_OBSERVER_KEY] = bridge;
    } else {
      UNSAMPLE_CARRIER_MAP.set(ctx, { observer, token });
    }

    const releaseCarrier = (): void => {
      if (bridge !== undefined) releaseBridge(ctx, bridge);
      else UNSAMPLE_CARRIER_MAP.delete(ctx);
    };

    try {
      const runInCtx = (
        observer as unknown as Partial<Record<symbol, (token: unknown, run: () => unknown) => unknown>>
      )[TELEMETRY_RUN_IN_CONTEXT_KEY];
      const res =
        sampled && typeof runInCtx === 'function' ? runInCtx(token, () => fn(ctx)) : (fn(ctx) as unknown);
      if (
        res === RESOLVED_PROMISE ||
        res === undefined ||
        typeof (res as PromiseLike<void>).then !== 'function'
      ) {
        let syncAborted = false;
        // capability-exempt: NodeContext lazily allocates abort state, so raw abort signals are not read on Node.
        if (!unsampled && (ctx as { readonly runtime?: string }).runtime !== 'node') {
          const rawAborted = rec[RAW_ABORTED_KEY];
          syncAborted =
            typeof rawAborted === 'boolean'
              ? rawAborted
              : ((rec[RAW_SIGNAL_KEY] as AbortSignal | undefined)?.aborted ?? false);
        }
        if (bridge === undefined || !bridge.owned || syncAborted) {
          const syncStatus =
            syncAborted && (!ctx.status || ctx.status === 200) ? 499 : ctx.status || 200;
          observer.onRequestEnd(
            token,
            syncStatus,
            readReqContentLength(ctx),
            0,
            syncAborted,
            readHandledServerError(ctx, syncStatus)
          );
        }
        releaseCarrier();
        return RESOLVED_PROMISE;
      }

      if (unsampled) {
        return (res as Promise<void>).then(
          () => {
            const finalStatus = ctx.status || 200;
            observer.onRequestEnd(
              token,
              finalStatus,
              readReqContentLength(ctx),
              0,
              false,
              readHandledServerError(ctx, finalStatus)
            );
            UNSAMPLE_CARRIER_MAP.delete(ctx);
          },
          (err: unknown) =>
            settleTelemetryError(err, ctx, state, helpers, (finalErr) => {
              observer.onRequestEnd(
                token,
                ctx.status || 500,
                readReqContentLength(ctx),
                0,
                false,
                finalErr
              );
              UNSAMPLE_CARRIER_MAP.delete(ctx);
            })
        );
      }

      let finalized = false;
      const rawCloseTarget =
        RAW_CLOSE_TARGET_KEY in rec
          ? (rec[RAW_CLOSE_TARGET_KEY] as CloseTarget | undefined)
          : undefined;
      const rawSignal =
        rawCloseTarget === undefined
          ? RAW_SIGNAL_KEY in rec
            ? (rec[RAW_SIGNAL_KEY] as AbortSignal | undefined)
            : (ctx as { readonly signal?: AbortSignal }).signal
          : undefined;
      const initialAborted =
        typeof rec[RAW_ABORTED_KEY] === 'boolean'
          ? rec[RAW_ABORTED_KEY]
          : (rawSignal?.aborted ?? false);
      let listenerKind: 0 | 1 | 2 = 0;

      const detachDisconnect = (): void => {
        if (listenerKind === 1 && rawCloseTarget !== undefined) {
          if (typeof rawCloseTarget.off === 'function') rawCloseTarget.off('close', onAbort);
          else rawCloseTarget.removeListener?.('close', onAbort);
        } else if (listenerKind === 2 && rawSignal !== undefined) {
          rawSignal.removeEventListener('abort', onAbort);
        }
        listenerKind = 0;
      };

      const finalizeOnce = (aborted: boolean, error?: unknown): void => {
        if (finalized) {
          if (!aborted && error !== undefined) {
            observer.onRequestEnd(
              token,
              ctx.status && ctx.status !== 200 ? ctx.status : 499,
              readReqContentLength(ctx),
              0,
              true,
              error
            );
          }
          return;
        }
        finalized = true;
        detachDisconnect();
        if (bridge !== undefined && bridge.owned && !aborted && error === undefined) return;
        let status = ctx.status;
        if (aborted) {
          if (!status || status === 200) {
            status = 499;
            ctx.status = 499;
          }
        } else if (!status) {
          status = error !== undefined ? 500 : 200;
        }
        observer.onRequestEnd(
          token,
          status,
          readReqContentLength(ctx),
          0,
          aborted,
          error ?? readHandledServerError(ctx, status)
        );
        releaseCarrier();
      };

      const onAbort = (): void => {
        if (bridge === undefined || !bridge.owned) finalizeOnce(true);
      };

      if (initialAborted) {
        onAbort();
      } else if (rawCloseTarget !== undefined) {
        listenerKind = 1;
        rawCloseTarget.once('close', onAbort);
      } else if (rawSignal !== undefined) {
        listenerKind = 2;
        rawSignal.addEventListener('abort', onAbort, { once: true });
      }

      return (res as Promise<void>).then(
        () => {
          finalizeOnce(false);
        },
        (err: unknown) =>
          settleTelemetryError(err, ctx, state, helpers, (finalErr) => {
            finalizeOnce(false, finalErr);
          })
      );
    } catch (err: unknown) {
      return settleTelemetryError(err, ctx, state, helpers, (finalErr) => {
        observer.onRequestEnd(
          token,
          ctx.status || 500,
          readReqContentLength(ctx),
          0,
          false,
          finalErr
        );
        releaseCarrier();
      });
    }
  };
}

export function compileInstrumentedApplicationCallback<
  TState extends { readonly isProduction: boolean },
>(
  middlewareStack: Middleware[],
  rootRoutesMiddleware: Middleware | undefined,
  state: TState,
  observer: TelemetryObserver,
  helpers: CoreCompilerHelpers<TState>
): (ctx: Context) => Promise<void> {
  const warnDoubleResponse = !state.isProduction;
  const bodylessStack = middlewareStack.filter(
    (mw) => (mw as unknown as Record<symbol, boolean | undefined>)[helpers.skipOnBodylessSymbol] !== true
  );

  const fullRunner = compileInstrumentedStack(
    middlewareStack,
    rootRoutesMiddleware,
    warnDoubleResponse,
    state,
    observer,
    helpers
  );
  if (bodylessStack.length === middlewareStack.length) {
    return fullRunner;
  }

  const bodylessRunner = compileInstrumentedStack(
    bodylessStack,
    rootRoutesMiddleware,
    warnDoubleResponse,
    state,
    observer,
    helpers
  );
  return (ctx: Context): Promise<void> => {
    const m = ctx.method;
    return m === 'GET' || m === 'HEAD' || m === 'OPTIONS' || m === 'TRACE'
      ? bodylessRunner(ctx)
      : fullRunner(ctx);
  };
}
