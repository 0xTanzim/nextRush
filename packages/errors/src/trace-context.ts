const TELEMETRY_CONTEXT_KEY = Symbol.for('nr.telemetryContext');

export function readActiveTraceId(ctx: object): string | undefined {
  const raw = (ctx as Partial<Record<symbol, unknown>>)[TELEMETRY_CONTEXT_KEY];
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
