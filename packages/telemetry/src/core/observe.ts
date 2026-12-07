import type { Middleware, RouteHandler, TelemetryObserver } from '@nextrush/types';

import { createTracedFetch } from './endpoints';
import { TelemetryConfigError, isProductionEnvironment } from './errors';
import {
  TELEMETRY_INTERNAL_KEY,
  computeErrorFingerprint,
  createTelemetry,
  decrementSampledTraceCount,
  getActiveSpanRef,
  getAmbientObserveHandle,
  incrementSampledTraceCount,
  isSampledTraceActive,
  runInAmbientSpanContext,
  type TelemetryInternalApi,
} from './telemetry';
import type {
  ActiveSpan,
  BaggagePolicy,
  CardinalityOptions,
  CorrelatedLogRecord,
  EndpointAuthOptions,
  FetchLike,
  FlushResult,
  IgnoreRule,
  LogCorrelation,
  MetricLabels,
  ObserveRuntimePatch,
  RedactionOptions,
  RequestUserContext,
  SpanLimitsOptions,
  SpanOptions,
  TelemetryInstance,
  TelemetryOptions,
  TelemetrySink,
  TelemetrySnapshot,
  TenantTier,
  TraceTimelineFrame,
} from './types';
import { generateSpanId, generateTraceId } from './w3c-codec';

export type SpanAttributeKey =
  | 'db.system'
  | 'db.operation.name'
  | 'db.collection.name'
  | 'gen_ai.system'
  | 'gen_ai.request.model'
  | 'messaging.system'
  | 'cache.hit'
  | (string & {});

export type SpanAttributes = Readonly<Partial<Record<SpanAttributeKey, string | number | boolean>>>;

export interface CustomContext {
  readonly [key: string]: string | number | boolean | undefined;
}

export type ObserveContextInput = RequestUserContext & {
  readonly attributes?: Readonly<Record<string, string | number | boolean>> & CustomContext;
};

export type TraceServicesConfig =
  | boolean
  | {
      readonly include?: readonly ((new (...args: never[]) => unknown) | RegExp | ((ctor: new (...args: never[]) => unknown) => boolean))[];
      readonly exclude?: readonly ((new (...args: never[]) => unknown) | RegExp | ((ctor: new (...args: never[]) => unknown) => boolean))[];
    };

export interface ObserveEndpointsOption extends EndpointAuthOptions {
  readonly metrics?: boolean;
  readonly traces?: boolean;
  readonly replayBufferSize?: number;
}

export interface ObserveOptions {
  readonly service?: string;
  readonly namespace?: string;
  readonly version?: string;
  readonly release?: string;
  readonly commitSha?: string;
  readonly instanceId?: string;
  readonly environment?: string;
  readonly exportTo?: string;
  readonly tracesUrl?: string;
  readonly metricsUrl?: string;
  readonly logsUrl?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly protocol?: 'auto' | 'http/protobuf' | 'http/json';
  readonly sample?: number;
  readonly slowMs?: number;
  readonly captureErrors?: boolean;
  readonly errorSampleCapPerSec?: number;
  readonly ignore?: readonly IgnoreRule[];
  readonly traceServices?: TraceServicesConfig;
  readonly wideEvents?: 'sampled' | 'errors' | 'all' | false;
  readonly limits?: SpanLimitsOptions;
  readonly redact?: RedactionOptions;
  readonly baggage?: BaggagePolicy;
  readonly cardinality?: CardinalityOptions & {
    readonly alwaysSampleTiers?: readonly TenantTier[];
  };
  readonly endpoints?: 'dev' | false | ObserveEndpointsOption;
  readonly metricsIntervalMs?: number;
  readonly sinks?: readonly TelemetrySink[];
  readonly profiler?: unknown;
  readonly sourceContext?: false | ((stack: string) => Readonly<Record<string, string | number | boolean>> | undefined);
  readonly advanced?: Partial<TelemetryOptions>;
}

