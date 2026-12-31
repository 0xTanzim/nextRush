import type { Application, Logger } from '@nextrush/core';
import { HttpError, toError, toErrorEnvelope } from '@nextrush/errors';
import { RESOLVED_PROMISE } from '@nextrush/http-codec/thenable';
import { monotonicNowMs } from '@nextrush/http-codec/time';
import {
  assertValidMaxBodySize,
  createBootGate,
  DEADLINE_CAPACITY_EXCEEDED_MESSAGE,
  DeadlineScheduler,
  DEFAULT_BODY_LIMIT,
  DEFAULT_KEEP_ALIVE_TIMEOUT_MS,
  DEFAULT_SHUTDOWN_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  getActiveAxCapture,
  parseTargetInto,
  settleDispatch,
  TARGET_SLOT,
  type DispatchSink,
} from '@nextrush/runtime/core';
import {
  createLoadShedder,
  normalizeStartupError,
  wireGracefulShutdown,
  type GracefulShutdownOptions,
  type LoadSheddingOptions,
} from '@nextrush/runtime/server';
import { settleHandlerReturn } from '@nextrush/stage/exec';
import { INGRESS_TIME_KEY, JSON_FAST_STAGE_KEY, StageKind } from '@nextrush/stage-meta';
import type {
  AdapterContextFactory,
  CompiledSlot,
  DirectStaticPostTable,
  HandlerOptions,
  RouteHandler,
  ServerAdapter,
} from '@nextrush/types';

