import {
  MIDDLEWARE_NAME_KEY,
  RESOLVED_PROMISE,
  STREAM_OBSERVER_KEY,
  TELEMETRY_CONTEXT_KEY,
  type Context,
  type Middleware,
  type TelemetryObserver,
} from '@nextrush/types';
import type { ApplicationPipelineState } from './application-pipeline';
import { composePipeline } from './middleware';
import { rejectSyncError } from './middleware-fastpaths';

export interface StreamTelemetryBridge {
  readonly observer: TelemetryObserver;
  readonly token: unknown;
  readonly startMs: number;
  owned: boolean;
  claimOwnership(): void;
}

const INGRESS_TIME_KEY = Symbol.for('nr.ingressMs');

function nowMs(): number {
  if (typeof globalThis.performance !== 'undefined' && typeof globalThis.performance.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

function attachTelemetryCarrier(
  ctx: Context,
  observer: TelemetryObserver,
  token: unknown,
  bridge: StreamTelemetryBridge
): void {
  const rec = ctx as unknown as Record<symbol, unknown>;
  const existing = rec[TELEMETRY_CONTEXT_KEY];
  if (existing !== null && typeof existing === 'object') {
    Object.defineProperties(existing, {
      observer: { value: observer, writable: true, configurable: true, enumerable: false },
      token: { value: token, writable: true, configurable: true, enumerable: false },
    });
  } else {
    rec[TELEMETRY_CONTEXT_KEY] = { observer, token };
  }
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
  observer: TelemetryObserver
): Middleware {
  if (observer.onStageStart === undefined && observer.onStageEnd === undefined) {
    return mw;
  }
  return (ctx: Context, next: () => Promise<void>): Promise<void> => {
    const carrier = (ctx as unknown as Record<symbol, unknown>)[TELEMETRY_CONTEXT_KEY] as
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
  observer: TelemetryObserver
): Middleware[] {
  if (observer.onStageStart === undefined && observer.onStageEnd === undefined) {
    return stack;
  }
  const out: Middleware[] = new Array<Middleware>(stack.length);
  for (let i = 0; i < stack.length; i++) {
    const mw = stack[i];
    if (mw === undefined || mw === root) {
      out[i] = mw!;
    } else {
      out[i] = wrapMiddlewareForTelemetry(mw, resolveMiddlewareName(mw, i), observer);
    }
  }
  return out;
}

function compileInstrumentedStack(
  stack: Middleware[],
  root: Middleware | undefined,
  warnDoubleResponse: boolean,
  state: ApplicationPipelineState,
  observer: TelemetryObserver,
  handleError: (state: ApplicationPipelineState, error: unknown, ctx: Context) => Promise<void>,
  isDirectRouter: (mw: Middleware | undefined) => boolean
): (ctx: Context) => Promise<void> {
  const wrappedStack = instrumentStack(stack, root, observer);
  const terminalLast =
    root !== undefined &&
    wrappedStack.length > 0 &&
    wrappedStack[wrappedStack.length - 1] === root &&
    isDirectRouter(root);

  const fn = composePipeline(wrappedStack, warnDoubleResponse, terminalLast);

  return (ctx: Context): Promise<void> => {
    const ingressMs = (ctx as unknown as Partial<Record<symbol, number>>)[INGRESS_TIME_KEY];
    const startMs = typeof ingressMs === 'number' ? ingressMs : nowMs();
    const token = observer.onRequestStart(ctx, startMs * 1_000_000);
    const bridge: StreamTelemetryBridge = {
      observer,
      token,
      startMs,
      owned: false,
      claimOwnership() {
        this.owned = true;
      },
    };
    attachTelemetryCarrier(ctx, observer, token, bridge);

    let finalized = false;
    const signal = ctx.signal;

    const cleanupSignal = (): void => {
      signal.removeEventListener('abort', onAbort);
    };

    const finalizeOnce = (aborted: boolean, error?: unknown): void => {
      if (finalized) return;
      finalized = true;
      cleanupSignal();
      if (bridge.owned && !aborted && error === undefined) {
        return;
      }
      const status = ctx.status || (error !== undefined ? 500 : 200);
      observer.onRequestEnd(token, status, 0, 0, aborted, error);
    };

    const onAbort = (): void => {
      if (!bridge.owned) {
        finalizeOnce(true);
      }
    };

    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const res = fn(ctx) as unknown;
      if (
        res === RESOLVED_PROMISE ||
        res === undefined ||
        typeof (res as PromiseLike<void>).then !== 'function'
      ) {
        finalizeOnce(false);
        return RESOLVED_PROMISE;
      }

      return (res as Promise<void>).then(
        () => {
          finalizeOnce(false);
        },
        (err: unknown) => {
          return handleError(state, err, ctx).then(
            () => {
              finalizeOnce(false, err);
            },
            (rethrowErr: unknown) => {
              finalizeOnce(false, rethrowErr);
              return rejectSyncError(rethrowErr);
            }
          );
        }
      );
    } catch (err: unknown) {
      return handleError(state, err, ctx).then(
        () => {
          finalizeOnce(false, err);
        },
        (rethrowErr: unknown) => {
          finalizeOnce(false, rethrowErr);
          return rejectSyncError(rethrowErr);
        }
      );
    }
  };
}

export function compileInstrumentedApplicationCallback(
  middlewareStack: Middleware[],
  rootRoutesMiddleware: Middleware | undefined,
  state: ApplicationPipelineState,
  observer: TelemetryObserver,
  skipOnBodylessSymbol: symbol,
  handleError: (state: ApplicationPipelineState, error: unknown, ctx: Context) => Promise<void>,
  isDirectRouter: (mw: Middleware | undefined) => boolean
): (ctx: Context) => Promise<void> {
  const warnDoubleResponse = !state.isProduction;
  const bodylessStack = middlewareStack.filter(
    (mw) => (mw as unknown as Record<symbol, boolean | undefined>)[skipOnBodylessSymbol] !== true
  );

  const fullRunner = compileInstrumentedStack(
    middlewareStack,
    rootRoutesMiddleware,
    warnDoubleResponse,
    state,
    observer,
    handleError,
    isDirectRouter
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
    handleError,
    isDirectRouter
  );
  return (ctx: Context): Promise<void> => {
    const m = ctx.method;
    return m === 'GET' || m === 'HEAD' || m === 'OPTIONS' || m === 'TRACE'
      ? bodylessRunner(ctx)
      : fullRunner(ctx);
  };
}
