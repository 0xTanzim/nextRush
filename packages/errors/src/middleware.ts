import type { Context, Middleware, Next, SecurityAuditVerdict } from '@nextrush/types';
import { MIDDLEWARE_META, RESOLVED_PROMISE, SECURITY_AUDIT } from '@nextrush/stage-meta';
import { HttpError, NextRushError } from './base';
import { getErrorStatus, toError } from './coerce';
import { toErrorEnvelope } from './envelope';
import { CAUGHT_ERROR_KEY } from './structured';
import { readActiveRequestId, readActiveTraceId } from './trace-context';
import { ValidationError } from './validation';

export interface ErrorHandlerOptions {
  includeStack?: boolean;
  validationErrorStatus?: number;
  logMinStatus?: number;
  isProduction?: boolean;
  logger?: (error: Error, ctx: Context) => void;
  transform?: (error: Error, ctx: Context) => Record<string, unknown>;
  handlers?: Map<abstract new (...args: never[]) => Error, (error: Error, ctx: Context) => void>;
  mapError?: (error: Error, ctx: Context) => Error | undefined;
}

export interface NotFoundHandlerOptions {
  message?: string;
  render?: (ctx: Context) => unknown;
}

function defaultLogger(error: Error, ctx: Context, isProduction = false): void {
  const status = error instanceof NextRushError ? error.status : 500;

  if (status >= 500) {
    if (isProduction) {
      console.error(`[ERROR] ${ctx.method} ${ctx.path}: Internal Server Error`);
    } else {
      console.error(`[ERROR] ${ctx.method} ${ctx.path}:`, error);
    }
  } else {
    console.warn(`[WARN] ${ctx.method} ${ctx.path}: ${error.message}`);
  }
}

function splitTrimmedStack(stack: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (let i = 0; i <= stack.length; i++) {
    if (i === stack.length || stack.charCodeAt(i) === 10) {
      lines.push(stack.slice(start, i).trim());
      start = i + 1;
    }
  }
  return lines;
}

