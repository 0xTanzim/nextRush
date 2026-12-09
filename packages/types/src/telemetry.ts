import type { Context } from './context';

export const UNMATCHED_ROUTE_ID = 0;
export const DYNAMIC_OVERFLOW_ROUTE_ID = 1;

export const TELEMETRY_CONTEXT_KEY = Symbol.for('nr.telemetry');
export const MIDDLEWARE_NAME_KEY = Symbol.for('nr.mwName');
export const STREAM_OBSERVER_KEY = Symbol.for('nr.streamObs');

export interface RouteTelemetryMeta {
  readonly routeId: number;
  readonly routePattern: string;
  readonly methodId: number;
}

export type PipelineStage =
  | 'adapter.ingress'
  | 'middleware'
  | 'router.match'
  | 'class.guard'
  | 'class.validate'
  | 'class.interceptor.before'
  | 'class.service'
  | 'handler'
  | 'class.interceptor.after'
  | 'class.filter'
  | 'class.onRequestEnd'
  | 'stream.firstChunk'
  | 'adapter.flush';

export interface StageStartOptions {
  readonly kind?: 'INTERNAL' | 'SERVER' | 'CLIENT';
  readonly attributes?: Readonly<Record<string, string | number | boolean>>;
}

export interface TelemetryObserver {
  onRequestStart(ctx: Context, startNs: number): unknown;
  onRouteMatched?(token: unknown, routeId: number, routePattern: string, methodId: number): void;
  onStageStart?(
    token: unknown,
    stage: PipelineStage,
    name: string,
    options?: StageStartOptions
  ): unknown;
  onStageEnd?(token: unknown, stageToken: unknown, error?: unknown): void;
  onMetricRecord?(
    name: string,
    value: number,
    kind: 'counter' | 'histogram',
    labels?: Readonly<Record<string, string | number | boolean>>,
    meta?: { readonly unit?: string; readonly description?: string }
  ): void;
  onStreamFirstToken?(token: unknown, ttftMs: number): void;
  onStreamTokens?(token: unknown, count: number): void;
  onRequestEnd(
    token: unknown,
    statusCode: number,
    reqBytes: number,
    resBytes: number,
    aborted: boolean,
    error?: unknown
  ): void;
}
