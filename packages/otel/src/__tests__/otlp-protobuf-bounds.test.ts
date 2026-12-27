import { describe, expect, it } from 'vitest';
import { NEXTRUSH_ERROR_BRAND } from '@nextrush/errors/structured';
import type { SpanExportRecord } from '@nextrush/telemetry';
import {
  createResourceIR,
  mapSpansToBatchIR,
  otlpProtobufCodec,
  type LogBatchIR,
  type MetricBatchIR,
  type ProfileBatchIR,
  type SpanBatchIR,
} from '../index';
import { MAX_PROTO_FIELDS, readProtoFields } from '../codec/otlp-protobuf';

function encodeVarint(value: bigint): Uint8Array {
  const bytes: number[] = [];
  let remaining = value;
  while (remaining >= 0x80n) {
    bytes.push(Number((remaining & 0x7fn) | 0x80n));
    remaining >>= 7n;
  }
  bytes.push(Number(remaining));
  return Uint8Array.from(bytes);
}

function encodeBytesField(fieldNumber: number, bytes: Uint8Array): Uint8Array {
  return Uint8Array.from([
    ...encodeVarint(BigInt((fieldNumber << 3) | 2)),
    ...encodeVarint(BigInt(bytes.byteLength)),
    ...bytes,
  ]);
}

function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((size, part) => size + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

function nextRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
}

function randomBytes(random: () => number, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) {
    bytes[index] = random() & 0xff;
  }
  return bytes;
}

type ReferenceField =
  | { readonly number: number; readonly wire: 0; readonly value: bigint }
  | { readonly number: number; readonly wire: 1; readonly value: bigint }
  | { readonly number: number; readonly wire: 2; readonly value: Uint8Array }
  | { readonly number: number; readonly wire: 5; readonly value: number };

function referenceReadFields(bytes: Uint8Array): ReferenceField[] {
  const fields: ReferenceField[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let cursor = 0;
  const readVarint = (): bigint => {
    let value = 0n;
    for (let shift = 0n; cursor < bytes.length; shift += 7n) {
      const byte = bytes[cursor++] ?? 0;
      value |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return value;
    }
    throw new Error('Reference oracle found a truncated varint');
  };

  while (cursor < bytes.length) {
    const tag = readVarint();
    const number = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (number === 0) throw new Error('Reference oracle found field number zero');
    if (wire === 0) {
      fields.push({ number, wire, value: readVarint() });
    } else if (wire === 1) {
      if (cursor + 8 > bytes.length) throw new Error('Reference oracle found truncated fixed64');
      fields.push({ number, wire, value: view.getBigUint64(cursor, true) });
      cursor += 8;
    } else if (wire === 2) {
      const length = Number(readVarint());
      if (!Number.isSafeInteger(length) || cursor + length > bytes.length) {
        throw new Error('Reference oracle found a truncated byte field');
      }
      fields.push({ number, wire, value: bytes.slice(cursor, cursor + length) });
      cursor += length;
    } else if (wire === 5) {
      if (cursor + 4 > bytes.length) throw new Error('Reference oracle found truncated fixed32');
      fields.push({ number, wire, value: view.getUint32(cursor, true) });
      cursor += 4;
    } else {
      throw new Error(`Reference oracle found unsupported wire type ${wire}`);
    }
  }
  return fields;
}

function referenceWriteFields(fields: readonly ReferenceField[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const field of fields) {
    chunks.push(encodeVarint(BigInt((field.number * 8) | field.wire)));
    if (field.wire === 0) {
      chunks.push(encodeVarint(field.value));
    } else if (field.wire === 1) {
      const bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setBigUint64(0, field.value, true);
      chunks.push(bytes);
    } else if (field.wire === 2) {
      chunks.push(encodeVarint(BigInt(field.value.length)), field.value);
    } else {
      const bytes = new Uint8Array(4);
      new DataView(bytes.buffer).setUint32(0, field.value, true);
      chunks.push(bytes);
    }
  }
  return concatBytes(...chunks);
}

function assertWireParity<T>(
  batch: T,
  encode: (batch: T) => { readonly bytes: Uint8Array; release(): void },
  decode: (bytes: Uint8Array) => T,
): void {
  const encoded = encode(batch);
  try {
    const fields = referenceReadFields(encoded.bytes);
    expect(referenceWriteFields(fields)).toEqual(encoded.bytes);
    expect(decode(encoded.bytes)).toEqual(batch);
  } finally {
    encoded.release();
  }
}

function assertCleanDecodeFailure(decode: (bytes: Uint8Array) => unknown, bytes: Uint8Array): void {
  try {
    decode(bytes);
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error) || !(NEXTRUSH_ERROR_BRAND in error)) {
      throw error;
    }
    expect(
      'code' in error && typeof error.code === 'string' && error.code.startsWith('OTEL_PROTOBUF_'),
    ).toBe(true);
  }
}

