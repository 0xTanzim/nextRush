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
