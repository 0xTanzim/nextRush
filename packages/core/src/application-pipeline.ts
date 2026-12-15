import {
  RESOLVED_PROMISE,
  type Context,
  type Logger,
  type Middleware,
  type TelemetryObserver,
} from '@nextrush/types';
import type { ApplicationOptions, ErrorHandler } from './application-types';
import { toError, writeDefaultErrorResponse, type DefaultErrorOptions } from './error-handler';
import { composePipeline } from './middleware';
import { rejectSyncError } from './middleware-fastpaths';

export type TelemetryCompilerFn = (
  middlewareStack: Middleware[],
  rootRoutesMiddleware: Middleware | undefined,
  state: ApplicationPipelineState,
  observer: TelemetryObserver,
  helpers: {
    readonly skipOnBodylessSymbol: symbol;
    readonly handleError: (state: ApplicationPipelineState, error: unknown, ctx: Context) => Promise<void>;
    readonly isDirectRouter: (mw: Middleware | undefined) => boolean;
    readonly composePipeline: typeof composePipeline;
    readonly rejectSyncError: typeof rejectSyncError;
  }
) => (ctx: Context) => Promise<void>;

export const ROUTER_DIRECT_DISPATCH = Symbol.for('nextrush.directRouterDispatch');
export const SKIP_ON_BODYLESS = Symbol.for('nextrush.skipOnBodyless');

export interface ApplicationPipelineState {
  readonly logger: Logger;
  readonly options: ApplicationOptions;
  readonly isProduction: boolean;
  readonly _errorHandler: ErrorHandler | null;
  readonly _telemetryObserver?: TelemetryObserver;
  readonly _telemetryCompiler?: TelemetryCompilerFn;
  _runnerManagedErrors?: boolean;
  _defaultErrorOpts?: DefaultErrorOptions;
}

function finishErrorResponse(
  state: ApplicationPipelineState,
  err: Error,
  ctx: Context
): Promise<void> {
  if (ctx.responded) {
    state.logger.warn('Error thrown after the response was committed:', err);
    return RESOLVED_PROMISE;
  }
  try {
    const opts = (state._defaultErrorOpts ??= Object.freeze({
      logger: state.logger,
      isProduction: state.isProduction,
    }));
    writeDefaultErrorResponse(err, ctx, opts);
  } catch (fatal) {
    state.logger.error('Default error handler threw:', fatal);
  }
  return RESOLVED_PROMISE;
}

export function handleApplicationError(
  state: ApplicationPipelineState,
  error: unknown,
  ctx: Context
): Promise<void> {
  const err = toError(error);

  if (state._errorHandler) {
    try {
      const pending = state._errorHandler(err, ctx) as unknown;
      if (
        typeof pending === 'object' &&
        pending !== null &&
        typeof (pending as { then?: unknown }).then === 'function'
      ) {
        return Promise.resolve(pending as PromiseLike<void>).then(
          () => finishErrorResponse(state, err, ctx),
          (handlerError: unknown) => {
            state.logger.error('Error handler threw:', handlerError);
            return finishErrorResponse(state, err, ctx);
          }
        );
      }
    } catch (handlerError) {
      state.logger.error('Error handler threw:', handlerError);
    }
    return finishErrorResponse(state, err, ctx);
  }

  if (state.options.fetch?.onError) {
    // Propagate so universal fetch runner's custom onError barrier intercepts it.
    return Promise.reject(err);
  }

  return finishErrorResponse(state, err, ctx);
}

function attachErrorHandler(
  pending: Promise<void>,
  ctx: Context,
  state: ApplicationPipelineState
): Promise<void> {
  if (state.options.fetch?.onError && state._errorHandler === null) return pending;
  return pending.then(undefined, (error: unknown) => handleApplicationError(state, error, ctx));
}

function isDirectRouterMiddleware(mw: Middleware | undefined): mw is (ctx: Context) => Promise<void> {
  return (
    mw !== undefined &&
    (mw as unknown as Record<symbol, boolean | undefined>)[ROUTER_DIRECT_DISPATCH] === true
  );
}

function compileSingleStack(
  stack: Middleware[],
  root: Middleware | undefined,
  warnDoubleResponse: boolean,
  state: ApplicationPipelineState,
  runnerManagedOverride?: boolean
): (ctx: Context) => Promise<void> {
  const runnerManaged = runnerManagedOverride ?? state._runnerManagedErrors === true;
  if (root !== undefined && stack.length === 1 && stack[0] === root && isDirectRouterMiddleware(root)) {
    return (ctx: Context): Promise<void> => {
      try {
        const res = root(ctx) as Promise<void> | undefined;
        if (res === undefined || res === RESOLVED_PROMISE) return RESOLVED_PROMISE;
        return runnerManaged ? res : attachErrorHandler(res, ctx, state);
      } catch (err: unknown) {
        return runnerManaged ? rejectSyncError(err) : handleApplicationError(state, err, ctx);
      }
    };
  }

  const terminalLast =
    root !== undefined &&
    stack.length > 0 &&
    stack[stack.length - 1] === root &&
    isDirectRouterMiddleware(root);

  const fn = composePipeline(stack, warnDoubleResponse, terminalLast);
  return (ctx: Context): Promise<void> => {
    try {
      const res = fn(ctx);
      return res === RESOLVED_PROMISE || runnerManaged ? res : attachErrorHandler(res, ctx, state);
    } catch (err: unknown) {
      return runnerManaged ? rejectSyncError(err) : handleApplicationError(state, err, ctx);
    }
  };
}

export function compileApplicationCallback(
  middlewareStack: Middleware[],
  rootRoutesMiddleware: Middleware | undefined,
  state: ApplicationPipelineState,
  runnerManagedOverride?: boolean
): (ctx: Context) => Promise<void> {
  if (state._telemetryObserver !== undefined && state._telemetryCompiler !== undefined) {
    return state._telemetryCompiler(
      middlewareStack,
      rootRoutesMiddleware,
      state,
      state._telemetryObserver,
      {
        skipOnBodylessSymbol: SKIP_ON_BODYLESS,
        handleError: handleApplicationError,
        isDirectRouter: isDirectRouterMiddleware,
        composePipeline,
        rejectSyncError,
      }
    );
  }

  const warnDoubleResponse = !state.isProduction;
  const bodylessStack = middlewareStack.filter(
    (mw) => (mw as unknown as Record<symbol, boolean | undefined>)[SKIP_ON_BODYLESS] !== true
  );

  const fullRunner = compileSingleStack(
    middlewareStack,
    rootRoutesMiddleware,
    warnDoubleResponse,
    state,
    runnerManagedOverride
  );
  if (bodylessStack.length === middlewareStack.length) {
    return fullRunner;
  }

  const bodylessRunner = compileSingleStack(
    bodylessStack,
    rootRoutesMiddleware,
    warnDoubleResponse,
    state,
    runnerManagedOverride
  );
  return (ctx: Context): Promise<void> => {
    const m = ctx.method;
    return m === 'GET' || m === 'HEAD' || m === 'OPTIONS' || m === 'TRACE'
      ? bodylessRunner(ctx)
      : fullRunner(ctx);
  };
}
