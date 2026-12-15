import { describe, expect, it } from 'vitest';
import {
  OTEL_SEMCONV_SCHEMA_URL,
  createOtlpProtobufCodec,
  identityCompressor,
  otlpJsonCodec,
  otlpProtobufCodec,
  type LogBatchIR,
  type MetricBatchIR,
  type ProfileBatchIR,
  type SpanBatchIR,
} from '../index';

type Codec = typeof otlpJsonCodec;

const codecs: readonly [string, Codec][] = [
  ['json', otlpJsonCodec],
  ['protobuf', otlpProtobufCodec],
];

const NANO = (n: number): bigint => BigInt(n) * 1_000_000n;

function minimalSpanBatch(): SpanBatchIR {
  return {
    resource: { attributes: [] },
    scope: { name: 'scope' },
    spans: [
      {
        traceId: 'a'.repeat(32),
        spanId: 'b'.repeat(16),
        name: 'root',
        kind: 'SERVER',
        startTimeUnixNano: NANO(1),
        endTimeUnixNano: NANO(2),
        attributes: [],
        status: { code: 'UNSET' },
      },
    ],
  };
}

function maximalSpanBatch(): SpanBatchIR {
  return {
    resource: {
      attributes: [
        { key: 'service.name', value: 'svc' },
        { key: 'retry.count', value: 3 },
        { key: 'sampled', value: true },
      ],
      schemaUrl: 'https://opentelemetry.io/schemas/1.31.0',
    },
    scope: { name: 'scope', version: '1.0.0', schemaUrl: 'https://scope/schema' },
    spans: [
      {
        traceId: 'a'.repeat(32),
        spanId: 'b'.repeat(16),
        parentSpanId: 'c'.repeat(16),
        traceState: 'vendor=value',
        name: 'max',
        kind: 'CLIENT',
        startTimeUnixNano: NANO(1),
        endTimeUnixNano: NANO(5),
        attributes: [
          { key: 'http.method', value: 'GET' },
          { key: 'http.status', value: 200 },
          { key: 'ok', value: true },
        ],
        events: [
          { name: 'ev', timeUnixNano: NANO(2), attributes: [{ key: 'k', value: 'v' }] },
          { name: 'ev2', timeUnixNano: NANO(3) },
        ],
        links: [
          { traceId: 'd'.repeat(32), spanId: 'e'.repeat(16), traceState: 'l=1' },
          { traceId: 'f'.repeat(32), spanId: 'g'.repeat(16), attributes: [{ key: 'x', value: 1 }] },
        ],
        status: { code: 'ERROR', message: 'boom' },
        droppedAttributesCount: 2,
        droppedEventsCount: 1,
      },
      ...(['INTERNAL', 'PRODUCER', 'CONSUMER'] as const).map((kind, i) => ({
        traceId: '1'.repeat(32),
        spanId: String(i).padStart(16, '0'),
        name: `kind-${kind}`,
        kind,
        startTimeUnixNano: NANO(1),
        endTimeUnixNano: NANO(2),
        attributes: [],
        status: { code: 'OK' as const },
      })),
    ],
  };
}

function minimalMetricBatch(): MetricBatchIR {
  return {
    resource: { attributes: [] },
    scope: { name: 'scope' },
    metrics: [{ name: 'requests', type: 'sum', numberPoints: [] }],
  };
}

function maximalMetricBatch(): MetricBatchIR {
  const exemplar = {
    filteredAttributes: [{ key: 'a', value: 1 }],
    timeUnixNano: NANO(3),
    value: 42,
    spanId: 'b'.repeat(16),
    traceId: 'a'.repeat(32),
  };
  return {
    resource: { attributes: [{ key: 'service.name', value: 'svc' }] },
    scope: { name: 'scope', version: '1.0.0' },
    metrics: [
      {
        name: 'latency',
        description: 'latency ms',
        unit: 'ms',
        type: 'histogram',
        aggregationTemporality: 'DELTA',
        histogramPoints: [
          {
            attributes: [{ key: 'route', value: '/x' }],
            startTimeUnixNano: NANO(1),
            timeUnixNano: NANO(2),
            count: 3,
            sum: 9,
            min: 1,
            max: 5,
            bucketCounts: [1, 1, 1],
            explicitBounds: [1, 5],
            exemplars: [exemplar],
          },
          {
            attributes: [],
            startTimeUnixNano: NANO(1),
            timeUnixNano: NANO(2),
            count: 1,
            sum: 2,
            bucketCounts: [1],
            explicitBounds: [],
          },
        ],
      },
      {
        name: 'counter',
        type: 'sum',
        aggregationTemporality: 'CUMULATIVE',
        isMonotonic: true,
        numberPoints: [
          {
            attributes: [{ key: 'k', value: 'v' }],
            startTimeUnixNano: NANO(1),
            timeUnixNano: NANO(2),
            value: 7,
            isInt: true,
            exemplars: [exemplar],
          },
          { attributes: [], startTimeUnixNano: NANO(1), timeUnixNano: NANO(2), value: 1.5 },
        ],
      },
      {
        name: 'gauge',
        type: 'gauge',
        isMonotonic: false,
        numberPoints: [{ attributes: [], startTimeUnixNano: NANO(1), timeUnixNano: NANO(2), value: 2 }],
      },
    ],
  };
}