export interface ParsedOtelEnv {
  readonly serviceName?: string;
  readonly endpoint?: string;
  readonly tracesUrl?: string;
  readonly metricsUrl?: string;
  readonly logsUrl?: string;
  readonly headers?: Record<string, string>;
  readonly protocol?: 'http/protobuf' | 'http/json';
  readonly resourceAttributes?: Record<string, string>;
  readonly sampleRatio?: number;
  readonly disabled?: boolean;
  readonly denoNativeOtel?: boolean;
}

export interface AgentReport {
  readonly schema: 'nextrush.agent-report.v1';
  readonly service: TelemetrySnapshot['service'];
  readonly capturedAt: string;
  readonly summary: {
    readonly inFlight: number;
    readonly activeRoutes: number;
    readonly droppedSpans: number;
    readonly errorStormThrottled: number;
    readonly cardinalityOverflows: number;
  };
  readonly routes: TelemetrySnapshot['routes'];
  readonly recentTraces: readonly TraceTimelineFrame[];
  readonly hints: readonly string[];
}

export const DEFAULT_IGNORE_ROUTES: readonly IgnoreRule[] = Object.freeze([
  '/_nextrush/*',
  '/health',
  '/healthz',
  '/ready',
  '/readyz',
  '/favicon.ico',
]);

const OBSERVE_HANDLE_KEY = Symbol.for('nr.observeHandle');
const OBSERVE_TRACER_CLASS_KEY = Symbol.for('nr.observeTracerClass');
const OBSERVE_TRACE_SERVICES_KEY = Symbol.for('nr.observeTraceServices');
const OBSERVE_SAMPLED_CHECK_KEY = Symbol.for('nr.observeIsSampled');
const OBSERVE_RUN_SYNC_SPAN_KEY = Symbol.for('nr.observeRunSyncSpan');
const OBSERVE_MODULE_HANDLE_KEY = Symbol.for('nr.observeModuleHandle');
const TELEMETRY_MOUNT_ENDPOINTS_KEY = Symbol.for('nr.telemetryMountEndpoints');

function readEnv(key: string): string | undefined {
  const g = globalThis as unknown as {
    process?: { env?: Record<string, string | undefined> };
    Deno?: { env?: { get?: (k: string) => string | undefined } };
  };
  if (g.process?.env !== undefined) {
    return g.process.env[key];
  }
  try {
    return g.Deno?.env?.get?.(key);
  } catch {
    return undefined;
  }
}

function parseKeyValuePairs(raw: string | undefined, decodeValues: boolean): Record<string, string> | undefined {
  if (!raw || raw.trim().length === 0) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const part of raw.split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const rawVal = part.slice(eq + 1).trim();
    if (!k) continue;
    let v = rawVal;
    if (decodeValues) {
      try {
        v = decodeURIComponent(rawVal);
      } catch {
        v = rawVal;
      }
    }
    out[k] = v;
    count += 1;
  }
  return count > 0 ? out : undefined;
}

function nonEmpty(val: string | undefined): string | undefined {
  return val !== undefined && val.length > 0 ? val : undefined;
}

