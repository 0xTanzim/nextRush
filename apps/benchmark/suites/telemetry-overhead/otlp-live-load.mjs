#!/usr/bin/env node
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { serve } from '@nextrush/adapter-node';
import { observe } from '@nextrush/telemetry';
import { createOtelSink } from '@nextrush/otel';
import { KEEP_ALIVE_TIMEOUT_MS, LISTEN_HOST } from '../../catalog/constants.js';
import {
  HELLO_WORLD,
  REALISTIC_MW_HEADERS,
  mwHeaderValue,
  realisticApiResponse,
} from '../../catalog/servers/_shared/payloads.js';
import { getFreePort } from '../../src/exec/process-supervisor.js';
import { wrkDriver } from '../../src/drivers/wrk.js';

function readArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && idx + 1 < process.argv.length ? process.argv[idx + 1] : fallback;
}

const duration = readArg('--duration', '10s');
const connections = Number(readArg('--connections', '64'));
const protocol = readArg('--protocol', 'http/protobuf');
const outPath = readArg('--out', '');

function startLoopbackOtlpCollector() {
  const stats = {
    mode: 'ok',
    requests: 0,
    tracesRequests: 0,
    metricsRequests: 0,
    logsRequests: 0,
    protobufRequests: 0,
    jsonRequests: 0,
    gzipRequests: 0,
    compressedBytes: 0,
    decompressedBytes: 0,
    jsonSpansReceived: 0,
    rejectedResponses: 0,
    partialSuccessResponses: 0,
  };

  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks);
      const urlPath = req.url ?? '/';
      const contentType = String(req.headers['content-type'] ?? '');
      const contentEncoding = String(req.headers['content-encoding'] ?? '');

      stats.requests += 1;
      stats.compressedBytes += rawBody.byteLength;
      if (urlPath.endsWith('/v1/traces')) stats.tracesRequests += 1;
      else if (urlPath.endsWith('/v1/metrics')) stats.metricsRequests += 1;
      else if (urlPath.endsWith('/v1/logs')) stats.logsRequests += 1;

      const isProtobuf = contentType.includes('application/x-protobuf');
      const isJson = contentType.includes('application/json');
      if (isProtobuf) stats.protobufRequests += 1;
      if (isJson) stats.jsonRequests += 1;

      let decoded = rawBody;
      if (contentEncoding === 'gzip') {
        stats.gzipRequests += 1;
        try {
          decoded = gunzipSync(rawBody);
        } catch {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end('{"error":"invalid gzip"}');
          return;
        }
      }
      stats.decompressedBytes += decoded.byteLength;

      if (isJson && urlPath.endsWith('/v1/traces')) {
        try {
          const parsed = JSON.parse(decoded.toString('utf8'));
          for (const rs of parsed.resourceSpans ?? []) {
            for (const ss of rs.scopeSpans ?? []) {
              stats.jsonSpansReceived += (ss.spans ?? []).length;
            }
          }
        } catch {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end('{"error":"invalid json"}');
          return;
        }
      }

      if (stats.mode === 'rate-limit') {
        stats.rejectedResponses += 1;
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' });
        res.end('{"error":"rate_limited"}');
        return;
      }
      if (stats.mode === 'unavailable') {
        stats.rejectedResponses += 1;
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end('{"error":"collector_unavailable"}');
        return;
      }
      if (stats.mode === 'partial-success') {
        stats.partialSuccessResponses += 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ partialSuccess: { rejectedSpans: '1' } }));
        return;
      }

      res.writeHead(200, {
        'content-type': isProtobuf ? 'application/x-protobuf' : 'application/json',
      });
      res.end(isProtobuf ? Buffer.alloc(0) : '{}');
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LISTEN_HOST, () => {
      const addr = server.address();
      resolve({
        url: `http://${LISTEN_HOST}:${addr.port}`,
        stats,
        setMode(nextMode) {
          stats.mode = nextMode;
        },
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function buildBenchApp(telemetry) {
  const app = createApp(telemetry ? { telemetry } : {});
  const router = createRouter();
  const realisticMw = REALISTIC_MW_HEADERS.map((h) => (ctx) => {
    ctx.set(h.name, mwHeaderValue(h));
    return ctx.next();
  });
  router.get('/', (ctx) => ctx.json(HELLO_WORLD));
  router.get('/api/v1/tenants/:tenantId/orders/:orderId', ...realisticMw, (ctx) =>
    ctx.json(
      realisticApiResponse(
        ctx.params.tenantId,
        ctx.params.orderId,
        ctx.query.include,
        ctx.query.currency,
        Boolean(ctx.headers.authorization),
        ctx.headers['x-request-id']
      )
    )
  );
  app.route('/', router);
  return app;
}

async function runLoadPhase(label, telemetry) {
  const port = await getFreePort();
  const app = buildBenchApp(telemetry);
  const server = await serve(app, {
    port,
    host: LISTEN_HOST,
    keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS,
  });
  const memBefore = process.memoryUsage();
  try {
    const url = `http://${LISTEN_HOST}:${port}/api/v1/tenants/acme/orders/42?include=items&currency=USD`;
    await wrkDriver.run({
      url,
      connections: Math.min(16, connections),
      threads: 2,
      duration: '2s',
      scenario: {
        id: 'warmup',
        method: 'GET',
        headers: { Authorization: 'Bearer bench-token', 'X-Request-Id': 'req-otlp-01' },
      },
      runId: `otlp-warmup-${label}`,
    });
    const res = await wrkDriver.run({
      url,
      connections,
      threads: 4,
      duration,
      scenario: {
        id: 'otlp-live',
        method: 'GET',
        headers: { Authorization: 'Bearer bench-token', 'X-Request-Id': 'req-otlp-01' },
      },
      runId: `otlp-${label}`,
    });
    const memAfter = process.memoryUsage();
    return {
      label,
      rps: Math.round(res.rps || 0),
      latency: {
        p50: res.latency?.p50 || 'N/A',
        p90: res.latency?.p90 || 'N/A',
        p99: res.latency?.p99 || 'N/A',
      },
      memoryMb: {
        heapDelta: Number(((memAfter.heapUsed - memBefore.heapUsed) / (1024 * 1024)).toFixed(2)),
        rssDelta: Number(((memAfter.rss - memBefore.rss) / (1024 * 1024)).toFixed(2)),
        rssEnd: Number((memAfter.rss / (1024 * 1024)).toFixed(2)),
      },
    };
  } finally {
    await server.close();
  }
}

async function runFaultInjectionAndRecovery(collector) {
  const sink = createOtelSink({
    serviceName: 'nextrush-otlp-fault-proof',
    endpoint: collector.url,
    protocol: 'http/json',
    compression: 'gzip',
    allowPrivateTargets: true,
    maxBatchSize: 4,
    maxQueueSize: 64,
    flushIntervalMs: 0,
    maxRetries: 1,
    baseRetryDelayMs: 5,
    maxRetryDelayMs: 15,
    circuitBreakerThreshold: 2,
    circuitBreakerCooldownMs: 60,
  });

  const handle = observe({
    service: 'nextrush-otlp-fault-proof',
    samplingRatio: 1,
    sinks: [sink],
  });

  const emitSpan = (i) => {
    sink.onSpan?.({
      traceId: `1111222233334444555566667777${String(i).padStart(4, '0')}`,
      spanId: `aaaa1111bbbb${String(i).padStart(4, '0')}`,
      name: 'GET /api/v1/orders',
      kind: 'SERVER',
      startTimeMs: Date.now(),
      durationMs: 3,
      statusCode: 200,
    });
  };

  collector.setMode('rate-limit');
  emitSpan(1);
  await sink.flush();

  collector.setMode('unavailable');
  emitSpan(2);
  await sink.flush();

  const openedState = sink.stats().circuitState;
  const openFailedBatches = sink.stats().failedBatches;

  await new Promise((r) => setTimeout(r, 90));
  collector.setMode('partial-success');
  emitSpan(3);
  await sink.flush();
  const partialRejectedSpans = sink.stats().rejectedSpans;

  collector.setMode('ok');
  emitSpan(4);
  await sink.flush();
  await sink.exportMetrics(handle.snapshot());

  const finalStats = sink.stats();
  const finalDoctor = handle.doctor();
  await handle.shutdown();

  return {
    openedState,
    openFailedBatches,
    partialRejectedSpans,
    recoveredState: finalStats.circuitState,
    exportedSpans: finalStats.exportedSpans,
    exportedBatches: finalStats.exportedBatches,
    doctorStatus: finalDoctor.status,
  };
}

const collector = await startLoopbackOtlpCollector();
try {
  const baseline = await runLoadPhase('baseline-off', undefined);

  const liveSink = createOtelSink({
    serviceName: 'nextrush-otlp-live',
    endpoint: collector.url,
    protocol,
    compression: 'gzip',
    allowPrivateTargets: true,
    maxBatchSize: 256,
    maxQueueSize: 4096,
    flushIntervalMs: 100,
  });

  const liveObserve = observe({
    service: 'nextrush-otlp-live',
    samplingRatio: 0.1,
    sinks: [liveSink],
  });

  const liveLoad = await runLoadPhase(`live-otlp-${protocol}`, liveObserve);
  await liveSink.flush();
  await liveSink.exportMetrics(liveObserve.snapshot());
  const liveSinkStats = liveSink.stats();
  const doctorReport = liveObserve.doctor();
  const agentReport = liveObserve.toAgentReport(10);
  await liveObserve.shutdown();

  const collectorAfterLoad = { ...collector.stats };
  const faultProof = await runFaultInjectionAndRecovery(collector);

  const overheadPct =
    baseline.rps > 0
      ? Number((((baseline.rps - liveLoad.rps) / baseline.rps) * 100).toFixed(2))
      : null;

  const checks = {
    collectorReceivedLiveBatches:
      collectorAfterLoad.tracesRequests > 0 && collectorAfterLoad.metricsRequests > 0,
    gzipCompressionActive: collectorAfterLoad.gzipRequests > 0,
    protocolVerified:
      protocol === 'http/protobuf'
        ? collectorAfterLoad.protobufRequests > 0
        : collectorAfterLoad.jsonRequests > 0,
    accurateSpanAccounting:
      liveSinkStats.exportedSpans > 0 && liveSinkStats.exportedBatches > 0,
    circuitBreakerOpenedOnFault: faultProof.openedState === 'open',
    partialSuccessAccounted: faultProof.partialRejectedSpans >= 1,
    circuitBreakerRecovered: faultProof.recoveredState === 'closed',
    doctorHealthyAfterLoad:
      doctorReport.schema === 'nextrush.doctor.v1' && doctorReport.status === 'healthy',
    agentReportValid: agentReport.schema === 'nextrush.agent-report.v2',
    overheadBounded: overheadPct !== null && overheadPct < 35,
  };

  const ok = Object.values(checks).every(Boolean);
  const summary = {
    schema: 'nextrush-otlp-live-load/v1',
    ok,
    config: { duration, connections, protocol },
    baseline,
    liveLoad,
    overheadPct,
    liveSinkStats,
    collectorAfterLoad,
    doctorReport: { schema: doctorReport.schema, status: doctorReport.status, checks: doctorReport.checks },
    agentReportSummary: {
      schema: agentReport.schema,
      routesTracked: agentReport.routes?.length ?? 0,
    },
    faultProof,
    checks,
  };

  const rendered = JSON.stringify(summary, null, 2);
  if (outPath) writeFileSync(outPath, `${rendered}\n`, 'utf8');
  console.log(rendered);
  process.exitCode = ok ? 0 : 1;
} finally {
  await collector.close();
}
