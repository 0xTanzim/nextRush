import { NextRushError } from '@nextrush/errors';

type TelemetryModule = typeof import('@nextrush/telemetry');

let tel: TelemetryModule;

try {
  tel = await import('@nextrush/telemetry');
} catch (err) {
  throw new NextRushError(
    '[OBSERVE_TELEMETRY_PEER_MISSING] `nextrush/observe` requires `@nextrush/telemetry`. Install it with `pnpm add @nextrush/telemetry`.',
    { code: 'OBSERVE_TELEMETRY_PEER_MISSING', status: 500, cause: err },
  );
}

export const DEFAULT_IGNORE_ROUTES = tel.DEFAULT_IGNORE_ROUTES;
export const ObserveModule = tel.ObserveModule;
export const Tracer = tel.Tracer;
export const captureError = tel.captureError;
export const count = tel.count;
export const createNoopTracer = tel.createNoopTracer;
export const emitLog = tel.emitLog;
export const logContext = tel.logContext;
export const observe = tel.observe;
export const parseOtelEnv = tel.parseOtelEnv;
export const runBackground = tel.runBackground;
export const setContext = tel.setContext;
export const timing = tel.timing;
export const trace = tel.trace;
export const tracedFetch = tel.tracedFetch;
export const wrap = tel.wrap;

export type {
  ActiveSpan,
  AgentReport,
  CustomContext,
  LogCorrelation,
  MetricLabels,
  ObserveContextInput,
  ObserveEndpointsOption,
  ObserveHandle,
  ObserveOptions,
  ObserveRuntimePatch,
  ParsedOtelEnv,
  SpanAttributeKey,
  SpanAttributes,
  SpanExportRecord,
  SpanOptions,
  TelemetrySnapshot,
  TraceServicesConfig,
  TraceTimelineFrame,
} from '@nextrush/telemetry';