const NOOP_NEXT = (): Promise<void> => RESOLVED_PROMISE;
import {
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { Http2SecureServer } from 'node:http2';
import { closeHttp2AfterResponseFinish, createNodeContext, DRAIN_STATE_KEY, RAW_CLOSE_TARGET_KEY } from './context';
import type { DrainStateRef, NodeContext, NodeContextOptions } from './context';
import { getStreamProgressMs } from './stream-pump';
import {
  createNodeServer,
  safeCloseConnections,
} from './tls-server';

const DEFAULT_LISTEN_BACKLOG = 1024;

/** @internal */
export const SOCKET_GUARD_HEADROOM_MS = 1_000;

export interface ServeOptions {
  tls?: {
    cert: string | Buffer;
    key: string | Buffer;
    ca?: string | Buffer;
  };
  port?: number;
  host?: string;
  onListen?: (info: { port: number; host: string; hostname: string }) => void;
  onError?: (error: Error) => void;
  timeout?: number;
  keepAliveTimeout?: number;
  logger?: Logger;
  shutdownTimeout?: number;

  /**
   * Opt-in: wire OS termination signals to the server's existing connection-drain
   * `close()` logic. When omitted (the default), NO signal handler is installed and
   * process behavior is unchanged — this is a deliberate opt-in, not an auto-installed
   * global side effect (see `docs/RFC`'s graceful-shutdown design notes, decision D3).
   *
   * - `true` — install handlers for the default signal set (`SIGTERM`, `SIGINT`),
   *   using {@link ServeOptions.shutdownTimeout} as the drain timeout.
   * - `{ signals, timeout }` — override the signal set and/or the drain timeout for the
   *   signal-triggered path specifically. `timeout` falls back to `shutdownTimeout` when
   *   omitted; there is one timeout concept, not two competing ones.
   *
   * The handler simply invokes the same `close()` this function already returns — it
   * does not duplicate the drain logic. It is removed once that `close()` completes, so
   * repeated `serve()`/`close()` cycles in one process (e.g. in tests) never accumulate
   * duplicate listeners.
   *
   * @remarks
   * Registering a signal handler changes Node's default behavior for that signal
   * (default: immediate process exit). If your own code also listens for the same
   * signal, coordinate directly rather than enabling this option — do not rely on both.
   * `SIGKILL` is deliberately not supported: it cannot be caught, so listing it would be
   * misleading.
   *
   * @default undefined (no signal handler installed)
   */
  maxBodySize?: number;

  /**
   * Enable OS `SO_REUSEPORT` for multi-worker port sharing when supported.
   * @default undefined
   */
  reusePort?: boolean;

  /**
   * Opt-in adaptive CoDel-style load shedding under event-loop delay or RSS pressure.
   * @default undefined
   */
  loadShedding?: boolean | LoadSheddingOptions;

  gracefulShutdown?: boolean | GracefulShutdownOptions;
}

export type { GracefulShutdownOptions, LoadSheddingOptions };

export interface ServerInstance {
  /** Node.js HTTP server (plain `http.Server` or `http2.Http2SecureServer`) */
  server: Server | Http2SecureServer;

  port: number;

  host: string;

  close(): Promise<void>;

  /** Address info (canonical `{ port, host }`, with `hostname` alias for compat). */
  address(): { port: number; host: string; hostname: string };
}

/**
 * Settle an async dispatch against its handler deadline on Node.js.
 *
 * Extracted out of `createHandler` so hot synchronous requests execute zero
 * timeout/error closure setup and use the shared O(1) hashed timing wheel.
 */
function answerNodeFallback(
  ctx: NodeContext,
  res: ServerResponse,
  status: number,
  error: string
): void {
  if (res.headersSent || res.writableEnded || res.destroyed) return;
  if (!ctx.responded) {
    ctx.status = status;
    ctx.json(toErrorEnvelope(new HttpError(status, error, { expose: true })));
  }
  ctx.flushResponse();
}

function finishNodeFormatted(
  ctx: NodeContext,
  error: unknown,
  claimSettle: (ctx: NodeContext) => boolean,
  finalizeTelemetry: (ctx: NodeContext, status: number, error?: unknown) => void
): void {
  if (!claimSettle(ctx)) return;
  const targetRes = (ctx as unknown as Record<symbol, ServerResponse>)[RAW_CLOSE_TARGET_KEY]!;
  if (targetRes.writableEnded || targetRes.destroyed) {
    finalizeTelemetry(ctx, ctx.status || 500, error);
    return;
  }
  if (!ctx.responded && !targetRes.headersSent) {
    finalizeTelemetry(ctx, 500, error);
    answerNodeFallback(ctx, targetRes, 500, 'Internal Server Error');
  } else {
    finalizeTelemetry(ctx, ctx.status || 500, error);
    ctx.flushResponse();
  }
}

function failNodeFormatted(
  logger: Logger,
  ctx: NodeContext,
  error: unknown,
  fmtErr: unknown,
  claimSettle: (ctx: NodeContext) => boolean,
  finalizeTelemetry: (ctx: NodeContext, status: number, error?: unknown) => void
): void {
  if (!claimSettle(ctx)) return;
  logger.error('Request error:', error);
  if (fmtErr !== error) {
    logger.error('Error handler threw:', fmtErr);
  }
  const targetRes = (ctx as unknown as Record<symbol, ServerResponse>)[RAW_CLOSE_TARGET_KEY]!;
  if (targetRes.writableEnded || targetRes.destroyed) {
    finalizeTelemetry(ctx, ctx.status || 500, fmtErr);
    return;
  }
  if (targetRes.headersSent) {
    finalizeTelemetry(ctx, ctx.status || 500, fmtErr);
    targetRes.end();
    return;
  }
  finalizeTelemetry(ctx, ctx.responded ? (ctx.status || 500) : 500, fmtErr);
  answerNodeFallback(ctx, targetRes, 500, 'Internal Server Error');
}

function createNodeSettler(
  app: Application,
  deadlines: DeadlineScheduler,
  logger: Logger,
  timeoutMs: number
) {
  const finalizeTelemetry = (ctx: NodeContext, status: number, error?: unknown): void => {
    try {
      app.finalizeTelemetry(ctx, status, error);
    } catch (err: unknown) {
      logger.error('Telemetry settlement failed:', err);
    }
  };

  const claimSettle = (ctx: NodeContext): boolean => {
    const id = ctx._claimNodeSettle();
    if (id < 0) return false;
    if (id > 0) deadlines.cancelId(id);
    return true;
  };

  const nodeSink: DispatchSink<NodeContext> = {
    flush: (ctx) => {
      if (claimSettle(ctx)) {
        finalizeTelemetry(ctx, ctx.status || 200);
        ctx.flushResponse();
      }
    },
    onError: (error, ctx): void | Promise<void> => {
      if (!ctx._beginNodeErrorSettle()) return undefined;
      try {
        const pending = app.formatDispatchError(error, ctx);
        if (pending === RESOLVED_PROMISE) {
          finishNodeFormatted(ctx, error, claimSettle, finalizeTelemetry);
          return undefined;
        }
        return pending.then(
          () => {
            finishNodeFormatted(ctx, error, claimSettle, finalizeTelemetry);
          },
          (fmtErr: unknown) => {
            failNodeFormatted(logger, ctx, error, fmtErr, claimSettle, finalizeTelemetry);
          }
        );
      } catch (fmtErr: unknown) {
        failNodeFormatted(logger, ctx, error, fmtErr, claimSettle, finalizeTelemetry);
        return undefined;
      }
    },
    extendTimeout: (ctx) => {
      const res = (ctx as unknown as Record<symbol, ServerResponse>)[RAW_CLOSE_TARGET_KEY]!;
      if (res.headersSent && !res.writableEnded && !res.destroyed && timeoutMs > 0) {
        const lastWrite = getStreamProgressMs(res);
        if (lastWrite > 0) {
          const elapsed = monotonicNowMs() - lastWrite;
          if (elapsed < timeoutMs) return timeoutMs - elapsed;
        }
      }
      return 0;
    },
    onTimeout: (ctx) => {
      const res = (ctx as unknown as Record<symbol, ServerResponse>)[RAW_CLOSE_TARGET_KEY]!;
      if (res.headersSent) {
        const timeoutError = new HttpError(504, 'Gateway Timeout', { expose: true });
        // Settle adapter-owned telemetry before aborting ctx.signal so close listeners do not preempt status with 499.
        if (claimSettle(ctx)) {
          finalizeTelemetry(ctx, res.statusCode || 504, timeoutError);
        } else {
          ctx._settleDeadlineId = 0;
        }
        if (!res.writableEnded && !res.destroyed) {
          ctx.triggerTimeout(timeoutError);
          const stream = (
            res as unknown as {
              stream?: { closed?: boolean; destroyed?: boolean; close?: (code?: number) => void };
            }
          ).stream;
          if (
            stream !== undefined &&
            stream.closed !== true &&
            stream.destroyed !== true &&
            typeof stream.close === 'function'
          ) {
            // NGHTTP2_CANCEL resets only the timed-out stream without tearing down the session.
            stream.close(8);
          } else {
            res.destroy();
          }
        }
        return;
      }
      ctx.triggerTimeout();
      if (res.writableEnded || res.destroyed) {
        if (claimSettle(ctx)) finalizeTelemetry(ctx, 504);
        return;
      }
      if (!claimSettle(ctx)) return;
      const isSlowBody = !ctx.responded && ctx._isAwaitingClientBody();
      const status = isSlowBody ? 408 : 504;
      const message = isSlowBody ? 'Request Timeout' : 'Gateway Timeout';
      finalizeTelemetry(ctx, ctx.responded ? (ctx.status || status) : status);
      if (isSlowBody) {
        ctx._markSlowBodyClose();
      }
      answerNodeFallback(ctx, res, status, message);
    },
    onCapacityExceeded: (ctx) => {
      const res = (ctx as unknown as Record<symbol, ServerResponse>)[RAW_CLOSE_TARGET_KEY]!;
      if (claimSettle(ctx)) {
        logger.error(DEADLINE_CAPACITY_EXCEEDED_MESSAGE);
        finalizeTelemetry(ctx, 503);
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.setHeader('Retry-After', '1');
        }
        answerNodeFallback(ctx, res, 503, 'Service Unavailable');
      }
    },
  };

  return (
    ctx: NodeContext,
    _res: ServerResponse,
    handlerPromise: Promise<void>,
    timeout: number,
    disableHandlerTimeoutRace: boolean
  ): void => {
    void settleDispatch(ctx, handlerPromise, nodeSink, {
      scheduler: deadlines,
      timeoutMs: disableHandlerTimeoutRace ? 0 : timeout,
      deferTriggerTimeout: true,
    });
  };
}