function makeSignalBatches(sample: { readonly id: number; readonly label: string; readonly value: number }): {
  readonly traces: SpanBatchIR;
  readonly metrics: MetricBatchIR;
  readonly logs: LogBatchIR;
  readonly profiles: ProfileBatchIR;
} {
  const resource = { attributes: [{ key: 'sample.id', value: sample.id }] } as const;
  const scope = { name: sample.label } as const;
  const timestamp = BigInt(sample.id + 1);
  return {
    traces: {
      resource,
      scope,
      spans: [
        {
          traceId: 'a'.repeat(32),
          spanId: 'b'.repeat(16),
          name: sample.label,
          kind: 'SERVER',
          startTimeUnixNano: timestamp,
          endTimeUnixNano: timestamp + 1n,
          attributes: [{ key: 'sample.value', value: sample.value }],
          status: { code: 'OK' },
        },
      ],
    },
    metrics: {
      resource,
      scope,
      metrics: [
        {
          name: sample.label,
          type: 'sum',
          aggregationTemporality: 'CUMULATIVE',
          isMonotonic: false,
          numberPoints: [
            {
              attributes: [{ key: 'sample.id', value: sample.id }],
              startTimeUnixNano: timestamp,
              timeUnixNano: timestamp + 1n,
              value: sample.value,
              isInt: true,
            },
          ],
        },
      ],
    },
    logs: {
      resource,
      scope,
      logs: [
        {
          timeUnixNano: timestamp,
          severityNumber: 9,
          severityText: 'INFO',
          body: sample.label,
          attributes: [{ key: 'sample.value', value: sample.value }],
        },
      ],
    },
    profiles: {
      resource,
      scope,
      format: 'pprof',
      payload: Uint8Array.of(sample.id & 0xff, Math.abs(sample.value) & 0xff),
      startTimeUnixNano: timestamp,
      endTimeUnixNano: timestamp + 1n,
      durationUnixNano: 1n,
    },
  };
}

