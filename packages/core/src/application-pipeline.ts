import { type Context, type Logger, type TelemetryObserver } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/shared/settle';
import type { ApplicationOptions, ErrorHandler } from './application-types';
import { toError, writeDefaultErrorResponse, type DefaultErrorOptions } from './error-handler';

export interface ApplicationPipelineState {
  readonly logger: Logger;
  readonly options: ApplicationOptions;
  readonly isProduction: boolean;
  readonly _errorHandler: ErrorHandler | null;
  readonly _telemetryObserver?: TelemetryObserver;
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