export function parseOtelEnv(envReader: (key: string) => string | undefined = readEnv): ParsedOtelEnv {
  const serviceName = nonEmpty(envReader('OTEL_SERVICE_NAME'));
  const endpoint = nonEmpty(envReader('OTEL_EXPORTER_OTLP_ENDPOINT'));
  const tracesUrl = nonEmpty(envReader('OTEL_EXPORTER_OTLP_TRACES_ENDPOINT'));
  const metricsUrl = nonEmpty(envReader('OTEL_EXPORTER_OTLP_METRICS_ENDPOINT'));
  const logsUrl = nonEmpty(envReader('OTEL_EXPORTER_OTLP_LOGS_ENDPOINT'));
  const headers = parseKeyValuePairs(envReader('OTEL_EXPORTER_OTLP_HEADERS'), true);
  const resourceAttributes = parseKeyValuePairs(envReader('OTEL_RESOURCE_ATTRIBUTES'), true);
  const rawProto = envReader('OTEL_EXPORTER_OTLP_PROTOCOL')?.trim().toLowerCase();
  const protocol: 'http/protobuf' | 'http/json' | undefined =
    rawProto === 'http/json' ? 'http/json' : rawProto === 'http/protobuf' ? 'http/protobuf' : undefined;

  const samplerName = envReader('OTEL_TRACES_SAMPLER')?.trim().toLowerCase();
  const samplerArg = envReader('OTEL_TRACES_SAMPLER_ARG')?.trim();
  let sampleRatio: number | undefined;
  if (samplerName === 'always_on' || samplerName === 'parentbased_always_on') {
    sampleRatio = 1;
  } else if (samplerName === 'always_off' || samplerName === 'parentbased_always_off') {
    sampleRatio = 0;
  } else if (
    (samplerName === 'traceidratio' || samplerName === 'parentbased_traceidratio') &&
    samplerArg !== undefined
  ) {
    const parsed = Number.parseFloat(samplerArg);
    if (Number.isFinite(parsed)) sampleRatio = parsed;
  }

  const disabled = envReader('OTEL_SDK_DISABLED')?.trim().toLowerCase() === 'true';
  const denoNativeOtel = envReader('OTEL_DENO')?.trim().toLowerCase() === 'true';

  return {
    ...(serviceName !== undefined ? { serviceName } : {}),
    ...(endpoint !== undefined ? { endpoint } : {}),
    ...(tracesUrl !== undefined ? { tracesUrl } : {}),
    ...(metricsUrl !== undefined ? { metricsUrl } : {}),
    ...(logsUrl !== undefined ? { logsUrl } : {}),
    ...(headers !== undefined ? { headers } : {}),
    ...(protocol !== undefined ? { protocol } : {}),
    ...(resourceAttributes !== undefined ? { resourceAttributes } : {}),
    ...(sampleRatio !== undefined ? { sampleRatio } : {}),
    ...(disabled ? { disabled } : {}),
    ...(denoNativeOtel ? { denoNativeOtel } : {}),
  };
}

function generateInstanceId(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `inst_${generateTraceId().slice(0, 16)}`;
}

function isSpanOptionsObj(value: unknown): value is SpanOptions {
  if (typeof value !== 'object' || value === null) return false;
  return 'kind' in value || 'attributes' in value || 'links' in value || 'ctx' in value;
}

function normalizeSpanOptions(attrsOrOpts?: SpanAttributes | SpanOptions): SpanOptions | undefined {
  if (attrsOrOpts === undefined) return undefined;
  if (isSpanOptionsObj(attrsOrOpts)) return attrsOrOpts;
  const clean: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(attrsOrOpts)) {
    if (v !== undefined) clean[k] = v;
  }
  return { attributes: clean };
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as PromiseLike<T>).then === 'function'
  );
}

export abstract class Tracer {
  abstract trace<T>(
    name: string,
    fn: (span: ActiveSpan) => T,
    attrsOrOpts?: SpanAttributes | SpanOptions,
  ): T;
  abstract wrap<T extends (...args: never[]) => unknown>(fn: T, name?: string): T;
  abstract wrap<T extends Record<string, unknown>>(namespace: string, target: T): T;
  abstract readonly fetch: FetchLike;
  abstract captureError(error: unknown, tags?: Readonly<Record<string, string | number | boolean>>): string;
  abstract setContext(context: ObserveContextInput): void;
  abstract logContext(): LogCorrelation | undefined;
  abstract emitLog(
    level: CorrelatedLogRecord['severityText'],
    message: string,
    attributes?: Readonly<Record<string, string | number | boolean>>,
  ): void;
  abstract count(name: string, value?: number, labels?: MetricLabels): void;
  abstract timing(name: string, durationMs: number, labels?: MetricLabels): void;
  abstract runBackground<T>(name: string, fn: (span: ActiveSpan) => T): T;
  abstract getRecentTraces(limit?: number): readonly TraceTimelineFrame[];
  abstract toAgentReport(limit?: number): AgentReport;
}

export interface ObserveHandle extends Tracer {
  readonly observer: TelemetryObserver;
  readonly telemetry: TelemetryInstance;
  middleware(): Middleware;
  snapshot(): TelemetrySnapshot;
  toPrometheus(): string;
  configure(patch: ObserveRuntimePatch): void;
  flush(timeoutMs?: number): Promise<FlushResult>;
  shutdown(): Promise<void>;
}

