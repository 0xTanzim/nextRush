import assert from 'node:assert/strict';
import { test } from 'node:test';

import { derivePublishable } from '../../gates/publishable.js';
import { normalizeDurationArg, parseDuration } from '../../core/time.js';
import { makePublishableConfig } from '../gates/publishable-fixtures.js';

test('parseDuration converts every supported unit to seconds', () => {
  assert.equal(parseDuration('500ms'), 0.5);
  assert.equal(parseDuration('10s'), 10);
  assert.equal(parseDuration('2m'), 120);
  assert.equal(parseDuration('1h'), 3600);
  assert.equal(parseDuration('1.5s'), 1.5);
  assert.equal(parseDuration('0s'), 0);
});

test('parseDuration rejects anything that is not a number with a unit', () => {
  for (const bad of ['', '10', 'abc', '10x', '-5s', 's', '1 0s', '1e3s', ' ', null, undefined, 10]) {
    assert.throws(() => parseDuration(bad), /invalid duration/i, `expected ${JSON.stringify(bad)} to be rejected`);
  }
});

test('normalizeDurationArg appends seconds to a unitless positive integer and passes unit values through', () => {
  assert.equal(normalizeDurationArg('1'), '1s');
  assert.equal(normalizeDurationArg(10), '10s');
  assert.equal(normalizeDurationArg('3s'), '3s');
  assert.equal(normalizeDurationArg('2m'), '2m');
  assert.equal(normalizeDurationArg('1h'), '1h');
});

test('publishable gate shares the duration parser: an hour-long run is not rejected as "below the minimum"', () => {
  const outcome = derivePublishable(makePublishableConfig({ duration: '1h' }), {});
  assert.doesNotMatch(String(outcome.reason), /below the 10s minimum/);
});

test('publishable gate understands millisecond durations instead of treating them as unparseable', () => {
  const outcome = derivePublishable(makePublishableConfig({ duration: '500ms' }), {});
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /500ms/);
  assert.match(outcome.reason, /below the 10s minimum/);
});

test('publishable gate reports an unparseable duration as such instead of a misleading shortfall', () => {
  const outcome = derivePublishable(makePublishableConfig({ duration: 'ten seconds' }), {});
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /not a valid duration/);
});

test('validateDriverDuration accepts only what wrk -d accepts: whole numbers with s, m or h', async () => {
  const { validateDriverDuration } = await import('../../core/time.js');
  for (const good of ['1s', '10s', '2m', '1h']) assert.equal(validateDriverDuration(good, { flag: '--time' }), good);
  for (const bad of ['1.5s', '500ms', 'abc', '-1s', '', '10', '1e3s']) {
    assert.throws(() => validateDriverDuration(bad, { flag: '--time' }), /--time/, `expected ${JSON.stringify(bad)} to be rejected`);
  }
});

test('validateDriverDuration rejects zero unless the flag legitimately means "off"', async () => {
  const { validateDriverDuration } = await import('../../core/time.js');
  assert.throws(() => validateDriverDuration('0s', { flag: '--time' }), /--time/);
  assert.equal(validateDriverDuration('0s', { flag: '--warmup', allowZero: true }), '0s');
});

test('normalizeDurationArg turns a unitless zero into 0s so "--warmup 0" can mean off', () => {
  assert.equal(normalizeDurationArg('0'), '0s');
});

test('resolveTimingOverrides rejects a warmup wrk cannot run instead of letting warmup fail silently', async () => {
  const { resolveTimingOverrides } = await import('../../../catalog/benchmark.config.js');
  const { PROFILES } = await import('../../../catalog/profiles.js');
  const { UsageError } = await import('../../core/args.js');
  for (const flag of ['warmup', 'scenario-warmup', 'time']) {
    assert.throws(
      () => resolveTimingOverrides(PROFILES.quick, { [flag]: '1.5s' }, {}),
      (error) => error instanceof UsageError && error.message.includes(`--${flag}`)
    );
  }
  assert.throws(() => resolveTimingOverrides(PROFILES.quick, {}, { NR_BENCH_TIME: '500ms' }), /NR_BENCH_TIME/);
});

test('resolveTimingOverrides normalizes unitless values and allows warmup 0', async () => {
  const { resolveTimingOverrides } = await import('../../../catalog/benchmark.config.js');
  const { PROFILES } = await import('../../../catalog/profiles.js');
  const profile = resolveTimingOverrides(PROFILES.quick, { time: '7', warmup: '0', 'scenario-warmup': '2' }, {});
  assert.equal(profile.duration, '7s');
  assert.equal(profile.warmupDuration, '0s');
  assert.equal(profile.scenarioWarmupDuration, '2s');
});
