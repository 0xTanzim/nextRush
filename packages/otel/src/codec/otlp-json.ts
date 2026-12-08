import {
  OTEL_INSTRUMENTATION_SCOPE_NAME,
  OTEL_SEMCONV_SCHEMA_URL,
  type AggregationTemporalityIR,
  type AttributePrimitive,
  type ExemplarIR,
  type HistogramDataPointIR,
  type KeyValueIR,
  type LogBatchIR,
  type LogRecordIR,
  type MetricBatchIR,
  type MetricIR,
  type NumberDataPointIR,
  type ProfileBatchIR,
  type ProfileFunctionIR,
  type ProfileLocationIR,
  type ProfileSampleIR,
  type ResourceIR,
  type ScopeIR,
  type SpanBatchIR,
  type SpanEventIR,
  type SpanIR,
  type SpanKindIR,
  type SpanLinkIR,
  type SpanStatusCodeIR,
} from '../ir/types';
import type { EncodedPayload, TelemetryWireCodec } from './types';

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

const SPAN_KIND_NUM: Readonly<Record<SpanKindIR, number>> = {
  INTERNAL: 1,
  SERVER: 2,
  CLIENT: 3,
  PRODUCER: 4,
  CONSUMER: 5,
};

const NUM_SPAN_KIND: Readonly<Record<number, SpanKindIR>> = {
  1: 'INTERNAL',
  2: 'SERVER',
  3: 'CLIENT',
  4: 'PRODUCER',
  5: 'CONSUMER',
};

const SPAN_STATUS_NUM: Readonly<Record<SpanStatusCodeIR, number>> = {
  UNSET: 0,
  OK: 1,
  ERROR: 2,
};

const NUM_SPAN_STATUS: Readonly<Record<number, SpanStatusCodeIR>> = {
  0: 'UNSET',
  1: 'OK',
  2: 'ERROR',
};

function temporalityToNum(t: AggregationTemporalityIR | undefined): number {
  return t === 'DELTA' ? 1 : 2;
}

function numToTemporality(n: unknown): AggregationTemporalityIR {
  return n === 1 ? 'DELTA' : 'CUMULATIVE';
}

function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  let bin = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  if (b64.length === 0) return new Uint8Array(0);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function mapKeyValueJson(kv: KeyValueIR): Record<string, unknown> {
  if (typeof kv.value === 'string') {
    return { key: kv.key, value: { stringValue: kv.value } };
  }
  if (typeof kv.value === 'boolean') {
    return { key: kv.key, value: { boolValue: kv.value } };
  }
  if (Number.isInteger(kv.value) && Number.isSafeInteger(kv.value)) {
    return { key: kv.key, value: { intValue: String(kv.value) } };
  }
  return { key: kv.key, value: { doubleValue: kv.value } };
}

function decodeAnyValueJson(val: unknown): AttributePrimitive {
  if (typeof val !== 'object' || val === null) return '';
  const obj = val as Record<string, unknown>;
  if (typeof obj.stringValue === 'string') return obj.stringValue;
  if (typeof obj.boolValue === 'boolean') return obj.boolValue;
  if (obj.intValue !== undefined) return Number(obj.intValue);
  if (typeof obj.doubleValue === 'number') return obj.doubleValue;
  return '';
}

function decodeKeyValuesJson(arr: unknown): KeyValueIR[] {
  if (!Array.isArray(arr)) return [];
  const out: KeyValueIR[] = [];
  for (const item of arr) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as { key?: unknown; value?: unknown };
    if (typeof rec.key !== 'string') continue;
    out.push({ key: rec.key, value: decodeAnyValueJson(rec.value) });
  }
  return out;
}

function decodeResourceJson(obj: Record<string, unknown> | undefined, schemaUrl?: unknown): ResourceIR {
  const attrs = decodeKeyValuesJson(obj?.attributes);
  return {
    attributes: attrs,
    ...(typeof schemaUrl === 'string' ? { schemaUrl } : {}),
  };
}

function decodeScopeJson(obj: Record<string, unknown> | undefined, schemaUrl?: unknown): ScopeIR {
  return {
    name: typeof obj?.name === 'string' ? obj.name : OTEL_INSTRUMENTATION_SCOPE_NAME,
    ...(typeof obj?.version === 'string' ? { version: obj.version } : {}),
    ...(typeof schemaUrl === 'string' ? { schemaUrl } : {}),
  };
}