const NOOP_SPAN: ActiveSpan = {
  traceId: '00000000000000000000000000000000',
  spanId: '0000000000000000',
  setAttribute() {},
  addEvent() {},
  setStatus() {},
  recordException() {},
  end() {},
};

export function createNoopTracer(): Tracer {
  const defaultFetch: FetchLike = (input, init) => globalThis.fetch(input, init);
  return {
    trace<T>(_name: string, fn: (span: ActiveSpan) => T): T {
      return fn(NOOP_SPAN);
    },
    wrap(first: unknown, second?: unknown): unknown {
      if (typeof first === 'string' && typeof second === 'object' && second !== null) {
        return second;
      }
      return first;
    },
    fetch: defaultFetch,
    captureError(error: unknown): string {
      return computeErrorFingerprint(error);
    },
    setContext() {},
    logContext(): undefined {
      return undefined;
    },
    emitLog() {},
    count() {},
    timing() {},
    runBackground<T>(_name: string, fn: (span: ActiveSpan) => T): T {
      return fn(NOOP_SPAN);
    },
    getRecentTraces(): readonly TraceTimelineFrame[] {
      return [];
    },
    toAgentReport(): AgentReport {
      return {
        schema: 'nextrush.agent-report.v1',
        service: { name: 'noop', version: '0.0.0', environment: 'test', clockClamped: false },
        capturedAt: new Date().toISOString(),
        summary: { inFlight: 0, activeRoutes: 0, droppedSpans: 0, errorStormThrottled: 0, cardinalityOverflows: 0 },
        routes: [],
        recentTraces: [],
        hints: [],
      };
    },
  } as Tracer;
}

const SEVERITY_NUMBERS: Readonly<Record<CorrelatedLogRecord['severityText'], number>> = {
  TRACE: 1,
  DEBUG: 5,
  INFO: 9,
  WARN: 13,
  ERROR: 17,
  FATAL: 21,
};

let defaultObserveHandle: ObserveHandle | undefined;