function minimalLogBatch(): LogBatchIR {
  return {
    resource: { attributes: [] },
    scope: { name: 'scope' },
    logs: [{ timeUnixNano: NANO(1), body: 'hello' }],
  };
}

function maximalLogBatch(): LogBatchIR {
  return {
    resource: { attributes: [{ key: 'service.name', value: 'svc' }], schemaUrl: 'https://r/schema' },
    scope: { name: 'scope', version: '2.0.0', schemaUrl: 'https://s/schema' },
    logs: [
      {
        timeUnixNano: NANO(1),
        severityNumber: 17,
        severityText: 'ERROR',
        body: 'failed',
        attributes: [{ key: 'k', value: 'v' }],
        traceId: 'a'.repeat(32),
        spanId: 'b'.repeat(16),
      },
      { timeUnixNano: NANO(2), body: 42, severityNumber: 9 },
      { timeUnixNano: NANO(3), body: true },
    ],
  };
}

function minimalProfileBatch(): ProfileBatchIR {
  return {
    resource: { attributes: [] },
    scope: { name: 'scope' },
    format: 'pprof',
    payload: new Uint8Array([1, 2, 3]),
    startTimeUnixNano: NANO(10),
    endTimeUnixNano: NANO(20),
  };
}

function maximalProfileBatch(): ProfileBatchIR {
  return {
    resource: { attributes: [{ key: 'service.name', value: 'svc' }] },
    scope: { name: 'scope', version: '1.0.0' },
    format: 'pprof',
    payload: new Uint8Array([4, 5, 6, 7]),
    startTimeUnixNano: NANO(10),
    endTimeUnixNano: NANO(20),
    durationUnixNano: NANO(10),
    sampleType: [{ type: 'cpu', unit: 'nanoseconds' }],
    samples: [
      {
        locationIndices: [0, 1],
        values: [10],
        attributes: [{ key: 'k', value: 'v' }],
        traceId: 'a'.repeat(32),
        spanId: 'b'.repeat(16),
        timestampsUnixNano: [NANO(11)],
      },
      { locationIndices: [1], values: [5] },
    ],
    locations: [
      { mappingIndex: 0, address: 1n, lines: [{ functionIndex: 0, line: 10, column: 2 }] },
      {},
    ],
    functions: [
      { name: 'fn', systemName: 'sys', filename: 'file.ts', startLine: 1 },
      { name: 'fn2' },
    ],
    stringTable: ['', 'fn', 'file.ts'],
    attributes: [{ key: 'prof', value: true }],
    profileId: 'pid',
  };
}

