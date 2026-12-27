import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  METRIC_ENVELOPE_SCHEMA_VERSION,
  METRIC_STATUS,
  assertMetricEnvelope,
  createMetricEnvelope,
  isValidMetricEnvelope,
} from '../../core/metric-status.js';

test('METRIC_STATUS exposes all six canonical states', () => {
  assert.deepEqual(Object.values(METRIC_STATUS).sort(), [
    'failed',
    'invalid',
    'measured',
    'not_requested',
    'unavailable',
    'unsupported',
  ]);
  assert.equal(METRIC_ENVELOPE_SCHEMA_VERSION, 1);
});

test('createMetricEnvelope builds a valid measured envelope with required metadata', () => {
  const env = createMetricEnvelope({
    name: 'rss_peak',
    status: METRIC_STATUS.MEASURED,
    value: 52428800,
    unit: 'bytes',
    source: '/proc/1234/status',
    scope: 'process',
    runtime: 'node',
    runtimeVersion: 'v26.15.1',
    aggregation: 'max',
    sampleIntervalMs: 1000,
    limitations: ['approximate_kernel_counter'],
  });
  assert.equal(env.schemaVersion, 1);
  assert.equal(env.status, 'measured');
  assert.equal(env.value, 52428800);
  assert.deepEqual(env.limitations, ['approximate_kernel_counter']);
  assert.equal(isValidMetricEnvelope(env), true);
  assert.doesNotThrow(() => assertMetricEnvelope(env));
});

test('non-measured states refuse numeric coercion such as 0', () => {
  for (const status of ['unsupported', 'unavailable', 'failed', 'invalid', 'not_requested']) {
    assert.throws(
      () => createMetricEnvelope({ name: 'gc_count', status, value: 0 }),
      /must have null value/i,
      `status ${status} must reject value 0`
    );
    const ok = createMetricEnvelope({ name: 'gc_count', status, value: null, error: 'not supported on JSC' });
    assert.equal(ok.value, null);
    assert.equal(ok.status, status);
    assert.equal(isValidMetricEnvelope(ok), true);
  }
});

test('measured state rejects null, undefined, NaN, and Infinity', () => {
  for (const bad of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.throws(
      () => createMetricEnvelope({ name: 'rps', status: METRIC_STATUS.MEASURED, value: bad }),
      /measured metric requires/i
    );
  }
});

test('unknown status or missing name throws', () => {
  assert.throws(() => createMetricEnvelope({ name: 'x', status: 'ok', value: 1 }), /invalid metric status/i);
  assert.throws(() => createMetricEnvelope({ name: '', status: METRIC_STATUS.UNAVAILABLE }), /metric name/i);
  assert.equal(isValidMetricEnvelope({ schemaVersion: 1, name: 'x', status: 'unavailable', value: 0 }), false);
});