function toBigInt(val: unknown): bigint {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'string' && val.length > 0) return BigInt(val);
  if (typeof val === 'number' && Number.isFinite(val)) return BigInt(Math.trunc(val));
  return 0n;
}

function mapScopeJson(scope: ScopeIR): Record<string, unknown> {
  const out: Record<string, unknown> = { name: scope.name };
  if (scope.version !== undefined && scope.version.length > 0) {
    out.version = scope.version;
  }
  return out;
}

function mapSpanJson(span: SpanIR): Record<string, unknown> {
  const out: Record<string, unknown> = {
    traceId: span.traceId,
    spanId: span.spanId,
    name: span.name,
    kind: SPAN_KIND_NUM[span.kind],
    startTimeUnixNano: span.startTimeUnixNano.toString(),
    endTimeUnixNano: span.endTimeUnixNano.toString(),
    attributes: span.attributes.map(mapKeyValueJson),
    status:
      span.status.message !== undefined && span.status.message.length > 0
        ? { code: SPAN_STATUS_NUM[span.status.code], message: span.status.message }
        : { code: SPAN_STATUS_NUM[span.status.code] },
  };
  if (span.traceState !== undefined && span.traceState.length > 0) {
    out.traceState = span.traceState;
  }
  if (span.parentSpanId !== undefined && span.parentSpanId.length > 0) {
    out.parentSpanId = span.parentSpanId;
  }
  if (span.droppedAttributesCount !== undefined && span.droppedAttributesCount > 0) {
    out.droppedAttributesCount = span.droppedAttributesCount;
  }
  if (span.events !== undefined && span.events.length > 0) {
    out.events = span.events.map((ev) => ({
      timeUnixNano: ev.timeUnixNano.toString(),
      name: ev.name,
      attributes: ev.attributes?.map(mapKeyValueJson) ?? [],
    }));
  }
  if (span.droppedEventsCount !== undefined && span.droppedEventsCount > 0) {
    out.droppedEventsCount = span.droppedEventsCount;
  }
  if (span.links !== undefined && span.links.length > 0) {
    out.links = span.links.map((lk) => ({
      traceId: lk.traceId,
      spanId: lk.spanId,
      ...(lk.traceState !== undefined && lk.traceState.length > 0 ? { traceState: lk.traceState } : {}),
      attributes: lk.attributes?.map(mapKeyValueJson) ?? [],
    }));
  }
  return out;
}

function mapLogRecordJson(log: LogRecordIR): Record<string, unknown> {
  const out: Record<string, unknown> = {
    timeUnixNano: log.timeUnixNano.toString(),
    body:
      typeof log.body === 'string'
        ? { stringValue: log.body }
        : typeof log.body === 'boolean'
          ? { boolValue: log.body }
          : { doubleValue: log.body },
  };
  if (log.severityNumber !== undefined) out.severityNumber = log.severityNumber;
  if (log.severityText !== undefined) out.severityText = log.severityText;
  if (log.attributes !== undefined && log.attributes.length > 0) {
    out.attributes = log.attributes.map(mapKeyValueJson);
  }
  if (log.traceId !== undefined && log.traceId.length > 0) out.traceId = log.traceId;
  if (log.spanId !== undefined && log.spanId.length > 0) out.spanId = log.spanId;
  return out;
}

function mapExemplarJson(ex: ExemplarIR): Record<string, unknown> {
  return {
    filteredAttributes: ex.filteredAttributes.map(mapKeyValueJson),
    timeUnixNano: ex.timeUnixNano.toString(),
    asDouble: ex.value,
    spanId: ex.spanId,
    traceId: ex.traceId,
  };
}

function mapNumberDataPointJson(dp: NumberDataPointIR): Record<string, unknown> {
  const out: Record<string, unknown> = {
    attributes: dp.attributes.map(mapKeyValueJson),
    startTimeUnixNano: dp.startTimeUnixNano.toString(),
    timeUnixNano: dp.timeUnixNano.toString(),
  };
  if (dp.isInt === true && Number.isInteger(dp.value)) {
    out.asInt = String(dp.value);
  } else {
    out.asDouble = dp.value;
  }
  if (dp.exemplars !== undefined && dp.exemplars.length > 0) {
    out.exemplars = dp.exemplars.map(mapExemplarJson);
  }
  return out;
}

