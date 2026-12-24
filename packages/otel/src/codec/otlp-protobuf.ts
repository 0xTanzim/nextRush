import { OtelError } from '../errors';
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
  type ProfileLineIR,
  type ProfileLocationIR,
  type ProfileSampleIR,
  type ProfileValueTypeIR,
  type ResourceIR,
  type ScopeIR,
  type SpanBatchIR,
  type SpanEventIR,
  type SpanIR,
  type SpanKindIR,
  type SpanLinkIR,
  type SpanStatusCodeIR,
} from '../ir/types';
import { ProtoSlabPool, ProtoWriter, WIRE_LEN } from './proto-writer';
import type { EncodedPayload, TelemetryWireCodec } from './types';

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

const BYTE_HEX_LUT: readonly string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0'),
);

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    out += BYTE_HEX_LUT[bytes[i] ?? 0] ?? '00';
  }
  return out;
}

function temporalityToNum(t: AggregationTemporalityIR | undefined): number {
  return t === 'DELTA' ? 1 : 2;
}

function numToTemporality(n: bigint | undefined): AggregationTemporalityIR {
  return n === 1n ? 'DELTA' : 'CUMULATIVE';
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
    w.writeRawFixed64SafeIntArray(dp.bucketCounts);
  }
  if (dp.explicitBounds.length > 0) {
    w.writeTag(7, WIRE_LEN);
    w.writeVarint32(dp.explicitBounds.length * 8);
    w.writeRawDoubleArray(dp.explicitBounds);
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
  if (log.traceId?.length === 32) {
    w.writeHexBytes(9, log.traceId, 16);
  }
  if (log.spanId?.length === 16) {
    w.writeHexBytes(10, log.spanId, 8);
  }
  w.endMessage();
}

function writeProfile(w: ProtoWriter, fieldNumber: number, batch: ProfileBatchIR): void {
  w.beginMessage(fieldNumber);
  if (batch.sampleType !== undefined) {
    for (const st of batch.sampleType) {
      w.beginMessage(1);
      w.writeString(1, st.type);
      w.writeString(2, st.unit);
      w.endMessage();
    }
  }
  if (batch.samples !== undefined) {
    for (const s of batch.samples) {
      w.beginMessage(2);
      for (const idx of s.locationIndices) {
        w.writeUint32(1, idx);
      }
      for (const val of s.values) {
        w.writeInt53(2, val);
      }
      if (s.attributes !== undefined) {
        for (const attr of s.attributes) {
          writeKeyValue(w, 3, attr);
        }
      }
      if (s.traceId?.length === 32) {
        w.writeHexBytes(4, s.traceId, 16);
      }
      if (s.spanId?.length === 16) {
        w.writeHexBytes(5, s.spanId, 8);
      }
      if (s.timestampsUnixNano !== undefined) {
        for (const ts of s.timestampsUnixNano) {
          w.writeFixed64(6, ts);
        }
      }
      w.endMessage();
    }
  }
  if (batch.locations !== undefined) {
    for (const loc of batch.locations) {
      w.beginMessage(3);
      if (loc.address !== undefined) {
        w.writeFixed64(1, loc.address);
      }
      if (loc.lines !== undefined) {
        for (const line of loc.lines) {
          w.beginMessage(2);
          w.writeUint32(1, line.functionIndex);
          if (line.line !== undefined) w.writeInt53(2, line.line);
          if (line.column !== undefined) w.writeInt53(3, line.column);
          w.endMessage();
        }
      }
      w.endMessage();
    }
  }
  if (batch.functions !== undefined) {
    for (const fn of batch.functions) {
      w.beginMessage(4);
      w.writeString(1, fn.name);
      if (fn.systemName !== undefined) w.writeString(2, fn.systemName);
      if (fn.filename !== undefined) w.writeString(3, fn.filename);
      if (fn.startLine !== undefined) w.writeInt53(4, fn.startLine);
      w.endMessage();
    }
  }
  if (batch.stringTable !== undefined) {
    for (const str of batch.stringTable) {
      w.writeString(5, str);
    }
  }
  const durationNs = batch.durationUnixNano ?? (batch.endTimeUnixNano > batch.startTimeUnixNano ? batch.endTimeUnixNano - batch.startTimeUnixNano : 0n);
  w.writeFixed64(6, batch.startTimeUnixNano);
  w.writeFixed64(7, durationNs);
  w.writeString(8, batch.format);
  if (batch.payload.byteLength > 0) {
    w.writeBytes(9, batch.payload);
  }
  if (batch.profileId !== undefined && batch.profileId.length > 0) {
    w.writeString(10, batch.profileId);
  }
  if (batch.attributes !== undefined) {
    for (const attr of batch.attributes) {
      writeKeyValue(w, 11, attr);
    }
  }
  w.endMessage();
}

