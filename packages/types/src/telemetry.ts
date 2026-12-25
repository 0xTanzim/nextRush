import type {
  CompiledAppIR,
  GlobalStackStages,
  TelemetryIRPassResult,
} from './app-ir';
import type { Context } from './context';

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