interface NodeJsonFastSpec {
  readonly limitBytes: number;
  readonly isMatch: (contentType: string | undefined) => boolean;
  readonly parse: (text: string) => unknown;
  readonly mapError: (err: unknown) => Error;
  readonly unsupportedEncoding: (raw: string) => Error;
}

interface DirectJsonPostEntry {
  readonly spec: NodeJsonFastSpec;
  readonly handler: RouteHandler;
  readonly slot: CompiledSlot;
}

function buildDirectJsonPost(
  table: DirectStaticPostTable | undefined
): ReadonlyMap<string, DirectJsonPostEntry> | undefined {
  if (table === undefined) return undefined;
  let map: Map<string, DirectJsonPostEntry> | undefined;
  for (const [path, slot] of table.slots) {
    const route = slot.route;
    if (route.method !== 'POST') continue;
    if (route.mountPrefix !== undefined && route.mountPrefix !== '/') continue;
    if (route.stages.length !== 2) continue;
    const handlerStage = route.stages[1]!;
    if (handlerStage.kind !== StageKind.HANDLER) continue;
    const spec = (route.stages[0]!.fn as unknown as Record<symbol, NodeJsonFastSpec | undefined>)[
      JSON_FAST_STAGE_KEY
    ];
    if (spec === undefined) continue;
    (map ??= new Map()).set(path, { spec, handler: handlerStage.fn, slot });
  }
  return map;
}

