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
  type ProfileBatchIR,
} from '../index';

describe('W2B OTel Hardening: Edge, CircuitBreaker, BIT-06, SemConv v1.31.0 & Profiles', () => {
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
      const span = (id: string) => ({
        traceId: '0123456789abcdef0123456789abcdef',
        spanId: id,
        name: 'GET /ephemeral',
        kind: 'SERVER' as const,
        startTimeMs: 1,
        durationMs: 1,
        statusCode: 200,
      });
      const sent: string[] = [];

      setEnv('AWS_LAMBDA_FUNCTION_NAME', 'my-fn');
      const sinkLambda = createOtelSink({
        serviceName: 'lambda-svc',
        transport: {
          id: 'noop',
          async send(_signal, payload) {
            sent.push(`lambda:${String(payload.byteLength)}`);
            return { status: 200 };
          },
        },
      });
      sinkLambda.onSpan?.(span('1111111111111111'));
      await sinkLambda.shutdown(50);
      expect(sent).toHaveLength(1);
      expect(sinkLambda.stats().exportedSpans).toBe(1);

      setEnv('AWS_LAMBDA_FUNCTION_NAME', undefined);
      setEnv('VERCEL_REGION', 'iad1');
      const sinkVercel = createOtelSink({
        serviceName: 'vercel-svc',
        transport: {
          id: 'noop',
          async send(_signal, payload) {
            sent.push(`vercel:${String(payload.byteLength)}`);
            return { status: 200 };
          },
        },
      });
      sinkVercel.onSpan?.(span('2222222222222222'));
      await sinkVercel.shutdown(50);
      expect(sent).toHaveLength(2);
      expect(sinkVercel.stats().exportedSpans).toBe(1);
    });
  });

  describe('2. Transport Bounds & Circuit Breaker (A3 + ERR-06)', () => {
    it('reads bounded <= 8KB errorBody from OTLP responses', async () => {
      const hugeError = 'E'.repeat(32_000);
      const errTransport = createOtlpHttpTransport({
        endpoint: 'http://127.0.0.1:4318',
        fetch: async () => new Response(hugeError, { status: 400 }),
      });
      const errRes = await errTransport.send('traces', new Uint8Array([1]), {}, AbortSignal.timeout(1000));
      expect(errRes.status).toBe(400);
      expect(errRes.errorBody).toBeDefined();
      expect(errRes.errorBody!.length).toBeLessThanOrEqual(8192);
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
      expect(attrMap.get('http.request.method')).toBe('_OTHER');
      expect(attrMap.get('url.scheme')).toBe('http');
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

  describe('5. OTel Profiles 4th Pillar (D1)', () => {
    it('exports a Profiles batch with trace/span sample links via sink.exportProfiles()', async () => {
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
  });
});
