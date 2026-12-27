import { HttpError, toError, toErrorEnvelope } from '@nextrush/errors';
import type { DispatchMarkerCarrier, FetchContext, Logger } from '@nextrush/types';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { monotonicNowMs } from '@nextrush/http-codec/time';
import { DISPATCH_SETTLED_SYNC, INGRESS_TIME_KEY } from '@nextrush/stage-meta';
import { createBootGate, type BootableApp } from './boot-gate';
import {
  DEADLINE_CAPACITY_EXCEEDED_MESSAGE,
  DeadlineScheduler,
  deferMicrotasks,
} from './deadline-scheduler';
import { createServiceUnavailableResponse } from './load-shedder';
import { jsonErrorResponse } from './response-builder';

function stampIngress(ctx: WebRunnerContext): void {
  (ctx as unknown as Record<symbol, number>)[INGRESS_TIME_KEY] = monotonicNowMs();
}

/**
 * A Web context the runner can drive.
 *
 * @remarks
 * {@link FetchContext} plus cooperative cancellation — the one adapter-context
 * primitive that is not part of the shared contract yet.
 */
export interface WebRunnerContext extends FetchContext {
  /** Cancel the in-flight request cooperatively (called when the race times out). */
  triggerTimeout(reason?: unknown): void;

  /**
   * The request's declared body length in bytes, when the adapter knows it.
   *
   * @remarks
   * Read from the `content-length` the body source already parsed; absent when
   * the length is unknown (a chunked body) or the adapter does not report it.
   * The runner uses it only to choose the settle window: a request with a
   * declared, non-empty body arms its deadline immediately, because the body
   * read is a macrotask and no microtask window can avoid the deadline.
   */
  readonly bodyLength?: number;
}

/**
 * The structural slice of `Application` the runner needs.
 *
 * @remarks
 * Structural, not `import type { Application }`: `@nextrush/runtime` does not
 * depend on `@nextrush/core`, and inverting that edge would create a cycle.
 */
export interface WebRunnerApp<THandler> extends BootableApp<THandler> {
  readonly logger: Logger;
  readonly telemetryObserver?: unknown;
  formatDispatchError?: (error: unknown, ctx: FetchContext) => void | Promise<void>;
}

/** What the runner needs to know about one adapter's entry point. */
export interface WebRunnerOptions<TCtx extends WebRunnerContext, TExtra> {
  /** Adapter label for log lines, e.g. `'bun'` renders as `[nextrush/bun]`. */
  label: string;

  /** Handler timeout in milliseconds. `0` disables the race entirely. */
  timeout: number;

  /**
   * Mark the application running once boot completes.
   *
   * @remarks
   * Set by runtimes with no server lifetime (Edge). Server adapters call
   * `start()` themselves in their `serve()` phase.
   */
  markRunning?: boolean;

  /**
   * Arms a warning on timeout, naming the effective timeout and its source.
   *
   * @remarks
   * Only the Edge adapter has this today. Kept as data rather than a callback so
   * the runner owns the one place a timeout is reported.
   */
  timeoutWarningSource?: string;

  /** Emit a console/logger warning when a request times out (`@internal`). */
  warnTimeout?: boolean;

  /** Build the adapter's context for one request. */
  makeContext: (request: Request, extra: TExtra, executionCtx?: unknown) => TCtx;

  /** Adapter-specific error response; the default logs and answers 500. */
  onError?: (error: Error, ctx: TCtx) => Response | Promise<Response>;

  /** Logger override; defaults to the application's logger. */
  logger?: Logger;
}

/** One request's dispatch, as the timeout race sees it. */
type Dispatch = Promise<void>;

/**
 * Microtask turns an already-resolving chain needs before it counts as unsettled.
 *
 * @remarks
 * Arming a timer is not free, and a bodyless handler can settle within a handful
 * of microtasks, so the race gives such a dispatch a bounded number of turns
 * before registering a deadline. The bound is a trade: too low and a fast
 * handler still pays for a registration, too high and a genuinely stuck handler
 * waits that many microtasks (nanoseconds) before its timeout starts counting.
 *
 * @internal Shared with the Node adapter so both timeout races use one bound.
 */
export const SETTLE_TURNS = 12;

