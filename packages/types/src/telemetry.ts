import type {
  CompiledAppIR,
  GlobalStackStages,
  TelemetryIRPassResult,
} from './app-ir';
import type { Context } from './context';

export const UNMATCHED_ROUTE_ID = 0;
export const DYNAMIC_OVERFLOW_ROUTE_ID = 1;

export const TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier');
export const CLASS_OBSERVED_KEY = Symbol.for('nr.classObserved');
export const MIDDLEWARE_NAME_KEY = Symbol.for('nr.mwName');
export const STREAM_OBSERVER_KEY = Symbol.for('nr.streamObs');
export const RAW_ABORTED_KEY = Symbol.for('nr.rawAborted');
export const RAW_SIGNAL_KEY = Symbol.for('nr.rawSignal');
export const RAW_CLOSE_TARGET_KEY = Symbol.for('nr.rawCloseTarget');
export const INGRESS_TIME_KEY = Symbol.for('nr.ingressMs');
export const TIMED_OUT_KEY = Symbol.for('nr.timedOut');
export const CAUGHT_ERROR_KEY = Symbol.for('nr.caughtError');
export const UNTRACEABLE_TRACE_ID = '00000000000000000000000000000000';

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
  onMetricSnapshot?(snapshot: unknown): void;
  onProfile?(profile: unknown): void;
  irPass?(
    ir: CompiledAppIR,
    observer: TelemetryObserver,
    stackStages?: GlobalStackStages
  ): TelemetryIRPassResult;
  shutdown?(): Promise<void>;
  flush?(): Promise<void>;
  mountEndpoints?(app: unknown): void;
  runInContext?<T>(token: unknown, run: () => T): T;
  emitLog?(
    level: string,
    message: string,
    attrs?: Readonly<Record<string, string | number | boolean>>
  ): void;
  onRequestEnd(
    token: unknown,
    statusCode: number,
    reqBytes: number,
    resBytes: number,
    aborted: boolean,
    error?: unknown
  ): void;
}

export interface TelemetryCarrier {
  readonly observer: TelemetryObserver;
  readonly token: unknown;
  readonly startMs: number;
  owned: boolean;
  finalized: boolean;
  claimOwnership(): void;
  releaseOwnership?(): void;
  finalize(aborted: boolean, error?: unknown, statusOverride?: number, resBytes?: number): void;
}
