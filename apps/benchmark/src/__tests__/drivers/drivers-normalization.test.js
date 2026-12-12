import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getDriver } from '../../drivers/index.js';
import { parseOhaJson } from '../../drivers/oha.js';
import { parseWrkOutput } from '../../drivers/wrk.js';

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

test('parseOhaJson counts deadline-shaped errors as timeouts', () => {
  const out = parseOhaJson({
    summary: { requestsPerSec: 1000, sizePerSec: 1024, average: 0.001, slowest: 0.02, total: 10 },
    latencyPercentiles: { p50: 0.001, p99: 0.006 },
    statusCodeDistribution: { 200: 8 },
    errorDistribution: { 'deadline has elapsed': 2 },
  });
  assert.equal(out.errors.timeout, 2);
  assert.equal(out.requests, 8);
});

test('parseWrkOutput reads percentiles from the latency table, not decoy percentages', () => {
  const out = parseWrkOutput(
    [
      'Running 10s test @ http://127.0.0.1:8080/',
      '  packet loss 50% detected during ramp',
      '  2 threads and 64 connections',
      '  Thread Stats   Avg      Stdev     Max   +/- Stdev',
      '    Latency     1.00ms  200.00us   5.00ms   90.00%',
      '    Req/Sec    10.00k     1.00k    12.00k    80.00%',
      '  100000 requests in 10.00s, 20.00MB read',
  '  Socket errors: connect 0, read 0, write 0, timeout 3',
      'Requests/sec:  10000.00',
      'Transfer/sec:      2.00MB',
      '  Latency Distribution',
      '     50%  900.00us',
      '     75%    1.10ms',
      '     90%    1.30ms',
      '     99%    2.00ms',
    ].join('\n')
  );
  assert.equal(out.latency.p50, '900.00us');
  assert.equal(out.latency.p99, '2.00ms');
  assert.equal(out.errors.timeout, 3);
});

test('getDriver fails loudly with actionable message on unknown driver', () => {
  assert.throws(() => getDriver('nonexistent-driver'), /Unknown driver "nonexistent-driver"/);
});
