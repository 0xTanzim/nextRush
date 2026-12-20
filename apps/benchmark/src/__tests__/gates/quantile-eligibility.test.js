import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  QUANTILE_MIN_TAIL_SAMPLES,
  evaluateQuantileEligibility,
} from '../../gates/quantile-eligibility.js';

test('evaluateQuantileEligibility enforces expected tail sample counts for p99, p99.9, and p99.99', () => {
  assert.equal(QUANTILE_MIN_TAIL_SAMPLES.p99, 20);
  assert.equal(QUANTILE_MIN_TAIL_SAMPLES.p999, 50);
  assert.equal(QUANTILE_MIN_TAIL_SAMPLES.p9999, 50);

  const res = evaluateQuantileEligibility({ okRequests: 30_000, driver: 'oha', trialCount: 3 });
  assert.equal(res.quantiles.p99.status, 'eligible');
  assert.equal(res.quantiles.p99.expectedTailObs, 300);
  assert.equal(res.quantiles.p99.publishable, true);

  assert.equal(res.quantiles.p999.status, 'diagnostic_insufficient_samples');
  assert.equal(res.quantiles.p999.expectedTailObs, 30);
  assert.equal(res.quantiles.p999.publishable, false);

  assert.equal(res.quantiles.p9999.status, 'diagnostic_insufficient_samples');
  assert.equal(res.quantiles.p9999.expectedTailObs, 3);
  assert.equal(res.quantiles.p9999.publishable, false);
});

test('evaluateQuantileEligibility unlocks p99.9 and p99.99 only at sufficient okRequests and notes wrk2 resolution', () => {
  const high = evaluateQuantileEligibility({ okRequests: 600_000, driver: 'wrk2', trialCount: 5 });
  assert.equal(high.quantiles.p999.status, 'eligible');
  assert.equal(high.quantiles.p9999.status, 'eligible');
  assert.ok(high.caveats.some((c) => /wrk2.*1ms/i.test(c)));
});