export function errorHandler(options: ErrorHandlerOptions = {}): Middleware {
  const {
    includeStack = false,
    isProduction = false,
    logger = defaultLogger,
    transform,
    handlers,
    mapError,
    validationErrorStatus,
    logMinStatus,
  } = options;

  if (validationErrorStatus !== undefined) {
    if (
      !Number.isInteger(validationErrorStatus) ||
      validationErrorStatus < 400 ||
      validationErrorStatus > 499
    ) {
      // ax-allow: web-spec
      throw new RangeError(
        `errorHandler(): validationErrorStatus must be an integer between 400 and 499. Received: ${String(validationErrorStatus)}.`
      );
    }
  }

  if (logMinStatus !== undefined) {
    if (!Number.isInteger(logMinStatus) || logMinStatus < 100 || logMinStatus > 599) {
      // ax-allow: web-spec
      throw new RangeError(
        `errorHandler(): logMinStatus must be an integer between 100 and 599. Received: ${String(logMinStatus)}.`
      );
    }
  }

  const handlerList = handlers ? Array.from(handlers.entries()) : undefined;
  let warnedIncludeStackInProduction = false;

  function handleCaught(ctx: Context, error: unknown): void {
    const originalErr = toError(error);
    (ctx as unknown as Record<symbol, unknown>)[CAUGHT_ERROR_KEY] = originalErr;

    let err = originalErr;
    if (mapError !== undefined) {
      try {
        const mapped = mapError(originalErr, ctx);
        if (mapped !== undefined) {
          err = toError(mapped);
        }
      } catch (mapErr) {
        err = toError(mapErr);
      }
    }

    let status: number;
    if (err instanceof HttpError || err instanceof NextRushError) {
      status = err.status;
      if (
        err instanceof ValidationError &&
        validationErrorStatus !== undefined &&
        err.status === 400
      ) {
        status = validationErrorStatus;
      }
    } else {
      status = getErrorStatus(err);
    }

    if (logMinStatus === undefined || status >= logMinStatus) {
      if (logger === defaultLogger) {
        defaultLogger(err, ctx, isProduction);
      } else {
        logger(err, ctx);
      }
    }

    if (ctx.responded) {
      return;
    }

    if (handlerList !== undefined) {
      for (const entry of handlerList) {
        if (err instanceof entry[0]) {
          entry[1](err, ctx);
          return;
        }
      }
    }

    ctx.status = status;

    let body: Record<string, unknown>;
    if (transform !== undefined) {
      body = transform(err, ctx);
    } else {
      body = { ...toErrorEnvelope(err, { isProduction, traceId: readActiveTraceId(ctx) }) };
      if (err instanceof ValidationError && status !== err.status) {
        body.status = status;
      }
      if (body.requestId === undefined) {
        const reqId = readActiveRequestId(ctx);
        if (reqId !== undefined) body.requestId = reqId;
      }
    }

    if (includeStack && err.stack !== undefined) {
      // Fail closed: never emit stack traces in production.
      if (isProduction) {
        if (!warnedIncludeStackInProduction) {
          warnedIncludeStackInProduction = true;
          console.warn(
            '[@nextrush/errors] includeStack: true was ignored because isProduction is true. ' +
              'Stack traces are never emitted in production regardless of configuration.'
          );
        }
      } else {
        body.stack = splitTrimmedStack(err.stack);
      }
    }

    ctx.json(body);
  }

  const handler: Middleware = (ctx: Context, next: Next): Promise<void> => {
    try {
      const res = next();
      if (res === RESOLVED_PROMISE || (res as unknown) === undefined) return RESOLVED_PROMISE;
      if (typeof (res as PromiseLike<void>).then === 'function') {
        return (res).then(undefined, (error: unknown) => {
          handleCaught(ctx, error);
        });
      }
      return RESOLVED_PROMISE;
    } catch (error: unknown) {
      handleCaught(ctx, error);
      return RESOLVED_PROMISE;
    }
  };

  function auditVerdict(): SecurityAuditVerdict {
    if (includeStack && !isProduction) {
      return {
        level: 'warn',
        message:
          'errorHandler({ includeStack: true }) was constructed without isProduction — the ' +
          'per-request guard that ignores includeStack in production never fires unless ' +
          "isProduction is explicitly threaded through (e.g. isProduction: app.isProduction). " +
          'Wire it, or this instance will leak stack traces in production.',
      };
    }
    return { level: 'ok' };
  }

  Object.defineProperty(handler, SECURITY_AUDIT, {
    value: auditVerdict,
    enumerable: false,
  });
  Object.defineProperty(handler, MIDDLEWARE_META, {
    value: { name: 'errorHandler', category: 'error-handling' },
    enumerable: false,
  });

  return handler;
}

function hasResponded(ctx: Context): boolean {
  return ctx.responded;
}

function sendNotFound(
  ctx: Context,
  message: string,
  render?: (ctx: Context) => unknown
): void {
  if (!ctx.responded && ctx.status === 404) {
    if (render !== undefined) {
      const rendered = render(ctx);
      if (rendered !== undefined && !hasResponded(ctx)) {
        ctx.json(rendered);
      }
      return;
    }
    const payload: Record<string, unknown> = {
      schema: 'nextrush.error.v1',
      error: 'NotFoundError',
      message,
      code: 'NOT_FOUND',
      status: 404,
      traceId: readActiveTraceId(ctx),
    };
    const reqId = readActiveRequestId(ctx);
    if (reqId !== undefined) {
      payload.requestId = reqId;
    }
    ctx.json(payload);
  }
}

export function notFoundHandler(messageOrOptions: string | NotFoundHandlerOptions = 'Not Found'): Middleware {
  const message =
    typeof messageOrOptions === 'string'
      ? messageOrOptions
      : (messageOrOptions.message ?? 'Not Found');
  const render = typeof messageOrOptions === 'string' ? undefined : messageOrOptions.render;
  const mw: Middleware = (ctx: Context, next: Next): Promise<void> => {
    const res = next();
    if (res === RESOLVED_PROMISE || (res as unknown) === undefined) {
      sendNotFound(ctx, message, render);
      return RESOLVED_PROMISE;
    }
    if (typeof (res as PromiseLike<void>).then === 'function') {
      return (res).then(() => {
        sendNotFound(ctx, message, render);
      });
    }
    sendNotFound(ctx, message, render);
    return RESOLVED_PROMISE;
  };
  Object.defineProperty(mw, MIDDLEWARE_META, {
    value: { name: 'notFoundHandler', category: 'error-handling' },
    enumerable: false,
  });
  return mw;
}
