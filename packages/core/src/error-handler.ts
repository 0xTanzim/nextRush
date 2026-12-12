import {
  getErrorStatus,
  readActiveTraceId,
  toErrorEnvelope,
  toError,
} from '@nextrush/errors';
import type { Context, Logger } from '@nextrush/types';
export { toError };

export interface DefaultErrorOptions {
  logger: Logger;
  isProduction: boolean;
}

const MAX_JSON_SAFE_DEPTH = 8;

function toJsonSafe(
  value: unknown,
  seen: object[] = [],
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
  if (seen.includes(subject)) return '[Circular]';
  seen.push(subject);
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
      const len = subject.length;
      const out: unknown[] = new Array(len);
      for (let i = 0; i < len; i++) {
        if (i in subject) out[i] = toJsonSafe(subject[i], seen, depth + 1) ?? null;
      }
      return out;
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
    seen.pop();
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
  const body = toErrorEnvelope(error, {
    isProduction: opts.isProduction,
    traceId: readActiveTraceId(ctx),
  });
  ctx.json(toJsonSafe(body));
}
