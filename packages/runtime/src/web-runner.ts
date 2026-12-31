import { HttpError, toError, toErrorEnvelope } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { monotonicNowMs } from '@nextrush/http-codec/time';
import { DISPATCH_SETTLED_SYNC, INGRESS_TIME_KEY } from '@nextrush/stage-meta';
import type { DispatchMarkerCarrier, FetchContext, Logger } from '@nextrush/types';
import { createBootGate, type BootableApp } from './boot-gate';
import { DEADLINE_CAPACITY_EXCEEDED_MESSAGE, DeadlineScheduler } from './deadline-scheduler';
import {
  settleDispatch,
  SETTLE_TURNS,
  settleTurnsFor,
  type DispatchSink,
} from './settle-dispatch';
import { createWebServiceUnavailableResponse, jsonErrorResponse } from './web-response';

export { SETTLE_TURNS, settleTurnsFor };

export interface WebRunnerContext extends FetchContext {
  triggerTimeout(reason?: unknown): void;
  readonly bodyLength?: number;
}

export interface WebRunnerApp<THandler> extends BootableApp<THandler> {
  readonly logger: Logger;
  readonly telemetryObserver?: unknown;
  formatDispatchError?: (error: unknown, ctx: FetchContext) => void | Promise<void>;
}

export interface WebRunnerOptions<TCtx extends WebRunnerContext, TExtra> {
  label: string;
  timeout: number;
  markRunning?: boolean;
  allowSyncBoot?: boolean;
  disposeOnClose?: boolean;
  timeoutWarningSource?: string;
  warnTimeout?: boolean;
  makeContext: (request: Request, extra: TExtra, executionCtx?: unknown) => TCtx;
  onError?: (error: Error, ctx: TCtx) => Response | Promise<Response>;
  logger?: Logger;
  scheduler?: DeadlineScheduler;
}

function finalizeWebResponse(ctx: WebRunnerContext): Response {
  if (!ctx.responded) {
    if (ctx.status === 404) {
      const commitNotFound = (ctx as { _commitStaticNotFound?: () => void })._commitStaticNotFound;
      if (commitNotFound !== undefined) commitNotFound.call(ctx);
      else ctx.json(toErrorEnvelope(new HttpError(404, 'Not Found', { expose: true })));
    } else if (ctx.status === 405) {
      ctx.json(toErrorEnvelope(new HttpError(405, 'Method Not Allowed', { expose: true })));
    }
  }
  return ctx.getResponse();
}

type WebRunnerHandler<TExtra> = (
  (request: Request, extra: TExtra, executionCtx?: unknown) => Response | Promise<Response>
) & {
  dispose(): void;
  retire(): boolean;
};

