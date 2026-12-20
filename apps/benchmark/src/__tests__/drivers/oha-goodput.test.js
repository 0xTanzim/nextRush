import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildOhaArgs,
  computeExactGoodput,
  parseOhaJson,
  planRefinedRateSweep,
  refineKneeMidpoint,
} from '../../drivers/oha.js';

test('computeExactGoodput rejects aggregate multiplication fallacy on correlated errors', () => {
  const correlatedData = {
    summary: { requestsPerSec: 20, total: 10, successRate: 0.5 },
    responseTimeHistogram: { '0.0005': 100, '0.0200': 100 },
    responseTimeHistogramSuccessful: { '0.0200': 100 },
    responseTimeHistogramNotSuccessful: { '0.0005': 100 },
    statusCodeDistribution: { '200': 100, '500': 100 },
    errorDistribution: {},
  };

  const res = computeExactGoodput(correlatedData, { sloMs: 5, windowSec: 10 });
  assert.equal(res.goodputRps.status, 'measured');
  assert.equal(res.goodputRps.value, 0, '100 slow 200s at 20ms must produce 0 goodput for 5ms SLO');
  assert.equal(res.withinSloSuccessCount, 0);
  assert.equal(res.totalSuccessCount, 100);
});

test('computeExactGoodput returns unavailable when success breakdown histogram is missing or bucket straddles SLO', () => {
  const missingBreakdown = {
    summary: { requestsPerSec: 1000, total: 10, successRate: 1 },
    responseTimeHistogram: { '0.001': 10000 },
    statusCodeDistribution: { '200': 10000 },
  };
  const missing = computeExactGoodput(missingBreakdown, { sloMs: 5, windowSec: 10 });
  assert.equal(missing.goodputRps.status, 'unavailable');
  assert.equal(missing.goodputRps.value, null);

  const exactPass = {
    summary: { requestsPerSec: 1000, total: 10, successRate: 1 },
    responseTimeHistogramSuccessful: { '0.001': 6000, '0.004': 3000, '0.005': 0, '0.010': 1000 },
    statusCodeDistribution: { '200': 10000 },
  };
  const ok = computeExactGoodput(exactPass, { sloMs: 5, windowSec: 10 });
  assert.equal(ok.goodputRps.status, 'measured');
  assert.equal(ok.withinSloSuccessCount, 9000);
  assert.equal(ok.goodputRps.value, 900);
});

test('parseOhaJson separates offeredRps, completedRps, goodputRps and computes 3 gap metrics', () => {
  const payload = {
    summary: { requestsPerSec: 8000, total: 10, sizePerSec: 102400, average: 0.002, slowest: 0.02 },
    latencyPercentiles: { p50: 0.001, p95: 0.004, p99: 0.008, 'p99.9': 0.015 },
    responseTimeHistogramSuccessful: { '0.001': 50000, '0.004': 20000, '0.009': 5000 },
    statusCodeDistribution: { '200': 75000, '503': 5000 },
    errorDistribution: {},
  };
  const parsed = parseOhaJson(payload, { offeredRps: 10000, sloMs: 5 });
  assert.equal(parsed.rates.offeredRps, 10000);
  assert.equal(parsed.rates.completedRps, 8000);
  assert.equal(parsed.rates.goodputRps.status, 'measured');
  assert.equal(parsed.rates.goodputRps.value, 7000);
  assert.equal(parsed.rates.scheduleShortfallPct, 20);
  assert.equal(parsed.rates.rateDropPct, 30);
});

test('computeExactGoodput returns unavailable when wide histogram bin straddles SLO instead of fake 0.2 rps', () => {
  const wideBinData = {
    summary: { requestsPerSec: 24825, total: 5, successRate: 1 },
    responseTimeHistogramSuccessful: { '0.0002': 1, '0.0140': 124120, '0.0280': 4 },
    statusCodeDistribution: { '200': 124125 },
  };
  const res = computeExactGoodput(wideBinData, { sloMs: 5, windowSec: 5 });
  assert.equal(res.goodputRps.status, 'unavailable');
  assert.equal(res.goodputRps.value, null);
  assert.equal(res.goodputRps.error, 'histogram_bucket_straddles_slo');
});

test('buildOhaArgs supports --stats-success-breakdown, --disable-keepalive, and --http2', () => {
  const args = buildOhaArgs({
    url: 'http://127.0.0.1:8080/',
    connections: 16,
    threads: 2,
    duration: '5s',
    disableKeepalive: true,
    http2: true,
  });
  assert.ok(args.includes('--stats-success-breakdown'));
  assert.ok(args.includes('--disable-keepalive'));
  assert.ok(args.includes('--http2'));
});

test('planRefinedRateSweep and refineKneeMidpoint build coarse-to-midpoint knee sequence', () => {
  const plan = planRefinedRateSweep({ peakRps: 40000 });
  assert.deepEqual(plan.coarseRates, [10000, 16000, 22000, 28000, 34000]);
  assert.equal(refineKneeMidpoint({ highestPassingRps: 22000, lowestFailingRps: 28000 }), 25000);
  assert.equal(refineKneeMidpoint({ highestPassingRps: 22000, lowestFailingRps: 22000 }), null);
});