interface ProtoField {
  readonly fieldNumber: number;
  readonly wireType: number;
  readonly varint?: bigint;
  readonly fixed64?: bigint;
  readonly bytes?: Uint8Array;
}

export const MAX_PROTO_VARINT_BYTES = 10;
export const MAX_PROTO_DEPTH = 64;
export const MAX_PROTO_FIELDS = 10_000;

interface ProtoFieldBudget {
  count: number;
}

export function readProtoFields(
  buf: Uint8Array,
  depth = 0,
  budget: ProtoFieldBudget = { count: 0 },
): ProtoField[] {
  if (depth > MAX_PROTO_DEPTH) {
    throw new OtelError(
      'OTEL_PROTOBUF_MAX_DEPTH_EXCEEDED',
      `Protobuf message nesting exceeds the maximum depth of ${String(MAX_PROTO_DEPTH)}`,
    );
  }

  const fields: ProtoField[] = [];
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 0;

  function readVarint(): bigint {
    let result = 0n;
    for (let byteIndex = 0; byteIndex < MAX_PROTO_VARINT_BYTES; byteIndex += 1) {
      if (pos >= buf.byteLength) break;
      const byte = buf[pos++] ?? 0;
      if (byteIndex === MAX_PROTO_VARINT_BYTES - 1 && byte > 0x01) {
        throw new OtelError(
          'OTEL_PROTOBUF_INVALID_VARINT',
          `Protobuf varint exceeds the ${String(MAX_PROTO_VARINT_BYTES)}-byte uint64 width`,
        );
      }
      result |= BigInt(byte & 0x7f) << BigInt(byteIndex * 7);
      if ((byte & 0x80) === 0) return result;
    }
    if (pos >= buf.byteLength) {
      throw new OtelError('OTEL_PROTOBUF_TRUNCATED_VARINT', 'Truncated protobuf varint');
    }
    throw new OtelError(
      'OTEL_PROTOBUF_INVALID_VARINT',
      `Protobuf varint exceeds the ${String(MAX_PROTO_VARINT_BYTES)}-byte uint64 width`,
    );
  }

  while (pos < buf.byteLength) {
    if (budget.count >= MAX_PROTO_FIELDS) {
      throw new OtelError(
        'OTEL_PROTOBUF_MAX_FIELDS_EXCEEDED',
        `Protobuf message exceeds the maximum field count of ${String(MAX_PROTO_FIELDS)}`,
      );
    }
    budget.count += 1;
    const rawTag = readVarint();
    if (rawTag < 8n || rawTag > 0xffff_ffffn) {
      throw new OtelError('OTEL_PROTOBUF_INVALID_TAG', 'Protobuf field tag out of valid range');
    }
    const tag = Number(rawTag);
    const fieldNumber = tag >>> 3;
    const wireType = tag & 0x07;
    if (wireType === 0) {
      fields.push({ fieldNumber, wireType, varint: readVarint() });
    } else if (wireType === 1) {
      if (pos + 8 > buf.byteLength) {
        throw new OtelError('OTEL_PROTOBUF_TRUNCATED_FIXED64', 'Truncated protobuf fixed64');
      }
      const fixed64 = view.getBigUint64(pos, true);
      pos += 8;
      fields.push({ fieldNumber, wireType, fixed64 });
    } else if (wireType === 2) {
      const declaredLength = readVarint();
      const remaining = buf.byteLength - pos;
      if (declaredLength > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new OtelError(
          'OTEL_PROTOBUF_INVALID_LENGTH',
          'Protobuf length-delimited field length exceeds the safe integer range',
        );
      }
      const len = Number(declaredLength);
      if (!Number.isSafeInteger(len) || len > remaining) {
        throw new OtelError(
          'OTEL_PROTOBUF_TRUNCATED_LENGTH_DELIMITED',
          'Truncated protobuf length-delimited field',
        );
      }
      const bytes = buf.subarray(pos, pos + len);
      pos += len;
      fields.push({ fieldNumber, wireType, bytes });
    } else {
      throw new OtelError(
        'OTEL_PROTOBUF_UNSUPPORTED_WIRE_TYPE',
        `Unsupported protobuf wire type ${String(wireType)}`,
      );
    }
  }
  return fields;
}

function decodeDoubleFromFixed64(v: bigint): number {
  const tmp = new ArrayBuffer(8);
  const dv = new DataView(tmp);
  dv.setBigUint64(0, v, true);
  return dv.getFloat64(0, true);
}

function decodeAnyValueProto(
  bytes: Uint8Array,
  depth = 0,
  budget: ProtoFieldBudget = { count: 0 },
): AttributePrimitive {
  const fields = readProtoFields(bytes, depth, budget);
  const f = fields[0];
  if (f === undefined) return '';
  if (f.fieldNumber === 1 && f.bytes !== undefined) return TEXT_DECODER.decode(f.bytes);
  if (f.fieldNumber === 2 && f.varint !== undefined) return f.varint !== 0n;
  if (f.fieldNumber === 3 && f.varint !== undefined) return Number(BigInt.asIntN(64, f.varint));
  if (f.fieldNumber === 4 && f.fixed64 !== undefined) return decodeDoubleFromFixed64(f.fixed64);
  return '';
}