describe.each(codecs)('%s codec round-trip permutations', (name, codec) => {
  it('round-trips a minimal span batch', () => {
    const batch = minimalSpanBatch();
    const encoded = codec.encodeTraces(batch);
    try {
      expect(encoded.bytes.byteLength).toBeGreaterThan(0);
      const decoded = codec.decodeTraces?.(encoded.bytes);
      expect(decoded?.spans).toHaveLength(1);
      expect(decoded?.spans[0]?.name).toBe('root');
      expect(decoded?.spans[0]?.kind).toBe('SERVER');
      expect(decoded?.spans[0]?.status.code).toBe('UNSET');
    } finally {
      encoded.release();
    }
  });

  it('round-trips a maximal span batch', () => {
    const batch = maximalSpanBatch();
    const encoded = codec.encodeTraces(batch);
    try {
      const decoded = codec.decodeTraces?.(encoded.bytes);
      expect(decoded?.spans).toHaveLength(4);
      const max = decoded?.spans[0];
      expect(max?.parentSpanId).toBe('c'.repeat(16));
      expect(max?.traceState).toBe('vendor=value');
      expect(max?.kind).toBe('CLIENT');
      expect(max?.status.code).toBe('ERROR');
      expect(max?.status.message).toBe('boom');
      expect(max?.attributes.length).toBe(3);
      expect(max?.events?.length).toBe(2);
      expect(max?.links?.length).toBe(2);
      expect(decoded?.resource.attributes.length).toBe(3);
      expect(decoded?.resource.schemaUrl).toBe('https://opentelemetry.io/schemas/1.31.0');
      expect(decoded?.scope.version).toBe('1.0.0');
    } finally {
      encoded.release();
    }
  });

  it('round-trips a minimal metric batch', () => {
    const encoded = codec.encodeMetrics(minimalMetricBatch());
    try {
      const decoded = codec.decodeMetrics?.(encoded.bytes);
      expect(decoded?.metrics).toHaveLength(1);
      expect(decoded?.metrics[0]?.type).toBe('sum');
    } finally {
      encoded.release();
    }
  });

  it('round-trips a maximal metric batch with both point kinds', () => {
    const batch = maximalMetricBatch();
    const encoded = codec.encodeMetrics(batch);
    try {
      const decoded = codec.decodeMetrics?.(encoded.bytes);
      expect(decoded?.metrics).toHaveLength(3);
      const histogram = decoded?.metrics[0];
      expect(histogram?.type).toBe('histogram');
      expect(histogram?.aggregationTemporality).toBe('DELTA');
      expect(histogram?.histogramPoints?.length).toBe(2);
      expect(histogram?.histogramPoints?.[0]?.min).toBe(1);
      expect(histogram?.histogramPoints?.[0]?.max).toBe(5);
      expect(histogram?.histogramPoints?.[0]?.exemplars?.length).toBe(1);
      const sum = decoded?.metrics[1];
      expect(sum?.type).toBe('sum');
      expect(sum?.isMonotonic).toBe(true);
      expect(sum?.numberPoints?.length).toBe(2);
      expect(sum?.numberPoints?.[0]?.isInt).toBe(true);
      const gauge = decoded?.metrics[2];
      expect(gauge?.type).toBe('gauge');
      expect(gauge?.isMonotonic ?? false).toBe(false);
    } finally {
      encoded.release();
    }
  });

  it('round-trips minimal and maximal log batches', () => {
    const minimal = codec.encodeLogs?.(minimalLogBatch());
    expect(minimal).toBeDefined();
    try {
      const decoded = codec.decodeLogs?.(minimal?.bytes ?? new Uint8Array());
      expect(decoded?.logs).toHaveLength(1);
      expect(decoded?.logs[0]?.body).toBe('hello');
    } finally {
      minimal?.release();
    }

    const maximal = codec.encodeLogs?.(maximalLogBatch());
    expect(maximal).toBeDefined();
    try {
      const decoded = codec.decodeLogs?.(maximal?.bytes ?? new Uint8Array());
      expect(decoded?.logs).toHaveLength(3);
      expect(decoded?.logs[0]?.severityNumber).toBe(17);
      expect(decoded?.logs[0]?.severityText).toBe('ERROR');
      expect(decoded?.logs[0]?.traceId).toBe('a'.repeat(32));
      expect(decoded?.logs[1]?.body).toBe(42);
      expect(decoded?.logs[2]?.body).toBe(true);
    } finally {
      maximal?.release();
    }
  });

  it('round-trips minimal and maximal profile batches', () => {
    const minimal = codec.encodeProfiles?.(minimalProfileBatch());
    expect(minimal).toBeDefined();
    try {
      const decoded = codec.decodeProfiles?.(minimal?.bytes ?? new Uint8Array());
      expect(decoded?.format).toBe('pprof');
      expect(decoded?.payload).toEqual(new Uint8Array([1, 2, 3]));
    } finally {
      minimal?.release();
    }

    const maximal = codec.encodeProfiles?.(maximalProfileBatch());
    expect(maximal).toBeDefined();
    try {
      const decoded = codec.decodeProfiles?.(maximal?.bytes ?? new Uint8Array());
      expect(decoded?.payload).toEqual(new Uint8Array([4, 5, 6, 7]));
      expect(decoded?.durationUnixNano).toBe(NANO(10));
      expect(decoded?.sampleType?.length).toBe(1);
      expect(decoded?.samples?.length).toBe(2);
      expect(decoded?.samples?.[0]?.traceId).toBe('a'.repeat(32));
      expect(decoded?.samples?.[0]?.spanId).toBe('b'.repeat(16));
      expect(decoded?.locations?.length).toBe(2);
      expect(decoded?.functions?.length).toBe(2);
      expect(decoded?.functions?.[0]?.name).toBe('fn');
      expect(decoded?.stringTable?.length).toBe(3);
      expect(decoded?.profileId).toBe('pid');
    } finally {
      maximal?.release();
    }
  });

  it('exposes the exact content type and schema metadata', () => {
    const expectedContentType: Readonly<Record<string, string>> = {
      json: 'application/json',
      protobuf: 'application/x-protobuf',
    };
    expect(codec.contentType).toBe(expectedContentType[name]);
    expect(codec.schemaUrl).toBe(OTEL_SEMCONV_SCHEMA_URL);
  });
});

describe('protobuf slab pool reuse', () => {
  it('reuses a pooled codec across signals', () => {
    const codec = createOtlpProtobufCodec();
    const traces = codec.encodeTraces(maximalSpanBatch());
    traces.release();
    const metrics = codec.encodeMetrics(maximalMetricBatch());
    metrics.release();
    const logs = codec.encodeLogs?.(maximalLogBatch());
    logs?.release();
    const logs2 = codec.encodeLogs?.(minimalLogBatch());
    expect(logs2?.bytes.byteLength).toBeGreaterThan(0);
    logs2?.release();
  });
});

describe('compressors', () => {
  it('identity returns the input unchanged', async () => {
    const input = new Uint8Array([9, 8, 7]);
    const out = await identityCompressor.compress(input);
    expect(out).toBe(input);
    expect(identityCompressor.encoding).toBe('identity');
  });
});