function mapHistogramDataPointJson(dp: HistogramDataPointIR): Record<string, unknown> {
  const out: Record<string, unknown> = {
    attributes: dp.attributes.map(mapKeyValueJson),
    startTimeUnixNano: dp.startTimeUnixNano.toString(),
    timeUnixNano: dp.timeUnixNano.toString(),
    count: String(dp.count),
    sum: dp.sum,
    bucketCounts: dp.bucketCounts.map((c) => String(c)),
    explicitBounds: dp.explicitBounds,
  };
  if (dp.exemplars !== undefined && dp.exemplars.length > 0) {
    out.exemplars = dp.exemplars.map(mapExemplarJson);
  }
  if (dp.min !== undefined) out.min = dp.min;
  if (dp.max !== undefined) out.max = dp.max;
  return out;
}

function mapMetricJson(metric: MetricIR): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: metric.name,
  };
  if (metric.description !== undefined && metric.description.length > 0) {
    out.description = metric.description;
  }
  if (metric.unit !== undefined && metric.unit.length > 0) {
    out.unit = metric.unit;
  }
  if (metric.type === 'gauge' && metric.numberPoints !== undefined) {
    out.gauge = {
      dataPoints: metric.numberPoints.map(mapNumberDataPointJson),
    };
  } else if (metric.type === 'sum' && metric.numberPoints !== undefined) {
    out.sum = {
      dataPoints: metric.numberPoints.map(mapNumberDataPointJson),
      aggregationTemporality: temporalityToNum(metric.aggregationTemporality),
      isMonotonic: metric.isMonotonic ?? false,
    };
  } else if (metric.type === 'histogram' && metric.histogramPoints !== undefined) {
    out.histogram = {
      dataPoints: metric.histogramPoints.map(mapHistogramDataPointJson),
      aggregationTemporality: temporalityToNum(metric.aggregationTemporality),
    };
  }
  return out;
}

function mapProfileJson(batch: ProfileBatchIR): Record<string, unknown> {
  const durationNs = batch.durationUnixNano ?? (batch.endTimeUnixNano > batch.startTimeUnixNano ? batch.endTimeUnixNano - batch.startTimeUnixNano : 0n);
  const out: Record<string, unknown> = {
    timeUnixNano: batch.startTimeUnixNano.toString(),
    durationUnixNano: durationNs.toString(),
    format: batch.format,
    payload: bytesToBase64(batch.payload),
  };
  if (batch.profileId !== undefined && batch.profileId.length > 0) {
    out.profileId = batch.profileId;
  }
  if (batch.sampleType !== undefined && batch.sampleType.length > 0) {
    out.sampleType = batch.sampleType;
  }
  if (batch.samples !== undefined && batch.samples.length > 0) {
    out.sample = batch.samples.map((s) => ({
      locationIndex: s.locationIndices,
      value: s.values.map((v) => String(v)),
      ...(s.attributes !== undefined && s.attributes.length > 0 ? { attributes: s.attributes.map(mapKeyValueJson) } : {}),
      ...(s.traceId !== undefined && s.traceId.length > 0 ? { traceId: s.traceId } : {}),
      ...(s.spanId !== undefined && s.spanId.length > 0 ? { spanId: s.spanId } : {}),
      ...(s.timestampsUnixNano !== undefined && s.timestampsUnixNano.length > 0
        ? { timestampsUnixNano: s.timestampsUnixNano.map((t) => t.toString()) }
        : {}),
    }));
  }
  if (batch.locations !== undefined && batch.locations.length > 0) {
    out.locationTable = batch.locations.map((loc) => ({
      ...(loc.address !== undefined ? { address: loc.address.toString() } : {}),
      ...(loc.lines !== undefined ? { line: loc.lines } : {}),
    }));
  }
  if (batch.functions !== undefined && batch.functions.length > 0) {
    out.functionTable = batch.functions;
  }
  if (batch.stringTable !== undefined && batch.stringTable.length > 0) {
    out.stringTable = batch.stringTable;
  }
  if (batch.attributes !== undefined && batch.attributes.length > 0) {
    out.attributes = batch.attributes.map(mapKeyValueJson);
  }
  return out;
}