function decodeKeyValuesProto(
  fields: readonly ProtoField[],
  fieldNumber: number,
  depth = 0,
  budget: ProtoFieldBudget = { count: 0 },
): KeyValueIR[] {
  const out: KeyValueIR[] = [];
  for (const f of fields) {
    if (f.fieldNumber !== fieldNumber || f.bytes === undefined) continue;
    const kvFields = readProtoFields(f.bytes, depth, budget);
    const keyBytes = kvFields.find((x) => x.fieldNumber === 1)?.bytes;
    const valBytes = kvFields.find((x) => x.fieldNumber === 2)?.bytes;
    if (keyBytes === undefined) continue;
    out.push({
      key: TEXT_DECODER.decode(keyBytes),
      value: valBytes !== undefined ? decodeAnyValueProto(valBytes, depth + 1, budget) : '',
    });
  }
  return out;
}

function decodeResourceProto(
  bytes: Uint8Array | undefined,
  schemaUrl?: string,
  depth = 0,
  budget: ProtoFieldBudget = { count: 0 },
): ResourceIR {
  const attrs =
    bytes !== undefined
      ? decodeKeyValuesProto(readProtoFields(bytes, depth, budget), 1, depth + 1, budget)
      : [];
  return {
    attributes: attrs,
    ...(schemaUrl !== undefined ? { schemaUrl } : {}),
  };
}

function decodeScopeProto(
  bytes: Uint8Array | undefined,
  schemaUrl?: string,
  depth = 0,
  budget: ProtoFieldBudget = { count: 0 },
): ScopeIR {
  if (bytes === undefined) {
    return {
      name: OTEL_INSTRUMENTATION_SCOPE_NAME,
      ...(schemaUrl !== undefined ? { schemaUrl } : {}),
    };
  }
  const fields = readProtoFields(bytes, depth, budget);
  const nameBytes = fields.find((f) => f.fieldNumber === 1)?.bytes;
  const verBytes = fields.find((f) => f.fieldNumber === 2)?.bytes;
  return {
    name: nameBytes !== undefined ? TEXT_DECODER.decode(nameBytes) : OTEL_INSTRUMENTATION_SCOPE_NAME,
    ...(verBytes !== undefined ? { version: TEXT_DECODER.decode(verBytes) } : {}),
    ...(schemaUrl !== undefined ? { schemaUrl } : {}),
  };
}

function decodeExemplarProto(
  bytes: Uint8Array,
  depth = 0,
  budget: ProtoFieldBudget = { count: 0 },
): ExemplarIR {
  const fields = readProtoFields(bytes, depth, budget);
  const timeF = fields.find((f) => f.fieldNumber === 2);
  const valF = fields.find((f) => f.fieldNumber === 3);
  const spanF = fields.find((f) => f.fieldNumber === 4);
  const traceF = fields.find((f) => f.fieldNumber === 5);
  return {
    filteredAttributes: decodeKeyValuesProto(fields, 7, depth + 1, budget),
    timeUnixNano: timeF?.fixed64 ?? 0n,
    value: valF?.fixed64 !== undefined ? decodeDoubleFromFixed64(valF.fixed64) : 0,
    spanId: spanF?.bytes !== undefined ? bytesToHex(spanF.bytes) : '',
    traceId: traceF?.bytes !== undefined ? bytesToHex(traceF.bytes) : '',
  };
}

function decodeNumberDataPointProto(
  bytes: Uint8Array,
  depth = 0,
  budget: ProtoFieldBudget = { count: 0 },
): NumberDataPointIR {
  const fields = readProtoFields(bytes, depth, budget);
  const startF = fields.find((f) => f.fieldNumber === 2);
  const timeF = fields.find((f) => f.fieldNumber === 3);
  const doubleF = fields.find((f) => f.fieldNumber === 4);
  const intF = fields.find((f) => f.fieldNumber === 6);
  const exemplars = fields
    .filter((f) => f.fieldNumber === 5 && f.bytes !== undefined)
    .map((f) => decodeExemplarProto(f.bytes!, depth + 1, budget));
  const isInt = intF?.fixed64 !== undefined;
  return {
    attributes: decodeKeyValuesProto(fields, 7, depth + 1, budget),
    startTimeUnixNano: startF?.fixed64 ?? 0n,
    timeUnixNano: timeF?.fixed64 ?? 0n,
    value: isInt
      ? Number(BigInt.asIntN(64, intF.fixed64 ?? 0n))
      : doubleF?.fixed64 !== undefined
        ? decodeDoubleFromFixed64(doubleF.fixed64)
        : 0,
    ...(isInt ? { isInt: true } : {}),
    ...(exemplars.length > 0 ? { exemplars } : {}),
  };
}

