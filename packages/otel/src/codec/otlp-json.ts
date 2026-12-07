import {
  OTEL_SEMCONV_SCHEMA_URL,
  type AggregationTemporalityIR,
  type ExemplarIR,
  type HistogramDataPointIR,
  type KeyValueIR,
  type LogBatchIR,
  type LogRecordIR,
  type MetricBatchIR,
  type MetricIR,
  type NumberDataPointIR,
  type ScopeIR,
  type SpanBatchIR,
  type SpanIR,
  type SpanKindIR,
  type SpanStatusCodeIR,
} from '../ir/types';
import type { EncodedPayload, TelemetryWireCodec } from './types';

const TEXT_ENCODER = new TextEncoder();

const SPAN_KIND_NUM: Readonly<Record<SpanKindIR, number>> = {
  INTERNAL: 1,
  SERVER: 2,
  CLIENT: 3,
  PRODUCER: 4,
  CONSUMER: 5,
};

const SPAN_STATUS_NUM: Readonly<Record<SpanStatusCodeIR, number>> = {
  UNSET: 0,
  OK: 1,
  ERROR: 2,
};

function temporalityToNum(t: AggregationTemporalityIR | undefined): number {
  return t === 'DELTA' ? 1 : 2;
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
};
