import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseOhaJson } from '../../drivers/oha.js';
import { parseWrk2Output } from '../../drivers/wrk2.js';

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

test('M3: wrk2 leaves p99.9 and p99.99 null when missing instead of aliasing p99', () => {
  const out = parseWrk2Output(`Running 10s test @ http://127.0.0.1:8080/
 50.000%    1.00ms
 99.000%    6.00ms
Requests/sec:  1000.00
`);
  assert.equal(out.latency.p99, '6.00ms');
  assert.equal(out.latency.p999, null);
  assert.equal(out.latency.p9999, null);
});
