import {
  MIDDLEWARE_NAME_KEY,
  RESOLVED_PROMISE,
  STREAM_OBSERVER_KEY,
  TELEMETRY_CONTEXT_KEY,
  type Context,
  type Middleware,
  type TelemetryObserver,
} from '@nextrush/types';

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
const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');
const TELEMETRY_RUN_IN_CONTEXT_KEY = Symbol.for('nr.telemetryRunInContext');

class StreamBridgeImpl implements StreamTelemetryBridge {
  readonly observer: TelemetryObserver;
  readonly token: unknown;
  readonly startMs: number;
  owned = false;

  constructor(observer: TelemetryObserver, token: unknown, startMs: number) {
    this.observer = observer;
    this.token = token;
    this.startMs = startMs;
  }

  claimOwnership(): void {
    this.owned = true;
  }
}

function nowMs(): number {
  if (typeof globalThis.performance !== 'undefined' && typeof globalThis.performance.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

function readNumericHeader(ctx: Context, name: string): number {
  const raw = ctx.get(name);
  if (raw === undefined || raw.length === 0) return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function attachTelemetryCarrier(ctx: Context, bridge: StreamTelemetryBridge): void {
  const rec = ctx as unknown as Record<symbol, unknown>;
  rec[TELEMETRY_CARRIER_KEY] = bridge;
  rec[STREAM_OBSERVER_KEY] = bridge;
}

function resolveMiddlewareName(mw: Middleware, index: number): string {
  const customName = (mw as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY];
  if (typeof customName === 'string' && customName.length > 0) {
    return customName;
  }
  if (typeof mw.name === 'string' && mw.name.length > 0) {
    return mw.name;
  }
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
    const reqToken = carrier?.token ?? carrier;
    const stageToken = observer.onStageStart?.(reqToken, 'middleware', name);
    let settled = false;
    const endStage = (err?: unknown): void => {
      if (settled) return;
      settled = true;
      observer.onStageEnd?.(reqToken, stageToken, err);
    };

    try {
      const res = mw(ctx, next) as unknown;
      if (res === RESOLVED_PROMISE || res === undefined || typeof (res as PromiseLike<void>).then !== 'function') {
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
    if (mw === undefined) {
      continue;
    }
    if (mw === root) {
      out[i] = mw;
    } else {
      out[i] = wrapMiddlewareForTelemetry(mw, resolveMiddlewareName(mw, i), observer, rejectSyncError);
    }
  }
  return out;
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

  const fn = helpers.composePipeline(wrappedStack, warnDoubleResponse, terminalLast);

  return (ctx: Context): Promise<void> => {
    const ingressMs = (ctx as unknown as Partial<Record<symbol, number>>)[INGRESS_TIME_KEY];
    const startMs = typeof ingressMs === 'number' ? ingressMs : nowMs();
    const token = observer.onRequestStart(ctx, startMs * 1_000_000);
    const bridge = new StreamBridgeImpl(observer, token, startMs);
    attachTelemetryCarrier(ctx, bridge);

    try {
      const runInCtx = (observer as unknown as Partial<Record<symbol, (token: unknown, run: () => unknown) => unknown>>)[
        TELEMETRY_RUN_IN_CONTEXT_KEY
      ];
      const sampled = (token as { readonly traceCtx?: { readonly sampled?: boolean } } | undefined)?.traceCtx?.sampled === true;
      const res =
        sampled && typeof runInCtx === 'function' ? runInCtx(token, () => fn(ctx)) : (fn(ctx) as unknown);
      if (
        res === RESOLVED_PROMISE ||
        res === undefined ||
        typeof (res as PromiseLike<void>).then !== 'function'
      ) {
        // capability-exempt: NodeContext lazily allocates AbortController and socket listeners inside ctx.signal
        const syncAborted = (ctx as { readonly runtime?: string }).runtime === 'node' ? false : ctx.signal.aborted;
        if (!bridge.owned || syncAborted) {
          observer.onRequestEnd(
            token,
            ctx.status || 200,
            readNumericHeader(ctx, 'content-length'),
            0,
            syncAborted,
            undefined
          );
        }
        return RESOLVED_PROMISE;
      }

      let finalized = false;
      const signal = ctx.signal;
      let abortAttached = false;

      const finalizeOnce = (aborted: boolean, error?: unknown): void => {
        if (finalized) return;
        finalized = true;
        if (abortAttached) {
          signal.removeEventListener('abort', onAbort);
        }
        if (bridge.owned && !aborted && error === undefined) {
          return;
        }
        const status = ctx.status || (error !== undefined ? 500 : 200);
        observer.onRequestEnd(
          token,
          status,
          readNumericHeader(ctx, 'content-length'),
          0,
          aborted,
          error
        );
      };

      const onAbort = (): void => {
        if (!bridge.owned) {
          finalizeOnce(true);
        }
      };

      if (signal.aborted) {
        onAbort();
      } else {
        abortAttached = true;
        signal.addEventListener('abort', onAbort, { once: true });
      }

      return (res as Promise<void>).then(
        () => {
          finalizeOnce(false);
        },
        (err: unknown) => {
          return helpers.handleError(state, err, ctx).then(
            () => {
              finalizeOnce(false, err);
            },
            (rethrowErr: unknown) => {
              finalizeOnce(false, rethrowErr);
              return helpers.rejectSyncError(rethrowErr);
            }
          );
        }
      );
    } catch (err: unknown) {
      return helpers.handleError(state, err, ctx).then(
        () => {
          observer.onRequestEnd(token, ctx.status || 500, readNumericHeader(ctx, 'content-length'), 0, false, err);
        },
        (rethrowErr: unknown) => {
          observer.onRequestEnd(token, ctx.status || 500, readNumericHeader(ctx, 'content-length'), 0, false, rethrowErr);
          return helpers.rejectSyncError(rethrowErr);
        }
      );
    }
  };
}

export function compileInstrumentedApplicationCallback<TState extends { readonly isProduction: boolean }>(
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
