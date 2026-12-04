/**
 * @nextrush/runtime — the shared per-request runner for Web adapters.
 *
 * @remarks
 * Bun, Deno, and Edge each used to own a copy of the same request flow: read the
 * booted handler behind the boot gate, dispatch through the context, race the
 * dispatch against a timeout, write the not-found body when nothing responded,
 * and answer a thrown error. Three copies of that flow is three places for the
 * next fix to miss — the timeout fix had to be made three times, and the
 * header-preserving finalize twice.
 *
 * The runner takes the only genuinely adapter-specific pieces as parameters:
 * how to build the context (which decides how the client address is resolved)
 * and which platform extras that context needs. Everything else lives here once.
 *
 * @packageDocumentation
 */

import type { FetchContext, Logger } from '@nextrush/types';
import { DISPATCH_SETTLED_SYNC, RESOLVED_PROMISE, type DispatchMarkerCarrier } from '@nextrush/types';
import { createBootGate, type BootableApp } from './boot-gate';
import { jsonErrorResponse } from './response-builder';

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

  /**
   * Whether a synchronous dispatch of a fully settled route completes the
   * request (see `Application.syncDispatchSafe`).
   *
   * @remarks
   * Optional so a structural test double stays valid; absent means `false`, the
   * conservative answer. When true, a dispatch that reports
   * {@link DISPATCH_SETTLED_SYNC} lets the runner return the built `Response`
   * without a promise hop — the difference between a synchronous and an async
   * handler at the runtime boundary.
   */
  readonly syncDispatchSafe?: boolean;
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
  /** Optional runtime note appended to timeout warnings. */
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

/** Write the default 404 envelope if unhandled, then extract the built `Response` (`@internal`). */
export function finalizeWebResponse(ctx: WebRunnerContext): Response {
  if (!ctx.responded && ctx.status === 404) {
    const commitNotFound = (ctx as { _commitStaticNotFound?: () => void })._commitStaticNotFound;
    if (commitNotFound !== undefined) {
      commitNotFound.call(ctx);
    } else {
      ctx.json({ error: 'Not Found' });
    }
  }
  return ctx.getResponse();
}

interface SettleNode<TCtx extends WebRunnerContext> {
  d: boolean;
  u: number;
  p: SettleNode<TCtx> | null;
  n: SettleNode<TCtx> | null;
  readonly c: TCtx;
  readonly r: (res: Response | PromiseLike<Response>) => void;
}

function unlinkNode<TCtx extends WebRunnerContext>(node: SettleNode<TCtx>): void {
  const p = node.p;
  const n = node.n;
  if (p !== null && n !== null) {
    p.n = n;
    n.p = p;
    node.p = null;
    node.n = null;
  }
}

