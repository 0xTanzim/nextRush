import type { ExemplarRecord, SpanExportRecord, TelemetrySnapshot } from '@nextrush/telemetry';
import {
  OTEL_INSTRUMENTATION_SCOPE_NAME,
  OTEL_INSTRUMENTATION_SCOPE_VERSION,
  OTEL_SEMCONV_SCHEMA_URL,
  type AttributePrimitive,
  type ExemplarIR,
  type HistogramDataPointIR,
  type KeyValueIR,
  type MetricBatchIR,
  type MetricIR,
  type NumberDataPointIR,
  type ResourceIR,
  type ScopeIR,
  type SpanBatchIR,
  type SpanIR,
  type SpanStatusIR,
} from './types';

export interface ResourceMapperOptions {
  readonly serviceName: string;
  readonly serviceVersion?: string;
  readonly environment?: string;
  readonly attributes?: Readonly<Record<string, AttributePrimitive>>;
  readonly schemaUrl?: string;
}

export interface MetricMapperOptions {
  readonly startTimeUnixNano?: bigint;
  readonly timeUnixNano?: bigint;
  readonly exemplars?: readonly ExemplarRecord[];
  readonly scope?: ScopeIR;
}

const MS_TO_NS = 1_000_000;

export function msToUnixNano(ms: number): bigint {
  if (!Number.isFinite(ms) || ms <= 0) return 0n;
  return BigInt(Math.round(ms * MS_TO_NS));
}

export function createDefaultScope(scope?: ScopeIR): ScopeIR {
  return (
    scope ?? {
      name: OTEL_INSTRUMENTATION_SCOPE_NAME,
      version: OTEL_INSTRUMENTATION_SCOPE_VERSION,
      schemaUrl: OTEL_SEMCONV_SCHEMA_URL,
    }
  );
}

export function createResourceIR(options: ResourceMapperOptions): ResourceIR {
  const attrs: KeyValueIR[] = [
    { key: 'service.name', value: options.serviceName },
    { key: 'telemetry.sdk.name', value: '@nextrush/otel' },
    { key: 'telemetry.sdk.language', value: 'webjs' },
    { key: 'telemetry.sdk.version', value: OTEL_INSTRUMENTATION_SCOPE_VERSION },
  ];
  if (options.serviceVersion !== undefined && options.serviceVersion.length > 0) {
    attrs.push({ key: 'service.version', value: options.serviceVersion });
  }
  if (options.environment !== undefined && options.environment.length > 0) {
    attrs.push({ key: 'deployment.environment.name', value: options.environment });
  }
  if (options.attributes !== undefined) {
    for (const [key, value] of Object.entries(options.attributes)) {
      if (
        typeof value === 'string' ||
        (typeof value === 'number' && Number.isFinite(value)) ||
        typeof value === 'boolean'
      ) {
        attrs.push({ key, value });
      }
    }
  }
  return {
    attributes: attrs,
    schemaUrl: options.schemaUrl ?? OTEL_SEMCONV_SCHEMA_URL,
  };
}

function mapAttributesRecord(
  record: Readonly<Record<string, AttributePrimitive>> | undefined,
): KeyValueIR[] {
  if (record === undefined) return [];
  const out: KeyValueIR[] = [];
  for (const [key, value] of Object.entries(record)) {
    if (
      typeof value === 'string' ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      typeof value === 'boolean'
    ) {
      out.push({ key, value });
    }
  }
  return out;
}

function mapSpanStatus(span: SpanExportRecord): SpanStatusIR {
  if (span.error === true || span.statusCode >= 500) {
    return {
      code: 'ERROR',
      message: span.statusCode >= 500 ? `HTTP ${String(span.statusCode)}` : undefined,
    };
  }
  if (span.statusCode >= 200 && span.statusCode < 400) {
    return { code: 'OK' };
  }
  return { code: 'UNSET' };
}

export function mapSpanRecordToIR(span: SpanExportRecord): SpanIR {
  const startTimeUnixNano = msToUnixNano(span.startTimeMs);
  const durationNs = msToUnixNano(Math.max(0, span.durationMs));
  const attributes = mapAttributesRecord(span.attributes);

  const hasStatusAttr = attributes.some((a) => a.key === 'http.response.status_code');
  if (!hasStatusAttr && span.statusCode > 0) {
    attributes.push({ key: 'http.response.status_code', value: span.statusCode });
  }

  return {
    traceId: span.traceId,
    spanId: span.spanId,
    parentSpanId: span.parentSpanId,
    name: span.name,
    kind: span.kind,
    startTimeUnixNano,
    endTimeUnixNano: startTimeUnixNano + durationNs,
    attributes,
    status: mapSpanStatus(span),
  };
}

export function mapSpansToBatchIR(
  spans: readonly SpanExportRecord[],
  resource: ResourceIR,
  scope?: ScopeIR,
): SpanBatchIR {
  return {
    resource,
    scope: createDefaultScope(scope),
    spans: spans.map(mapSpanRecordToIR),
  };
}

function mapExemplars(
  exemplars: readonly ExemplarRecord[] | undefined,
  slotIndex: number,
  routePattern: string,
  timeUnixNano: bigint,
): ExemplarIR[] | undefined {
  if (exemplars === undefined || exemplars.length === 0) return undefined;
  const out: ExemplarIR[] = [];
  for (const ex of exemplars) {
    if (ex.slotIndex !== slotIndex) continue;
    out.push({
      filteredAttributes: [{ key: 'http.route', value: routePattern }],
      timeUnixNano: ex.timestampMs > 0 ? msToUnixNano(ex.timestampMs) : timeUnixNano,
      value: ex.valueMs / 1000,
      spanId: ex.spanId,
      traceId: ex.traceId,
    });
  }
  return out.length > 0 ? out : undefined;
}

