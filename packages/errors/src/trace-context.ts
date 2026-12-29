import { TELEMETRY_CARRIER_KEY } from '@nextrush/stage-meta';
import { UNTRACEABLE_TRACE_ID } from './structured';

function readTraceIdFromUnknown(raw: unknown): string | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  let direct = (raw as { traceId?: unknown }).traceId;
  const materialize = (raw as { materialize?: () => { traceId?: unknown } | undefined }).materialize;
  if ((typeof direct !== 'string' || direct.length === 0) && typeof materialize === 'function') {
    direct = materialize.call(raw)?.traceId;
  }
  if (typeof direct === 'string' && direct.length > 0 && direct !== UNTRACEABLE_TRACE_ID) {
    return direct;
  }
  return undefined;
}

export const MAX_CORRELATION_ID_LENGTH = 128;

export function isSafeCorrelationId(value: string): boolean {
  if (value.length === 0 || value.length > MAX_CORRELATION_ID_LENGTH) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  return true;
}

export function readActiveRequestId(ctx: object, stateKey = 'requestId'): string | undefined {
  const state = (ctx as { state?: unknown }).state;
  if (state === null || typeof state !== 'object') return undefined;
  if (!Object.hasOwn(state, stateKey)) return undefined;
  const val = (state as Record<string, unknown>)[stateKey];
  return typeof val === 'string' && isSafeCorrelationId(val) ? val : undefined;
}

export function readActiveTraceId(ctx: object): string | undefined {
  const rec = ctx as Partial<Record<symbol, unknown>>;
  const carrier = rec[TELEMETRY_CARRIER_KEY];
  if (carrier !== null && typeof carrier === 'object') {
    const token = (carrier as { token?: unknown }).token;
    if (token !== null && typeof token === 'object') {
      const fromToken = readTraceIdFromUnknown((token as { traceCtx?: unknown }).traceCtx);
      if (fromToken !== undefined) return fromToken;
    }
  }
  return undefined;
}
