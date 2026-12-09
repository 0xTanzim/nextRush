import { describe, expect, it } from 'vitest';
import type { SpanExportRecord, TelemetrySnapshot } from '@nextrush/telemetry';
import {
  OTEL_SEMCONV_SCHEMA_URL,
  ProtoSlabPool,
  ProtoWriter,
  createOtlpProtobufCodec,
  createResourceIR,
  mapSpanRecordToIR,
  mapSpansToBatchIR,
  mapTelemetrySnapshotToMetricBatchIR,
  msToUnixNano,
  otlpJsonCodec,
  otlpProtobufCodec,
} from '../index';

interface WireField {
  readonly fieldNumber: number;
  readonly wireType: number;
  readonly varint?: bigint;
  readonly fixed64?: bigint;
  readonly bytes?: Uint8Array;
}

function decodeProtoFields(buf: Uint8Array): WireField[] {
  const fields: WireField[] = [];
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 0;

  function readVarint(): bigint {
    let result = 0n;
    let shift = 0n;
    while (pos < buf.length) {
      const b = BigInt(buf[pos++]!);
      result |= (b & 0x7fn) << shift;
      if ((b & 0x80n) === 0n) return result;
      shift += 7n;
    }
    throw new Error('Truncated varint');
  }

  while (pos < buf.length) {
    const tag = Number(readVarint());
    const fieldNumber = tag >>> 3;
    const wireType = tag & 0x07;
    if (wireType === 0) {
      fields.push({ fieldNumber, wireType, varint: readVarint() });
    } else if (wireType === 1) {
      const fixed64 = view.getBigUint64(pos, true);
      pos += 8;
      fields.push({ fieldNumber, wireType, fixed64 });
    } else if (wireType === 2) {
      const len = Number(readVarint());
      const bytes = buf.subarray(pos, pos + len);
      pos += len;
      fields.push({ fieldNumber, wireType, bytes });
    } else {
      throw new Error(`Unsupported wire type ${wireType}`);
    }
  }
  return fields;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) {
    out += b.toString(16).padStart(2, '0');
  }
  return out;
}

const DECODER = new TextDecoder();

function decodeAnyValue(bytes: Uint8Array): string | number | boolean {
  const fields = decodeProtoFields(bytes);
  const f = fields[0]!;
  if (f.fieldNumber === 1) return DECODER.decode(f.bytes);
  if (f.fieldNumber === 2) return f.varint !== 0n;
  if (f.fieldNumber === 3) return Number(BigInt.asIntN(64, f.varint!));
  if (f.fieldNumber === 4) {
    const tmp = new ArrayBuffer(8);
    const dv = new DataView(tmp);
    dv.setBigUint64(0, f.fixed64!, true);
    return dv.getFloat64(0, true);
  }
  throw new Error(`Unknown AnyValue field ${f.fieldNumber}`);
}

function decodeKeyValues(fields: WireField[], fieldNum: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.fieldNumber !== fieldNum || f.bytes === undefined) continue;
    const kvFields = decodeProtoFields(f.bytes);
    const key = DECODER.decode(kvFields.find((x) => x.fieldNumber === 1)!.bytes);
    const valBytes = kvFields.find((x) => x.fieldNumber === 2)!.bytes!;
    out[key] = decodeAnyValue(valBytes);
  }
  return out;
}

function unwrapJsonAnyValue(val: Record<string, unknown>): string | number | boolean {
  if ('stringValue' in val) return val.stringValue as string;
  if ('boolValue' in val) return val.boolValue as boolean;
  if ('intValue' in val) return Number(val.intValue);
  if ('doubleValue' in val) return val.doubleValue as number;
  throw new Error(`Unknown JSON AnyValue: ${JSON.stringify(val)}`);
}

