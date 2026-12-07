import {
  getErrorStatus,
  getHttpStatusMessage,
  NextRushError,
  resolveErrorCode,
  toError,
  unwrapErrorChain,
} from '@nextrush/errors';
import type { Context, Logger } from '@nextrush/types';

export { toError };

export interface DefaultErrorOptions {
  logger: Logger;
  isProduction: boolean;
}

const TELEMETRY_CONTEXT_KEY = Symbol.for('nr.telemetryContext');

function readActiveTraceId(ctx: Context): string | undefined {
  const raw = (ctx as unknown as Partial<Record<symbol, unknown>>)[TELEMETRY_CONTEXT_KEY];
  if (raw === null || typeof raw !== 'object') return undefined;
  const direct = (raw as { traceId?: unknown }).traceId;
  if (typeof direct === 'string' && direct.length > 0) return direct;
  const materialize = (raw as { materialize?: () => { traceId?: unknown } | undefined }).materialize;
  if (typeof materialize === 'function') {
    const materialized = materialize.call(raw);
    if (
      materialized !== null &&
      materialized !== undefined &&
      typeof materialized === 'object' &&
      typeof materialized.traceId === 'string' &&
      materialized.traceId.length > 0
    ) {
      return materialized.traceId;
    }
  }
  return undefined;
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
  const traceId = readActiveTraceId(ctx);

  if (error instanceof NextRushError) {
    const body = error.toJSON();
    if (traceId !== undefined && body.traceId === undefined) {
      body.traceId = traceId;
    }
    ctx.json(body);
    return;
  }

  const expose = status < 500;
  const body: Record<string, unknown> = {
    error: expose ? error.name : getHttpStatusMessage(status),
    message: expose ? error.message : 'Internal Server Error',
    code: resolveErrorCode(error, status),
    status,
  };
  if (traceId !== undefined) {
    body.traceId = traceId;
  }
  if (expose && error.cause !== undefined) {
    const causeChain = unwrapErrorChain(error.cause);
    if (causeChain.length > 0) {
      body.causeChain = causeChain;
    }
  }
  ctx.json(body);
}