interface FastJsonDeadline {
  done: boolean;
  id: number;
  readonly ctx: NodeContext;
  readonly res: ServerResponse;
  readonly deadlines: DeadlineScheduler;
}

function cancelFastJsonDeadline(state: FastJsonDeadline): void {
  const id = state.id;
  if (id > 0) {
    state.id = 0;
    state.deadlines.cancelId(id);
  }
}

function expireFastJson(
  ctx: NodeContext,
  res: ServerResponse,
  isSlowBody: boolean
): void {
  if (ctx._claimNodeSettle() < 0) return;
  ctx._abortFastBodyRead();
  ctx.triggerTimeout();
  if (res.writableEnded || res.destroyed) return;
  if (isSlowBody) ctx._markSlowBodyClose();
  answerNodeFallback(
    ctx,
    res,
    isSlowBody ? 408 : 504,
    isSlowBody ? 'Request Timeout' : 'Gateway Timeout'
  );
}

function onFastJsonTimeout(state: FastJsonDeadline): void {
  if (state.done) return;
  state.done = true;
  state.id = 0;
  const isSlowBody = !state.ctx.responded && state.ctx._isAwaitingClientBody();
  expireFastJson(state.ctx, state.res, isSlowBody);
}

type DisposableNodeHandler = ((req: IncomingMessage, res: ServerResponse) => void) & {
  dispose(): void;
  retire(): boolean;
};

