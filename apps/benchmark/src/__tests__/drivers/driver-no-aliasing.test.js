import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildK6Args, parseK6Summary } from '../../drivers/k6.js';
import { parseOhaJson } from '../../drivers/oha.js';

const OHA_SUMMARY = { requestsPerSec: 1000, sizePerSec: 1024, average: 0.001, slowest: 0.02, total: 10 };

test('M3: oha reports its own p75 and p99.9 when present', () => {
  const out = parseOhaJson({
    summary: OHA_SUMMARY,
    latencyPercentiles: { p50: 0.001, p75: 0.002, p90: 0.003, p99: 0.006, 'p99.9': 0.011 },
    statusCodeDistribution: { 200: 10 },
  });
  assert.equal(out.latency.p75, '2.00ms');
  assert.equal(out.latency.p999, '11.00ms');
});

test('M3: oha leaves p99.9 null when it did not report it, instead of copying p99', () => {
  const out = parseOhaJson({
    summary: OHA_SUMMARY,
    latencyPercentiles: { p50: 0.001, p75: 0.002, p90: 0.003, p99: 0.006 },
    statusCodeDistribution: { 200: 10 },
  });
  assert.equal(out.latency.p99, '6.00ms');
  assert.equal(out.latency.p999, null);
});

test('M3: oha exposes the status code distribution it measured', () => {
  const out = parseOhaJson({
    summary: OHA_SUMMARY,
    latencyPercentiles: { p50: 0.001, p99: 0.006 },
    statusCodeDistribution: { 200: 7, 500: 3 },
  });
  assert.deepEqual(out.statusCodes, { 200: 7, 500: 3 });
});

const K6_METRICS = (duration) => ({
  http_reqs: { values: { rate: 1000, count: 10000 } },
  http_req_duration: { values: duration },
  http_req_failed: { values: { passes: 0 } },
  data_received: { values: { rate: 1024 } },
});

test('M3: k6 reports its own p75, p99 and p99.9 when present', () => {
  const out = parseK6Summary(
    { metrics: K6_METRICS({ avg: 1, med: 1, 'p(75)': 2, 'p(90)': 3, 'p(95)': 4, 'p(99)': 6, 'p(99.9)': 11, max: 20 }) },
    10
  );
  assert.equal(out.latency.p75, '2.00ms');
  assert.equal(out.latency.p99, '6.00ms');
  assert.equal(out.latency.p999, '11.00ms');
});

test('M3: k6 never substitutes a neighbouring percentile for a missing one', () => {
  const out = parseK6Summary({ metrics: K6_METRICS({ avg: 1, med: 1, 'p(90)': 3, 'p(95)': 4, max: 20 }) }, 10);
  assert.equal(out.latency.p75, null, 'p75 must not become p90');
  assert.equal(out.latency.p99, null, 'p99 must not become p95');
  assert.equal(out.latency.p999, null, 'p99.9 must not become p99 or max');
  assert.equal(out.latency.p90, '3.00ms');
  assert.equal(out.latency.max, '20.00ms');
});

test('M3: k6 is asked for every percentile the report reads', () => {
  const args = buildK6Args({ connections: 64, durationSec: 10, summaryPath: '/tmp/s.json', scriptPath: '/tmp/s.js' });
  const stats = args[args.indexOf('--summary-trend-stats') + 1];
  for (const wanted of ['avg', 'med', 'max', 'p(75)', 'p(90)', 'p(95)', 'p(99)', 'p(99.9)']) {
    assert.ok(stats.split(',').includes(wanted), `--summary-trend-stats is missing ${wanted}: ${stats}`);
  }
});
