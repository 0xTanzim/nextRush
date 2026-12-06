import type { Context, Middleware, Next } from '@nextrush/types';
import { SECURITY_AUDIT, type SecurityAuditVerdict } from '@nextrush/types';
import { HttpError, NextRushError, getHttpStatusMessage } from './base';
import { GENERIC_ERROR_CODE, resolveErrorCode } from './codes';
import { getErrorStatus } from './factory';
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
  const status = error instanceof HttpError ? error.status : 500;

  if (status >= 500) {
    console.error(`[ERROR] ${ctx.method} ${ctx.path}:`, error);
  } else {
    console.warn(`[WARN] ${ctx.method} ${ctx.path}: ${error.message}`);
  }
}

export function errorHandler(options: ErrorHandlerOptions = {}): Middleware {
  const { includeStack = false, isProduction = false, logger = defaultLogger, transform, handlers, validationErrorStatus } = options;

  if (validationErrorStatus !== undefined) {
    if (!Number.isInteger(validationErrorStatus) || validationErrorStatus < 400 || validationErrorStatus > 499) {
      throw new RangeError(
        `errorHandler(): validationErrorStatus must be an integer between 400 and 499. Received: ${String(validationErrorStatus)}.`
      );
    }
  }

  // Warn once per process rather than flooding logs on every request.
  let warnedIncludeStackInProduction = false;

  const handler: Middleware = async (ctx: Context, next: Next): Promise<void> => {
    try {
      await next();
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));

      logger(err, ctx);

      if (handlers) {
        for (const [ErrorType, handler] of handlers) {
          if (err instanceof ErrorType) {
            handler(err, ctx);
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

      if (transform) {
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

        if (expose && details) {
          body.details = details;
        }
      }

      if (includeStack && err.stack) {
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
          body.stack = err.stack.split('\n').map((line) => line.trim());
        }
      }

      ctx.json(body);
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

  return handler;
}

export function notFoundHandler(message = 'Not Found'): Middleware {
  return async (ctx: Context, next: Next): Promise<void> => {
    await next();
    if (!ctx.responded && ctx.status === 404) {
      ctx.json({
        error: 'NotFoundError',
        message,
        code: 'NOT_FOUND',
        status: 404,
      });
    }
  };
}