function createNodeHandler(
  app: Application,
  options: HandlerOptions = {},
  diagnostics?: { disableHandlerTimeoutRace?: boolean },
  drainState?: DrainState,
  externalDeadlines?: DeadlineScheduler
): DisposableNodeHandler {
  const ownsDeadlines = externalDeadlines === undefined;
  const deadlines = externalDeadlines ?? new DeadlineScheduler();
  const boot = createBootGate(app, { label: 'node', runnerManagedErrors: true });
  const proxy = app.options.proxy ?? false;
  const logger = options.logger ?? app.logger;
  const maxBodySize =
    assertValidMaxBodySize(options.maxBodySize, 'createHandler') ?? app.options.maxBodySize;
  const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
  const settleAsync = createNodeSettler(app, deadlines, logger, timeout);
  const disableHandlerTimeoutRace = diagnostics?.disableHandlerTimeoutRace ?? false;
  const trackDeadline = timeout > 0 && !disableHandlerTimeoutRace;

  let boundCloseEpoch: number | undefined = undefined;
  const bindCloseDisposal = (): void => {
    if (!ownsDeadlines) return;
    const epoch = app.lifecycleEpoch;
    if (boundCloseEpoch === epoch) return;
    boundCloseEpoch = epoch;
    app.onClose(() => {
      deadlines.dispose();
    });
  };
  if (app.isReady) {
    bindCloseDisposal();
  }

  const contextOptions: NodeContextOptions = Object.freeze(
    maxBodySize === undefined
      ? drainState !== undefined
        ? { proxy, [DRAIN_STATE_KEY]: drainState }
        : { proxy }
      : drainState !== undefined
        ? { proxy, maxBodySize, [DRAIN_STATE_KEY]: drainState }
        : { proxy, maxBodySize }
  );

  let handler = boot.handler;
  let bootedEpoch: number | undefined = handler !== undefined ? app.lifecycleEpoch : undefined;
  let compiled = handler !== undefined ? app.compile() : undefined;
  let syncDispatchSafe = compiled?.syncDispatchSafe ?? false;
  let hasTelemetry = app.telemetryObserver !== undefined;
  let directStaticGet = hasTelemetry ? undefined : compiled?.directStaticGet;
  let directStaticPost = hasTelemetry ? undefined : compiled?.directStaticPost;
  let directJsonPost = buildDirectJsonPost(directStaticPost);

  const dispatchDirectJson = (
    ctx: NodeContext,
    res: ServerResponse,
    entry: DirectJsonPostEntry
  ): boolean => {
    const startMs = trackDeadline ? monotonicNowMs() : 0;
    const state: FastJsonDeadline = {
      done: false,
      id: 0,
      ctx,
      res,
      deadlines,
    };
    const started = ctx._readTextCallbackWithin(
      entry.spec.limitBytes,
      (text: string): void => {
        if (state.done) return;
        state.done = true;
        cancelFastJsonDeadline(state);
        const remaining = trackDeadline ? timeout - (monotonicNowMs() - startMs) : timeout;
        if (trackDeadline && remaining <= 0) {
          expireFastJson(ctx, res, false);
          return;
        }
        let out: unknown;
        try {
          ctx.body = entry.spec.parse(text);
          out = entry.handler(ctx, NOOP_NEXT);
        } catch (err: unknown) {
          settleAsync(ctx, res, Promise.reject(toError(err)), remaining, disableHandlerTimeoutRace);
          return;
        }
        if (out === undefined || out === RESOLVED_PROMISE) {
          ctx.flushResponse();
          return;
        }
        if (
          (typeof out === 'object' || typeof out === 'function') &&
          out !== null &&
          typeof (out as PromiseLike<unknown>).then === 'function'
        ) {
          settleAsync(
            ctx,
            res,
            Promise.resolve(out).then((val) => settleHandlerReturn(ctx, val)),
            remaining,
            disableHandlerTimeoutRace
          );
          return;
        }
        if (!ctx.responded) {
          const settled = settleHandlerReturn(ctx, out);
          if (settled !== undefined) {
            settleAsync(ctx, res, settled, remaining, disableHandlerTimeoutRace);
            return;
          }
        }
        ctx.flushResponse();
      },
      (err: unknown): void => {
        if (state.done) return;
        state.done = true;
        cancelFastJsonDeadline(state);
        const remaining = trackDeadline
          ? Math.max(1, timeout - (monotonicNowMs() - startMs))
          : timeout;
        settleAsync(
          ctx,
          res,
          Promise.reject(entry.spec.mapError(err)),
          remaining,
          disableHandlerTimeoutRace
        );
      }
    );
    if (!started) return false;
    if (!state.done && trackDeadline) {
      const id = deadlines.tryRegisterArg(timeout, onFastJsonTimeout, state);
      if (id === -1) {
        state.done = true;
        ctx._abortFastBodyRead();
        logger.error(DEADLINE_CAPACITY_EXCEEDED_MESSAGE);
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.setHeader('Retry-After', '1');
        }
        answerNodeFallback(ctx, res, 503, 'Service Unavailable');
        return true;
      }
      state.id = id;
    }
    return true;
  };

  const invokeDirectStatic = (
    req: IncomingMessage,
    res: ServerResponse,
    method: 'GET' | 'POST',
    path: string,
    qStart: number,
    directHandler: RouteHandler
  ): void => {
    const ctx = createNodeContext(req, res, contextOptions, method, path, qStart);
    let pending: Promise<void>;
    try {
      const ret = directHandler(ctx, NOOP_NEXT) as unknown;
      if (ret === undefined || ret === RESOLVED_PROMISE) {
        ctx.flushResponse();
        return;
      }
      const isAsync =
        (typeof ret === 'object' || typeof ret === 'function') &&
        ret !== null &&
        typeof (ret as PromiseLike<unknown>).then === 'function';
      pending = isAsync
        ? Promise.resolve(ret).then((val) => settleHandlerReturn(ctx, val))
        : (settleHandlerReturn(ctx, ret) ?? RESOLVED_PROMISE);
    } catch (err: unknown) {
      settleAsync(ctx, res, Promise.reject(toError(err)), timeout, disableHandlerTimeoutRace);
      return;
    }
    if (pending === RESOLVED_PROMISE) {
      ctx.flushResponse();
      return;
    }
    settleAsync(ctx, res, pending, timeout, disableHandlerTimeoutRace);
  };

  const execPostSlot = (ctx: NodeContext, res: ServerResponse, slot: CompiledSlot): void => {
    let handlerPromise: Promise<void>;
    try {
      handlerPromise = slot.exec(ctx);
    } catch (err: unknown) {
      settleAsync(ctx, res, Promise.reject(toError(err)), timeout, disableHandlerTimeoutRace);
      return;
    }
    if (handlerPromise === RESOLVED_PROMISE && (syncDispatchSafe || ctx._canFlushSync())) {
      ctx.flushResponse();
      return;
    }
    settleAsync(ctx, res, handlerPromise, timeout, disableHandlerTimeoutRace);
  };

  const dispatchReady = (
    activeHandler: NonNullable<typeof handler>,
    req: IncomingMessage,
    res: ServerResponse
  ): void => {
    if (
      !hasTelemetry &&
      req.method === 'POST' &&
      (directJsonPost !== undefined || directStaticPost !== undefined)
    ) {
      const qStart = parseTargetInto(req.url ?? '/');
      const path = TARGET_SLOT.path;
      if (directJsonPost !== undefined) {
        const entry = directJsonPost.get(path);
        if (entry !== undefined) {
          const ct = req.headers['content-type'];
          const isJson =
            ct === 'application/json' ||
            ct === 'application/json; charset=utf-8' ||
            (typeof ct === 'string' && entry.spec.isMatch(ct));
          if (isJson) {
            const ctx = createNodeContext(req, res, contextOptions, 'POST', path, qStart);
            const ce = req.headers['content-encoding'];
            if (ce !== undefined && ce !== '' && ce !== 'identity') {
              const rawCe = Array.isArray(ce) ? ce.join(', ') : ce;
              const trimmed = rawCe.trim().toLowerCase();
              if (trimmed !== '' && trimmed !== 'identity') {
                settleAsync(
                  ctx,
                  res,
                  Promise.reject(entry.spec.unsupportedEncoding(rawCe)),
                  timeout,
                  disableHandlerTimeoutRace
                );
                return;
              }
            }
            if (dispatchDirectJson(ctx, res, entry)) return;
            execPostSlot(ctx, res, entry.slot);
            return;
          }
        }
      }
      if (directStaticPost !== undefined) {
        const len = path.length;
        if (len <= directStaticPost.maxLen && ((directStaticPost.lenMask >>> (len & 31)) & 1) !== 0) {
          const directHandler = directStaticPost.handlers?.get(path);
          if (directHandler !== undefined) {
            invokeDirectStatic(req, res, 'POST', path, qStart, directHandler);
            return;
          }
          const directSlot = directStaticPost.slots.get(path);
          if (directSlot !== undefined) {
            execPostSlot(
              createNodeContext(req, res, contextOptions, 'POST', path, qStart),
              res,
              directSlot
            );
            return;
          }
        }
      }
    }
    if (!hasTelemetry && directStaticGet !== undefined && req.method === 'GET') {
      const qStart = parseTargetInto(req.url ?? '/');
      const path = TARGET_SLOT.path;
      const len = path.length;
      if (len <= directStaticGet.maxLen && ((directStaticGet.lenMask >>> (len & 31)) & 1) !== 0) {
        const directHandler = directStaticGet.handlers.get(path);
        if (directHandler !== undefined) {
          invokeDirectStatic(req, res, 'GET', path, qStart, directHandler);
          return;
        }
      }
      const ctx = createNodeContext(req, res, contextOptions, 'GET', path, qStart);
      let handlerPromise: Promise<void>;
      try {
        handlerPromise = activeHandler(ctx);
      } catch (err: unknown) {
        settleAsync(ctx, res, Promise.reject(toError(err)), timeout, disableHandlerTimeoutRace);
        return;
      }
      if (handlerPromise === RESOLVED_PROMISE && (syncDispatchSafe || ctx._canFlushSync())) {
        ctx.flushResponse();
        return;
      }
      settleAsync(ctx, res, handlerPromise, timeout, disableHandlerTimeoutRace);
      return;
    }
    const t0 = hasTelemetry ? monotonicNowMs() : 0;
    const ctx = createNodeContext(req, res, contextOptions);
    if (hasTelemetry) {
      (ctx as unknown as Record<symbol, number>)[INGRESS_TIME_KEY] = t0;
    }
    let handlerPromise: Promise<void>;
    try {
      handlerPromise = activeHandler(ctx);
    } catch (err: unknown) {
      settleAsync(
        ctx,
        res,
        Promise.reject(toError(err)),
        timeout,
        disableHandlerTimeoutRace,
      );
      return;
    }
    if (handlerPromise === RESOLVED_PROMISE && (syncDispatchSafe || ctx._canFlushSync())) {
      ctx.flushResponse();
      return;
    }
    settleAsync(ctx, res, handlerPromise, timeout, disableHandlerTimeoutRace);
  };

  const MAX_BOOT_RETRIES = 3;

  const bootAndDispatch = (req: IncomingMessage, res: ServerResponse, attempt = 0): void => {
    boot
      .ensure()
      .then((booted) => {
        if (boot.handler !== booted || !app.isReady) {
          if (attempt >= MAX_BOOT_RETRIES) {
            endJson(res, 503, 'Service Unavailable');
            return;
          }
          bootAndDispatch(req, res, attempt + 1);
          return;
        }
        const nextEpoch = app.lifecycleEpoch;
        const nextCompiled = app.compile();
        const nextHasTelemetry = app.telemetryObserver !== undefined;
        handler = booted;
        bootedEpoch = nextEpoch;
        compiled = nextCompiled;
        syncDispatchSafe = nextCompiled.syncDispatchSafe;
        hasTelemetry = nextHasTelemetry;
        directStaticGet = nextHasTelemetry ? undefined : nextCompiled.directStaticGet;
        directStaticPost = nextHasTelemetry ? undefined : nextCompiled.directStaticPost;
        directJsonPost = buildDirectJsonPost(directStaticPost);
        bindCloseDisposal();
        dispatchReady(booted, req, res);
      })
      .catch((error: unknown) => {
        logger.error('Request error:', error);
        endJson(res, 500, 'Internal Server Error');
      });
  };

  const listener = ((req: IncomingMessage, res: ServerResponse): void => {
    if (handler === undefined || app.lifecycleEpoch !== bootedEpoch) {
      handler = undefined;
      bootedEpoch = undefined;
      compiled = undefined;
      directStaticGet = undefined;
      directStaticPost = undefined;
      directJsonPost = undefined;
      bootAndDispatch(req, res);
      return;
    }
    dispatchReady(handler, req, res);
  }) as DisposableNodeHandler;
  listener.dispose = (): void => {
    if (ownsDeadlines) deadlines.dispose();
  };
  listener.retire = (): boolean => {
    return ownsDeadlines ? deadlines.retire() : true;
  };

  return listener;
}