function decodeHistogramDataPointProto(
  bytes: Uint8Array,
  depth = 0,
  budget: ProtoFieldBudget = { count: 0 },
): HistogramDataPointIR {
  const fields = readProtoFields(bytes, depth, budget);
  const startF = fields.find((f) => f.fieldNumber === 2);
  const timeF = fields.find((f) => f.fieldNumber === 3);
  const countF = fields.find((f) => f.fieldNumber === 4);
  const sumF = fields.find((f) => f.fieldNumber === 5);
  const bucketsFields = fields.filter((f) => f.fieldNumber === 6 && f.bytes !== undefined);
  const boundsFields = fields.filter((f) => f.fieldNumber === 7 && f.bytes !== undefined);
  const minF = fields.find((f) => f.fieldNumber === 11);
  const maxF = fields.find((f) => f.fieldNumber === 12);

  const bucketCounts: number[] = [];
  for (const field of bucketsFields) {
    const bytes = field.bytes!;
    if (bytes.byteLength % 8 !== 0) {
      throw new OtelError(
        'OTEL_PROTOBUF_INVALID_PACKED_FIELD',
        'Histogram bucket counts must contain whole 64-bit values',
      );
    }
    const valueCount = bytes.byteLength / 8;
    budget.count += valueCount;
    if (budget.count > MAX_PROTO_FIELDS) {
      throw new OtelError(
        'OTEL_PROTOBUF_MAX_FIELDS_EXCEEDED',
        `Protobuf decode exceeded maximum field limit of ${String(MAX_PROTO_FIELDS)}`,
      );
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < bytes.byteLength; i += 8) {
      bucketCounts.push(Number(dv.getBigUint64(i, true)));
    }
  }
  const explicitBounds: number[] = [];
  for (const field of boundsFields) {
    const bytes = field.bytes!;
    if (bytes.byteLength % 8 !== 0) {
      throw new OtelError(
        'OTEL_PROTOBUF_INVALID_PACKED_FIELD',
        'Histogram explicit bounds must contain whole 64-bit values',
      );
    }
    const valueCount = bytes.byteLength / 8;
    budget.count += valueCount;
    if (budget.count > MAX_PROTO_FIELDS) {
      throw new OtelError(
        'OTEL_PROTOBUF_MAX_FIELDS_EXCEEDED',
        `Protobuf decode exceeded maximum field limit of ${String(MAX_PROTO_FIELDS)}`,
      );
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < bytes.byteLength; i += 8) {
      explicitBounds.push(dv.getFloat64(i, true));
    }
  }
  const exemplars = fields
    .filter((f) => f.fieldNumber === 8 && f.bytes !== undefined)
    .map((f) => decodeExemplarProto(f.bytes!, depth + 1, budget));

  return {
    attributes: decodeKeyValuesProto(fields, 9, depth + 1, budget),
    startTimeUnixNano: startF?.fixed64 ?? 0n,
    timeUnixNano: timeF?.fixed64 ?? 0n,
    count: countF?.fixed64 !== undefined ? Number(countF.fixed64) : 0,
    sum: sumF?.fixed64 !== undefined ? decodeDoubleFromFixed64(sumF.fixed64) : 0,
    ...(minF?.fixed64 !== undefined ? { min: decodeDoubleFromFixed64(minF.fixed64) } : {}),
    ...(maxF?.fixed64 !== undefined ? { max: decodeDoubleFromFixed64(maxF.fixed64) } : {}),
    bucketCounts,
    explicitBounds,
    ...(exemplars.length > 0 ? { exemplars } : {}),
  };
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

    encodeProfiles(batch: ProfileBatchIR): EncodedPayload {
      const w = pool.acquire();
      try {
        w.beginMessage(1);
        writeResource(w, 1, batch.resource);
        w.beginMessage(2);
        writeScope(w, 1, batch.scope);
        writeProfile(w, 2, batch);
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

    decodeTraces(bytes: Uint8Array): SpanBatchIR {
      const budget: ProtoFieldBudget = { count: 0 };
      const reqFields = readProtoFields(bytes, 0, budget);
      const rsBytes = reqFields.find((f) => f.fieldNumber === 1)?.bytes;
      const rsFields = rsBytes !== undefined ? readProtoFields(rsBytes, 1, budget) : [];
      const resBytes = rsFields.find((f) => f.fieldNumber === 1)?.bytes;
      const resSchemaBytes = rsFields.find((f) => f.fieldNumber === 3)?.bytes;
      const ssBytes = rsFields.find((f) => f.fieldNumber === 2)?.bytes;
      const ssFields = ssBytes !== undefined ? readProtoFields(ssBytes, 2, budget) : [];
      const scopeBytes = ssFields.find((f) => f.fieldNumber === 1)?.bytes;
      const scopeSchemaBytes = ssFields.find((f) => f.fieldNumber === 3)?.bytes;

      const spans: SpanIR[] = ssFields
        .filter((f) => f.fieldNumber === 2 && f.bytes !== undefined)
        .map((f) => {
          const sf = readProtoFields(f.bytes!, 3, budget);
          const traceB = sf.find((x) => x.fieldNumber === 1)?.bytes;
          const spanB = sf.find((x) => x.fieldNumber === 2)?.bytes;
          const traceStateB = sf.find((x) => x.fieldNumber === 3)?.bytes;
          const parentB = sf.find((x) => x.fieldNumber === 4)?.bytes;
          const nameB = sf.find((x) => x.fieldNumber === 5)?.bytes;
          const kindV = sf.find((x) => x.fieldNumber === 6)?.varint;
          const startF = sf.find((x) => x.fieldNumber === 7)?.fixed64;
          const endF = sf.find((x) => x.fieldNumber === 8)?.fixed64;
          const droppedAttrV = sf.find((x) => x.fieldNumber === 10)?.varint;
          const droppedEvV = sf.find((x) => x.fieldNumber === 12)?.varint;
          const statusB = sf.find((x) => x.fieldNumber === 15)?.bytes;

          const events: SpanEventIR[] = sf
            .filter((x) => x.fieldNumber === 11 && x.bytes !== undefined)
            .map((evF) => {
              const ef = readProtoFields(evF.bytes!, 4, budget);
              const tF = ef.find((x) => x.fieldNumber === 1)?.fixed64;
              const nB = ef.find((x) => x.fieldNumber === 2)?.bytes;
              return {
                name: nB !== undefined ? TEXT_DECODER.decode(nB) : '',
                timeUnixNano: tF ?? 0n,
                attributes: decodeKeyValuesProto(ef, 3, 5, budget),
              };
            });

          const links: SpanLinkIR[] = sf
            .filter((x) => x.fieldNumber === 14 && x.bytes !== undefined)
            .map((lkF) => {
              const lf = readProtoFields(lkF.bytes!, 4, budget);
              const ltB = lf.find((x) => x.fieldNumber === 1)?.bytes;
              const lsB = lf.find((x) => x.fieldNumber === 2)?.bytes;
              const ltsB = lf.find((x) => x.fieldNumber === 3)?.bytes;
              return {
                traceId: ltB !== undefined ? bytesToHex(ltB) : '',
                spanId: lsB !== undefined ? bytesToHex(lsB) : '',
                ...(ltsB !== undefined ? { traceState: TEXT_DECODER.decode(ltsB) } : {}),
                attributes: decodeKeyValuesProto(lf, 4, 5, budget),
              };
            });

          let statusCode: SpanStatusCodeIR = 'UNSET';
          let statusMessage: string | undefined;
          if (statusB !== undefined) {
            const stf = readProtoFields(statusB, 4, budget);
            const msgB = stf.find((x) => x.fieldNumber === 2)?.bytes;
            const codeV = stf.find((x) => x.fieldNumber === 3)?.varint;
            statusCode = NUM_SPAN_STATUS[Number(codeV ?? 0n)] ?? 'UNSET';
            if (msgB !== undefined) statusMessage = TEXT_DECODER.decode(msgB);
          }

          return {
            traceId: traceB !== undefined ? bytesToHex(traceB) : '',
            spanId: spanB !== undefined ? bytesToHex(spanB) : '',
            ...(parentB !== undefined ? { parentSpanId: bytesToHex(parentB) } : {}),
            ...(traceStateB !== undefined ? { traceState: TEXT_DECODER.decode(traceStateB) } : {}),
            name: nameB !== undefined ? TEXT_DECODER.decode(nameB) : '',
            kind: NUM_SPAN_KIND[Number(kindV ?? 1n)] ?? 'INTERNAL',
            startTimeUnixNano: startF ?? 0n,
            endTimeUnixNano: endF ?? 0n,
            attributes: decodeKeyValuesProto(sf, 9, 4, budget),
            ...(events.length > 0 ? { events } : {}),
            ...(links.length > 0 ? { links } : {}),
            ...(droppedAttrV !== undefined ? { droppedAttributesCount: Number(droppedAttrV) } : {}),
            ...(droppedEvV !== undefined ? { droppedEventsCount: Number(droppedEvV) } : {}),
            status: {
              code: statusCode,
              ...(statusMessage !== undefined ? { message: statusMessage } : {}),
            },
          };
        });

      return {
        resource: decodeResourceProto(
          resBytes,
          resSchemaBytes !== undefined ? TEXT_DECODER.decode(resSchemaBytes) : undefined,
          2,
          budget,
        ),
        scope: decodeScopeProto(
          scopeBytes,
          scopeSchemaBytes !== undefined ? TEXT_DECODER.decode(scopeSchemaBytes) : undefined,
          3,
          budget,
        ),
        spans,
      };
    },

    decodeMetrics(bytes: Uint8Array): MetricBatchIR {
      const budget: ProtoFieldBudget = { count: 0 };
      const reqFields = readProtoFields(bytes, 0, budget);
      const rmBytes = reqFields.find((f) => f.fieldNumber === 1)?.bytes;
      const rmFields = rmBytes !== undefined ? readProtoFields(rmBytes, 1, budget) : [];
      const resBytes = rmFields.find((f) => f.fieldNumber === 1)?.bytes;
      const resSchemaBytes = rmFields.find((f) => f.fieldNumber === 3)?.bytes;
      const smBytes = rmFields.find((f) => f.fieldNumber === 2)?.bytes;
      const smFields = smBytes !== undefined ? readProtoFields(smBytes, 2, budget) : [];
      const scopeBytes = smFields.find((f) => f.fieldNumber === 1)?.bytes;
      const scopeSchemaBytes = smFields.find((f) => f.fieldNumber === 3)?.bytes;

      const metrics: MetricIR[] = smFields
        .filter((f) => f.fieldNumber === 2 && f.bytes !== undefined)
        .map((f) => {
          const mf = readProtoFields(f.bytes!, 3, budget);
          const nameB = mf.find((x) => x.fieldNumber === 1)?.bytes;
          const descB = mf.find((x) => x.fieldNumber === 2)?.bytes;
          const unitB = mf.find((x) => x.fieldNumber === 3)?.bytes;
          const gaugeB = mf.find((x) => x.fieldNumber === 5)?.bytes;
          const sumB = mf.find((x) => x.fieldNumber === 7)?.bytes;
          const histB = mf.find((x) => x.fieldNumber === 9)?.bytes;

          const base = {
            name: nameB !== undefined ? TEXT_DECODER.decode(nameB) : '',
            ...(descB !== undefined ? { description: TEXT_DECODER.decode(descB) } : {}),
            ...(unitB !== undefined ? { unit: TEXT_DECODER.decode(unitB) } : {}),
          };

          if (gaugeB !== undefined) {
            const gf = readProtoFields(gaugeB, 4, budget);
            return {
              ...base,
              type: 'gauge' as const,
              numberPoints: gf
                .filter((x) => x.fieldNumber === 1 && x.bytes !== undefined)
                .map((x) => decodeNumberDataPointProto(x.bytes!, 5, budget)),
            };
          }
          if (sumB !== undefined) {
            const sf = readProtoFields(sumB, 4, budget);
            const tempV = sf.find((x) => x.fieldNumber === 2)?.varint;
            const monoV = sf.find((x) => x.fieldNumber === 3)?.varint;
            return {
              ...base,
              type: 'sum' as const,
              aggregationTemporality: numToTemporality(tempV),
              isMonotonic: monoV === 1n,
              numberPoints: sf
                .filter((x) => x.fieldNumber === 1 && x.bytes !== undefined)
                .map((x) => decodeNumberDataPointProto(x.bytes!, 5, budget)),
            };
          }
          const hf = histB !== undefined ? readProtoFields(histB, 4, budget) : [];
          const tempV = hf.find((x) => x.fieldNumber === 2)?.varint;
          return {
            ...base,
            type: 'histogram' as const,
            aggregationTemporality: numToTemporality(tempV),
            histogramPoints: hf
              .filter((x) => x.fieldNumber === 1 && x.bytes !== undefined)
              .map((x) => decodeHistogramDataPointProto(x.bytes!, 5, budget)),
          };
        });

      return {
        resource: decodeResourceProto(
          resBytes,
          resSchemaBytes !== undefined ? TEXT_DECODER.decode(resSchemaBytes) : undefined,
          2,
          budget,
        ),
        scope: decodeScopeProto(
          scopeBytes,
          scopeSchemaBytes !== undefined ? TEXT_DECODER.decode(scopeSchemaBytes) : undefined,
          3,
          budget,
        ),
        metrics,
      };
    },

    decodeLogs(bytes: Uint8Array): LogBatchIR {
      const budget: ProtoFieldBudget = { count: 0 };
      const reqFields = readProtoFields(bytes, 0, budget);
      const rlBytes = reqFields.find((f) => f.fieldNumber === 1)?.bytes;
      const rlFields = rlBytes !== undefined ? readProtoFields(rlBytes, 1, budget) : [];
      const resBytes = rlFields.find((f) => f.fieldNumber === 1)?.bytes;
      const resSchemaBytes = rlFields.find((f) => f.fieldNumber === 3)?.bytes;
      const slBytes = rlFields.find((f) => f.fieldNumber === 2)?.bytes;
      const slFields = slBytes !== undefined ? readProtoFields(slBytes, 2, budget) : [];
      const scopeBytes = slFields.find((f) => f.fieldNumber === 1)?.bytes;
      const scopeSchemaBytes = slFields.find((f) => f.fieldNumber === 3)?.bytes;

      const logs: LogRecordIR[] = slFields
        .filter((f) => f.fieldNumber === 2 && f.bytes !== undefined)
        .map((f) => {
          const lf = readProtoFields(f.bytes!, 3, budget);
          const timeF = lf.find((x) => x.fieldNumber === 1)?.fixed64;
          const sevNumV = lf.find((x) => x.fieldNumber === 2)?.varint;
          const sevTextB = lf.find((x) => x.fieldNumber === 3)?.bytes;
          const bodyB = lf.find((x) => x.fieldNumber === 5)?.bytes;
          const traceB = lf.find((x) => x.fieldNumber === 9)?.bytes;
          const spanB = lf.find((x) => x.fieldNumber === 10)?.bytes;
          const attrs = decodeKeyValuesProto(lf, 6, 4, budget);
          return {
            timeUnixNano: timeF ?? 0n,
            ...(sevNumV !== undefined ? { severityNumber: Number(sevNumV) } : {}),
            ...(sevTextB !== undefined ? { severityText: TEXT_DECODER.decode(sevTextB) } : {}),
            body: bodyB !== undefined ? decodeAnyValueProto(bodyB, 4, budget) : '',
            ...(attrs.length > 0 ? { attributes: attrs } : {}),
            ...(traceB !== undefined ? { traceId: bytesToHex(traceB) } : {}),
            ...(spanB !== undefined ? { spanId: bytesToHex(spanB) } : {}),
          };
        });

      return {
        resource: decodeResourceProto(
          resBytes,
          resSchemaBytes !== undefined ? TEXT_DECODER.decode(resSchemaBytes) : undefined,
          2,
          budget,
        ),
        scope: decodeScopeProto(
          scopeBytes,
          scopeSchemaBytes !== undefined ? TEXT_DECODER.decode(scopeSchemaBytes) : undefined,
          3,
          budget,
        ),
        logs,
      };
    },

    decodeProfiles(bytes: Uint8Array): ProfileBatchIR {
      const budget: ProtoFieldBudget = { count: 0 };
      const reqFields = readProtoFields(bytes, 0, budget);
      const rpBytes = reqFields.find((f) => f.fieldNumber === 1)?.bytes;
      const rpFields = rpBytes !== undefined ? readProtoFields(rpBytes, 1, budget) : [];
      const resBytes = rpFields.find((f) => f.fieldNumber === 1)?.bytes;
      const resSchemaBytes = rpFields.find((f) => f.fieldNumber === 3)?.bytes;
      const spBytes = rpFields.find((f) => f.fieldNumber === 2)?.bytes;
      const spFields = spBytes !== undefined ? readProtoFields(spBytes, 2, budget) : [];
      const scopeBytes = spFields.find((f) => f.fieldNumber === 1)?.bytes;
      const scopeSchemaBytes = spFields.find((f) => f.fieldNumber === 3)?.bytes;
      const profBytes = spFields.find((f) => f.fieldNumber === 2)?.bytes;
      const pf = profBytes !== undefined ? readProtoFields(profBytes, 3, budget) : [];

      const sampleType: ProfileValueTypeIR[] = pf
        .filter((f) => f.fieldNumber === 1 && f.bytes !== undefined)
        .map((f) => {
          const stf = readProtoFields(f.bytes!, 4, budget);
          const tB = stf.find((x) => x.fieldNumber === 1)?.bytes;
          const uB = stf.find((x) => x.fieldNumber === 2)?.bytes;
          return {
            type: tB !== undefined ? TEXT_DECODER.decode(tB) : '',
            unit: uB !== undefined ? TEXT_DECODER.decode(uB) : '',
          };
        });

      const samples: ProfileSampleIR[] = pf
        .filter((f) => f.fieldNumber === 2 && f.bytes !== undefined)
        .map((f) => {
          const sf = readProtoFields(f.bytes!, 4, budget);
          const locationIndices = sf
            .filter((x) => x.fieldNumber === 1 && x.varint !== undefined)
            .map((x) => Number(x.varint));
          const values = sf
            .filter((x) => x.fieldNumber === 2 && x.varint !== undefined)
            .map((x) => Number(BigInt.asIntN(64, x.varint ?? 0n)));
          const attrs = decodeKeyValuesProto(sf, 3, 5, budget);
          const traceB = sf.find((x) => x.fieldNumber === 4)?.bytes;
          const spanB = sf.find((x) => x.fieldNumber === 5)?.bytes;
          const timestamps = sf
            .filter((x) => x.fieldNumber === 6 && x.fixed64 !== undefined)
            .map((x) => x.fixed64 ?? 0n);
          return {
            locationIndices,
            values,
            ...(attrs.length > 0 ? { attributes: attrs } : {}),
            ...(traceB !== undefined ? { traceId: bytesToHex(traceB) } : {}),
            ...(spanB !== undefined ? { spanId: bytesToHex(spanB) } : {}),
            ...(timestamps.length > 0 ? { timestampsUnixNano: timestamps } : {}),
          };
        });

      const locations: ProfileLocationIR[] = pf
        .filter((f) => f.fieldNumber === 3 && f.bytes !== undefined)
        .map((f) => {
          const lf = readProtoFields(f.bytes!, 4, budget);
          const addrF = lf.find((x) => x.fieldNumber === 1)?.fixed64;
          const lines: ProfileLineIR[] = lf
            .filter((x) => x.fieldNumber === 2 && x.bytes !== undefined)
            .map((lineF) => {
              const lineFields = readProtoFields(lineF.bytes!, 5, budget);
              const fnIdx = lineFields.find((x) => x.fieldNumber === 1)?.varint;
              const ln = lineFields.find((x) => x.fieldNumber === 2)?.varint;
              const col = lineFields.find((x) => x.fieldNumber === 3)?.varint;
              return {
                functionIndex: Number(fnIdx ?? 0n),
                ...(ln !== undefined ? { line: Number(BigInt.asIntN(64, ln)) } : {}),
                ...(col !== undefined ? { column: Number(BigInt.asIntN(64, col)) } : {}),
              };
            });
          return {
            ...(addrF !== undefined ? { address: addrF } : {}),
            ...(lines.length > 0 ? { lines } : {}),
          };
        });

      const functions: ProfileFunctionIR[] = pf
        .filter((f) => f.fieldNumber === 4 && f.bytes !== undefined)
        .map((f) => {
          const ff = readProtoFields(f.bytes!, 4, budget);
          const nameB = ff.find((x) => x.fieldNumber === 1)?.bytes;
          const sysB = ff.find((x) => x.fieldNumber === 2)?.bytes;
          const fileB = ff.find((x) => x.fieldNumber === 3)?.bytes;
          const startV = ff.find((x) => x.fieldNumber === 4)?.varint;
          return {
            name: nameB !== undefined ? TEXT_DECODER.decode(nameB) : '',
            ...(sysB !== undefined ? { systemName: TEXT_DECODER.decode(sysB) } : {}),
            ...(fileB !== undefined ? { filename: TEXT_DECODER.decode(fileB) } : {}),
            ...(startV !== undefined ? { startLine: Number(BigInt.asIntN(64, startV)) } : {}),
          };
        });

      const stringTable = pf
        .filter((f) => f.fieldNumber === 5 && f.bytes !== undefined)
        .map((f) => TEXT_DECODER.decode(f.bytes));

      const startTimeUnixNano = pf.find((f) => f.fieldNumber === 6)?.fixed64 ?? 0n;
      const durationUnixNano = pf.find((f) => f.fieldNumber === 7)?.fixed64 ?? 0n;
      const formatB = pf.find((f) => f.fieldNumber === 8)?.bytes;
      const payloadB = pf.find((f) => f.fieldNumber === 9)?.bytes;
      const profileIdB = pf.find((f) => f.fieldNumber === 10)?.bytes;
      const attrs = decodeKeyValuesProto(pf, 11, 4, budget);

      return {
        resource: decodeResourceProto(
          resBytes,
          resSchemaBytes !== undefined ? TEXT_DECODER.decode(resSchemaBytes) : undefined,
          2,
          budget,
        ),
        scope: decodeScopeProto(
          scopeBytes,
          scopeSchemaBytes !== undefined ? TEXT_DECODER.decode(scopeSchemaBytes) : undefined,
          3,
          budget,
        ),
        format: formatB !== undefined ? TEXT_DECODER.decode(formatB) : '',
        payload: payloadB !== undefined ? payloadB.slice() : new Uint8Array(0),
        startTimeUnixNano,
        endTimeUnixNano: startTimeUnixNano + durationUnixNano,
        ...(durationUnixNano > 0n ? { durationUnixNano } : {}),
        ...(sampleType.length > 0 ? { sampleType } : {}),
        ...(samples.length > 0 ? { samples } : {}),
        ...(locations.length > 0 ? { locations } : {}),
        ...(functions.length > 0 ? { functions } : {}),
        ...(stringTable.length > 0 ? { stringTable } : {}),
        ...(profileIdB !== undefined ? { profileId: TEXT_DECODER.decode(profileIdB) } : {}),
        ...(attrs.length > 0 ? { attributes: attrs } : {}),
      };
    },
  };
}

export const otlpProtobufCodec: TelemetryWireCodec = createOtlpProtobufCodec();