/**
 * Microtask turns a dispatch gets before its deadline is armed.
 *
 * @remarks
 * A dispatch whose request carries a body cannot settle inside a microtask
 * window: the body read waits on I/O, which is a macrotask on every supported
 * runtime. The window only adds turns to such a request (measured on Bun: four
 * turns cost ~1.5 µs of server CPU per POST on the wire), so the deadline is
 * registered immediately (measured: ~0.26 µs for register + cancel).
 *
 * A request with no known body can settle inside the window, and there the
 * window still saves it a registration (the "quick dispatch arms no timer"
 * contract). So the window is applied per shape, not removed. The signal is the
 * `content-length` the context's body source has already parsed: asking
 * `request.body` here would initialise the stream and cost ~0.8 µs on Bun
 * before the body is read, more than the window saves. A body with no declared
 * length (chunked) keeps the window, the conservative choice.
 *
 * The Node adapter keeps the window for every request: its deadlines are
 * per-request timers, so arming is the expensive outcome it must avoid.
 */
export function settleTurnsFor(hasBody: boolean): number {
  return hasBody ? 0 : SETTLE_TURNS;
}

function finalizeWebResponse(ctx: WebRunnerContext): Response {
  if (!ctx.responded && ctx.status === 404) {
    const commitNotFound = (ctx as { _commitStaticNotFound?: () => void })._commitStaticNotFound;
    if (commitNotFound !== undefined) {
      commitNotFound.call(ctx);
    } else {
      ctx.json(toErrorEnvelope(new HttpError(404, 'Not Found', { expose: true })));
    }
  }
  return ctx.getResponse();
}

interface WebSettleState<TCtx extends WebRunnerContext> {
  d: boolean;
  id: number;
  readonly c: TCtx;
  readonly r: (res: Response | PromiseLike<Response>) => void;
}

const NOOP_SETTLE_RESOLVE = (): void => undefined;
let capturedSettleResolve: (res: Response | PromiseLike<Response>) => void = NOOP_SETTLE_RESOLVE;

function captureSettleResolve(resolve: (res: Response | PromiseLike<Response>) => void): void {
  capturedSettleResolve = resolve;
}

type DeadlineSettler<TCtx extends WebRunnerContext> = (
  (ctx: TCtx, dispatch: Dispatch) => Promise<Response>
) & {
  dispose(): void;
  retire(): boolean;
};