export function observe(serviceOrOptions?: string | ObserveOptions): ObserveHandle {
  const opts: ObserveOptions =
    typeof serviceOrOptions === 'string' ? { service: serviceOrOptions } : (serviceOrOptions ?? {});
  const env = parseOtelEnv();

  if (opts.version !== undefined && opts.release !== undefined && opts.version !== opts.release) {
    throw new TelemetryConfigError(
      'TELEMETRY_INVALID_CONFIG',
      `Conflicting version ("${opts.version}") and release ("${opts.release}") in observe().`,
      'Provide either `version` or `release` (they both map to `service.version`), or set them to the same value.',
    );
  }

  const serviceName = opts.service ?? env.serviceName ?? 'nextrush-app';
  const serviceVersion = opts.version ?? opts.release;
  const environment = opts.environment ?? readEnv('NODE_ENV') ?? 'development';
  const isProd = isProductionEnvironment(environment);
  const instanceId = opts.instanceId ?? generateInstanceId();
  const sampleRatio = env.disabled ? 0 : (opts.sample ?? env.sampleRatio);
  const ignoreRules = opts.ignore ?? DEFAULT_IGNORE_ROUTES;
  const traceServices: TraceServicesConfig = opts.traceServices ?? true;
  const endpointsOpt = opts.endpoints ?? 'dev';
  const replayBufferSize =
    typeof endpointsOpt === 'object' && endpointsOpt.replayBufferSize !== undefined
      ? endpointsOpt.replayBufferSize
      : 50;

  const tel = createTelemetry({
    ...opts.advanced,
    serviceName,
    serviceNamespace: opts.namespace,
    serviceVersion,
    commitSha: opts.commitSha,
    instanceId,
    environment,
    ignore: ignoreRules,
    limits: opts.limits,
    wideEvents: opts.wideEvents ?? 'sampled',
    replayBufferSize,
    cardinality: opts.cardinality ?? opts.advanced?.cardinality,
    baggage: opts.baggage ?? opts.advanced?.baggage,
    redaction: opts.redact ?? opts.advanced?.redaction,
    sampling: {
      ...opts.advanced?.sampling,
      ...(sampleRatio !== undefined ? { ratio: sampleRatio } : {}),
      ...(opts.slowMs !== undefined ? { slowRequestThresholdMs: opts.slowMs } : {}),
      ...(opts.captureErrors !== undefined ? { alwaysSampleErrors: opts.captureErrors } : {}),
      ...(opts.errorSampleCapPerSec !== undefined ? { errorSampleCapPerSec: opts.errorSampleCapPerSec } : {}),
      ...(opts.cardinality?.alwaysSampleTiers !== undefined
        ? { alwaysSampleTiers: opts.cardinality.alwaysSampleTiers }
        : {}),
    },
    sinks: [...(opts.sinks ?? []), ...(opts.advanced?.sinks ?? [])],
  });

  const internal = (tel as unknown as Record<symbol, TelemetryInternalApi>)[TELEMETRY_INTERNAL_KEY]!;
  const otlpEndpoint = opts.exportTo ?? env.endpoint;
  const hasOtlpTarget =
    !env.disabled &&
    (otlpEndpoint !== undefined ||
      opts.tracesUrl !== undefined ||
      env.tracesUrl !== undefined ||
      opts.metricsUrl !== undefined ||
      env.metricsUrl !== undefined ||
      opts.logsUrl !== undefined ||
      env.logsUrl !== undefined);

  let metricsTimer: ReturnType<typeof setInterval> | undefined;
  let otelSinkRef:
    | {
        exportMetrics?: (snap: TelemetrySnapshot) => Promise<boolean>;
      }
    | undefined;

  if (hasOtlpTarget) {
    const mergedHeaders = { ...(env.headers ?? {}), ...(opts.headers ?? {}) };
    interface OtelModShape {
      readonly createOtelSink?: (cfg: Record<string, unknown>) => TelemetrySink & {
        exportMetrics?: (snap: TelemetrySnapshot) => Promise<boolean>;
      };
    }
    const otelPkgName = '@nextrush/otel';
    void (import(otelPkgName) as Promise<OtelModShape>)
      .then((otelMod) => {
        if (typeof otelMod.createOtelSink !== 'function') return;
        const sink = otelMod.createOtelSink({
          serviceName,
          serviceNamespace: opts.namespace,
          serviceVersion,
          serviceInstanceId: instanceId,
          commitSha: opts.commitSha,
          environment,
          endpoint: otlpEndpoint,
          tracesUrl: opts.tracesUrl ?? env.tracesUrl,
          metricsUrl: opts.metricsUrl ?? env.metricsUrl,
          logsUrl: opts.logsUrl ?? env.logsUrl,
          headers: Object.keys(mergedHeaders).length > 0 ? mergedHeaders : undefined,
          protocol: opts.protocol ?? env.protocol ?? 'auto',
          resourceAttributes: env.resourceAttributes,
        });
        internal.addSink(sink);
        otelSinkRef = sink;

        const intervalMs = opts.metricsIntervalMs ?? 0;
        const exportMetricsFn = sink.exportMetrics;
        if (intervalMs > 0 && typeof exportMetricsFn === 'function') {
          metricsTimer = setInterval(() => {
            void exportMetricsFn(tel.snapshot()).catch(() => undefined);
          }, intervalMs);
          if (typeof metricsTimer === 'object' && typeof (metricsTimer as { unref?: () => void }).unref === 'function') {
            (metricsTimer as { unref: () => void }).unref();
          }
        }
      })
      .catch(() => {
        if (!isProd) {
          console.warn(
            '[OBSERVE_OTEL_PACKAGE_MISSING] OTLP endpoint configured, but `@nextrush/otel` is not installed. Run `pnpm add @nextrush/otel` to enable OTLP export.',
          );
        }
      });
  }

  const tracedFetchFn = createTracedFetch(undefined, { telemetry: tel });

  const wrapSingleFn = <T extends (...args: never[]) => unknown>(fn: T, explicitName?: string): T => {
    const spanName = explicitName ?? (fn.name || 'anonymous');
    const wrapped = function (this: unknown, ...args: unknown[]): unknown {
      if (!isSampledTraceActive()) {
        return Reflect.apply(fn, this, args);
      }
      return internal.withSpanSync<unknown>(spanName, () => Reflect.apply(fn, this, args) as unknown, {
        attributes: { 'code.function.name': spanName },
      });
    };
    return wrapped as unknown as T;
  };

  const wrapTarget = ((first: unknown, second?: unknown): unknown => {
    if (typeof first === 'string' && typeof second === 'object' && second !== null) {
      const target = second as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(target)) {
        const val = target[key];
        if (typeof val === 'function') {
          out[key] = wrapSingleFn(val as (...args: never[]) => unknown, `${first}.${key}`);
        } else {
          out[key] = val;
        }
      }
      return out;
    }
    return wrapSingleFn(first as (...args: never[]) => unknown, second as string | undefined);
  }) as ObserveHandle['wrap'];

  const handle: ObserveHandle = {
    observer: tel.observer,
    telemetry: tel,
    fetch: tracedFetchFn,

    middleware(): Middleware {
      return tel.middleware();
    },

    snapshot(): TelemetrySnapshot {
      return tel.snapshot();
    },

    toPrometheus(): string {
      return tel.toPrometheus();
    },

    configure(patch: ObserveRuntimePatch): void {
      internal.configure(patch);
    },

    trace<T>(
      name: string,
      fn: (span: ActiveSpan) => T,
      attrsOrOpts?: SpanAttributes | SpanOptions,
    ): T {
      if (!isSampledTraceActive() && !isSpanOptionsObj(attrsOrOpts)) {
        return fn(NOOP_SPAN);
      }
      return internal.withSpanSync(name, fn, normalizeSpanOptions(attrsOrOpts));
    },

    wrap: wrapTarget,

    captureError(
      error: unknown,
      tags?: Readonly<Record<string, string | number | boolean>>,
    ): string {
      return internal.captureError(error, tags);
    },

    setContext(context: ObserveContextInput): void {
      internal.setUserContext(context);
    },

    logContext(): LogCorrelation | undefined {
      const ref = getActiveSpanRef();
      if (!ref) return undefined;
      return {
        trace_id: ref.traceId,
        span_id: ref.spanId,
        trace_flags: ref.sampled ? '01' : '00',
      };
    },

    emitLog(
      level: CorrelatedLogRecord['severityText'],
      message: string,
      attributes?: Readonly<Record<string, string | number | boolean>>,
    ): void {
      const ref = getActiveSpanRef();
      internal.emitLog({
        timeMs: Date.now(),
        severityNumber: SEVERITY_NUMBERS[level],
        severityText: level,
        body: message,
        ...(ref !== undefined
          ? { traceId: ref.traceId, spanId: ref.spanId, traceFlags: ref.sampled ? 1 : 0 }
          : {}),
        ...(attributes !== undefined ? { attributes } : {}),
      });
    },

    count(name: string, value = 1, labels?: MetricLabels): void {
      tel.counter(name).inc(value, labels);
    },

    timing(name: string, durationMs: number, labels?: MetricLabels): void {
      tel.histogram(name).observe(durationMs, labels);
    },

    runBackground<T>(name: string, fn: (span: ActiveSpan) => T): T {
      const parent = getActiveSpanRef();
      const links =
        parent !== undefined
          ? [{ traceId: parent.traceId, spanId: parent.spanId, traceState: parent.traceState }]
          : undefined;
      const bgTraceId = generateTraceId();
      const bgSpanId = generateSpanId();
      incrementSampledTraceCount();
      let decremented = false;
      const done = (): void => {
        if (!decremented) {
          decremented = true;
          decrementSampledTraceCount();
        }
      };

      try {
        const res = runInAmbientSpanContext(
          { traceId: bgTraceId, spanId: bgSpanId, sampled: true, activeSpanIds: [], observeHandle: handle },
          () => internal.withSpanSync(name, fn, { kind: 'INTERNAL', links }),
        );
        if (isPromiseLike<unknown>(res)) {
          return Promise.resolve(res).finally(done) as unknown as T;
        }
        done();
        return res;
      } catch (err: unknown) {
        done();
        throw err;
      }
    },

    getRecentTraces(limit?: number): readonly TraceTimelineFrame[] {
      return internal.getRecentTraces(limit);
    },

    toAgentReport(limit = 20): AgentReport {
      const snap = tel.snapshot();
      const recentTraces = internal.getRecentTraces(limit);
      const hints: string[] = [];
      if (snap.selfTelemetry.droppedSpans > 0) {
        hints.push(`Dropped ${String(snap.selfTelemetry.droppedSpans)} spans; check maxSpansPerTrace or sink throughput.`);
      }
      if (snap.selfTelemetry.cardinalityOverflows > 0) {
        hints.push(`Cardinality cap reached (${String(snap.selfTelemetry.maxSeries)}); avoid user/order IDs in metric labels.`);
      }
      for (const t of recentTraces) {
        for (const s of t.spans) {
          if (s.attributes?.['nextrush.diag.n_plus_one'] === true) {
            hints.push(`N+1 query pattern detected in trace ${t.traceId} (${t.rootSpanName ?? s.name}).`);
            break;
          }
        }
      }
      return {
        schema: 'nextrush.agent-report.v1',
        service: snap.service,
        capturedAt: snap.capturedAt,
        summary: {
          inFlight: snap.inFlight,
          activeRoutes: snap.selfTelemetry.activeRoutes,
          droppedSpans: snap.selfTelemetry.droppedSpans,
          errorStormThrottled: snap.selfTelemetry.errorStormThrottled,
          cardinalityOverflows: snap.selfTelemetry.cardinalityOverflows,
        },
        routes: snap.routes,
        recentTraces,
        hints,
      };
    },

    async flush(timeoutMs?: number): Promise<FlushResult> {
      if (otelSinkRef?.exportMetrics !== undefined) {
        try {
          await otelSinkRef.exportMetrics(tel.snapshot());
        } catch {
          // ignore export error during flush
        }
      }
      return tel.flush(timeoutMs);
    },

    async shutdown(): Promise<void> {
      if (metricsTimer !== undefined) {
        clearInterval(metricsTimer);
        metricsTimer = undefined;
      }
      await tel.shutdown();
    },
  };

  internal.setObserveHandle(handle);

  const obsRec = tel.observer as unknown as Record<symbol, unknown>;
  obsRec[OBSERVE_HANDLE_KEY] = handle;
  obsRec[OBSERVE_TRACER_CLASS_KEY] = Tracer;
  obsRec[OBSERVE_TRACE_SERVICES_KEY] = traceServices;
  obsRec[OBSERVE_SAMPLED_CHECK_KEY] = isSampledTraceActive;
  obsRec[OBSERVE_RUN_SYNC_SPAN_KEY] = <T>(
    name: string,
    fn: () => T,
    spanOpts?: SpanOptions,
  ): T => internal.withSpanSync(name, () => fn(), spanOpts);

  (handle as unknown as Record<symbol, unknown>)[OBSERVE_TRACER_CLASS_KEY] = Tracer;

  if (endpointsOpt !== false) {
    const authOpts: EndpointAuthOptions | undefined =
      endpointsOpt === 'dev' ? { environment } : { environment, ...endpointsOpt };
    const shouldAutoMount =
      endpointsOpt === 'dev'
        ? !isProd
        : !isProd ||
          typeof endpointsOpt.authorize === 'function' ||
          endpointsOpt.allowUnauthenticatedInProduction === true;

    if (shouldAutoMount) {
      let mounted = false;
      obsRec[TELEMETRY_MOUNT_ENDPOINTS_KEY] = (app: {
        get?: (path: string, handler: RouteHandler) => unknown;
      }): void => {
        if (mounted || typeof app.get !== 'function') return;
        mounted = true;
        const mountMetrics = endpointsOpt === 'dev' || endpointsOpt.metrics !== false;
        const mountTraces = endpointsOpt === 'dev' || endpointsOpt.traces !== false;
        if (mountMetrics) {
          app.get('/_nextrush/metrics', tel.metricsHandler(authOpts));
        }
        if (mountTraces) {
          app.get('/_nextrush/traces/stream', tel.traceStreamHandler(authOpts));
          app.get('/_nextrush/traces/recent', internal.recentTracesHandler(authOpts));
          app.get('/_nextrush/traces/:traceId', internal.traceByIdHandler(authOpts));
        }
      };
    }
  }

  defaultObserveHandle = handle;
  return handle;
}