describe('bounded OTLP protobuf decoding', () => {
  it('round-trips generated batches for all signals through an independent protobuf wire oracle', () => {
    const random = nextRandom(20261224);
    for (let run = 0; run < 100; run += 1) {
      const sample = {
        id: random() % 1_000_001,
        label: `sample-${random().toString(16)}-${run}`,
        value: (random() % 20_001) - 10_000,
      };
      const batches = makeSignalBatches(sample);
      assertWireParity(
        batches.traces,
        otlpProtobufCodec.encodeTraces,
        otlpProtobufCodec.decodeTraces!,
      );
      assertWireParity(
        batches.metrics,
        otlpProtobufCodec.encodeMetrics,
        otlpProtobufCodec.decodeMetrics!,
      );
      assertWireParity(batches.logs, otlpProtobufCodec.encodeLogs!, otlpProtobufCodec.decodeLogs!);
      assertWireParity(
        batches.profiles,
        otlpProtobufCodec.encodeProfiles!,
        otlpProtobufCodec.decodeProfiles!,
      );
    }
  });

  it('returns only structured OTLP errors when generated malformed payloads fail decoding', () => {
    const random = nextRandom(20261224);
    const decoders = [
      (bytes: Uint8Array) => otlpProtobufCodec.decodeTraces!(bytes),
      (bytes: Uint8Array) => otlpProtobufCodec.decodeMetrics!(bytes),
      (bytes: Uint8Array) => otlpProtobufCodec.decodeLogs?.(bytes),
      (bytes: Uint8Array) => otlpProtobufCodec.decodeProfiles?.(bytes),
    ] as const;

    for (let run = 0; run < 100; run += 1) {
      const bytes = (() => {
        switch (random() % 5) {
          case 0:
            return randomBytes(random, random() % 513);
          case 1:
            return Uint8Array.of(0x80);
          case 2:
            return Uint8Array.of(0x0a, random() & 0xff);
          case 3: {
            let nested: Uint8Array = Uint8Array.of(0);
            const depth = 65 + (random() % 6);
            for (let index = 0; index < depth; index += 1) {
              nested = encodeBytesField(1, nested);
            }
            return nested;
          }
          default: {
            const count = 1 + (random() % (MAX_PROTO_FIELDS + 1));
            const fields = new Uint8Array(count * 2);
            for (let index = 0; index < count; index += 1) {
              fields[index * 2] = 0x08;
            }
            return fields;
          }
        }
      })();

      for (const decode of decoders) assertCleanDecodeFailure(decode, bytes);
    }
  });

  it('round-trips seeded valid trace batches through the exported codec', () => {
    const random = nextRandom(0x09fc7a11);
    const resource = createResourceIR({ serviceName: 'bounded-decoder-test' });

    for (let index = 0; index < 64; index += 1) {
      const suffix = random().toString(16).padStart(8, '0');
      const span: SpanExportRecord = {
        traceId: `${suffix}${suffix}${suffix}${suffix}`,
        spanId: `${suffix}${suffix}`,
        name: `span-${random()}`,
        kind: 'INTERNAL',
        startTimeMs: random() % 1_000_000,
        durationMs: random() % 10_000,
        statusCode: 200,
        attributes: { sequence: index, sample: random() % 2 === 0 },
      };
      const batch = mapSpansToBatchIR([span], resource);
      const encoded = otlpProtobufCodec.encodeTraces(batch);

      expect(otlpProtobufCodec.decodeTraces!(Uint8Array.from(encoded.bytes))).toEqual(batch);
    }
  });

  it('rejects a thousand-byte continuation-only varint within the width cap', () => {
    expect(() => otlpProtobufCodec.decodeTraces!(new Uint8Array(1000).fill(0x80))).toThrow(
      /varint.*(10|width|long)|too many bytes/i,
    );
  });

  it('rejects a truncated varint', () => {
    expect(() => otlpProtobufCodec.decodeTraces!(Uint8Array.of(0x80))).toThrow(/varint/i);
  });

  it('rejects a declared length larger than the remaining message', () => {
    expect(() => otlpProtobufCodec.decodeTraces!(Uint8Array.of(0x0a, 0x02, 0xff))).toThrow(
      /length|truncated/i,
    );
  });

  it('rejects a declared length larger than the safe integer range', () => {
    const declaredLength = encodeVarint(BigInt(Number.MAX_SAFE_INTEGER) + 1n);
    const message = concatBytes(Uint8Array.of(0x0a), declaredLength);

    expect(() => otlpProtobufCodec.decodeTraces!(message)).toThrow(/unsafe.*length|length.*safe/i);
  });

  it.each([3, 4, 6, 7])('rejects invalid wire type %i', (wireType) => {
    expect(() => otlpProtobufCodec.decodeTraces!(Uint8Array.of((1 << 3) | wireType))).toThrow(
      /wire type/i,
    );
  });

  it('rejects protobuf message nesting deeper than the decoder cap', () => {
    let nested: Uint8Array = Uint8Array.of(0);
    for (let depth = 0; depth < 65; depth += 1) {
      nested = encodeBytesField(1, nested);
    }

    expect(() => readProtoFields(nested, 65)).toThrow(/depth|nest/i);
  });

  it('rejects a message exceeding the field count cap', () => {
    const fields = new Uint8Array((MAX_PROTO_FIELDS + 1) * 2);
    for (let index = 0; index < MAX_PROTO_FIELDS + 1; index += 1) {
      fields[index * 2] = 0x08;
      fields[index * 2 + 1] = 0;
    }

    expect(() => otlpProtobufCodec.decodeTraces!(fields)).toThrow(/field.*(limit|count|maximum)/i);
  });

  it('shares the field budget across sibling protobuf messages', () => {
    const spanFields = new Uint8Array((MAX_PROTO_FIELDS / 2 + 1) * 2);
    for (let index = 0; index < spanFields.byteLength / 2; index += 1) {
      spanFields[index * 2] = 0x10;
      spanFields[index * 2 + 1] = 0;
    }
    const span = encodeBytesField(2, spanFields);
    const resourceSpans = encodeBytesField(2, concatBytes(span, span));
    const request = encodeBytesField(1, resourceSpans);

    expect(() => otlpProtobufCodec.decodeTraces!(request)).toThrow(/field.*(limit|count|maximum)/i);
  });

  it.each([6, 7])('rejects misaligned repeated histogram field %i', (fieldNumber) => {
    const point = encodeBytesField(fieldNumber, Uint8Array.of(0));
    const histogram = encodeBytesField(1, point);
    const metric = encodeBytesField(9, histogram);
    const scopeMetrics = encodeBytesField(2, metric);
    const resourceMetrics = encodeBytesField(2, scopeMetrics);
    const request = encodeBytesField(1, resourceMetrics);

    expect(() => otlpProtobufCodec.decodeMetrics!(request)).toThrow(/whole 64-bit values/i);
  });

  it('counts every field in repeated child messages', () => {
    const fields = new Uint8Array(4);
    for (let index = 0; index < fields.byteLength / 2; index += 1) {
      fields[index * 2] = 0x08;
      fields[index * 2 + 1] = 0;
    }
    const budget = { count: 0 };

    readProtoFields(fields, 0, budget);
    expect(budget.count).toBe(2);
  });

  it('rejects field number 0 and oversized tags that would alias via 32-bit shift', () => {
    const zeroTag = new Uint8Array([0x00, 0x00]);
    expect(() => readProtoFields(zeroTag)).toThrow(/tag|field/i);

    const oversizedTag = new Uint8Array([0x88, 0x80, 0x80, 0x80, 0x10, 0x00]);
    expect(() => readProtoFields(oversizedTag)).toThrow(/tag|field/i);
  });
});