function createDeadlineSettler<TCtx extends WebRunnerContext>(
  timeoutMs: number,
  handleError: (error: unknown, ctx: TCtx) => Response | Promise<Response>,
  onTimeoutUnanswered: (ctx: TCtx) => Response,
  finishCtx: (ctx: TCtx) => Response | Promise<Response>,
  settleTelemetry: (ctx: TCtx, statusCode: number, error?: unknown) => void,
  logger: Logger
): DeadlineSettler<TCtx> {
  const deadlines = new DeadlineScheduler({
    onError: (err) => {
      logger.error('Deadline callback threw:', err);
    },
  });

  function settleFinal(s: WebSettleState<TCtx>, response: Response, error?: unknown): void {
    if (s.d) return;
    s.d = true;
    if (s.id !== 0) deadlines.cancelId(s.id);
    settleTelemetry(s.c, response.status, error);
    s.r(response);
  }

  function failFatal(s: WebSettleState<TCtx>, fatal: unknown, alreadySettled: boolean): void {
    logger.error('Error handler threw:', fatal);
    const fallback = jsonErrorResponse(500, 'Internal Server Error');
    if (alreadySettled) {
      settleTelemetry(s.c, fallback.status, fatal);
      s.r(fallback);
      return;
    }
    settleFinal(s, fallback, fatal);
  }

  function resolveError(s: WebSettleState<TCtx>, error: unknown, alreadySettled = false): void {
    let failed: Response | Promise<Response>;
    try {
      failed = handleError(error, s.c);
    } catch (fatal: unknown) {
      failFatal(s, fatal, alreadySettled);
      return;
    }
    Promise.resolve(failed).then(
      (value) => {
        if (alreadySettled) {
          settleTelemetry(s.c, value.status, error);
          s.r(value);
          return;
        }
        settleFinal(s, value, error);
      },
      (fatal: unknown) => {
        failFatal(s, fatal, alreadySettled);
      }
    );
  }

  function onDeadline(s: WebSettleState<TCtx>): void {
    if (s.d) return;
    s.d = true;
    const c = s.c;
    try {
      c.triggerTimeout();
      const response = c.responded ? c.getResponse() : onTimeoutUnanswered(c);
      settleTelemetry(c, response.status);
      s.r(response);
    } catch (error: unknown) {
      resolveError(s, error, true);
    }
  }

  function end(s: WebSettleState<TCtx>, ok: boolean, error?: unknown): void {
    if (s.d) return;
    if (ok) {
      let finished: Response | Promise<Response>;
      try {
        finished = finishCtx(s.c);
      } catch (fatal: unknown) {
        resolveError(s, fatal);
        return;
      }
      if (!(finished instanceof Promise)) {
        settleFinal(s, finished);
        return;
      }
      finished.then(
        (value) => {
          settleFinal(s, value);
        },
        (fatal: unknown) => {
          resolveError(s, fatal);
        }
      );
      return;
    }
    resolveError(s, error);
  }

  const settle = function settle(ctx: TCtx, dispatch: Dispatch): Promise<Response> {
    const cl = (ctx as unknown as { _contentLength?: number })._contentLength ?? -2;
    const turns = settleTurnsFor(cl >= -1 ? cl > 0 : (ctx.bodyLength ?? 0) > 0);
    const promise = new Promise<Response>(captureSettleResolve);
    const resolve = capturedSettleResolve;
    capturedSettleResolve = NOOP_SETTLE_RESOLVE;
    const state: WebSettleState<TCtx> = { d: false, id: 0, c: ctx, r: resolve };
    dispatch.then(
      () => {
        end(state, true);
      },
      (error: unknown) => {
        end(state, false, error);
      }
    );
    const registerOrShed = (): void => {
      const id = deadlines.tryRegisterArg(timeoutMs, onDeadline, state);
      if (id === -1) {
        if (!state.d) {
          state.d = true;
          logger.error(DEADLINE_CAPACITY_EXCEEDED_MESSAGE);
          settleTelemetry(ctx, 503);
          state.r(createServiceUnavailableResponse());
        }
        return;
      }
      state.id = id;
    };
    deferMicrotasks(turns, () => state.d, registerOrShed);
    return promise;
  };
  return Object.assign(settle, {
    dispose: (): void => {
      deadlines.dispose();
    },
    retire: (): boolean => deadlines.retire(),
  });
}

type WebRunnerHandler<TExtra> = (
  (request: Request, extra: TExtra, executionCtx?: unknown) => Response | Promise<Response>
) & {
  dispose(): void;
  retire(): boolean;
};

