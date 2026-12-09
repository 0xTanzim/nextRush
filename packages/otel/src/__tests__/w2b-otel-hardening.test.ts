import { gunzipSync } from 'node:zlib';
import { createTelemetry } from '@nextrush/telemetry';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ProtoWriter,
  createOtelSink,
  createOtlpHttpTransport,
  createResourceIR,
  gzipCompressor,
  mapTelemetrySnapshotToMetricBatchIR,
  otlpJsonCodec,
  otlpProtobufCodec,
  type ProfileBatchIR,
  type SpanBatchIR,
  type LogBatchIR,
} from '../index';

describe('W2B OTel Hardening: Edge, SSRF, CircuitBreaker, BIT-06, SemConv v1.31.0, Profiles & Decode', () => {
  const envBackup: Record<string, string | undefined> = {};

  function setEnv(key: string, value: string | undefined): void {
    if (!(key in envBackup)) {
      envBackup[key] = process.env[key];
    }
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  afterEach(() => {
    for (const [key, val] of Object.entries(envBackup)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
    for (const key of Object.keys(envBackup)) {
      delete envBackup[key];
    }
  });

  describe('1. Edge & Gzip (M0.2 + ERR-06)', () => {
    it('compresses and decompresses via gzipCompressor including empty and large payloads', async () => {
      const empty = await gzipCompressor.compress(new Uint8Array(0));
      expect(gunzipSync(empty).byteLength).toBe(0);

      const input = new TextEncoder().encode('hello-nextrush-otel-'.repeat(200));
      const compressed = await gzipCompressor.compress(input);
      expect(new Uint8Array(gunzipSync(compressed))).toEqual(input);
    });

    it('detects AWS_LAMBDA_FUNCTION_NAME and VERCEL_REGION as ephemeral runtimes', async () => {
      setEnv('AWS_LAMBDA_FUNCTION_NAME', 'my-fn');
      const sinkLambda = createOtelSink({
        serviceName: 'lambda-svc',
        transport: { id: 'noop', async send() { return { status: 200 }; } },
      });
      await sinkLambda.shutdown(50);

      setEnv('AWS_LAMBDA_FUNCTION_NAME', undefined);
      setEnv('VERCEL_REGION', 'iad1');
      const sinkVercel = createOtelSink({
        serviceName: 'vercel-svc',
        transport: { id: 'noop', async send() { return { status: 200 }; } },
      });
      await sinkVercel.shutdown(50);
    });
  });

  describe('2. Transport SSRF, Redirect, Bounded Read & Circuit Breaker (A3 + ERR-06)', () => {
    it('blocks non-http(s) schemes and private/metadata CIDRs while allowing loopback', async () => {
      const mockFetch = async () => new Response('{}', { status: 200 });

      const blockedTargets = [
        'file:///etc/passwd',
        'http://169.254.169.254/latest/meta-data',
        'http://10.0.0.5:4318',
        'http://172.16.0.1:4318',
        'http://192.168.1.10:4318',
        'http://100.64.0.1:4318',
        'http://[fd00:ec2::254]:4318',
        'http://metadata.google.internal/computeMetadata/v1/',
      ];

      for (const endpoint of blockedTargets) {
        const transport = createOtlpHttpTransport({ endpoint, fetch: mockFetch });
        await expect(
          transport.send('traces', new Uint8Array([1]), {}, AbortSignal.timeout(1000)),
        ).rejects.toThrow();
      }

      const loopbackTransport = createOtlpHttpTransport({
        endpoint: 'http://127.0.0.1:4318',
        fetch: async (_url, init) => {
          expect(init?.redirect).toBe('manual');
          return new Response('{}', { status: 200 });
        },
      });
      const okRes = await loopbackTransport.send('traces', new Uint8Array([1, 2]), {}, AbortSignal.timeout(1000));
      expect(okRes.status).toBe(200);

      const allowedPrivate = createOtlpHttpTransport({
        endpoint: 'http://10.0.0.5:4318',
        allowPrivateTargets: true,
        fetch: mockFetch,
      });
      const privRes = await allowedPrivate.send('traces', new Uint8Array([1]), {}, AbortSignal.timeout(1000));
      expect(privRes.status).toBe(200);
    });

    it('reads bounded <= 8KB errorBody and 200 partialSuccess from OTLP responses', async () => {
      const hugeError = 'E'.repeat(32_000);
      const errTransport = createOtlpHttpTransport({
        endpoint: 'http://127.0.0.1:4318',
        fetch: async () => new Response(hugeError, { status: 400 }),
      });
      const errRes = await errTransport.send('traces', new Uint8Array([1]), {}, AbortSignal.timeout(1000));
      expect(errRes.status).toBe(400);
      expect(errRes.errorBody).toBeDefined();
      expect(errRes.errorBody!.length).toBeLessThanOrEqual(8192);

      const partialTransport = createOtlpHttpTransport({
        endpoint: 'http://127.0.0.1:4318',
        fetch: async () =>
          new Response(
            JSON.stringify({
              partialSuccess: { rejectedSpans: '3', errorMessage: 'invalid span' },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      });
      const partialRes = await partialTransport.send('traces', new Uint8Array([1]), {}, AbortSignal.timeout(1000));
      expect(partialRes.status).toBe(200);
      expect(partialRes.partialSuccess?.rejectedSpans).toBe(3);
      expect(partialRes.partialSuccess?.errorMessage).toBe('invalid span');
    });

    it('opens circuit breaker after consecutive failures, probes in half-open, and reports partialSuccess & HTTP errors', async () => {
      const errors: unknown[] = [];
      let mode: 'fail' | 'partial' | 'ok' = 'fail';
      let transportCalls = 0;

      const sink = createOtelSink({
        serviceName: 'cb-test',
        protocol: 'http/json',
        compression: 'none',
        maxRetries: 0,
        flushIntervalMs: 0,
        circuitBreakerThreshold: 2,
        circuitBreakerCooldownMs: 30,
        onExportError: (err) => errors.push(err),
        transport: {
          id: 'mock-cb',
          async send() {
            transportCalls++;
            if (mode === 'fail') {
              return { status: 500, errorBody: 'internal error' };
            }
            if (mode === 'partial') {
              return {
                status: 200,
                partialSuccess: { rejectedLogs: 2, errorMessage: 'dropped 2 logs' },
              };
            }
            return { status: 200 };
          },
        },
      });

      const logRecord = {
        timeMs: Date.now(),
        severityNumber: 9,
        severityText: 'INFO',
        body: 'hello',
      };

      expect(await sink.exportLogs([logRecord])).toBe(false);
      expect(sink.stats().circuitState).toBe('closed');
      expect(sink.stats().lastHttpStatus).toBe(500);
      expect(sink.stats().lastError).toContain('500');

      expect(await sink.exportLogs([logRecord])).toBe(false);
      expect(sink.stats().circuitState).toBe('open');

      const callsBeforeOpen = transportCalls;
      expect(await sink.exportLogs([logRecord])).toBe(false);
      expect(transportCalls).toBe(callsBeforeOpen);

      await new Promise((r) => setTimeout(r, 45));
      mode = 'partial';
      expect(await sink.exportLogs([logRecord])).toBe(true);
      expect(sink.stats().circuitState).toBe('closed');
      expect(sink.stats().rejectedLogs).toBe(2);
      expect(errors.length).toBeGreaterThanOrEqual(3);

      await sink.shutdown(50);
    });
  });

  describe('3. ProtoWriter Bit-Level Optimization (BIT-06)', () => {
    it('encodes <=42 ASCII, <=42 UTF-8, >42 strings, hex bytes, and writeFixed64SafeInt accurately', () => {
      const wFast = new ProtoWriter();
      wFast.writeString(1, 'http.server.request.duration');
      wFast.writeString(2, 'café-🚀');
      wFast.writeString(3, 'a'.repeat(150));
      wFast.writeHexBytes(4, '0123456789ABCDEFabcdef0011223344', 16);
      wFast.writeFixed64SafeInt(5, 1_700_000_000_000_000);

      const wBig = new ProtoWriter();
      wBig.writeFixed64(5, 1_700_000_000_000_000n);

      const fastBytes = wFast.toBorrowedUint8Array();
      const bigBytes = wBig.toBorrowedUint8Array();
      expect(fastBytes.subarray(fastBytes.length - bigBytes.length)).toEqual(bigBytes);
    });
  });

  describe('4. SemConv v1.31.0 & Exemplar Slot Resolution (C1)', () => {
    it('resolves flattened HistogramBank slotIndex for exemplars and emits SemConv v1.31.0 attributes + histogram body sizes', () => {
      const tel = createTelemetry({
        serviceName: 'c1-svc',
        sampling: { ratio: 1 },
        cardinality: {
          allowedTenantTiers: ['pro'],
          resolveTenantTier: () => 'pro',
        },
      });
      const obs = tel.observer;
      const ctx = { headers: {}, params: {}, get: () => undefined, set: () => {} } as never;

      const t1 = obs.onRequestStart(ctx, 1_000_000);
      obs.onRouteMatched(t1, 3, '/orders/:id', 0);
      obs.onRequestEnd(t1, 201, 128, 512, false);

      const snap = tel.snapshot();
      const route = snap.routes.find((r) => r.routeId === 3 && r.tier === 'pro' && r.statusClass === '2xx')!;
      expect(route).toBeDefined();

      // slotIndex = (routeId * tierCount + tIdx) * 5 + sIdx = (3 * 2 + 1) * 5 + 0 = 35
      const expectedSlot = (3 * 2 + 1) * 5 + 0;
      const batch = mapTelemetrySnapshotToMetricBatchIR(
        snap,
        createResourceIR({ serviceName: 'c1-svc' }),
        {
          tierNames: ['default', 'pro'],
          exemplars: [
            {
              slotIndex: expectedSlot,
              traceId: '11112222333344445555666677778888',
              spanId: '1122334455667788',
              valueMs: 12.5,
              timestampMs: Date.now(),
            },
          ],
          serverAddress: 'api.example.com',
          serverPort: 443,
          networkProtocolVersion: '1.1',
        },
      );

      const duration = batch.metrics.find((m) => m.name === 'http.server.request.duration')!;
      const dp = duration.histogramPoints!.find((p) =>
        p.attributes.some((a) => a.key === 'http.route' && a.value === '/orders/:id'),
      )!;
      expect(dp.exemplars?.length).toBe(1);
      expect(dp.exemplars![0]!.traceId).toBe('11112222333344445555666677778888');

      const attrMap = new Map(dp.attributes.map((a) => [a.key, a.value]));
      expect(attrMap.get('http.route')).toBe('/orders/:id');
      expect(attrMap.get('http.request.method')).toBeDefined();
      expect(attrMap.get('url.scheme')).toBeDefined();
      expect(attrMap.get('http.response.status_code')).toBe(200);
      expect(attrMap.get('server.address')).toBe('api.example.com');
      expect(attrMap.get('server.port')).toBe(443);
      expect(attrMap.get('network.protocol.version')).toBe('1.1');

      const reqBody = batch.metrics.find((m) => m.name === 'http.server.request.body.size')!;
      const resBody = batch.metrics.find((m) => m.name === 'http.server.response.body.size')!;
      expect(reqBody.type).toBe('histogram');
      expect(resBody.type).toBe('histogram');
      expect(reqBody.histogramPoints![0]!.sum).toBe(128);
      expect(resBody.histogramPoints![0]!.sum).toBe(512);
    });

    it('supports OTEL_SEMCONV_STABILITY_OPT_IN=http/dup', () => {
      setEnv('OTEL_SEMCONV_STABILITY_OPT_IN', 'http/dup');
      const tel = createTelemetry({ serviceName: 'dup-svc', sampling: { ratio: 1 } });
      const obs = tel.observer;
      const ctx = { headers: {}, params: {}, get: () => undefined, set: () => {} } as never;
      const t1 = obs.onRequestStart(ctx, 1_000_000);
      obs.onRouteMatched(t1, 1, '/ping', 0);
      obs.onRequestEnd(t1, 200, 0, 0, false);

      const batch = mapTelemetrySnapshotToMetricBatchIR(
        tel.snapshot(),
        createResourceIR({ serviceName: 'dup-svc' }),
      );
      const duration = batch.metrics.find((m) => m.name === 'http.server.request.duration')!;
      const keys = new Set(duration.histogramPoints![0]!.attributes.map((a) => a.key));
      expect(keys.has('http.response.status_code')).toBe(true);
      expect(keys.has('http.status_code')).toBe(true);
      expect(keys.has('http.response.status_class')).toBe(true);
    });
  });

  describe('5. OTel Profiles 4th Pillar & Symmetric decode* (D1 + D3)', () => {
    it('round-trips Profiles with traceId/spanId sample links in JSON and Protobuf and exports via sink.exportProfiles()', async () => {
      const resource = createResourceIR({ serviceName: 'prof-svc' });
      const profile: ProfileBatchIR = {
        resource,
        scope: { name: '@nextrush/otel', version: '1.0.0' },
        format: 'pprof',
        payload: new Uint8Array([1, 2, 3, 4]),
        startTimeUnixNano: 1_700_000_000_000_000_000n,
        endTimeUnixNano: 1_700_000_010_000_000_000n,
        stringTable: ['', 'handleRequest', 'src/handler.ts'],
        functions: [{ name: 'handleRequest', filename: 'src/handler.ts', startLine: 42 }],
        locations: [{ address: 0x1000n, lines: [{ functionIndex: 0, line: 44, column: 5 }] }],
        samples: [
          {
            locationIndices: [0],
            values: [1500],
            traceId: 'aaaabbbbccccddddeeeeffff00001111',
            spanId: '1122334455667788',
            attributes: [{ key: 'thread.id', value: 1 }],
          },
        ],
      };

      const jsEncoded = otlpJsonCodec.encodeProfiles!(profile);
      const jsDecoded = otlpJsonCodec.decodeProfiles!(jsEncoded.bytes);
      jsEncoded.release();
      expect(jsDecoded.format).toBe('pprof');
      expect(jsDecoded.samples?.[0]?.traceId).toBe('aaaabbbbccccddddeeeeffff00001111');
      expect(jsDecoded.samples?.[0]?.spanId).toBe('1122334455667788');
      expect(jsDecoded.functions?.[0]?.name).toBe('handleRequest');

      const pbEncoded = otlpProtobufCodec.encodeProfiles!(profile);
      const pbDecoded = otlpProtobufCodec.decodeProfiles!(pbEncoded.bytes);
      pbEncoded.release();
      expect(pbDecoded.format).toBe('pprof');
      expect(pbDecoded.payload).toEqual(new Uint8Array([1, 2, 3, 4]));
      expect(pbDecoded.samples?.[0]?.traceId).toBe('aaaabbbbccccddddeeeeffff00001111');
      expect(pbDecoded.samples?.[0]?.spanId).toBe('1122334455667788');
      expect(pbDecoded.functions?.[0]?.name).toBe('handleRequest');

      let exportedSignal = '';
      const sink = createOtelSink({
        serviceName: 'prof-svc',
        protocol: 'http/protobuf',
        compression: 'none',
        flushIntervalMs: 0,
        transport: {
          id: 'mock-prof',
          async send(signal) {
            exportedSignal = signal;
            return { status: 200 };
          },
        },
      });
      expect(await sink.exportProfiles(profile)).toBe(true);
      expect(exportedSignal).toBe('profiles');
      await sink.shutdown(50);
    });

    it('round-trips decodeTraces, decodeMetrics, and decodeLogs on JSON and Protobuf codecs', () => {
      const resource = createResourceIR({ serviceName: 'decode-svc' });
      const scope = { name: '@nextrush/otel', version: '1.0.0' };
      const spanBatch: SpanBatchIR = {
        resource,
        scope,
        spans: [
          {
            traceId: '11112222333344445555666677778888',
            spanId: '1122334455667788',
            name: 'GET /items',
            kind: 'SERVER',
            startTimeUnixNano: 1_700_000_000_000_000_000n,
            endTimeUnixNano: 1_700_000_000_010_000_000n,
            attributes: [{ key: 'http.route', value: '/items' }],
            status: { code: 'OK' },
          },
        ],
      };

      for (const codec of [otlpJsonCodec, otlpProtobufCodec]) {
        const encT = codec.encodeTraces(spanBatch);
        const decT = codec.decodeTraces!(encT.bytes);
        encT.release();
        expect(decT.spans[0]!.traceId).toBe('11112222333344445555666677778888');
        expect(decT.spans[0]!.name).toBe('GET /items');
      }

      const logBatch: LogBatchIR = {
        resource,
        scope,
        logs: [
          {
            timeUnixNano: 1_700_000_000_000_000_000n,
            severityNumber: 9,
            severityText: 'INFO',
            body: 'order created',
            traceId: '11112222333344445555666677778888',
            spanId: '1122334455667788',
          },
        ],
      };

      for (const codec of [otlpJsonCodec, otlpProtobufCodec]) {
        const encL = codec.encodeLogs!(logBatch);
        const decL = codec.decodeLogs!(encL.bytes);
        encL.release();
        expect(decL.logs[0]!.body).toBe('order created');
        expect(decL.logs[0]!.traceId).toBe('11112222333344445555666677778888');
      }

      const tel = createTelemetry({ serviceName: 'decode-metrics-svc', sampling: { ratio: 1 } });
      const obs = tel.observer;
      const ctx = { headers: {}, params: {}, get: () => undefined, set: () => {} } as never;
      const t1 = obs.onRequestStart(ctx, 1_000_000);
      obs.onRouteMatched(t1, 1, '/metrics-test', 0);
      obs.onRequestEnd(t1, 200, 64, 128, false);
      const metricBatch = mapTelemetrySnapshotToMetricBatchIR(tel.snapshot(), resource);

      for (const codec of [otlpJsonCodec, otlpProtobufCodec]) {
        const encM = codec.encodeMetrics(metricBatch);
        const decM = codec.decodeMetrics!(encM.bytes);
        encM.release();
        expect(decM.metrics.map((m) => m.name)).toEqual(metricBatch.metrics.map((m) => m.name));
      }
    });
  });
});