function decodeExemplarJson(raw: Record<string, unknown>): ExemplarIR {
  return {
    filteredAttributes: decodeKeyValuesJson(raw.filteredAttributes),
    timeUnixNano: toBigInt(raw.timeUnixNano),
    value: typeof raw.asDouble === 'number' ? raw.asDouble : Number(raw.asInt ?? 0),
    spanId: typeof raw.spanId === 'string' ? raw.spanId : '',
    traceId: typeof raw.traceId === 'string' ? raw.traceId : '',
  };
}

function decodeNumberPointJson(raw: Record<string, unknown>): NumberDataPointIR {
  const hasInt = raw.asInt !== undefined;
  const exemplars = Array.isArray(raw.exemplars)
    ? raw.exemplars.map((e) => decodeExemplarJson(e as Record<string, unknown>))
    : undefined;
  return {
    attributes: decodeKeyValuesJson(raw.attributes),
    startTimeUnixNano: toBigInt(raw.startTimeUnixNano),
    timeUnixNano: toBigInt(raw.timeUnixNano),
    value: hasInt ? Number(raw.asInt) : Number(raw.asDouble ?? 0),
    ...(hasInt ? { isInt: true } : {}),
    ...(exemplars !== undefined && exemplars.length > 0 ? { exemplars } : {}),
  };
}

function decodeHistogramPointJson(raw: Record<string, unknown>): HistogramDataPointIR {
  const exemplars = Array.isArray(raw.exemplars)
    ? raw.exemplars.map((e) => decodeExemplarJson(e as Record<string, unknown>))
    : undefined;
  return {
    attributes: decodeKeyValuesJson(raw.attributes),
    startTimeUnixNano: toBigInt(raw.startTimeUnixNano),
    timeUnixNano: toBigInt(raw.timeUnixNano),
    count: Number(raw.count ?? 0),
    sum: Number(raw.sum ?? 0),
    ...(typeof raw.min === 'number' ? { min: raw.min } : {}),
    ...(typeof raw.max === 'number' ? { max: raw.max } : {}),
    bucketCounts: Array.isArray(raw.bucketCounts) ? raw.bucketCounts.map((c) => Number(c)) : [],
    explicitBounds: Array.isArray(raw.explicitBounds) ? raw.explicitBounds.map((b) => Number(b)) : [],
    ...(exemplars !== undefined && exemplars.length > 0 ? { exemplars } : {}),
  };
}

const NOOP_RELEASE = (): void => {
  return;
};

