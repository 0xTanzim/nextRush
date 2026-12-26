import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  aggregateLatency,
  computeStats,
  filterValidRuns,
  isInvalidRun,
  parseLatencyToMs,
} from '../../core/stats.js';

test('computeStats: empty input yields zeros', () => {
  assert.deepEqual(computeStats([]), { mean: 0, stddev: 0, min: 0, max: 0, cv: 0, values: [] });
});

test('computeStats: single value has zero stddev and cv', () => {
  const s = computeStats([100]);
  assert.equal(s.mean, 100);
  assert.equal(s.stddev, 0);
  assert.equal(s.cv, 0);
});

test('computeStats: known sample stddev (Bessel-corrected)', () => {
  const s = computeStats([10, 20, 30]);
  assert.equal(s.mean, 20);
  assert.equal(s.stddev, 10);
  assert.equal(s.min, 10);
  assert.equal(s.max, 30);
  assert.equal(s.cv, 50);
});

test('isInvalidRun: success scenario with non-2xx is invalid', () => {
  assert.equal(isInvalidRun({ expectStatus: 200 }, { errors: { nonOk: 5 } }), true);
});

test('isInvalidRun: success scenario with no non-2xx is valid', () => {
  assert.equal(isInvalidRun({ expectStatus: 200 }, { errors: { nonOk: 0 } }), false);
});

test('isInvalidRun: error scenario (>=400) is valid when its responses are the expected errors', () => {
  assert.equal(isInvalidRun({ expectStatus: 500 }, { errors: { nonOk: 999 } }), false);
});

test('filterValidRuns: excludes invalid runs and flags state', () => {
  const scenario = { expectStatus: 200 };
  const runs = [
    { rps: 100, errors: { nonOk: 0 } },
    { rps: 999, errors: { nonOk: 3 } },
    { rps: 110, errors: { nonOk: 0 } },
  ];
  const { valid, anyInvalid, allInvalid } = filterValidRuns(scenario, runs);
  assert.equal(valid.length, 2);
  assert.equal(anyInvalid, true);
  assert.equal(allInvalid, false);
  assert.deepEqual(valid.map((r) => r.rps), [100, 110]);
});

test('filterValidRuns: allInvalid true when every run errored', () => {
  const { valid, allInvalid } = filterValidRuns({ expectStatus: 200 }, [
    { errors: { nonOk: 1 } },
    { errors: { nonOk: 2 } },
  ]);
  assert.equal(valid.length, 0);
  assert.equal(allInvalid, true);
});

test('parseLatencyToMs: handles us/ms/s and unitless', () => {
  assert.equal(parseLatencyToMs('2.68ms'), 2.68);
  assert.equal(parseLatencyToMs('900.00us'), 0.9);
  assert.equal(parseLatencyToMs('1.20s'), 1200);
  assert.equal(parseLatencyToMs('5'), 5);
});

test('parseLatencyToMs: unparseable input returns null', () => {
  assert.equal(parseLatencyToMs('N/A'), null);
  assert.equal(parseLatencyToMs(undefined), null);
});

test('aggregateLatency: medians each percentile across runs', () => {
  const runs = [
    { latency: { p50: '2.00ms', p99: '5.00ms' } },
    { latency: { p50: '4.00ms', p99: '9.00ms' } },
    { latency: { p50: '3.00ms', p99: '7.00ms' } },
  ];
  assert.deepEqual(aggregateLatency(runs), { p50: '3.00ms', p99: '7.00ms' });
});

test('aggregateLatency: no parseable latency yields N/A', () => {
  assert.deepEqual(aggregateLatency([{ latency: {} }]), { p50: 'N/A', p99: 'N/A' });
});

test('M8: an error scenario is invalid when the route answered 200 (no non-2xx at all)', () => {
  assert.equal(isInvalidRun({ expectStatus: 500 }, { requests: 1000, errors: {} }), true);
  assert.equal(isInvalidRun({ expectStatus: 500 }, { requests: 1000, errors: { nonOk: 0 } }), true);
});

test('M8: an error scenario is invalid when only some responses were errors', () => {
  assert.equal(isInvalidRun({ expectStatus: 500 }, { requests: 1000, errors: { nonOk: 600 } }), true);
});

test('M8: an error scenario is valid when every response was an error', () => {
  assert.equal(isInvalidRun({ expectStatus: 500 }, { requests: 1000, errors: { nonOk: 1000 } }), false);
  assert.equal(isInvalidRun({ expectStatus: 500 }, { errors: { nonOk: 999 } }), false, 'no request total: nonOk > 0 is all the evidence there is');
});

test('M8: with an exact status distribution, an error scenario needs every response to carry the expected status', () => {
  const scenario = { expectStatus: 500 };
  assert.equal(isInvalidRun(scenario, { requests: 10, errors: { nonOk: 10 }, statusCodes: { 500: 10 } }), false);
  assert.equal(isInvalidRun(scenario, { requests: 10, errors: { nonOk: 10 }, statusCodes: { 404: 10 } }), true, 'a 404 is not the expected 500');
  assert.equal(isInvalidRun(scenario, { requests: 10, errors: { nonOk: 9 }, statusCodes: { 500: 9, 200: 1 } }), true);
  assert.equal(isInvalidRun(scenario, { requests: 0, errors: {}, statusCodes: {} }), true, 'no responses is not a pass');
});

test('M8: a success scenario is still invalid on any non-2xx, with or without a distribution', () => {
  assert.equal(isInvalidRun({ expectStatus: 200 }, { requests: 10, errors: { nonOk: 1 } }), true);
  assert.equal(isInvalidRun({ expectStatus: 200 }, { requests: 10, errors: {}, statusCodes: { 200: 9, 503: 1 } }), true);
  assert.equal(isInvalidRun({ expectStatus: 200 }, { requests: 10, errors: {}, statusCodes: { 200: 10 } }), false);
});

import { median, mad, trimmedMean } from '../../core/stats.js';
import { median as harnessMedian } from '../../../suites/dev-check/lib/harness.mjs';
import { summarizeWire } from '../../../suites/dev-check/lib/wire-summary.mjs';

test('FA6: median of an even count is the mean of the two middle values, not the upper one', () => {
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([10, 20]), 15);
  assert.equal(median([5, 1, 9]), 5);
  assert.equal(median([7]), 7);
  assert.equal(median([]), null);
});

test('FA6: median does not reorder its input', () => {
  const input = [3, 1, 2];
  median(input);
  assert.deepEqual(input, [3, 1, 2]);
});

test('FA6: dev-check and the report use the same median as the harness', () => {
  assert.equal(harnessMedian, median);
  assert.equal(summarizeWire([4, 1, 3, 2]).median, median([4, 1, 3, 2]));
});

test('trimmedMean drops extreme outliers symmetrically without mutating input', () => {
  assert.equal(trimmedMean([]), null);
  assert.equal(trimmedMean([10, 20]), 15);
  const noisy = [10, 11, 10, 12, 100];
  assert.equal(trimmedMean(noisy, 0.2), 11);
  assert.deepEqual(noisy, [10, 11, 10, 12, 100]);
  assert.equal(trimmedMean([1, 2, 3, 4, 5, 6, 7, 8, 9, 100], 0.2), 5.5);
});

test('mad computes median absolute deviation accurately and resists single spikes', () => {
  assert.equal(mad([]), null);
  assert.equal(mad([5]), 0);
  assert.equal(mad([10, 10, 11, 12, 100]), 1);
  assert.equal(mad([1, 2, 3, 4]), 1);
});
