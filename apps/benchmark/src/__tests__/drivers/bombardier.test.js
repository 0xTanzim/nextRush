import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  bombardierDriver,
  buildBombardierArgs,
  parseBombardierJson,
} from '../../drivers/bombardier.js';

test('bombardierDriver is explicitly non-publishable diagnostic cross-check with fasthttp caveat', () => {
  assert.equal(bombardierDriver.id, 'bombardier');
  assert.equal(bombardierDriver.capabilities.publishable, false);
  assert.equal(bombardierDriver.capabilities.openLoop, false);
  assert.equal(bombardierDriver.capabilities.defaultRank, null);
  assert.match(bombardierDriver.caveats.join(' '), /fasthttp/i);
});

test('parseBombardierJson converts microsecond latency stats into normalized driver shape', () => {
  const sample = JSON.stringify({
    spec: { numberOfConnections: 64, method: 'GET', url: 'http://127.0.0.1:8080/', client: 'fasthttp' },
    result: {
      bytesRead: 5_000_000,
      timeTakenSeconds: 10,
      req1xx: 0,
      req2xx: 49990,
      req3xx: 0,
      req4xx: 0,
      req5xx: 10,
      others: 2,
      latency: {
        mean: 1250,
        max: 14500,
        percentiles: { '50': 900, '75': 1200, '90': 1800, '95': 2400, '99': 5100 },
      },
      rps: { mean: 5000.4 },
    },
  });

  const parsed = parseBombardierJson(sample);
  assert.equal(parsed.driver, 'bombardier');
  assert.equal(parsed.rps, 5000.4);
  assert.equal(parsed.requests, 50000);
  assert.equal(parsed.latency.avg, '1.25ms');
  assert.equal(parsed.latency.p50, '0.90ms');
  assert.equal(parsed.latency.p99, '5.10ms');
  assert.equal(parsed.latency.max, '14.50ms');
  assert.equal(parsed.errors.nonOk, 10);
  assert.equal(parsed.errors.total, 2);
  assert.equal(parsed.clientImpl, 'fasthttp');
});

test('buildBombardierArgs emits JSON percentile flags without TUI progress', () => {
  const args = buildBombardierArgs({
    url: 'http://127.0.0.1:8080/',
    connections: 32,
    duration: '10s',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"ok":true}',
  });
  assert.ok(args.includes('-l'));
  assert.ok(args.includes('-p'));
  assert.ok(args.includes('r'));
  assert.ok(args.includes('-o'));
  assert.ok(args.includes('json'));
  assert.equal(args[args.length - 1], 'http://127.0.0.1:8080/');
});
