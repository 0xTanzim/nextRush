import type {
  CorrelatedLogRecord,
  ExemplarRecord,
  SpanExportRecord,
  TelemetrySnapshot,
} from '@nextrush/telemetry';
import {
  OTEL_INSTRUMENTATION_SCOPE_NAME,
  OTEL_INSTRUMENTATION_SCOPE_VERSION,
  OTEL_SEMCONV_SCHEMA_URL,
  type AttributePrimitive,
  type ExemplarIR,
  type HistogramDataPointIR,
  type KeyValueIR,
  type LogBatchIR,
  type LogRecordIR,
  type MetricBatchIR,
  type MetricIR,
  type ResourceIR,
  type ScopeIR,
  type SpanBatchIR,
  type SpanEventIR,
  type SpanIR,
  type SpanLinkIR,
  type SpanStatusIR,
} from './types';

export interface ResourceMapperOptions {
  readonly serviceName: string;
  readonly serviceNamespace?: string;
  readonly serviceVersion?: string;
  readonly serviceInstanceId?: string;
  readonly commitSha?: string;
  readonly sdkLanguage?: 'nodejs' | 'webjs' | 'js';
  readonly environment?: string;
  readonly attributes?: Readonly<Record<string, AttributePrimitive>>;
  readonly schemaUrl?: string;
}

export interface MetricMapperOptions {
  readonly startTimeUnixNano?: bigint;
  readonly timeUnixNano?: bigint;
  readonly exemplars?: readonly ExemplarRecord[];
  readonly scope?: ScopeIR;
  readonly tierNames?: readonly string[];
  readonly semconvStability?: 'http' | 'http/dup';
  readonly urlScheme?: string;
  readonly serverAddress?: string;
  readonly serverPort?: number;
  readonly networkProtocolVersion?: string;
}

const MS_TO_NS = 1_000_000;
const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx', 'aborted'] as const;
const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'TRACE', 'CONNECT', 'QUERY']);

export function msToUnixNano(ms: number): bigint {
  if (!Number.isFinite(ms) || ms <= 0) return 0n;
  return BigInt(Math.round(ms * MS_TO_NS));
}

const DEFAULT_SCOPE: ScopeIR = {
  name: OTEL_INSTRUMENTATION_SCOPE_NAME,
  version: OTEL_INSTRUMENTATION_SCOPE_VERSION,
  schemaUrl: OTEL_SEMCONV_SCHEMA_URL,
};

export function createDefaultScope(scope?: ScopeIR): ScopeIR {
  return scope ?? DEFAULT_SCOPE;
}

function detectDefaultSdkLanguage(): string {
  const g = globalThis as unknown as {
    readonly process?: { readonly versions?: { readonly node?: unknown } };
  };
  return g.process?.versions?.node !== undefined ? 'nodejs' : 'webjs';
}

function readEnvVar(name: string): string | undefined {
  const g = globalThis as unknown as {
    readonly process?: { readonly env?: Readonly<Record<string, string | undefined>> };
    readonly Deno?: { readonly env?: { readonly get?: (key: string) => string | undefined } };
  };
  const procVal = g.process?.env?.[name];
  if (procVal !== undefined) return procVal;
  try {
    return g.Deno?.env?.get?.(name);
  } catch {
    return undefined;
  }
}