export const otlpJsonCodec: TelemetryWireCodec = {
  id: 'otlp-json',
  contentType: 'application/json',
  schemaUrl: OTEL_SEMCONV_SCHEMA_URL,

  encodeTraces(batch: SpanBatchIR): EncodedPayload {
    const scopeSpansEntry: Record<string, unknown> = {
      scope: mapScopeJson(batch.scope),
      spans: batch.spans.map(mapSpanJson),
    };
    if (batch.scope.schemaUrl !== undefined) {
      scopeSpansEntry.schemaUrl = batch.scope.schemaUrl;
    }
    const resourceSpansEntry: Record<string, unknown> = {
      resource: {
        attributes: batch.resource.attributes.map(mapKeyValueJson),
      },
      scopeSpans: [scopeSpansEntry],
    };
    if (batch.resource.schemaUrl !== undefined) {
      resourceSpansEntry.schemaUrl = batch.resource.schemaUrl;
    }
    const json = JSON.stringify({ resourceSpans: [resourceSpansEntry] });
    return {
      bytes: TEXT_ENCODER.encode(json),
      contentType: 'application/json',
      release: NOOP_RELEASE,
    };
  },

  encodeMetrics(batch: MetricBatchIR): EncodedPayload {
    const scopeMetricsEntry: Record<string, unknown> = {
      scope: mapScopeJson(batch.scope),
      metrics: batch.metrics.map(mapMetricJson),
    };
    if (batch.scope.schemaUrl !== undefined) {
      scopeMetricsEntry.schemaUrl = batch.scope.schemaUrl;
    }
    const resourceMetricsEntry: Record<string, unknown> = {
      resource: {
        attributes: batch.resource.attributes.map(mapKeyValueJson),
      },
      scopeMetrics: [scopeMetricsEntry],
    };
    if (batch.resource.schemaUrl !== undefined) {
      resourceMetricsEntry.schemaUrl = batch.resource.schemaUrl;
    }
    const json = JSON.stringify({ resourceMetrics: [resourceMetricsEntry] });
    return {
      bytes: TEXT_ENCODER.encode(json),
      contentType: 'application/json',
      release: NOOP_RELEASE,
    };
  },

  encodeLogs(batch: LogBatchIR): EncodedPayload {
    const scopeLogsEntry: Record<string, unknown> = {
      scope: mapScopeJson(batch.scope),
      logRecords: batch.logs.map(mapLogRecordJson),
    };
    if (batch.scope.schemaUrl !== undefined) {
      scopeLogsEntry.schemaUrl = batch.scope.schemaUrl;
    }
    const resourceLogsEntry: Record<string, unknown> = {
      resource: {
        attributes: batch.resource.attributes.map(mapKeyValueJson),
      },
      scopeLogs: [scopeLogsEntry],
    };
    if (batch.resource.schemaUrl !== undefined) {
      resourceLogsEntry.schemaUrl = batch.resource.schemaUrl;
    }
    const json = JSON.stringify({ resourceLogs: [resourceLogsEntry] });
    return {
      bytes: TEXT_ENCODER.encode(json),
      contentType: 'application/json',
      release: NOOP_RELEASE,
    };
  },

  encodeProfiles(batch: ProfileBatchIR): EncodedPayload {
    const scopeProfilesEntry: Record<string, unknown> = {
      scope: mapScopeJson(batch.scope),
      profiles: [mapProfileJson(batch)],
    };
    if (batch.scope.schemaUrl !== undefined) {
      scopeProfilesEntry.schemaUrl = batch.scope.schemaUrl;
    }
    const resourceProfilesEntry: Record<string, unknown> = {
      resource: {
        attributes: batch.resource.attributes.map(mapKeyValueJson),
      },
      scopeProfiles: [scopeProfilesEntry],
    };
    if (batch.resource.schemaUrl !== undefined) {
      resourceProfilesEntry.schemaUrl = batch.resource.schemaUrl;
    }
    const json = JSON.stringify({ resourceProfiles: [resourceProfilesEntry] });
    return {
      bytes: TEXT_ENCODER.encode(json),
      contentType: 'application/json',
      release: NOOP_RELEASE,
    };
  },

  decodeTraces(bytes: Uint8Array): SpanBatchIR {
    const parsed = JSON.parse(TEXT_DECODER.decode(bytes)) as {
      resourceSpans?: {
        resource?: Record<string, unknown>;
        schemaUrl?: string;
        scopeSpans?: {
          scope?: Record<string, unknown>;
          schemaUrl?: string;
          spans?: Record<string, unknown>[];
        }[];
      }[];
    };
    const rs = parsed.resourceSpans?.[0];
    const ss = rs?.scopeSpans?.[0];
    const spans: SpanIR[] = (ss?.spans ?? []).map((s) => {
      const statusObj = (s.status ?? {}) as { code?: number; message?: string };
      const events: SpanEventIR[] | undefined = Array.isArray(s.events)
        ? s.events.map((ev) => {
            const e = ev as Record<string, unknown>;
            return {
              name: typeof e.name === 'string' ? e.name : '',
              timeUnixNano: toBigInt(e.timeUnixNano),
              attributes: decodeKeyValuesJson(e.attributes),
            };
          })
        : undefined;
      const links: SpanLinkIR[] | undefined = Array.isArray(s.links)
        ? s.links.map((lk) => {
            const l = lk as Record<string, unknown>;
            return {
              traceId: typeof l.traceId === 'string' ? l.traceId : '',
              spanId: typeof l.spanId === 'string' ? l.spanId : '',
              ...(typeof l.traceState === 'string' ? { traceState: l.traceState } : {}),
              attributes: decodeKeyValuesJson(l.attributes),
            };
          })
        : undefined;
      return {
        traceId: typeof s.traceId === 'string' ? s.traceId : '',
        spanId: typeof s.spanId === 'string' ? s.spanId : '',
        ...(typeof s.parentSpanId === 'string' ? { parentSpanId: s.parentSpanId } : {}),
        ...(typeof s.traceState === 'string' ? { traceState: s.traceState } : {}),
        name: typeof s.name === 'string' ? s.name : '',
        kind: NUM_SPAN_KIND[Number(s.kind ?? 1)] ?? 'INTERNAL',
        startTimeUnixNano: toBigInt(s.startTimeUnixNano),
        endTimeUnixNano: toBigInt(s.endTimeUnixNano),
        attributes: decodeKeyValuesJson(s.attributes),
        ...(events !== undefined && events.length > 0 ? { events } : {}),
        ...(links !== undefined && links.length > 0 ? { links } : {}),
        status: {
          code: NUM_SPAN_STATUS[statusObj.code ?? 0] ?? 'UNSET',
          ...(typeof statusObj.message === 'string' ? { message: statusObj.message } : {}),
        },
        ...(typeof s.droppedAttributesCount === 'number' ? { droppedAttributesCount: s.droppedAttributesCount } : {}),
        ...(typeof s.droppedEventsCount === 'number' ? { droppedEventsCount: s.droppedEventsCount } : {}),
      };
    });
    return {
      resource: decodeResourceJson(rs?.resource, rs?.schemaUrl),
      scope: decodeScopeJson(ss?.scope, ss?.schemaUrl),
      spans,
    };
  },

  decodeMetrics(bytes: Uint8Array): MetricBatchIR {
    const parsed = JSON.parse(TEXT_DECODER.decode(bytes)) as {
      resourceMetrics?: {
        resource?: Record<string, unknown>;
        schemaUrl?: string;
        scopeMetrics?: {
          scope?: Record<string, unknown>;
          schemaUrl?: string;
          metrics?: Record<string, unknown>[];
        }[];
      }[];
    };
    const rm = parsed.resourceMetrics?.[0];
    const sm = rm?.scopeMetrics?.[0];
    const metrics: MetricIR[] = (sm?.metrics ?? []).map((m) => {
      const base = {
        name: typeof m.name === 'string' ? m.name : '',
        ...(typeof m.description === 'string' ? { description: m.description } : {}),
        ...(typeof m.unit === 'string' ? { unit: m.unit } : {}),
      };
      if (m.gauge !== undefined && typeof m.gauge === 'object' && m.gauge !== null) {
        const g = m.gauge as { dataPoints?: Record<string, unknown>[] };
        return {
          ...base,
          type: 'gauge' as const,
          numberPoints: (g.dataPoints ?? []).map(decodeNumberPointJson),
        };
      }
      if (m.sum !== undefined && typeof m.sum === 'object' && m.sum !== null) {
        const s = m.sum as {
          dataPoints?: Record<string, unknown>[];
          aggregationTemporality?: unknown;
          isMonotonic?: boolean;
        };
        return {
          ...base,
          type: 'sum' as const,
          aggregationTemporality: numToTemporality(s.aggregationTemporality),
          isMonotonic: Boolean(s.isMonotonic),
          numberPoints: (s.dataPoints ?? []).map(decodeNumberPointJson),
        };
      }
      const h = (m.histogram ?? {}) as {
        dataPoints?: Record<string, unknown>[];
        aggregationTemporality?: unknown;
      };
      return {
        ...base,
        type: 'histogram' as const,
        aggregationTemporality: numToTemporality(h.aggregationTemporality),
        histogramPoints: (h.dataPoints ?? []).map(decodeHistogramPointJson),
      };
    });
    return {
      resource: decodeResourceJson(rm?.resource, rm?.schemaUrl),
      scope: decodeScopeJson(sm?.scope, sm?.schemaUrl),
      metrics,
    };
  },

  decodeLogs(bytes: Uint8Array): LogBatchIR {
    const parsed = JSON.parse(TEXT_DECODER.decode(bytes)) as {
      resourceLogs?: {
        resource?: Record<string, unknown>;
        schemaUrl?: string;
        scopeLogs?: {
          scope?: Record<string, unknown>;
          schemaUrl?: string;
          logRecords?: Record<string, unknown>[];
        }[];
      }[];
    };
    const rl = parsed.resourceLogs?.[0];
    const sl = rl?.scopeLogs?.[0];
    const logs: LogRecordIR[] = (sl?.logRecords ?? []).map((r) => ({
      timeUnixNano: toBigInt(r.timeUnixNano),
      ...(typeof r.severityNumber === 'number' ? { severityNumber: r.severityNumber } : {}),
      ...(typeof r.severityText === 'string' ? { severityText: r.severityText } : {}),
      body: decodeAnyValueJson(r.body),
      ...(Array.isArray(r.attributes) ? { attributes: decodeKeyValuesJson(r.attributes) } : {}),
      ...(typeof r.traceId === 'string' ? { traceId: r.traceId } : {}),
      ...(typeof r.spanId === 'string' ? { spanId: r.spanId } : {}),
    }));
    return {
      resource: decodeResourceJson(rl?.resource, rl?.schemaUrl),
      scope: decodeScopeJson(sl?.scope, sl?.schemaUrl),
      logs,
    };
  },

  decodeProfiles(bytes: Uint8Array): ProfileBatchIR {
    const parsed = JSON.parse(TEXT_DECODER.decode(bytes)) as {
      resourceProfiles?: {
        resource?: Record<string, unknown>;
        schemaUrl?: string;
        scopeProfiles?: {
          scope?: Record<string, unknown>;
          schemaUrl?: string;
          profiles?: Record<string, unknown>[];
        }[];
      }[];
    };
    const rp = parsed.resourceProfiles?.[0];
    const sp = rp?.scopeProfiles?.[0];
    const p = sp?.profiles?.[0] ?? {};
    const startTimeUnixNano = toBigInt(p.timeUnixNano);
    const durationUnixNano = toBigInt(p.durationUnixNano);
    const samples: ProfileSampleIR[] | undefined = Array.isArray(p.sample)
      ? p.sample.map((s) => {
          const rec = s as Record<string, unknown>;
          return {
            locationIndices: Array.isArray(rec.locationIndex) ? rec.locationIndex.map((x) => Number(x)) : [],
            values: Array.isArray(rec.value) ? rec.value.map((x) => Number(x)) : [],
            ...(Array.isArray(rec.attributes) ? { attributes: decodeKeyValuesJson(rec.attributes) } : {}),
            ...(typeof rec.traceId === 'string' ? { traceId: rec.traceId } : {}),
            ...(typeof rec.spanId === 'string' ? { spanId: rec.spanId } : {}),
            ...(Array.isArray(rec.timestampsUnixNano)
              ? { timestampsUnixNano: rec.timestampsUnixNano.map(toBigInt) }
              : {}),
          };
        })
      : undefined;
    const locations: ProfileLocationIR[] | undefined = Array.isArray(p.locationTable)
      ? p.locationTable.map((l) => {
          const rec = l as Record<string, unknown>;
          return {
            ...(rec.address !== undefined ? { address: toBigInt(rec.address) } : {}),
            ...(Array.isArray(rec.line) ? { lines: rec.line as ProfileLocationIR['lines'] } : {}),
          };
        })
      : undefined;
    const functions: ProfileFunctionIR[] | undefined = Array.isArray(p.functionTable)
      ? (p.functionTable as ProfileFunctionIR[])
      : undefined;

    return {
      resource: decodeResourceJson(rp?.resource, rp?.schemaUrl),
      scope: decodeScopeJson(sp?.scope, sp?.schemaUrl),
      format: typeof p.format === 'string' ? p.format : '',
      payload: typeof p.payload === 'string' ? base64ToBytes(p.payload) : new Uint8Array(0),
      startTimeUnixNano,
      endTimeUnixNano: startTimeUnixNano + durationUnixNano,
      ...(durationUnixNano > 0n ? { durationUnixNano } : {}),
      ...(typeof p.profileId === 'string' ? { profileId: p.profileId } : {}),
      ...(Array.isArray(p.sampleType) ? { sampleType: p.sampleType as ProfileBatchIR['sampleType'] } : {}),
      ...(samples !== undefined ? { samples } : {}),
      ...(locations !== undefined ? { locations } : {}),
      ...(functions !== undefined ? { functions } : {}),
      ...(Array.isArray(p.stringTable) ? { stringTable: p.stringTable as string[] } : {}),
      ...(Array.isArray(p.attributes) ? { attributes: decodeKeyValuesJson(p.attributes) } : {}),
    };
  },
};
