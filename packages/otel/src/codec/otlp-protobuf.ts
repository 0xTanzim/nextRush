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
  type ResourceIR,
  type ScopeIR,
  type SpanBatchIR,
  type SpanIR,
  type SpanKindIR,
  type SpanStatusCodeIR,
} from '../ir/types';
import { ProtoSlabPool, ProtoWriter, WIRE_LEN } from './proto-writer';
import type { EncodedPayload, TelemetryWireCodec } from './types';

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

function writeKeyValue(w: ProtoWriter, fieldNumber: number, kv: KeyValueIR): void {
  w.beginMessage(fieldNumber);
  w.writeString(1, kv.key);
  w.beginMessage(2);
  if (typeof kv.value === 'string') {
    w.writeString(1, kv.value);
  } else if (typeof kv.value === 'boolean') {
    w.writeBool(2, kv.value);
  } else if (Number.isInteger(kv.value) && Number.isSafeInteger(kv.value)) {
    w.writeInt53(3, kv.value);
  } else {
    w.writeDouble(4, kv.value);
  }
  w.endMessage();
  w.endMessage();
}

const resourceBytesCache = new WeakMap<ResourceIR, Uint8Array>();
const scopeBytesCache = new WeakMap<ScopeIR, Uint8Array>();
const scratchHeaderWriter = new ProtoWriter({ initialBytes: 1024 });

function getEncodedResourceBytes(resource: ResourceIR): Uint8Array {
  let cached = resourceBytesCache.get(resource);
  if (cached !== undefined) return cached;
  scratchHeaderWriter.reset();
  for (const attr of resource.attributes) {
    writeKeyValue(scratchHeaderWriter, 1, attr);
  }
  cached = scratchHeaderWriter.toBorrowedUint8Array().slice();
  resourceBytesCache.set(resource, cached);
  return cached;
}

function getEncodedScopeBytes(scope: ScopeIR): Uint8Array {
  let cached = scopeBytesCache.get(scope);
  if (cached !== undefined) return cached;
  scratchHeaderWriter.reset();
  scratchHeaderWriter.writeString(1, scope.name);
  if (scope.version !== undefined && scope.version.length > 0) {
    scratchHeaderWriter.writeString(2, scope.version);
  }
  cached = scratchHeaderWriter.toBorrowedUint8Array().slice();
  scopeBytesCache.set(scope, cached);
  return cached;
}

function writeResource(w: ProtoWriter, fieldNumber: number, resource: ResourceIR): void {
  w.writeBytes(fieldNumber, getEncodedResourceBytes(resource));
}

function writeScope(w: ProtoWriter, fieldNumber: number, scope: ScopeIR): void {
  w.writeBytes(fieldNumber, getEncodedScopeBytes(scope));
}

function writeSpan(w: ProtoWriter, fieldNumber: number, span: SpanIR): void {
  w.beginMessage(fieldNumber);
  if (span.traceId.length === 32) {
    w.writeHexBytes(1, span.traceId, 16);
  }
  if (span.spanId.length === 16) {
    w.writeHexBytes(2, span.spanId, 8);
  }
  if (span.traceState !== undefined && span.traceState.length > 0) {
    w.writeString(3, span.traceState);
  }
  if (span.parentSpanId?.length === 16) {
    w.writeHexBytes(4, span.parentSpanId, 8);
  }
  w.writeString(5, span.name);
  w.writeUint32(6, SPAN_KIND_NUM[span.kind]);
  w.writeFixed64(7, span.startTimeUnixNano);
  w.writeFixed64(8, span.endTimeUnixNano);
  for (const attr of span.attributes) {
    writeKeyValue(w, 9, attr);
  }
  if (span.droppedAttributesCount !== undefined && span.droppedAttributesCount > 0) {
    w.writeUint32(10, span.droppedAttributesCount);
  }
  if (span.events !== undefined) {
    for (const ev of span.events) {
      w.beginMessage(11);
      w.writeFixed64(1, ev.timeUnixNano);
      w.writeString(2, ev.name);
      if (ev.attributes !== undefined) {
        for (const attr of ev.attributes) {
          writeKeyValue(w, 3, attr);
        }
      }
      w.endMessage();
    }
  }
  if (span.droppedEventsCount !== undefined && span.droppedEventsCount > 0) {
    w.writeUint32(12, span.droppedEventsCount);
  }
  if (span.links !== undefined) {
    for (const lk of span.links) {
      w.beginMessage(14);
      if (lk.traceId.length === 32) {
        w.writeHexBytes(1, lk.traceId, 16);
      }
      if (lk.spanId.length === 16) {
        w.writeHexBytes(2, lk.spanId, 8);
      }
      if (lk.traceState !== undefined && lk.traceState.length > 0) {
        w.writeString(3, lk.traceState);
      }
      if (lk.attributes !== undefined) {
        for (const attr of lk.attributes) {
          writeKeyValue(w, 4, attr);
        }
      }
      w.endMessage();
    }
  }
  w.beginMessage(15);
  if (span.status.message !== undefined && span.status.message.length > 0) {
    w.writeString(2, span.status.message);
  }
  w.writeUint32(3, SPAN_STATUS_NUM[span.status.code]);
  w.endMessage();
  w.endMessage();
}