function createDeadlineSettler<TCtx extends WebRunnerContext>(
  timeoutMs: number,
  handleError: (error: unknown, ctx: TCtx) => Response | Promise<Response>,
  onTimeoutUnanswered: (ctx: TCtx) => Response,
  finishCtx: (ctx: TCtx) => Response | Promise<Response>
): (ctx: TCtx, dispatch: Dispatch) => Promise<Response> {
  const head = { p: null, n: null } as unknown as SettleNode<TCtx>;
  head.p = head;
  head.n = head;
  let tm: ReturnType<typeof setTimeout> | undefined;
  let au = 0;

  function arm(now: number, target: number): void {
    clearTimeout(tm);
    let win = target - now;
    if (win > 100) win = 100;
    else if (win < 0) win = 0;
    au = now + win;
    tm = setTimeout(onTick, win);
    (tm as unknown as { unref?: () => void }).unref?.();
  }

  function onTick(): void {
    tm = undefined;
    const now = Date.now();
    let cur = head.n;
    while (cur !== null && cur !== head) {
      if (cur.u > now) {
        arm(now, cur.u);
        return;
      }
      cur.d = true;
      unlinkNode(cur);
      const c = cur.c;
      try {
        c.triggerTimeout();
        cur.r(c.responded ? c.getResponse() : onTimeoutUnanswered(c));
      } catch (error: unknown) {
        cur.r(handleError(error, c));
      }
      cur = head.n;
    }
    au = 0;
  }

  function push(node: SettleNode<TCtx>): void {
    const now = Date.now();
    const due = now + timeoutMs;
    node.u = due;
    const tail = head.p ?? head;
    node.p = tail;
    node.n = head;
    tail.n = node;
    head.p = node;
    if (tm === undefined || due < au) arm(now, due);
  }

  function end(node: SettleNode<TCtx>, ok: boolean, error?: unknown): void {
    if (node.d) return;
    node.d = true;
    unlinkNode(node);
    const c = node.c;
    node.r(ok ? finishCtx(c) : handleError(error, c));
  }

  return function settle(ctx: TCtx, dispatch: Dispatch): Promise<Response> {
    const cl = (ctx as unknown as { _contentLength?: number })._contentLength ?? -2;
    let turns = settleTurnsFor(cl >= -1 ? cl > 0 : (ctx.bodyLength ?? 0) > 0);
    return new Promise<Response>((resolve) => {
      const node: SettleNode<TCtx> = { d: false, u: 0, p: null, n: null, c: ctx, r: resolve };
      dispatch.then(
        () => {
          end(node, true);
        },
        (error: unknown) => {
          end(node, false, error);
        }
      );
      if (turns === 0) {
        push(node);
        return;
      }
      const step = (): void => {
        if (node.d) return;
        if (--turns > 0) {
          void RESOLVED_PROMISE.then(step);
          return;
        }
        push(node);
      };
      void RESOLVED_PROMISE.then(step);
    });
  };
}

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
): (request: Request, extra: TExtra, executionCtx?: unknown) => Response | Promise<Response> {
  const boot = createBootGate(app, { label: options.label, markRunning: options.markRunning });
  const logger = options.logger ?? app.logger;

  // Booted handler, read synchronously once boot has completed. Only the first
  // request awaits the barrier, so a steady-state request adds no promise hop.
  let handler = boot.handler;

  // Whether a synchronous dispatch really completes the request. The middleware
  // stack is only final after boot, so this is re-read once the barrier clears.
  let syncDispatchSafe = app.syncDispatchSafe === true;

  const internalError = (e: unknown): Response => {
    logger.error('Request error:', e);
    return jsonErrorResponse(500, 'Internal Server Error');
  };

  function handleError(error: unknown, ctx: TCtx | undefined): Response | Promise<Response> {
    const err = error instanceof Error ? error : new Error(String(error), { cause: error });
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
      ? createDeadlineSettler(options.timeout, handleError, onTimeoutUnanswered, finishCtx)
      : undefined;

  function answer(ctx: TCtx, dispatch: Dispatch): Promise<Response> {
    return settleWithTimeout !== undefined
      ? settleWithTimeout(ctx, dispatch)
      : dispatch.then(
          () => finishCtx(ctx),
          (error: unknown) => handleError(error, ctx)
        );
  }

  /** The first request: clear the boot barrier, then dispatch. */
  async function bootAndAnswer(ctx: TCtx): Promise<Response> {
    try {
      handler ??= await boot.ensure();
      syncDispatchSafe = app.syncDispatchSafe === true;
      // `await` so a rejection from the adapter's error hook is also observed
      // here rather than escaping past this catch.
      return await answer(ctx, handler(ctx));
    } catch (error) {
      return handleError(error, ctx);
    }
  }

  return function run(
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

    const ready = handler;
    if (ready === undefined) return bootAndAnswer(ctx);

    try {
      const dispatch = ready(ctx);
      const settledSync =
        (ctx as TCtx & DispatchMarkerCarrier)[DISPATCH_SETTLED_SYNC] === true;

      if (
        (dispatch === RESOLVED_PROMISE && (syncDispatchSafe || ctx.responded || settledSync)) ||
        (syncDispatchSafe && settledSync)
      ) {
        return finalizeWebResponse(ctx);
      }

      if (dispatch === RESOLVED_PROMISE) {
        return Promise.resolve(finalizeWebResponse(ctx));
      }

      return answer(ctx, dispatch);
    } catch (error) {
      return handleError(error, ctx);
    }
  };
}
