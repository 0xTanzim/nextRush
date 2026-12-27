#!/usr/bin/env node
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { serve } from '@nextrush/adapter-node';
import { observe } from '@nextrush/observe';
import { KEEP_ALIVE_TIMEOUT_MS, LISTEN_HOST } from '../../catalog/constants.js';
import { HELLO_WORLD, REALISTIC_MW_HEADERS, mwHeaderValue, realisticApiResponse } from '../../catalog/servers/_shared/payloads.js';
import { getFreePort } from '../../src/exec/process-supervisor.js';
import { acquireRunLease } from '../../src/exec/run-lease.js';
import { wrkDriver } from '../../src/drivers/wrk.js';

const duration = process.argv.includes('--duration')
  ? process.argv[process.argv.indexOf('--duration') + 1]
  : '10s';
const connections = Number(
  process.argv.includes('--connections')
    ? process.argv[process.argv.indexOf('--connections') + 1]
    : 64
);

async function runMode(label, attachTelemetry) {
  const port = await getFreePort();
  const app = createApp(
    attachTelemetry ? { telemetry: observe({ service: 'nextrush-bench', sample: 0.1 }) } : {}
  );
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
  const server = await serve(app, { port, host: LISTEN_HOST, keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS });
  try {
    const url = `http://${LISTEN_HOST}:${port}/api/v1/tenants/acme/orders/42?include=items&currency=USD`;
    await wrkDriver.run({
      url,
      connections: 16,
      threads: 2,
      duration: '3s',
      scenario: { id: 'warmup', method: 'GET', headers: { Authorization: 'Bearer bench-token', 'X-Request-Id': 'req-real-01' } },
      runId: `tel-warmup-${label}`,
    });
    const res = await wrkDriver.run({
      url,
      connections,
      threads: 4,
      duration,
      scenario: { id: 'realistic-api', method: 'GET', headers: { Authorization: 'Bearer bench-token', 'X-Request-Id': 'req-real-01' } },
      runId: `tel-${label}`,
    });
    return { label, rps: Math.round(res.rps || 0), p50: res.latency?.p50 || 'N/A', p99: res.latency?.p99 || 'N/A' };
  } finally {
    await server.close();
  }
}

const lease = acquireRunLease({ runId: `telemetry-overhead-${process.pid}-${Date.now()}` });
try {
  const baseline = await runMode('off', false);
  const withTelemetry = await runMode('telemetry', true);
  const rawOverhead =
    baseline.rps > 0 && Number.isFinite(withTelemetry.rps)
      ? Math.round(((baseline.rps - withTelemetry.rps) / baseline.rps) * 10000) / 100
      : null;

  console.log(
    JSON.stringify(
      {
        schema: 'nextrush-telemetry-overhead/v1',
        method: 'single_unpaired_diagnostic',
        duration,
        connections,
        baseline,
        withTelemetry,
        overheadPct: rawOverhead,
      },
      null,
      2
    )
  );
} finally {
  lease.release();
}
