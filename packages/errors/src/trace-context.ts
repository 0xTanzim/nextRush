import { TELEMETRY_CARRIER_KEY, TELEMETRY_CONTEXT_KEY, UNTRACEABLE_TRACE_ID } from '@nextrush/types';

function readTraceIdFromUnknown(raw: unknown): string | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const direct = (raw as { traceId?: unknown }).traceId;
  if (typeof direct === 'string' && direct.length > 0 && direct !== UNTRACEABLE_TRACE_ID) {
    return direct;
  }
  const materialize = (raw as { materialize?: () => { traceId?: unknown } | undefined }).materialize;
  if (typeof materialize === 'function') {
    const materialized = materialize.call(raw);
    if (
      materialized !== undefined &&
      typeof materialized === 'object' &&
      typeof materialized.traceId === 'string' &&
      materialized.traceId.length > 0 &&
      materialized.traceId !== UNTRACEABLE_TRACE_ID
    ) {
      return materialized.traceId;
    }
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

  const fromContext = readTraceIdFromUnknown(rec[TELEMETRY_CONTEXT_KEY]);
  if (fromContext !== undefined) return fromContext;

  const legacy = Symbol.for('nr.telemetryContext');
  return readTraceIdFromUnknown(rec[legacy]);
}