export function createWebRunner<TCtx extends WebRunnerContext, TExtra = undefined>(
  app: WebRunnerApp<(ctx: TCtx) => Promise<void>>,
  options: WebRunnerOptions<TCtx, TExtra>
): WebRunnerHandler<TExtra> {
  const boot = createBootGate(app, {
    label: options.label,
    markRunning: options.markRunning,
    runnerManagedErrors: true,
  });
  const logger = options.logger ?? app.logger;
  let handler = boot.handler;
  let syncDispatchSafe = handler !== undefined && app.compile?.().syncDispatchSafe === true;
  let hasTelemetry = app.telemetryObserver !== undefined;

  const ownsDeadlines = options.scheduler === undefined;
  const deadlines =
    options.scheduler ??
    (options.timeout > 0
      ? new DeadlineScheduler({
          onError: (err) => {
            logger.error('Deadline callback threw:', err);
          },
        })
      : undefined);

  const settleTelemetry = (ctx: TCtx, statusCode: number, error?: unknown): void => {
    try {
      app.finalizeTelemetry?.(ctx, statusCode, error);
    } catch (err: unknown) {
      logger.error('Telemetry settlement failed:', err);
    }
  };

  const settleAndReturn = (
    ctx: TCtx | undefined,
    result: Response | Promise<Response>,
    error?: unknown
  ): Response | Promise<Response> => {
    if (!hasTelemetry || ctx === undefined) return result;
    if (result instanceof Promise) {
      return result.then((value) => {
        settleTelemetry(ctx, value.status, error);
        return value;
      });
    }
    settleTelemetry(ctx, result.status, error);
    return result;
  };

  const internalError = (e: unknown): Response => {
    logger.error('Request error:', e);
    return jsonErrorResponse(500, 'Internal Server Error');
  };

  const handleError = (error: unknown, ctx: TCtx | undefined): Response | Promise<Response> => {
    const err = toError(error);
    if (options.onError !== undefined && ctx !== undefined) {
      try {
        const result = options.onError(err, ctx);
        return result instanceof Promise ||
          typeof (result as unknown as PromiseLike<Response>).then === 'function'
          ? Promise.resolve(result).catch(internalError)
          : result;
      } catch (hookErr) {
        return internalError(hookErr);
      }
    }
    return internalError(err);
  };

  const finishCtx = (ctx: TCtx): Response | Promise<Response> => {
    try {
      return finalizeWebResponse(ctx);
    } catch (error: unknown) {
      return handleError(error, ctx);
    }
  };

  const handleDispatchError = (error: unknown, ctx: TCtx): Response | Promise<Response> => {
    if (
      app.formatDispatchError === undefined ||
      (options.onError !== undefined &&
        (app as { readonly _errorHandler?: unknown })._errorHandler === null)
    ) {
      return handleError(error, ctx);
    }
    const onFmtErr = (fmtErr: unknown): Response | Promise<Response> => {
      logger.error('Error handler threw:', fmtErr);
      return handleError(error, ctx);
    };
    const done = (): Response | Promise<Response> =>
      ctx.responded ? finishCtx(ctx) : handleError(error, ctx);
    try {
      const formatted = app.formatDispatchError(error, ctx);
      return formatted !== undefined && typeof formatted.then === 'function'
        ? formatted.then(done, onFmtErr)
        : done();
    } catch (fmtErr: unknown) {
      return onFmtErr(fmtErr);
    }
  };

  const sink: DispatchSink<TCtx, Response> = {
    flush: finishCtx,
    onError: handleDispatchError,
    onTimeout: (ctx) => {
      if (ctx.responded) return ctx.getResponse();
      const tws = options.timeoutWarningSource;
      if (tws !== undefined || options.warnTimeout) {
        logger.warn(
          `[nextrush/${options.label}] Request timed out after ${String(options.timeout)}ms${tws ? ` (${tws})` : ''} — returning 504. ${ctx.method} ${ctx.path}`
        );
      }
      return jsonErrorResponse(504, 'Gateway Timeout');
    },
    onCapacityExceeded: () => {
      logger.error(DEADLINE_CAPACITY_EXCEEDED_MESSAGE);
      return createWebServiceUnavailableResponse();
    },
    onFatalError: (fatal) => {
      logger.error('Error handler threw:', fatal);
      return jsonErrorResponse(500, 'Internal Server Error');
    },
  };

  const onFinally = (ctx: TCtx, response: Response | undefined, error?: unknown): void => {
    if (hasTelemetry && response !== undefined) settleTelemetry(ctx, response.status, error);
  };

  const mkHooks = (settleTurns: number) => ({
    scheduler: deadlines,
    timeoutMs: options.timeout,
    settleTurns,
    onFinally,
  });
  const hooksNoBody = mkHooks(SETTLE_TURNS);
  const hooksWithBody = mkHooks(0);

  const answer = (ctx: TCtx, dispatch: Promise<void>): Promise<Response> => {
    const cl = (ctx as unknown as { _contentLength?: number })._contentLength ?? -2;
    const hasBody = cl >= -1 ? cl > 0 : (ctx.bodyLength ?? 0) > 0;
    return settleDispatch<TCtx, Response>(
      ctx,
      dispatch,
      sink,
      hasBody ? hooksWithBody : hooksNoBody
    ) as Promise<Response>;
  };

  const bootAndAnswer = async (ctx: TCtx): Promise<Response> => {
    try {
      handler = await boot.ensure();
      bindCloseDisposal();
      syncDispatchSafe = app.compile?.().syncDispatchSafe === true;
      hasTelemetry = app.telemetryObserver !== undefined;
      return await answer(ctx, handler(ctx));
    } catch (error) {
      return await settleAndReturn(ctx, handleError(error, ctx), error);
    }
  };

  const run = (request: Request, extra: TExtra, executionCtx?: unknown): Response | Promise<Response> => {
    let ctx: TCtx;
    try {
      ctx = options.makeContext(request, extra, executionCtx);
    } catch (error) {
      return handleError(error, undefined);
    }

    let ready = boot.handler;
    if (ready === undefined && options.allowSyncBoot === true) {
      ready = boot.trySync();
      if (ready !== undefined) {
        handler = ready;
        bindCloseDisposal();
        syncDispatchSafe = app.compile?.().syncDispatchSafe === true;
        hasTelemetry = app.telemetryObserver !== undefined;
      }
    }
    if (ready === undefined) return bootAndAnswer(ctx);

    if (hasTelemetry) {
      (ctx as unknown as Record<symbol, number>)[INGRESS_TIME_KEY] = monotonicNowMs();
    }

    try {
      const dispatch = ready(ctx);
      const settledSync =
        (ctx as TCtx & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] === true;
      if (dispatch === RESOLVED_PROMISE || (syncDispatchSafe && settledSync)) {
        const response = finalizeWebResponse(ctx);
        if (hasTelemetry) settleTelemetry(ctx, response.status);
        return syncDispatchSafe || ctx.responded || settledSync
          ? response
          : Promise.resolve(response);
      }
      return answer(ctx, dispatch);
    } catch (error) {
      return settleAndReturn(ctx, handleError(error, ctx), error);
    }
  };

  const runner = Object.assign(run, {
    dispose: (): void => {
      if (ownsDeadlines) deadlines?.dispose();
    },
    retire: (): boolean => (ownsDeadlines ? (deadlines?.retire() ?? true) : true),
  });

  let boundCloseEpoch: number | null | undefined = undefined;
  const bindCloseDisposal = (): void => {
    if (!ownsDeadlines || deadlines === undefined || options.disposeOnClose === false) return;
    const onClose = (app as { onClose?: (hook: () => void) => void }).onClose;
    if (typeof onClose !== 'function') return;
    const epoch = app._lifecycleEpoch ?? null;
    if (boundCloseEpoch === epoch) return;
    boundCloseEpoch = epoch;
    onClose.call(app, () => {
      runner.dispose();
    });
  };
  if (app.isReady) {
    bindCloseDisposal();
  }

  return runner;
}
