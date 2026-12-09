import {
  clsMiddleware,
  createClsStore,
  type ClsMiddleware,
  type ClsMiddlewareOptions,
  type ClsStore,
} from '@nextrush/cls';
import type { Context } from '@nextrush/types';

import { getLogCorrelation, getTraceContext } from '../core/endpoints';
import type { LogCorrelation, TraceContext } from '../core/types';

export interface TelemetryClsData extends Record<string, unknown> {
  traceContext?: TraceContext;
  traceId?: string;
  spanId?: string;
  traceFlags?: string;
}

export function createTelemetryClsStore(): ClsStore<TelemetryClsData> {
  return createClsStore<TelemetryClsData>();
}

export function createTelemetryClsMiddleware(
  store: ClsStore<TelemetryClsData>,
  options?: ClsMiddlewareOptions<Context>,
): ClsMiddleware<Context> {
  return clsMiddleware.slotted<TelemetryClsData, Context>(
    store,
    (ctx, scope) => {
      const traceCtx = getTraceContext(ctx);
      if (traceCtx) {
        scope.set('traceContext', traceCtx);
        scope.set('traceId', traceCtx.traceId);
        scope.set('spanId', traceCtx.spanId);
        scope.set('traceFlags', (traceCtx.traceFlags & 0xff).toString(16).padStart(2, '0'));
      }
    },
    options,
  );
}

export function getClsTraceContext(store: ClsStore<TelemetryClsData>): TraceContext | undefined {
  return store.get('traceContext');
}

export function getClsLogCorrelation(store: ClsStore<TelemetryClsData>): LogCorrelation | undefined {
  const traceCtx = store.get('traceContext');
  if (!traceCtx) return undefined;
  return {
    trace_id: traceCtx.traceId,
    span_id: traceCtx.spanId,
    trace_flags: (traceCtx.traceFlags & 0xff).toString(16).padStart(2, '0'),
  };
}

export { getLogCorrelation, getTraceContext };
