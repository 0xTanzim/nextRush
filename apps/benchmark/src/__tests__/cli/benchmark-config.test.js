import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  describeBenchmarkSchema,
  estimateRuntimeMinutes,
  resolvePerfConfig,
  resolveTimingOverrides,
} from '../../../catalog/benchmark.config.js';
import { FRAMEWORKS } from '../../../catalog/frameworks.js';
import { PROFILES } from '../../../catalog/profiles.js';
import { CORE_SCENARIOS, SCENARIOS } from '../../../catalog/scenarios.js';

test('resolveTimingOverrides applies CLI timing overrides deterministically', () => {
  const effective = resolveTimingOverrides(PROFILES.modern, {
    time: 5,
    warmup: '1s',
    'scenario-warmup': '0s',
    cooldown: '250',
    pause: '100',
  });
  assert.equal(effective.duration, '5s');
  assert.equal(effective.warmupDuration, '1s');
  assert.equal(effective.scenarioWarmupDuration, '0s');
  assert.equal(effective.cooldownMs, 250);
  assert.equal(effective.pauseBetweenTestsMs, 100);
});

test('resolvePerfConfig reads CLI --perf and --perf-events overrides', () => {
  const off = resolvePerfConfig({}, {});
  assert.equal(off.enabled, false);
  const on = resolvePerfConfig({ perf: true, 'perf-events': 'cycles:u,instructions:u' }, {});
  assert.equal(on.enabled, true);
  assert.equal(on.events, 'cycles:u,instructions:u');
});

test('estimateRuntimeMinutes scales linearly with runs and frameworks', () => {
  const mins = estimateRuntimeMinutes({
    effectiveProfile: PROFILES.modern,
    scenarios: SCENARIOS.filter((s) => CORE_SCENARIOS.includes(s.id)),
    connections: [64, 256],
    frameworkCount: 3,
    runs: 3,
  });
  assert.ok(mins > 10 && mins < 40, `expected realistic minutes, got ${mins}`);
});

test('describeBenchmarkSchema emits complete AX discovery JSON', () => {
  const schema = describeBenchmarkSchema({
    profiles: PROFILES,
    scenarios: SCENARIOS,
    coreScenarios: CORE_SCENARIOS,
    frameworks: FRAMEWORKS,
    drivers: [{ id: 'wrk', available: true, version: 'wrk 4.2.0' }],
    options: [{ name: 'perf', type: 'boolean' }],
    exitCodes: { 0: 'pass' },
    errorShape: ['code', 'message', 'fix', 'docs'],
  });
  assert.equal(schema.schemaVersion, 'nextrush-benchmark/v3');
  assert.ok(schema.profiles.modern);
  assert.ok(schema.targets['nextrush-v4']);
  assert.ok(schema.targets['nextrush-bun']);
  assert.deepEqual(schema.options.map((option) => option.name), ['perf']);
  assert.deepEqual(schema.exitCodes, { 0: 'pass' });
  assert.deepEqual(schema.errorShape, ['code', 'message', 'fix', 'docs']);
});