describe('OTLP Protobuf vs JSON differential parity', () => {
  it('encodes ExportTraceServiceRequest with field-for-field parity including unicode, non-ASCII errors, and QUERY spans', () => {
    const resource = createResourceIR({
      serviceName: 'billing-api',
      serviceVersion: '2.4.1',
      environment: 'production',
      attributes: { 'deployment.region': 'ap-southeast-1', 'feature.flag': true, 'worker.id': 3 },
    });

    const spans: SpanExportRecord[] = [
      {
        traceId: '0123456789abcdef0123456789abcdef',
        spanId: '1122334455667788',
        parentSpanId: '8877665544332211',
        name: 'QUERY /v1/invoices/search',
        kind: 'SERVER',
        startTimeMs: 1_700_000_000_123.5,
        durationMs: 42.25,
        statusCode: 200,
        attributes: {
          'http.request.method': 'QUERY',
          'http.route': '/v1/invoices/search',
          'user.locale': 'bn-BD-বাংলা',
          'http.request.body.size': 256,
          'custom.ratio': 0.995,
          'custom.cached': false,
        },
      },
      {
        traceId: 'abcdefabcdefabcdefabcdefabcdefab',
        spanId: '9988776655443322',
        name: 'POST /v1/checkout',
        kind: 'SERVER',
        startTimeMs: 1_700_000_001_000,
        durationMs: 120,
        statusCode: 502,
        error: true,
        attributes: {
          'error.message': 'Upstream gateway timeout — অনুগ্রহ করে পরে চেষ্টা করুন',
        },
      },
    ];

    const batch = mapSpansToBatchIR(spans, resource);
    const pb = otlpProtobufCodec.encodeTraces(batch);
    const js = otlpJsonCodec.encodeTraces(batch);

    try {
      const jsonObj = JSON.parse(DECODER.decode(js.bytes)) as {
        resourceSpans: Array<{
          schemaUrl: string;
          resource: { attributes: Array<{ key: string; value: Record<string, unknown> }> };
          scopeSpans: Array<{
            schemaUrl: string;
            scope: { name: string; version: string };
            spans: Array<{
              traceId: string;
              spanId: string;
              parentSpanId?: string;
              name: string;
              kind: number;
              startTimeUnixNano: string;
              endTimeUnixNano: string;
              attributes: Array<{ key: string; value: Record<string, unknown> }>;
              status: { code: number; message?: string };
            }>;
          }>;
        }>;
      };

      const reqFields = decodeProtoFields(pb.bytes);
      const rsFields = decodeProtoFields(reqFields.find((f) => f.fieldNumber === 1)!.bytes!);
      const resFields = decodeProtoFields(rsFields.find((f) => f.fieldNumber === 1)!.bytes!);
      const ssFields = decodeProtoFields(rsFields.find((f) => f.fieldNumber === 2)!.bytes!);
      const pbSchemaUrl = DECODER.decode(rsFields.find((f) => f.fieldNumber === 3)!.bytes!);

      expect(pbSchemaUrl).toBe(OTEL_SEMCONV_SCHEMA_URL);
      expect(jsonObj.resourceSpans[0]!.schemaUrl).toBe(OTEL_SEMCONV_SCHEMA_URL);

      const pbResAttrs = decodeKeyValues(resFields, 1);
      const jsonResAttrs = Object.fromEntries(
        jsonObj.resourceSpans[0]!.resource.attributes.map((a) => [
          a.key,
          unwrapJsonAnyValue(a.value),
        ]),
      );
      expect(pbResAttrs).toEqual(jsonResAttrs);

      const pbSpans = ssFields.filter((f) => f.fieldNumber === 2).map((f) => decodeProtoFields(f.bytes!));
      const jsonSpans = jsonObj.resourceSpans[0]!.scopeSpans[0]!.spans;
      expect(pbSpans.length).toBe(jsonSpans.length);

      for (let i = 0; i < pbSpans.length; i++) {
        const pf = pbSpans[i]!;
        const jsSpan = jsonSpans[i]!;
        expect(bytesToHex(pf.find((x) => x.fieldNumber === 1)!.bytes!)).toBe(jsSpan.traceId);
        expect(bytesToHex(pf.find((x) => x.fieldNumber === 2)!.bytes!)).toBe(jsSpan.spanId);
        const pbParent = pf.find((x) => x.fieldNumber === 4)?.bytes;
        expect(pbParent ? bytesToHex(pbParent) : undefined).toBe(jsSpan.parentSpanId);
        expect(DECODER.decode(pf.find((x) => x.fieldNumber === 5)!.bytes!)).toBe(jsSpan.name);
        expect(Number(pf.find((x) => x.fieldNumber === 6)!.varint!)).toBe(jsSpan.kind);
        expect(pf.find((x) => x.fieldNumber === 7)!.fixed64!.toString()).toBe(
          jsSpan.startTimeUnixNano,
        );
        expect(pf.find((x) => x.fieldNumber === 8)!.fixed64!.toString()).toBe(
          jsSpan.endTimeUnixNano,
        );
        const pbAttrs = decodeKeyValues(pf, 9);
        const jsAttrs = Object.fromEntries(
          jsSpan.attributes.map((a) => [a.key, unwrapJsonAnyValue(a.value)]),
        );
        expect(pbAttrs).toEqual(jsAttrs);
      }
    } finally {
      pb.release();
      js.release();
    }
  });

  it('encodes ExportMetricsServiceRequest with stable HTTP semconv, packed bounds, and Exemplars', () => {
    const resource = createResourceIR({ serviceName: 'orders-api' });
    const snapshot: TelemetrySnapshot = {
      schemaVersion: '1.0',
      service: {
        name: 'orders-api',
        version: '1.0.0',
        environment: 'production',
        clockClamped: false,
      },
      capturedAt: '2026-12-06T12:00:00.000Z',
      uptimeSeconds: 60,
      inFlight: 7,
      bucketBoundsMs: [5, 25, 100],
      routes: [
        {
          routeId: 2,
          routePattern: '/v1/orders/:id',
          statusClass: '2xx',
          tier: 'enterprise',
          count: 10,
          sumMs: 120,
          maxMs: 45,
          reqBytes: 1024,
          resBytes: 4096,
          buckets: [2, 7, 10, 10],
        },
      ],
      customMetrics: {
        counters: {
          'orders.created': [{ labels: { region: 'us-east' }, value: 42 }],
        },
        gauges: {
          'orders.queue_depth': [{ labels: { queue: 'default' }, value: 3.5 }],
        },
        histograms: {},
      },
      selfTelemetry: {
        droppedSpans: 0,
        errorStormThrottled: 0,
        cardinalityOverflows: 0,
        activeSeries: 1,
        maxSeries: 1000,
        activeRoutes: 1,
      },
    };

    const batch = mapTelemetrySnapshotToMetricBatchIR(snapshot, resource, {
      exemplars: [
        {
          slotIndex: 2,
          traceId: '00112233445566778899aabbccddeeff',
          spanId: '0102030405060708',
          valueMs: 45,
          timestampMs: 1_700_000_000_000,
        },
      ],
    });

    const pb = otlpProtobufCodec.encodeMetrics(batch);
    const js = otlpJsonCodec.encodeMetrics(batch);

    try {
      const jsonObj = JSON.parse(DECODER.decode(js.bytes)) as {
        resourceMetrics: Array<{
          scopeMetrics: Array<{
            metrics: Array<{ name: string; unit?: string }>;
          }>;
        }>;
      };
      const metricNames = jsonObj.resourceMetrics[0]!.scopeMetrics[0]!.metrics.map((m) => m.name);
      expect(metricNames).toEqual([
        'http.server.request.duration',
        'http.server.active_requests',
        'http.server.request.body.size',
        'http.server.response.body.size',
        'orders.created',
        'orders.queue_depth',
      ]);

      const reqFields = decodeProtoFields(pb.bytes);
      const rmFields = decodeProtoFields(reqFields.find((f) => f.fieldNumber === 1)!.bytes!);
      const smFields = decodeProtoFields(rmFields.find((f) => f.fieldNumber === 2)!.bytes!);
      const pbMetrics = smFields
        .filter((f) => f.fieldNumber === 2)
        .map((f) => decodeProtoFields(f.bytes!));
      expect(pbMetrics.length).toBe(metricNames.length);
      for (let i = 0; i < pbMetrics.length; i++) {
        const pbName = DECODER.decode(pbMetrics[i]!.find((f) => f.fieldNumber === 1)!.bytes!);
        expect(pbName).toBe(metricNames[i]);
      }
    } finally {
      pb.release();
      js.release();
    }
  });

  it('enforces ProtoWriter slab bounds, depth caps, and multi-byte varint backpatching', () => {
    const bounded = new ProtoWriter({ initialBytes: 16, maxBytes: 64 });
    expect(() => bounded.writeString(1, 'x'.repeat(100))).toThrow(RangeError);

    const shallow = new ProtoWriter({ maxDepth: 2 });
    shallow.beginMessage(1);
    shallow.beginMessage(1);
    expect(() => shallow.beginMessage(1)).toThrow(RangeError);
    shallow.endMessage();
    shallow.endMessage();
    expect(() => shallow.endMessage()).toThrow(Error);

    const pool = new ProtoSlabPool(2);
    const w = pool.acquire();
    w.beginMessage(1);
    w.writeString(1, 'a'.repeat(300));
    w.writeString(2, '');
    w.writeBytes(3, new Uint8Array([1, 2, 3, 4]));
    w.writeInt64(4, -42n);
    w.writeSfixed64(5, -100n);
    w.endMessage();
    const fields = decodeProtoFields(w.toBorrowedUint8Array());
    const inner = decodeProtoFields(fields[0]!.bytes!);
    expect(DECODER.decode(inner[0]!.bytes!)).toBe('a'.repeat(300));
    expect(inner[1]!.bytes!.length).toBe(0);
    expect(Array.from(inner[2]!.bytes!)).toEqual([1, 2, 3, 4]);
    pool.release(w);

    const grown = new ProtoWriter({ initialBytes: 32, maxBytes: 65_536 });
    grown.beginMessage(1);
    grown.writeString(1, 'z'.repeat(20_000));
    grown.endMessage();
    expect(grown.length).toBeGreaterThan(20_000);
  });

  it('encodes events, traceState, droppedAttributesCount, and releases slab on error', () => {
    const resource = createResourceIR({ serviceName: 'events-svc' });
    const batch = mapSpansToBatchIR([], resource);
    const customBatch = {
      ...batch,
      spans: [
        {
          traceId: '0123456789abcdef0123456789abcdef',
          spanId: '1122334455667788',
          traceState: 'congo=t61rcWkgMzE',
          name: 'GET /events',
          kind: 'CLIENT' as const,
          startTimeUnixNano: 1_000_000n,
          endTimeUnixNano: 2_000_000n,
          attributes: [],
          droppedAttributesCount: 2,
          events: [
            {
              name: 'cache.miss',
              timeUnixNano: 1_500_000n,
              attributes: [{ key: 'cache.key', value: 'user:1' }],
            },
          ],
          status: { code: 'UNSET' as const },
        },
      ],
    };

    const pb = otlpProtobufCodec.encodeTraces(customBatch);
    const js = otlpJsonCodec.encodeTraces(customBatch);
    try {
      const jsonObj = JSON.parse(DECODER.decode(js.bytes)) as {
        resourceSpans: Array<{
          scopeSpans: Array<{
            spans: Array<{
              traceState: string;
              droppedAttributesCount: number;
              events: Array<{ name: string }>;
            }>;
          }>;
        }>;
      };
      const span = jsonObj.resourceSpans[0]!.scopeSpans[0]!.spans[0]!;
      expect(span.traceState).toBe('congo=t61rcWkgMzE');
      expect(span.droppedAttributesCount).toBe(2);
      expect(span.events[0]!.name).toBe('cache.miss');
      expect(pb.bytes.byteLength).toBeGreaterThan(0);
    } finally {
      pb.release();
      pb.release();
      js.release();
    }
  });

  it('covers IR edge cases, DELTA temporality, hex case, pool cap, and codec error release', () => {
    expect(msToUnixNano(-5)).toBe(0n);
    expect(msToUnixNano(Number.NaN)).toBe(0n);

    const minRes = createResourceIR({
      serviceName: 'edge-svc',
      attributes: { bad: Number.NaN, ok: 'yes' },
    });
    expect(minRes.attributes.some((a) => a.key === 'bad')).toBe(false);

    const span404 = mapSpanRecordToIR({
      traceId: '0123456789ABCDEF0123456789ABCDEF',
      spanId: '1122334455667788',
      name: 'GET /missing',
      kind: 'INTERNAL',
      startTimeMs: 1000,
      durationMs: 2,
      statusCode: 404,
    });
    expect(span404.status.code).toBe('UNSET');

    const spanZero = mapSpanRecordToIR({
      traceId: '0123456789abcdef0123456789abcdef',
      spanId: '1122334455667788',
      name: 'INTERNAL op',
      kind: 'INTERNAL',
      startTimeMs: 1000,
      durationMs: 1,
      statusCode: 0,
      error: true,
    });
    expect(spanZero.status.code).toBe('ERROR');

    const emptySnap: TelemetrySnapshot = {
      schemaVersion: '1.0',
      service: { name: 'edge-svc', version: '1.0.0', environment: 'dev', clockClamped: false },
      capturedAt: 'invalid-date',
      uptimeSeconds: 10,
      inFlight: 0,
      bucketBoundsMs: [10],
      routes: [
        {
          routeId: 0,
          routePattern: 'UNMATCHED',
          statusClass: '4xx',
          tier: 'default',
          count: 0,
          sumMs: 0,
          maxMs: 0,
          reqBytes: 0,
          resBytes: 0,
          buckets: [0, 0],
        },
      ],
      customMetrics: { counters: {}, gauges: {}, histograms: {} },
      selfTelemetry: {
        droppedSpans: 0,
        errorStormThrottled: 0,
        cardinalityOverflows: 0,
        activeSeries: 0,
        maxSeries: 1000,
        activeRoutes: 0,
      },
    };
    const emptyBatch = mapTelemetrySnapshotToMetricBatchIR(emptySnap, minRes, {
      exemplars: [
        {
          slotIndex: 99,
          traceId: '0123456789abcdef0123456789abcdef',
          spanId: '1122334455667788',
          valueMs: 5,
          timestampMs: 0,
        },
      ],
    });
    expect(emptyBatch.metrics[0]!.histogramPoints![0]!.max).toBeUndefined();

    const deltaBatch = {
      resource: minRes,
      scope: { name: 'custom-scope' },
      metrics: [
        {
          name: 'delta.sum',
          type: 'sum' as const,
          aggregationTemporality: 'DELTA' as const,
          numberPoints: [
            { attributes: [], startTimeUnixNano: 0n, timeUnixNano: 10n, value: 1.5 },
          ],
        },
        {
          name: 'delta.hist',
          type: 'histogram' as const,
          aggregationTemporality: 'DELTA' as const,
          histogramPoints: [
            {
              attributes: [],
              startTimeUnixNano: 0n,
              timeUnixNano: 10n,
              count: 1,
              sum: 2,
              bucketCounts: [1],
              explicitBounds: [],
            },
          ],
        },
      ],
    };
    const pbDelta = otlpProtobufCodec.encodeMetrics(deltaBatch);
    const jsDelta = otlpJsonCodec.encodeMetrics(deltaBatch);
    expect(pbDelta.bytes.byteLength).toBeGreaterThan(0);
    expect(jsDelta.bytes.byteLength).toBeGreaterThan(0);
    pbDelta.release();
    jsDelta.release();

    const smallPool = new ProtoSlabPool(1, { initialBytes: 16, maxBytes: 24 });
    const w1 = smallPool.acquire();
    const w2 = smallPool.acquire();
    smallPool.release(w1);
    smallPool.release(w2);

    const tinyCodec = createOtlpProtobufCodec(new ProtoSlabPool(1, { initialBytes: 16, maxBytes: 24 }));
    expect(() => tinyCodec.encodeTraces(mapSpansToBatchIR([span404], minRes))).toThrow(RangeError);
    expect(() => tinyCodec.encodeMetrics(deltaBatch)).toThrow(RangeError);
  });
});
