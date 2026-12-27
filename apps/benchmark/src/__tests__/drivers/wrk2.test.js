import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildWrk2Args, parseWrk2Output } from '../../drivers/wrk2.js';

test('buildWrk2Args emits required -R rate and rejects non-positive rates', () => {
  const args = buildWrk2Args({
    url: 'http://127.0.0.1:8080/',
    connections: 64,
    threads: 2,
    duration: '30s',
    rate: 25000,
  });
  assert.deepEqual(args, ['-c', '64', '-t', '2', '-d', '30s', '-R', '25000', '--latency', 'http://127.0.0.1:8080/']);
  assert.throws(() => buildWrk2Args({ url: 'http://127.0.0.1:8080/', rate: 0 }), /positive/i);
  assert.throws(() => buildWrk2Args({ url: 'http://127.0.0.1:8080/' }), /positive/i);
});

test('parseWrk2Output parses full HdrHistogram tail percentiles including p99.9 and p99.99', () => {
  const sample = `Running 30s test @ http://127.0.0.1:8080/
  2 threads and 64 connections
  Thread Calibration: mean lat.: 1.210ms, rate sampling interval: 10ms
  Latency Distribution (HdrHistogram - Recorded Latency)
 50.000%  820.00us
 75.000%    1.05ms
 90.000%    1.42ms
 99.000%    2.38ms
 99.900%    4.12ms
 99.990%    8.77ms
100.000%   12.01ms
  749820 requests in 30.00s, 118.42MB read
Requests/sec:  24994.00
Transfer/sec:      3.95MB
`;
  const out = parseWrk2Output(sample);
  assert.equal(out.driver, 'wrk2');
  assert.equal(out.rps, 24994);
  assert.equal(out.requests, 749820);
  assert.equal(out.latency.p50, '820.00us');
  assert.equal(out.latency.p75, '1.05ms');
  assert.equal(out.latency.p90, '1.42ms');
  assert.equal(out.latency.p99, '2.38ms');
  assert.equal(out.latency.p999, '4.12ms');
  assert.equal(out.latency.p9999, '8.77ms');
  assert.equal(out.latency.max, '12.01ms');
});