function writeExemplar(w: ProtoWriter, fieldNumber: number, ex: ExemplarIR): void {
  w.beginMessage(fieldNumber);
  for (const attr of ex.filteredAttributes) {
    writeKeyValue(w, 7, attr);
  }
  w.writeFixed64(2, ex.timeUnixNano);
  w.writeDouble(3, ex.value);
  if (ex.spanId.length === 16) {
    w.writeHexBytes(4, ex.spanId, 8);
  }
  if (ex.traceId.length === 32) {
    w.writeHexBytes(5, ex.traceId, 16);
  }
  w.endMessage();
}

function writeNumberDataPoint(w: ProtoWriter, fieldNumber: number, dp: NumberDataPointIR): void {
  w.beginMessage(fieldNumber);
  for (const attr of dp.attributes) {
    writeKeyValue(w, 7, attr);
  }
  w.writeFixed64(2, dp.startTimeUnixNano);
  w.writeFixed64(3, dp.timeUnixNano);
  if (dp.isInt === true && Number.isInteger(dp.value)) {
    w.writeSfixed64(6, BigInt(dp.value));
  } else {
    w.writeDouble(4, dp.value);
  }
  if (dp.exemplars !== undefined) {
    for (const ex of dp.exemplars) {
      writeExemplar(w, 5, ex);
    }
  }
  w.endMessage();
}

function writeHistogramDataPoint(
  w: ProtoWriter,
  fieldNumber: number,
  dp: HistogramDataPointIR,
): void {
  w.beginMessage(fieldNumber);
  for (const attr of dp.attributes) {
    writeKeyValue(w, 9, attr);
  }
  w.writeFixed64(2, dp.startTimeUnixNano);
  w.writeFixed64(3, dp.timeUnixNano);
  w.writeFixed64SafeInt(4, dp.count);
  w.writeDouble(5, dp.sum);
  if (dp.bucketCounts.length > 0) {
    w.writeTag(6, WIRE_LEN);
    w.writeVarint32(dp.bucketCounts.length * 8);
    for (const c of dp.bucketCounts) {
      w.writeRawFixed64SafeInt(c);
    }
  }
  if (dp.explicitBounds.length > 0) {
    w.writeTag(7, WIRE_LEN);
    w.writeVarint32(dp.explicitBounds.length * 8);
    for (const b of dp.explicitBounds) {
      w.writeRawDouble(b);
    }
  }
  if (dp.exemplars !== undefined) {
    for (const ex of dp.exemplars) {
      writeExemplar(w, 8, ex);
    }
  }
  if (dp.min !== undefined) {
    w.writeDouble(11, dp.min);
  }
  if (dp.max !== undefined) {
    w.writeDouble(12, dp.max);
  }
  w.endMessage();
}

function writeMetric(w: ProtoWriter, fieldNumber: number, metric: MetricIR): void {
  w.beginMessage(fieldNumber);
  w.writeString(1, metric.name);
  if (metric.description !== undefined && metric.description.length > 0) {
    w.writeString(2, metric.description);
  }
  if (metric.unit !== undefined && metric.unit.length > 0) {
    w.writeString(3, metric.unit);
  }
  if (metric.type === 'gauge' && metric.numberPoints !== undefined) {
    w.beginMessage(5);
    for (const dp of metric.numberPoints) {
      writeNumberDataPoint(w, 1, dp);
    }
    w.endMessage();
  } else if (metric.type === 'sum' && metric.numberPoints !== undefined) {
    w.beginMessage(7);
    for (const dp of metric.numberPoints) {
      writeNumberDataPoint(w, 1, dp);
    }
    w.writeUint32(2, temporalityToNum(metric.aggregationTemporality));
    w.writeBool(3, metric.isMonotonic ?? false);
    w.endMessage();
  } else if (metric.type === 'histogram' && metric.histogramPoints !== undefined) {
    w.beginMessage(9);
    for (const dp of metric.histogramPoints) {
      writeHistogramDataPoint(w, 1, dp);
    }
    w.writeUint32(2, temporalityToNum(metric.aggregationTemporality));
    w.endMessage();
  }
  w.endMessage();
}

