import {
  MIDDLEWARE_META,
  RESOLVED_PROMISE,
  SECURITY_AUDIT,
  type Context,
  type Middleware,
  type Next,
  type SecurityAuditVerdict,
} from '@nextrush/types';
import { HttpError, NextRushError, getHttpStatusMessage } from './base';
import { GENERIC_ERROR_CODE, resolveErrorCode } from './codes';
import { getErrorStatus, toError } from './coerce';
import { ValidationError } from './validation';

export interface ErrorHandlerOptions {
  includeStack?: boolean;
  validationErrorStatus?: number;
  isProduction?: boolean;
  logger?: (error: Error, ctx: Context) => void;
  transform?: (error: Error, ctx: Context) => Record<string, unknown>;
  handlers?: Map<new (...args: unknown[]) => Error, (error: Error, ctx: Context) => void>;
}

function defaultLogger(error: Error, ctx: Context): void {
  const status = error instanceof NextRushError ? error.status : 500;

  if (status >= 500) {
    console.error(`[ERROR] ${ctx.method} ${ctx.path}:`, error);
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
    validationErrorStatus,
  } = options;

  if (validationErrorStatus !== undefined) {
    if (
      !Number.isInteger(validationErrorStatus) ||
      validationErrorStatus < 400 ||
      validationErrorStatus > 499
    ) {
      throw new RangeError(
        `errorHandler(): validationErrorStatus must be an integer between 400 and 499. Received: ${String(validationErrorStatus)}.`
      );
    }
  }

  const handlerList = handlers ? Array.from(handlers.entries()) : undefined;
  let warnedIncludeStackInProduction = false;

  function handleCaught(ctx: Context, error: unknown): void {
    const err = toError(error);
    logger(err, ctx);

    if (handlerList !== undefined) {
      for (let i = 0; i < handlerList.length; i++) {
        const entry = handlerList[i]!;
        if (err instanceof entry[0]) {
          entry[1](err, ctx);
          return;
        }
      }
    }

    let status = 500;
    let expose = false;
    let code: string = GENERIC_ERROR_CODE;
    let details: Record<string, unknown> | undefined;

    if (err instanceof HttpError || err instanceof NextRushError) {
      status = err.status;
      expose = err.expose;
      code = err.code;
      details = err.details;

      if (
        err instanceof ValidationError &&
        validationErrorStatus !== undefined &&
        err.status === 400
      ) {
        status = validationErrorStatus;
      }
    } else {
      status = getErrorStatus(err);
      expose = status < 500;
      code = resolveErrorCode(err, status);
    }

    ctx.status = status;

    let body: Record<string, unknown>;
    if (transform !== undefined) {
      body = transform(err, ctx);
    } else if (err instanceof NextRushError) {
      body = err.toJSON();
      if (err instanceof ValidationError && status !== err.status) {
        body = { ...body, status };
      }
    } else {
      body = {
        error: expose ? err.name : getHttpStatusMessage(status),
        message: expose ? err.message : 'Internal Server Error',
        code,
        status,
      };
      if (expose && details !== undefined) {
        body.details = details;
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
      if (res === RESOLVED_PROMISE || res === undefined) return RESOLVED_PROMISE;
      if (typeof (res as PromiseLike<void>).then === 'function') {
        return (res as Promise<void>).then(undefined, (error: unknown) => {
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

function sendNotFound(ctx: Context, message: string): void {
  if (!ctx.responded && ctx.status === 404) {
    ctx.json({
      error: 'NotFoundError',
      message,
      code: 'NOT_FOUND',
      status: 404,
    });
  }
}

export function notFoundHandler(message = 'Not Found'): Middleware {
  const mw: Middleware = (ctx: Context, next: Next): Promise<void> => {
    const res = next();
    if (res === RESOLVED_PROMISE || res === undefined) {
      sendNotFound(ctx, message);
      return RESOLVED_PROMISE;
    }
    if (typeof (res as PromiseLike<void>).then === 'function') {
      return (res as Promise<void>).then(() => {
        sendNotFound(ctx, message);
      });
    }
    sendNotFound(ctx, message);
    return RESOLVED_PROMISE;
  };
  Object.defineProperty(mw, MIDDLEWARE_META, {
    value: { name: 'notFoundHandler', category: 'error-handling' },
    enumerable: false,
  });
  return mw;
}