export function createHandler(
  app: Application,
  options: HandlerOptions = {},
  diagnostics?: { disableHandlerTimeoutRace?: boolean }
): DisposableNodeHandler {
  return createNodeHandler(app, options, diagnostics);
}

type DrainState = DrainStateRef;

function endJson(
  res: ServerResponse,
  status: number,
  error: string,
  extra?: Record<string, string>
): void {
  if (!res.headersSent) {
    const body = JSON.stringify(toErrorEnvelope(new HttpError(status, error, { expose: true })));
    res.writeHead(status, { 'Content-Type': 'application/json', ...extra }).end(body);
  }
}

async function drainAndClose(
  server: Server,
  app: Application,
  shutdownTimeout: number,
  drainState: DrainState,
  stopShedder?: () => void,
  deadlines?: DeadlineScheduler
): Promise<void> {
  stopShedder?.();
  drainState.draining = true;
  safeCloseConnections(server, false);

  await new Promise<void>((res) => {
    const forceTimer = setTimeout(() => {
      safeCloseConnections(server, true);
    }, shutdownTimeout);
    forceTimer.unref();

    server.close(() => {
      clearTimeout(forceTimer);
      res();
    });
  });
  deadlines?.dispose();
  await app.close({ timeout: shutdownTimeout });
}