function writeLogRecord(w: ProtoWriter, fieldNumber: number, log: LogRecordIR): void {
  w.beginMessage(fieldNumber);
  w.writeFixed64(1, log.timeUnixNano);
  if (log.severityNumber !== undefined && log.severityNumber > 0) {
    w.writeUint32(2, log.severityNumber);
  }
  if (log.severityText !== undefined && log.severityText.length > 0) {
    w.writeString(3, log.severityText);
  }
  w.beginMessage(5);
  if (typeof log.body === 'string') {
    w.writeString(1, log.body);
  } else if (typeof log.body === 'boolean') {
    w.writeBool(2, log.body);
  } else {
    w.writeDouble(4, log.body);
  }
  w.endMessage();
  if (log.attributes !== undefined) {
    for (const attr of log.attributes) {
      writeKeyValue(w, 6, attr);
    }
  }
  if (log.traceId !== undefined && log.traceId.length === 32) {
    w.writeHexBytes(9, log.traceId, 16);
  }
  if (log.spanId !== undefined && log.spanId.length === 16) {
    w.writeHexBytes(10, log.spanId, 8);
  }
  w.endMessage();
}

export function createOtlpProtobufCodec(pool = new ProtoSlabPool()): TelemetryWireCodec {
  const contentType = 'application/x-protobuf';

  function finalize(writer: ProtoWriter): EncodedPayload {
    let released = false;
    return {
      bytes: writer.toBorrowedUint8Array(),
      contentType,
      release: () => {
        if (released) return;
        released = true;
        pool.release(writer);
      },
    };
  }

  return {
    id: 'otlp-protobuf',
    contentType,
    schemaUrl: OTEL_SEMCONV_SCHEMA_URL,

    encodeTraces(batch: SpanBatchIR): EncodedPayload {
      const w = pool.acquire();
      try {
        w.beginMessage(1);
        writeResource(w, 1, batch.resource);
        w.beginMessage(2);
        writeScope(w, 1, batch.scope);
        for (const span of batch.spans) {
          writeSpan(w, 2, span);
        }
        if (batch.scope.schemaUrl !== undefined) {
          w.writeString(3, batch.scope.schemaUrl);
        }
        w.endMessage();
        if (batch.resource.schemaUrl !== undefined) {
          w.writeString(3, batch.resource.schemaUrl);
        }
        w.endMessage();
        return finalize(w);
      } catch (err) {
        pool.release(w);
        throw err;
      }
    },

    encodeMetrics(batch: MetricBatchIR): EncodedPayload {
      const w = pool.acquire();
      try {
        w.beginMessage(1);
        writeResource(w, 1, batch.resource);
        w.beginMessage(2);
        writeScope(w, 1, batch.scope);
        for (const metric of batch.metrics) {
          writeMetric(w, 2, metric);
        }
        if (batch.scope.schemaUrl !== undefined) {
          w.writeString(3, batch.scope.schemaUrl);
        }
        w.endMessage();
        if (batch.resource.schemaUrl !== undefined) {
          w.writeString(3, batch.resource.schemaUrl);
        }
        w.endMessage();
        return finalize(w);
      } catch (err) {
        pool.release(w);
        throw err;
      }
    },

    encodeLogs(batch: LogBatchIR): EncodedPayload {
      const w = pool.acquire();
      try {
        w.beginMessage(1);
        writeResource(w, 1, batch.resource);
        w.beginMessage(2);
        writeScope(w, 1, batch.scope);
        for (const log of batch.logs) {
          writeLogRecord(w, 2, log);
        }
        if (batch.scope.schemaUrl !== undefined) {
          w.writeString(3, batch.scope.schemaUrl);
        }
        w.endMessage();
        if (batch.resource.schemaUrl !== undefined) {
          w.writeString(3, batch.resource.schemaUrl);
        }
        w.endMessage();
        return finalize(w);
      } catch (err) {
        pool.release(w);
        throw err;
      }
    },
  };
}

export const otlpProtobufCodec: TelemetryWireCodec = createOtlpProtobufCodec();
