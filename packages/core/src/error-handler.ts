import { getErrorStatus, getHttpStatusMessage, NextRushError, resolveErrorCode } from '@nextrush/errors';
import type { Context, Logger } from '@nextrush/types';

export interface DefaultErrorOptions {
  logger: Logger;
  isProduction: boolean;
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