function ObserveModuleHost(): void {
  return;
}

export const ObserveModule = {
  forRoot(serviceOrOptions?: string | ObserveOptions): Record<PropertyKey, unknown> {
    const handle = observe(serviceOrOptions);
    return {
      module: ObserveModuleHost,
      global: true,
      providers: [],
      exports: [],
      [OBSERVE_MODULE_HANDLE_KEY]: handle,
    };
  },

  async forRootAsync(options: {
    readonly useFactory: (...deps: never[]) => ObserveOptions | string | Promise<ObserveOptions | string>;
    readonly deps?: readonly unknown[];
  }): Promise<Record<PropertyKey, unknown>> {
    const resolved = await options.useFactory(...((options.deps ?? []) as never[]));
    return ObserveModule.forRoot(resolved);
  },
};

function getActiveOrDefaultHandle(): ObserveHandle | undefined {
  return (getAmbientObserveHandle() as ObserveHandle | undefined) ?? defaultObserveHandle;
}

export function trace<T>(
  name: string,
  fn: (span: ActiveSpan) => T,
  attrsOrOpts?: SpanAttributes | SpanOptions,
): T {
  const handle = getActiveOrDefaultHandle();
  if (!handle) return fn(NOOP_SPAN);
  return handle.trace(name, fn, attrsOrOpts);
}

