import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getDriver } from '../../drivers/index.js';
import { parseOhaJson } from '../../drivers/oha.js';
import { parseWrk2Output } from '../../drivers/wrk2.js';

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

test('parseWrk2Output normalizes RPS, requests, and HdrHistogram tail latencies', () => {
  const out = parseWrk2Output(`Running 10s test @ http://127.0.0.1:8080/
 50.000%    1.80ms
 90.000%    3.40ms
 99.000%    7.20ms
 99.900%   11.50ms
 99.990%   18.20ms
  150005 requests in 10.00s, 2.00MB read
Requests/sec:  15000.50
Transfer/sec:   204.80KB
`);
  assert.equal(out.driver, 'wrk2');
  assert.equal(out.rps, 15000.5);
  assert.equal(out.requests, 150005);
  assert.equal(out.latency.p50, '1.80ms');
  assert.equal(out.latency.p99, '7.20ms');
  assert.equal(out.latency.p999, '11.50ms');
  assert.equal(out.latency.p9999, '18.20ms');
});

test('getDriver fails loudly with actionable message on unknown driver', () => {
  assert.throws(() => getDriver('nonexistent-driver'), /Unknown driver "nonexistent-driver"/);
});