export function createResourceIR(options: ResourceMapperOptions): ResourceIR {
  const attrs: KeyValueIR[] = [
    { key: 'service.name', value: options.serviceName },
    { key: 'telemetry.sdk.name', value: 'nextrush' },
    { key: 'telemetry.sdk.language', value: options.sdkLanguage ?? detectDefaultSdkLanguage() },
    { key: 'telemetry.sdk.version', value: OTEL_INSTRUMENTATION_SCOPE_VERSION },
  ];
  if (options.serviceNamespace !== undefined && options.serviceNamespace.length > 0) {
    attrs.push({ key: 'service.namespace', value: options.serviceNamespace });
  }
  if (options.serviceVersion !== undefined && options.serviceVersion.length > 0) {
    attrs.push({ key: 'service.version', value: options.serviceVersion });
  }
  if (options.serviceInstanceId !== undefined && options.serviceInstanceId.length > 0) {
    attrs.push({ key: 'service.instance.id', value: options.serviceInstanceId });
  }
  if (options.commitSha !== undefined && options.commitSha.length > 0) {
    attrs.push({ key: 'vcs.commit.sha', value: options.commitSha });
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
  const isClient4xx = span.kind === 'CLIENT' && span.statusCode >= 400 && span.statusCode < 500;
  if (span.error === true || span.statusCode >= 500 || isClient4xx) {
    return {
      code: 'ERROR',
      message: span.statusCode >= 400 ? `HTTP ${String(span.statusCode)}` : undefined,
    };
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

  const events: SpanEventIR[] | undefined =
    span.events !== undefined && span.events.length > 0
      ? span.events.map((ev) => ({
          name: ev.name,
          timeUnixNano: msToUnixNano(ev.timeMs),
          attributes: mapAttributesRecord(ev.attributes),
        }))
      : undefined;

  const links: SpanLinkIR[] | undefined =
    span.links !== undefined && span.links.length > 0
      ? span.links.map((lk) => ({
          traceId: lk.traceId,
          spanId: lk.spanId,
          ...(lk.traceState !== undefined ? { traceState: lk.traceState } : {}),
          attributes: mapAttributesRecord(lk.attributes),
        }))
      : undefined;

  return {
    traceId: span.traceId,
    spanId: span.spanId,
    parentSpanId: span.parentSpanId,
    ...(span.traceState !== undefined ? { traceState: span.traceState } : {}),
    name: span.name,
    kind: span.kind,
    startTimeUnixNano,
    endTimeUnixNano: startTimeUnixNano + durationNs,
    attributes,
    ...(events !== undefined ? { events } : {}),
    ...(links !== undefined ? { links } : {}),
    ...(span.droppedAttributesCount !== undefined ? { droppedAttributesCount: span.droppedAttributesCount } : {}),
    ...(span.droppedEventsCount !== undefined ? { droppedEventsCount: span.droppedEventsCount } : {}),
    status: mapSpanStatus(span),
  };
}

export function mapLogRecordsToBatchIR(
  records: readonly CorrelatedLogRecord[],
  resource: ResourceIR,
  scope?: ScopeIR,
): LogBatchIR {
  const logs: LogRecordIR[] = records.map((r) => ({
    timeUnixNano: msToUnixNano(r.timeMs),
    severityNumber: r.severityNumber,
    severityText: r.severityText,
    body: r.body,
    attributes: mapAttributesRecord(r.attributes),
    ...(r.traceId !== undefined ? { traceId: r.traceId } : {}),
    ...(r.spanId !== undefined ? { spanId: r.spanId } : {}),
  }));
  return {
    resource,
    scope: createDefaultScope(scope),
    logs,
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

function resolveRouteMethod(routePattern: string, explicitMethod?: string): string {
  if (explicitMethod !== undefined && explicitMethod.length > 0) {
    return explicitMethod.toUpperCase();
  }
  const spaceIdx = routePattern.indexOf(' ');
  if (spaceIdx > 0) {
    const prefix = routePattern.slice(0, spaceIdx).toUpperCase();
    if (HTTP_METHODS.has(prefix)) return prefix;
  }
  return '_OTHER';
}

function statusClassToCode(statusClass: string): number {
  if (statusClass === '2xx') return 200;
  if (statusClass === '3xx') return 300;
  if (statusClass === '4xx') return 400;
  if (statusClass === '5xx') return 500;
  return 499;
}

function resolveTierNames(
  snapshot: TelemetrySnapshot,
  explicitTiers: readonly string[] | undefined,
): readonly string[] {
  if (explicitTiers !== undefined && explicitTiers.length > 0) {
    return explicitTiers;
  }
  const tiers: string[] = ['default'];
  for (const route of snapshot.routes) {
    if (!tiers.includes(route.tier)) {
      tiers.push(route.tier);
    }
  }
  return tiers;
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

  const stabilityOptIn = options.semconvStability ?? readEnvVar('OTEL_SEMCONV_STABILITY_OPT_IN');
  const dupLegacy = stabilityOptIn === 'http/dup';
  const tierNames = resolveTierNames(snapshot, options.tierNames);
  const tierCount = tierNames.length;

  const explicitBoundsSec: number[] = [];
  for (let i = 0; i < snapshot.bucketBoundsMs.length; i++) {
    const b = snapshot.bucketBoundsMs[i];
    if (b !== undefined && Number.isFinite(b)) {
      explicitBoundsSec.push(b / 1000);
    }
  }
  const durationPoints: HistogramDataPointIR[] = [];
  const reqBodyPoints: HistogramDataPointIR[] = [];
  const resBodyPoints: HistogramDataPointIR[] = [];

  for (const route of snapshot.routes) {
    const ext = route as { readonly method?: string; readonly scheme?: string; readonly statusCode?: number };
    const method = resolveRouteMethod(route.routePattern, ext.method);
    const scheme = ext.scheme ?? options.urlScheme ?? 'http';
    const statusCode = ext.statusCode ?? statusClassToCode(route.statusClass);

    const attrs: KeyValueIR[] = [
      { key: 'http.request.method', value: method },
      { key: 'url.scheme', value: scheme },
      { key: 'http.response.status_code', value: statusCode },
      { key: 'http.route', value: route.routePattern },
      { key: 'nextrush.tenant.tier', value: route.tier },
    ];
    if (options.serverAddress !== undefined && options.serverAddress.length > 0) {
      attrs.push({ key: 'server.address', value: options.serverAddress });
    }
    if (options.serverPort !== undefined && Number.isFinite(options.serverPort)) {
      attrs.push({ key: 'server.port', value: options.serverPort });
    }
    if (options.networkProtocolVersion !== undefined && options.networkProtocolVersion.length > 0) {
      attrs.push({ key: 'network.protocol.version', value: options.networkProtocolVersion });
    }
    if (dupLegacy) {
      attrs.push(
        { key: 'http.method', value: method },
        { key: 'http.scheme', value: scheme },
        { key: 'http.status_code', value: statusCode },
        { key: 'http.response.status_class', value: route.statusClass },
      );
    }

    const tIdx = Math.max(0, tierNames.indexOf(route.tier));
    const sIdxRaw = STATUS_CLASSES.indexOf(route.statusClass);
    const sIdx = sIdxRaw >= 0 ? sIdxRaw : 0;
    const slotIndex = (route.routeId * tierCount + tIdx) * STATUS_CLASSES.length + sIdx;

    const bucketCounts = toExplicitBucketCounts(route.buckets, route.count, explicitBoundsSec.length);
    const exemplars = mapExemplars(
      options.exemplars,
      slotIndex,
      route.routePattern,
      timeUnixNano,
    );

    durationPoints.push({
      attributes: attrs,
      startTimeUnixNano,
      timeUnixNano,
      count: route.count,
      sum: route.sumMs / 1000,
      max: route.count > 0 ? route.maxMs / 1000 : undefined,
      bucketCounts,
      explicitBounds: explicitBoundsSec,
      exemplars,
    });

    reqBodyPoints.push({
      attributes: attrs,
      startTimeUnixNano,
      timeUnixNano,
      count: route.count,
      sum: route.reqBytes,
      bucketCounts: [route.count],
      explicitBounds: [],
    });

    resBodyPoints.push({
      attributes: attrs,
      startTimeUnixNano,
      timeUnixNano,
      count: route.count,
      sum: route.resBytes,
      bucketCounts: [route.count],
      explicitBounds: [],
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
      description: 'Size of HTTP server request bodies.',
      unit: 'By',
      type: 'histogram',
      aggregationTemporality: 'CUMULATIVE',
      histogramPoints: reqBodyPoints,
    },
    {
      name: 'http.server.response.body.size',
      description: 'Size of HTTP server response bodies.',
      unit: 'By',
      type: 'histogram',
      aggregationTemporality: 'CUMULATIVE',
      histogramPoints: resBodyPoints,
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

  for (const [name, entries] of Object.entries(snapshot.customMetrics.histograms)) {
    metrics.push({
      name,
      type: 'histogram',
      aggregationTemporality: 'CUMULATIVE',
      histogramPoints: entries.map((e) => ({
        attributes: mapLabels(e.labels),
        startTimeUnixNano,
        timeUnixNano,
        count: e.count,
        sum: e.sum,
        max: e.count > 0 ? e.max : undefined,
        bucketCounts: [e.count],
        explicitBounds: [],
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

function toExplicitBucketCounts(
  perBucket: readonly number[],
  totalCount: number,
  finiteBoundsCount: number,
): number[] {
  const out = new Array<number>(finiteBoundsCount + 1).fill(0);
  let finiteSum = 0;
  for (let i = 0; i < finiteBoundsCount; i++) {
    const val = perBucket[i] ?? 0;
    const clamped = val > 0 ? val : 0;
    out[i] = clamped;
    finiteSum += clamped;
  }
  out[finiteBoundsCount] = Math.max(0, totalCount - finiteSum);
  return out;
}