export async function serve(app: Application, options: ServeOptions = {}): Promise<ServerInstance> {
  const axCapture = getActiveAxCapture() as
    | ((target: Application) => ServerInstance | Promise<ServerInstance>)
    | undefined;
  if (typeof axCapture === 'function') {
    return axCapture(app);
  }
  const {
    port = 8080,
    host = '0.0.0.0',
    onListen,
    onError,
    timeout = DEFAULT_TIMEOUT_MS,
    keepAliveTimeout = DEFAULT_KEEP_ALIVE_TIMEOUT_MS,
    shutdownTimeout = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    gracefulShutdown,
    tls,
    maxBodySize: configuredMaxBodySize,
    reusePort,
  } = options;

  const maxBodySize =
    assertValidMaxBodySize(configuredMaxBodySize, 'serve') ??
    app.options.maxBodySize ??
    DEFAULT_BODY_LIMIT;
  const logger = options.logger ?? app.logger;

  await app.ready();

  const totalMemBytes = options.loadShedding ? (await import('node:os')).totalmem() : undefined;
  const drainState: DrainState = { draining: false };
  const deadlines = new DeadlineScheduler();
  const handler = createNodeHandler(app, { logger, timeout, maxBodySize }, undefined, drainState, deadlines);
  let shedder: ReturnType<typeof createLoadShedder>;
  let sheddingRequest: IncomingMessage | undefined;
  const httpHandler = options.loadShedding
    ? (req: IncomingMessage, res: ServerResponse): void => {
        sheddingRequest = req;
        try {
          if (shedder?.sheds(req.url ?? '/')) {
            endJson(res, 503, 'Service Unavailable', { 'Retry-After': '1' });
            return;
          }
          handler(req, res);
        } finally {
          sheddingRequest = undefined;
        }
      }
    : handler;

  const sockTimeout = timeout > 0 ? timeout + SOCKET_GUARD_HEADROOM_MS : timeout;
  const attachHttp2Timeout = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.httpVersionMajor !== 2 || sockTimeout <= 0) return;
    req.setTimeout(sockTimeout, () => {
      if (!res.headersSent && !res.writableEnded && !res.destroyed) {
        endJson(res, 408, 'Request Timeout');
        closeHttp2AfterResponseFinish(req, res);
        return;
      }
      if (!req.destroyed) req.destroy();
    });
  };
  const requestListener = (req: IncomingMessage, res: ServerResponse): void => {
    attachHttp2Timeout(req, res);
    httpHandler(req, res);
  };

  const server = await createNodeServer(requestListener, tls);

  server.timeout = sockTimeout;
  server.keepAliveTimeout = keepAliveTimeout;
  (server as Server & { headersTimeout: number }).headersTimeout = Math.max(keepAliveTimeout + 1_000, 60_000);
  (server as Server & { requestTimeout: number }).requestTimeout = sockTimeout;
  server.on('checkContinue', (req: IncomingMessage, res: ServerResponse) => {
    if (Number(req.headers['content-length']) > maxBodySize) {
      endJson(res, 413, 'Payload Too Large', req.httpVersionMajor === 2 ? undefined : { Connection: 'close' });
      if (req.httpVersionMajor === 2) {
        closeHttp2AfterResponseFinish(req, res);
      }
      return;
    }
    attachHttp2Timeout(req, res);
    res.writeContinue();
    httpHandler(req, res);
  });

  return new Promise((resolve, reject) => {
    const onStartupError = (error: Error): void => {
      deadlines.dispose();
      reject(normalizeStartupError(error, { port, host }));
    };
    server.once('error', onStartupError);

    const abortStartup = (error: unknown): void => {
      shedder?.stop();
      deadlines.dispose();
      server.close();
      reject(toError(error));
    };

    const onListening = (): void => {
      try {
      server.removeListener('error', onStartupError);
      server.on('error', (error: Error) => {
        if (onError) onError(error);
        else logger.error('Server error:', error);
      });

      app.start();
      if (options.loadShedding) {
        const obs = app.telemetryObserver;
        const shedOpts: LoadSheddingOptions =
          options.loadShedding === true ? {} : options.loadShedding;
        const userOnShed = shedOpts.onShed;
        const effectiveShedOpts: LoadSheddingOptions =
          obs !== undefined
            ? {
                ...shedOpts,
                onShed: (rawUrl: string, reason: 'eld' | 'rss') => {
                  const req = sheddingRequest;
                  const queryIndex = rawUrl.indexOf('?');
                  const shedCtx = {
                    method: req?.method ?? 'UNKNOWN',
                    path: queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex),
                    url: queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex),
                    status: 503,
                    get: () => undefined,
                    set: () => undefined,
                  } as unknown as Parameters<typeof obs.onRequestStart>[0];
                  const token = obs.onRequestStart(shedCtx, monotonicNowMs() * 1_000_000);
                  obs.onRequestEnd(token, 503, 0, 0, false);
                  userOnShed?.(rawUrl, reason);
                },
              }
            : shedOpts;
        shedder = createLoadShedder(effectiveShedOpts, totalMemBytes);
      }

      const addr = server.address();
      const addrObj = addr && typeof addr === 'object' ? addr : undefined;
      const actualHost = addrObj ? addrObj.address : host;
      const info = { port: addrObj ? addrObj.port : port, host: actualHost, hostname: actualHost };

      const shutdown = (effectiveTimeout: number): Promise<void> =>
        drainAndClose(server, app, effectiveTimeout, drainState, shedder?.stop, deadlines);
      const finishStartup = (): void => {
        onListen?.(info);
        resolve({
          server,
          port: info.port,
          host: actualHost,
          address: () => info,
          close: wireGracefulShutdown(gracefulShutdown, shutdownTimeout, shutdown),
        });
      };

      if (app.extensionCount > 0 && typeof app.notifyServed === 'function') {
        void app
          .notifyServed()
          .then(finishStartup)
          .catch(async (error: unknown) => {
            try {
              await shutdown(shutdownTimeout).catch((cleanupError: unknown) => {
                logger.error('Startup cleanup failed:', cleanupError);
              });
            } finally {
              reject(toError(error));
            }
          });
      } else {
        finishStartup();
      }
      } catch (error) {
        abortStartup(error);
      }
    };

    if (reusePort) {
      server.listen({ port, host, backlog: DEFAULT_LISTEN_BACKLOG, reusePort: true }, onListening);
    } else {
      server.listen(port, host, DEFAULT_LISTEN_BACKLOG, onListening);
    }
  });
}

export function listen(app: Application, port = 8080): Promise<ServerInstance> {
  return serve(app, {
    port,
    onListen: ({ port: p }) => {
      app.logger.info(`🚀 NextRush listening on http://localhost:${String(p)}`);
    },
  });
}

export { createNodeContext, NodeContext } from './context';

const _nodeConformance: ServerAdapter<Application, ServeOptions, ServerInstance> = {
  serve,
  createHandler,
};
void Object(_nodeConformance);

const _nodeContextFactory: AdapterContextFactory<
  [IncomingMessage, ServerResponse, NodeContextOptions?],
  NodeContext
> = createNodeContext;
void Object(_nodeContextFactory);
