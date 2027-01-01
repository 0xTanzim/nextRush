import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ESTIMATE_OVERHEAD_SEC,
  describeBenchmarkSchema,
  describeEstimate,
  estimateRuntime,
  estimateRuntimeMinutes,
  resolvePerfConfig,
  resolveTimingOverrides,
} from '../../cli/benchmark-config.js';
import { FRAMEWORKS } from '../../../catalog/frameworks.js';
import { PROFILES } from '../../../catalog/profiles.js';
import { CORE_SCENARIOS, SCENARIOS, scenariosInSuite } from '../../../catalog/scenarios.js';
import { resolveRunInvocation, buildRunPlan } from '../../cli/run-plan.js';

test('resolveTimingOverrides applies CLI timing overrides deterministically', () => {
  const effective = resolveTimingOverrides(PROFILES.modern, {
    duration: 5,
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
  const base = {
    effectiveProfile: PROFILES.modern,
    scenarios: SCENARIOS.filter((s) => CORE_SCENARIOS.includes(s.id)),
    connections: [64, 256],
    frameworkCount: 3,
    runs: 3,
  };
  const mins = estimateRuntimeMinutes(base);
  assert.ok(mins > 30 && mins < 120, `expected realistic minutes for 30s/15s modern profile, got ${mins}`);
  const doubledRuns = estimateRuntimeMinutes({ ...base, runs: 6 });
  assert.ok(doubledRuns > mins, `expected doubled runs (${doubledRuns}) > base (${mins})`);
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
  assert.equal(schema.schemaVersion, 'nextrush-benchmark/v4');
  assert.ok(schema.profiles.modern);
  assert.ok(schema.targets['nextrush-node']);
  assert.ok(schema.targets['nextrush-bun']);
  assert.deepEqual(schema.options.map((option) => option.name), ['perf']);
  assert.deepEqual(schema.exitCodes, { 0: 'pass' });
  assert.deepEqual(schema.errorShape, ['code', 'message', 'fix', 'docs']);
});

const CALIBRATION_PROFILE = { duration: '2s', warmupDuration: '1s', scenarioWarmupDuration: '1s', cooldownMs: 200, pauseBetweenTestsMs: 100 };
const helloWorld = SCENARIOS.filter((s) => s.id === 'hello-world');
const quick = scenariosInSuite('quick');

const MEASURED_RUNS = [
  { label: '1 framework, 1 run, 1 cell', profile: CALIBRATION_PROFILE, scenarios: helloWorld, connections: [16], frameworkCount: 1, runs: 1, rotated: false, parity: false, actualSec: 5.05 },
  { label: '1 framework, 1 run, 4 cells', profile: CALIBRATION_PROFILE, scenarios: helloWorld, connections: [16, 64, 128, 256], frameworkCount: 1, runs: 1, rotated: false, parity: false, actualSec: 14.83 },
  { label: '1 framework, 3 runs, 1 cell', profile: CALIBRATION_PROFILE, scenarios: helloWorld, connections: [16], frameworkCount: 1, runs: 3, rotated: false, parity: false, actualSec: 9.48 },
  { label: '1 framework, quick suite, 2 levels', profile: CALIBRATION_PROFILE, scenarios: quick, connections: [16, 64], frameworkCount: 1, runs: 1, rotated: false, parity: false, actualSec: 28.2 },
  { label: '2 frameworks, rotated', profile: CALIBRATION_PROFILE, scenarios: helloWorld, connections: [16], frameworkCount: 2, runs: 2, rotated: true, parity: true, actualSec: 20.63 },
  { label: '3 frameworks, quick suite, rotated', profile: CALIBRATION_PROFILE, scenarios: quick, connections: [16], frameworkCount: 3, runs: 3, rotated: true, parity: true, actualSec: 137.4 },
  { label: '2 frameworks, quick suite, 2 levels', profile: CALIBRATION_PROFILE, scenarios: quick, connections: [16, 64], frameworkCount: 2, runs: 2, rotated: false, parity: true, actualSec: 90.9 },
  {
    label: 'hold-out: 3 frameworks, quick suite, 2 levels, rotated, 3s cells',
    profile: { duration: '3s', warmupDuration: '1s', scenarioWarmupDuration: '1s', cooldownMs: 500, pauseBetweenTestsMs: 200 },
    scenarios: quick,
    connections: [16, 64],
    frameworkCount: 3,
    runs: 3,
    rotated: true,
    parity: true,
    actualSec: 330,
  },
];

for (const run of MEASURED_RUNS) {
  test(`estimate stays within 6% of the wall time measured for: ${run.label}`, () => {
    const { totalSec } = estimateRuntime({
      effectiveProfile: run.profile,
      scenarios: run.scenarios,
      connections: run.connections,
      frameworkCount: run.frameworkCount,
      runs: run.runs,
      rotated: run.rotated,
      parity: run.parity,
    });
    const error = Math.abs(totalSec - run.actualSec) / run.actualSec;
    assert.ok(error < 0.06, `estimated ${totalSec.toFixed(1)}s but measured ${run.actualSec}s (${(error * 100).toFixed(1)}% off)`);
  });
}

test('the estimate breakdown adds up exactly and the minutes helper is its total', () => {
  const input = { effectiveProfile: PROFILES.modern, scenarios: quick, connections: [64, 256], frameworkCount: 4, runs: 4, rotated: true, parity: true };
  const estimate = estimateRuntime(input);
  assert.equal(estimate.totalSec, estimate.measureSec + estimate.warmupSec + estimate.idleSec + estimate.overheadSec);
  assert.equal(estimateRuntimeMinutes(input), estimate.totalSec / 60);
  assert.equal(estimate.passes, 16);
});

test('harness overhead is charged per server pass, per measured cell and per parity framework, and only when parity runs', () => {
  const input = { effectiveProfile: CALIBRATION_PROFILE, scenarios: helloWorld, connections: [16], frameworkCount: 3, runs: 3, rotated: true };
  const withParity = estimateRuntime({ ...input, parity: true });
  const withoutParity = estimateRuntime({ ...input, parity: false });
  const { perServerPass, perCell, perParityFramework } = ESTIMATE_OVERHEAD_SEC;
  assert.ok(Math.abs(withoutParity.overheadSec - (9 * perServerPass + 9 * perCell)) < 1e-9);
  assert.ok(Math.abs(withParity.overheadSec - withoutParity.overheadSec - 3 * perParityFramework) < 1e-9);
});

test('a rotated run starts one server per framework per run; an unrotated run starts one per framework', () => {
  const input = { effectiveProfile: CALIBRATION_PROFILE, scenarios: helloWorld, connections: [16], frameworkCount: 3, runs: 4 };
  assert.equal(estimateRuntime({ ...input, rotated: true }).passes, 12);
  assert.equal(estimateRuntime({ ...input, rotated: false }).passes, 3);
});

test('describeEstimate reports minutes to one decimal and keeps the pass and cell counts', () => {
  const estimate = describeEstimate({ passes: 36, cellMeasurements: 1008, measureSec: 15120, warmupSec: 2196, idleSec: 162, overheadSec: 234, totalSec: 17712 });
  assert.deepEqual(estimate, {
    totalMinutes: 295.2,
    measureMinutes: 252,
    warmupMinutes: 36.6,
    pauseAndCooldownMinutes: 2.7,
    harnessOverheadMinutes: 3.9,
    serverPasses: 36,
    cellMeasurements: 1008,
  });
});

test('the plan prints the breakdown, and estimatedMinutes equals its total', () => {
  const invocation = resolveRunInvocation({ profile: 'modern', suite: 'core' }, { driverAvailable: () => true });
  const plan = buildRunPlan(invocation, {
    args: {},
    pins: { pinCores: null, clientPinCores: null },
    environmentStart: { hostLoadAvg: 0 },
    buildFreshness: { checked: true, staleCount: 0, stale: [] },
  });
  assert.equal(plan.estimatedMinutes, plan.estimate.totalMinutes);
  assert.equal(plan.parityCheck, true);
  assert.ok(plan.estimate.harnessOverheadMinutes > 0);
  assert.equal(plan.estimate.serverPasses, invocation.frameworkIds.length * invocation.runs);
});

test('--no-validate removes the parity cost from the plan estimate', () => {
  const build = (args) => {
    const invocation = resolveRunInvocation({ profile: 'modern', suite: 'core', ...args }, { driverAvailable: () => true });
    return buildRunPlan(invocation, {
      args,
      pins: { pinCores: null, clientPinCores: null },
      environmentStart: { hostLoadAvg: 0 },
      buildFreshness: { checked: true, staleCount: 0, stale: [] },
    });
  };
  const validated = build({});
  const skipped = build({ 'no-validate': true });
  assert.equal(skipped.parityCheck, false);
  assert.ok(validated.estimate.harnessOverheadMinutes >= skipped.estimate.harnessOverheadMinutes);
});

test('plan estimatedMinutes includes --rate-sweep and --gc-pass time when enabled', () => {
  const build = (args) => {
    const invocation = resolveRunInvocation({ profile: 'release', suite: 'core', rt: 'node', frameworks: 'raw-node,nextrush-node,hono,fastify', ...args }, { driverAvailable: () => true });
    return buildRunPlan(invocation, {
      args,
      pins: { pinCores: null, clientPinCores: null },
      environmentStart: { hostLoadAvg: 0 },
      buildFreshness: { checked: true, staleCount: 0, stale: [] },
    });
  };
  const base = build({});
  const withExtras = build({ 'rate-sweep': true, 'gc-pass': true });
  assert.ok(withExtras.estimate.rateSweepMinutes > 30, `expected >30m rateSweepMinutes, got ${withExtras.estimate.rateSweepMinutes}`);
  assert.ok(withExtras.estimate.gcPassMinutes > 1, `expected >1m gcPassMinutes, got ${withExtras.estimate.gcPassMinutes}`);
  assert.ok(withExtras.estimatedMinutes > base.estimatedMinutes + 30);
  assert.equal(withExtras.estimatedMinutes, withExtras.estimate.totalMinutes);
});

test('--rate-sweep selects oha by default when no explicit --tool is passed', () => {
  const invocation = resolveRunInvocation(
    { profile: 'release', suite: 'core', rt: 'node', 'rate-sweep': true },
    { driverAvailable: (id) => id === 'wrk' || id === 'oha' }
  );
  assert.equal(invocation.toolName, 'oha');
});