export function mapTelemetrySnapshotToMetricBatchIR(
  snapshot: TelemetrySnapshot,
  resource: ResourceIR,
  options: MetricMapperOptions = {},
): MetricBatchIR {
  const capturedMs = Date.parse(snapshot.capturedAt);
  const timeUnixNano =
    options.timeUnixNano ?? (Number.isFinite(capturedMs) ? msToUnixNano(capturedMs) : 0n);
  const uptimeNs = msToUnixNano(snapshot.uptimeSeconds * 1000);
  const startTimeUnixNano =
    options.startTimeUnixNano ?? (timeUnixNano > uptimeNs ? timeUnixNano - uptimeNs : 0n);

  const explicitBoundsSec = snapshot.bucketBoundsMs.map((ms) => ms / 1000);
  const durationPoints: HistogramDataPointIR[] = [];
  const reqBodyPoints: NumberDataPointIR[] = [];
  const resBodyPoints: NumberDataPointIR[] = [];

  for (const route of snapshot.routes) {
    const attrs: KeyValueIR[] = [
      { key: 'http.route', value: route.routePattern },
      { key: 'http.response.status_class', value: route.statusClass },
      { key: 'nextrush.tenant.tier', value: route.tier },
    ];

    const bucketCounts = toExplicitBucketCounts(route.buckets, explicitBoundsSec.length + 1);
    const exemplars = mapExemplars(
      options.exemplars,
      route.routeId,
      route.routePattern,
      timeUnixNano,
    );

    durationPoints.push({
      attributes: attrs,
      startTimeUnixNano,
      timeUnixNano,
      count: route.count,
      sum: route.sumMs / 1000,
      min: route.count > 0 ? 0 : undefined,
      max: route.count > 0 ? route.maxMs / 1000 : undefined,
      bucketCounts,
      explicitBounds: explicitBoundsSec,
      exemplars,
    });

    reqBodyPoints.push({
      attributes: attrs,
      startTimeUnixNano,
      timeUnixNano,
      value: route.reqBytes,
      isInt: true,
    });

    resBodyPoints.push({
      attributes: attrs,
      startTimeUnixNano,
      timeUnixNano,
      value: route.resBytes,
      isInt: true,
    });
  }

  const metrics: MetricIR[] = [
    {
      name: 'http.server.request.duration',
      description: 'Duration of HTTP server requests.',
      unit: 's',
      type: 'histogram',
      aggregationTemporality: 'CUMULATIVE',
      histogramPoints: durationPoints,
    },
    {
      name: 'http.server.active_requests',
      description: 'Number of active HTTP server requests.',
      unit: '{request}',
      type: 'sum',
      aggregationTemporality: 'CUMULATIVE',
      isMonotonic: false,
      numberPoints: [
        {
          attributes: [],
          startTimeUnixNano,
          timeUnixNano,
          value: snapshot.inFlight,
          isInt: true,
        },
      ],
    },
    {
      name: 'http.server.request.body.size',
      description: 'Total size of HTTP server request bodies.',
      unit: 'By',
      type: 'sum',
      aggregationTemporality: 'CUMULATIVE',
      isMonotonic: true,
      numberPoints: reqBodyPoints,
    },
    {
      name: 'http.server.response.body.size',
      description: 'Total size of HTTP server response bodies.',
      unit: 'By',
      type: 'sum',
      aggregationTemporality: 'CUMULATIVE',
      isMonotonic: true,
      numberPoints: resBodyPoints,
    },
  ];

  for (const [name, entries] of Object.entries(snapshot.customMetrics.counters)) {
    metrics.push({
      name,
      type: 'sum',
      aggregationTemporality: 'CUMULATIVE',
      isMonotonic: true,
      numberPoints: entries.map((e) => ({
        attributes: mapLabels(e.labels),
        startTimeUnixNano,
        timeUnixNano,
        value: e.value,
      })),
    });
  }

  for (const [name, entries] of Object.entries(snapshot.customMetrics.gauges)) {
    metrics.push({
      name,
      type: 'gauge',
      numberPoints: entries.map((e) => ({
        attributes: mapLabels(e.labels),
        startTimeUnixNano,
        timeUnixNano,
        value: e.value,
      })),
    });
  }

  return {
    resource,
    scope: createDefaultScope(options.scope),
    metrics,
  };
}

function mapLabels(labels: Readonly<Record<string, string>>): KeyValueIR[] {
  const out: KeyValueIR[] = [];
  for (const [key, value] of Object.entries(labels)) {
    out.push({ key, value });
  }
  return out;
}

// HistogramBank stores cumulative bucket counts; OTLP explicit_bounds histogram expects per-bucket deltas.
function toExplicitBucketCounts(cumulative: readonly number[], targetLen: number): number[] {
  const out = new Array<number>(targetLen).fill(0);
  let prev = 0;
  const limit = Math.min(cumulative.length, targetLen);
  for (let i = 0; i < limit; i++) {
    const cur = cumulative[i] ?? prev;
    out[i] = cur >= prev ? cur - prev : 0;
    prev = cur;
  }
  return out;
}
