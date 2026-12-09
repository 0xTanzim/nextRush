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

const MAX_JSON_SAFE_DEPTH = 8;

function toJsonSafe(
  value: unknown,
  seen = new WeakSet<object>(),
  depth = 0,
): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value === null) return null;
  const kind = typeof value;
  if (kind === 'string' || kind === 'boolean') return value;
  if (kind === 'number') return Number.isFinite(value) ? value : null;
  if (kind === 'undefined' || kind === 'function' || kind === 'symbol') return undefined;
  if (depth >= MAX_JSON_SAFE_DEPTH) return '[MaxDepth]';

  const subject = value as object;
  if (seen.has(subject)) return '[Circular]';
  seen.add(subject);
  try {
    const toJSON = (subject as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === 'function') {
      try {
        return toJsonSafe((toJSON as () => unknown).call(subject), seen, depth + 1);
      } catch {
        return '[Unserializable]';
      }
    }
    if (Array.isArray(subject)) {
      return subject.map((item) => toJsonSafe(item, seen, depth + 1) ?? null);
    }
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(subject)) {
      try {
        const safe = toJsonSafe((subject as Record<string, unknown>)[key], seen, depth + 1);
        if (safe !== undefined) out[key] = safe;
      } catch {
        out[key] = '[Unserializable]';
      }
    }
    return out;
  } finally {
    seen.delete(subject);
  }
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
    ctx.json(toJsonSafe(body));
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
  ctx.json(toJsonSafe(body));
}
