import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getDriver } from '../../drivers/index.js';
import { normalizeAutocannonResult } from '../../drivers/autocannon-worker.js';
import { parseK6Summary } from '../../drivers/k6.js';
import { parseOhaJson } from '../../drivers/oha.js';

test('parseOhaJson normalizes RPS, sec->ms latencies, timeouts, and non-2xx counts', () => {
  const out = parseOhaJson({
    summary: { requestsPerSec: 42000, sizePerSec: 1048576, average: 0.0015, slowest: 0.012, total: 10 },
    latencyPercentiles: { p50: 0.0012, p75: 0.0018, p90: 0.0025, p99: 0.006, 'p99.9': 0.01 },
    statusCodeDistribution: { '200': 41990, '500': 10 },
    errorDistribution: { 'operation timed out': 3, 'connection reset': 1 },
  });
  assert.equal(out.driver, 'oha');
  assert.equal(out.rps, 42000);
  assert.equal(out.requests, 42000);
  assert.equal(out.latency.p50, '1.20ms');
  assert.equal(out.latency.p99, '6.00ms');
  assert.equal(out.errors.total, 4);
  assert.equal(out.errors.timeout, 3);
  assert.equal(out.errors.timeouts, 3);
  assert.equal(out.errors.nonOk, 10);
});

test('parseK6Summary normalizes RPS, requests, latencies, and failed counts', () => {
  const out = parseK6Summary(
    {
      metrics: {
        http_reqs: { values: { rate: 15000.5, count: 150005 } },
        http_req_duration: { values: { avg: 2.1, med: 1.8, 'p(90)': 3.4, 'p(95)': 4.5, 'p(99)': 7.2, max: 15 } },
        http_req_failed: { values: { passes: 2 } },
        data_received: { values: { rate: 204800 } },
      },
    },
    10
  );
  assert.equal(out.driver, 'k6');
  assert.equal(out.rps, 15000.5);
  assert.equal(out.requests, 150005);
  assert.equal(out.latency.p50, '1.80ms');
  assert.equal(out.latency.p99, '7.20ms');
  assert.equal(out.errors.nonOk, 2);
});

test('normalizeAutocannonResult mirrors timeouts into errors.timeout', () => {
  const out = normalizeAutocannonResult({
    requests: { average: 25000, total: 250000 },
    throughput: { average: 512000 },
    latency: { average: 2.2, p50: 1.9, p75: 2.5, p90: 3.1, p99: 6.4, p99_9: 9.1, max: 14 },
    errors: 5,
    timeouts: 2,
    non2xx: 1,
  });
  assert.equal(out.driver, 'autocannon');
  assert.equal(out.errors.timeout, 2);
  assert.equal(out.errors.timeouts, 2);
  assert.equal(out.errors.nonOk, 1);
});

test('getDriver fails loudly with actionable message on unknown driver', () => {
  assert.throws(() => getDriver('nonexistent-driver'), /Unknown driver "nonexistent-driver"/);
});

test('parseK6Summary reads request_timeouts counter and buildK6Script emits timeout tracking', async () => {
  const { buildK6Script } = await import('../../drivers/k6.js');
  const script = buildK6Script({ url: 'http://127.0.0.1:8080/' });
  assert.match(script, /request_timeouts/);
  const out = parseK6Summary(
    {
      metrics: {
        http_reqs: { values: { rate: 1000, count: 10000 } },
        http_req_duration: { values: { avg: 1, med: 1, 'p(90)': 2, 'p(99)': 3, max: 5 } },
        http_req_failed: { values: { passes: 4 } },
        request_timeouts: { values: { count: 4 } },
        data_received: { values: { rate: 1024 } },
      },
    },
    10
  );
  assert.equal(out.errors.timeout, 4);
  assert.equal(out.errors.timeouts, 4);
});