/**
 * Build the per-request runner for one Web adapter entry point.
 *
 * @param app - The application to boot behind the first request
 * @param options - Adapter label, timeout, context factory, error policy
 * @returns A `(request, extra) => Response | Promise<Response>` function
 *
 * @remarks
 * The returned function answers with a bare `Response` when the dispatch proved
 * it had already finished (see {@link DISPATCH_SETTLED_SYNC}). Bun, Deno and edge
 * runtimes all accept either shape, so a synchronous route avoids the promise hop
 * at the runtime boundary — providing a direct, zero-allocation synchronous fast path.
 *
 * @example
 * ```typescript
 * const run = createWebRunner(app, {
 *   label: 'bun',
 *   timeout: 30_000,
 *   makeContext: (request, server) => new BunContext(request, () => server.requestIP(request)?.address ?? ''),
 * });
 *
 * export const handler = (request, server) => run(request, server);
 * ```
 */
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
  let syncDispatchSafe =
    handler !== undefined ? app.compile?.().syncDispatchSafe === true : false;
  let hasTelemetry = app.telemetryObserver !== undefined;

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
    if (result instanceof Promise) {
      return result.then((value) => {
        if (ctx !== undefined) settleTelemetry(ctx, value.status, error);
        return value;
      });
    }
    if (ctx !== undefined) settleTelemetry(ctx, result.status, error);
    return result;
  };

  const internalError = (e: unknown): Response => {
    logger.error('Request error:', e);
    return jsonErrorResponse(500, 'Internal Server Error');
  };

  function handleError(error: unknown, ctx: TCtx | undefined): Response | Promise<Response> {
    const err = toError(error);
    if (options.onError !== undefined && ctx !== undefined) {
      try {
        const result = options.onError(err, ctx);
        if (result instanceof Promise || typeof (result as unknown as PromiseLike<Response>).then === 'function') {
          return Promise.resolve(result).catch(internalError);
        }
        return result;
      } catch (hookErr) {
        return internalError(hookErr);
      }
    }

    return internalError(err);
  }

  function handleDispatchError(error: unknown, ctx: TCtx): Response | Promise<Response> {
    if (app.formatDispatchError === undefined) return handleError(error, ctx);
    let formatted: void | Promise<void>;
    try {
      formatted = app.formatDispatchError(error, ctx);
    } catch (fmtErr: unknown) {
      logger.error('Error handler threw:', fmtErr);
      return handleError(error, ctx);
    }
    const done = (): Response | Promise<Response> =>
      ctx.responded ? finishCtx(ctx) : handleError(error, ctx);
    if (formatted !== undefined && typeof formatted.then === 'function') {
      return formatted.then(done, (fmtErr: unknown) => {
        logger.error('Error handler threw:', fmtErr);
        return handleError(error, ctx);
      });
    }
    return done();
  }

  function finishCtx(ctx: TCtx): Response | Promise<Response> {
    try {
      return finalizeWebResponse(ctx);
    } catch (error: unknown) {
      return handleError(error, ctx);
    }
  }

  function onTimeoutUnanswered(ctx: TCtx): Response {
    const tws = options.timeoutWarningSource;
    if (tws !== undefined || options.warnTimeout) {
      logger.warn(
        `[nextrush/${options.label}] Request timed out after ${String(options.timeout)}ms${tws ? ` (${tws})` : ''} — returning 504. ${ctx.method} ${ctx.path}`
      );
    }
    return jsonErrorResponse(504, 'Gateway Timeout');
  }

  const settleWithTimeout =
    options.timeout > 0
      ? createDeadlineSettler(
          options.timeout,
          handleDispatchError,
          onTimeoutUnanswered,
          finishCtx,
          settleTelemetry,
          logger
        )
      : undefined;

  function answer(ctx: TCtx, dispatch: Dispatch): Promise<Response> {
    return settleWithTimeout !== undefined
      ? settleWithTimeout(ctx, dispatch)
      : dispatch.then(
          () => settleAndReturn(ctx, finishCtx(ctx)) as Promise<Response>,
          (error: unknown) =>
            settleAndReturn(ctx, handleDispatchError(error, ctx), error) as Promise<Response>
        );
  }

  async function bootAndAnswer(ctx: TCtx): Promise<Response> {
    try {
      handler = await boot.ensure();
      syncDispatchSafe = app.compile?.().syncDispatchSafe === true;
      hasTelemetry = app.telemetryObserver !== undefined;
      return await answer(ctx, handler(ctx));
    } catch (error) {
      return await settleAndReturn(ctx, handleError(error, ctx), error);
    }
  }

  const run = function run(
    request: Request,
    extra: TExtra,
    executionCtx?: unknown
  ): Response | Promise<Response> {
    let ctx: TCtx;
    try {
      ctx = options.makeContext(request, extra, executionCtx);
    } catch (error) {
      return handleError(error, undefined);
    }

    if (hasTelemetry) {
      stampIngress(ctx);
    }

    const ready = boot.handler;
    if (ready === undefined) return bootAndAnswer(ctx);

    try {
      const dispatch = ready(ctx);
      const settledSync =
        (ctx as TCtx & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] === true;

      if (
        (dispatch === RESOLVED_PROMISE && (syncDispatchSafe || ctx.responded || settledSync)) ||
        (syncDispatchSafe && settledSync)
      ) {
        const response = finalizeWebResponse(ctx);
        settleTelemetry(ctx, response.status);
        return response;
      }

      if (dispatch === RESOLVED_PROMISE) {
        const response = finalizeWebResponse(ctx);
        settleTelemetry(ctx, response.status);
        return Promise.resolve(response);
      }

      return answer(ctx, dispatch);
    } catch (error) {
      return settleAndReturn(ctx, handleError(error, ctx), error);
    }
  };
  return Object.assign(run, {
    dispose: (): void => {
      settleWithTimeout?.dispose();
    },
    retire: (): boolean => settleWithTimeout?.retire() ?? true,
  });
}
