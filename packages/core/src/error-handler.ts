import { getErrorStatus, getHttpStatusMessage, NextRushError, resolveErrorCode } from '@nextrush/errors';
import type { Context, Logger } from '@nextrush/types';

export interface DefaultErrorOptions {
  logger: Logger;
  isProduction: boolean;
}

function describeThrown(value: unknown): string {
  try {
    return String(value);
  } catch {
    return 'Non-Error value thrown (not convertible to string)';
  }
}

export function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value !== 'object' || value === null) {
    return new Error(describeThrown(value), { cause: value });
  }
  const record = value as { message?: unknown; status?: unknown; code?: unknown };
  const message = typeof record.message === 'string' ? record.message : describeThrown(value);
  const error = new Error(message, { cause: value }) as Error & { status?: number; code?: string };
  if (typeof record.status === 'number') error.status = record.status;
  if (typeof record.code === 'string') error.code = record.code;
  return error;
}

export function writeDefaultErrorResponse(
  error: Error,
  ctx: Context,
  opts: DefaultErrorOptions
): void {
  const status = getErrorStatus(error);

  if (status >= 500 || !opts.isProduction) {
    opts.logger.error('Request error:', error);
  }

  ctx.status = status;

  if (error instanceof NextRushError) {
    ctx.json(error.toJSON());
    return;
  }

  const expose = status < 500;
  ctx.json({
    error: expose ? error.name : getHttpStatusMessage(status),
    message: expose ? error.message : 'Internal Server Error',
    code: resolveErrorCode(error, status),
    status,
  });
}