export function wrap<T extends (...args: never[]) => unknown>(fn: T, name?: string): T;
export function wrap<T extends Record<string, unknown>>(namespace: string, target: T): T;
export function wrap(first: unknown, second?: unknown): unknown {
  if (typeof first === 'string' && typeof second === 'object' && second !== null) {
    const target = second as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(target)) {
      const val = target[key];
      out[key] = typeof val === 'function' ? wrap(val as (...args: never[]) => unknown, `${first}.${key}`) : val;
    }
    return out;
  }
  const fn = first as (...args: never[]) => unknown;
  const spanName = (second as string | undefined) ?? (fn.name || 'anonymous');
  return function (this: unknown, ...args: unknown[]): unknown {
    if (!isSampledTraceActive()) {
      return Reflect.apply(fn, this, args);
    }
    const handle = getActiveOrDefaultHandle();
    if (!handle) {
      return Reflect.apply(fn, this, args);
    }
    return handle.trace<unknown>(spanName, () => Reflect.apply(fn, this, args) as unknown, { 'code.function.name': spanName });
  };
}

export function tracedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const handle = getActiveOrDefaultHandle();
  if (!handle) return globalThis.fetch(input, init);
  return handle.fetch(input, init);
}

export function captureError(
  error: unknown,
  tags?: Readonly<Record<string, string | number | boolean>>,
): string {
  const handle = getActiveOrDefaultHandle();
  if (!handle) return computeErrorFingerprint(error);
  return handle.captureError(error, tags);
}

export function setContext(context: ObserveContextInput): void {
  getActiveOrDefaultHandle()?.setContext(context);
}

export function logContext(): LogCorrelation | undefined {
  return getActiveOrDefaultHandle()?.logContext();
}

export function emitLog(
  level: CorrelatedLogRecord['severityText'],
  message: string,
  attributes?: Readonly<Record<string, string | number | boolean>>,
): void {
  getActiveOrDefaultHandle()?.emitLog(level, message, attributes);
}

export function count(name: string, value = 1, labels?: MetricLabels): void {
  getActiveOrDefaultHandle()?.count(name, value, labels);
}

export function timing(name: string, durationMs: number, labels?: MetricLabels): void {
  getActiveOrDefaultHandle()?.timing(name, durationMs, labels);
}

export function runBackground<T>(name: string, fn: (span: ActiveSpan) => T): T {
  const handle = getActiveOrDefaultHandle();
  if (!handle) return fn(NOOP_SPAN);
  return handle.runBackground(name, fn);
}
