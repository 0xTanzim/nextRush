import assert from 'node:assert/strict';
import os from 'node:os';
import { test } from 'node:test';
import { captureEnvironmentSnapshot } from '../../exec/system.js';

import { PROFILES, PUBLISHABLE_PROFILE_NAMES } from '../../../catalog/profiles.js';
import {
  EVIDENCE_POLICY,
  MAX_CLIENT_CPU_BUSY_PCT,
  MAX_CLIENT_SIBLING_NOISE_PCT,
  MAX_HOST_LOAD_PER_CPU,
  MAX_SERVER_SIBLING_NOISE_PCT,
  PUBLISHABLE_MIN_PAIRS,
  VERDICT_MIN_DURATION_SEC,
  VERDICT_MIN_PAIRS,
  VERDICT_MIN_WARMUP_SEC,
  checkBuildFreshness,
  checkHostLoad,
  checkPublishProfile,
  checkPublishTool,
  maxHostLoadForCpus,
} from '../../core/evidence-policy.js';
import { classifyEvidenceTier } from '../../gates/evidence-contract.js';
import { invocationBlockers, publishBlockers } from '../../gates/publish-mode.js';
import { derivePublishable } from '../../gates/publishable.js';
import { parseDuration } from '../../core/time.js';
import { makePublishableConfig, resultsWithTimeouts } from './publishable-fixtures.js';

test('EVIDENCE_POLICY is frozen and exports canonical C1-C10 thresholds', () => {
  assert.equal(Object.isFrozen(EVIDENCE_POLICY), true);
  assert.equal(VERDICT_MIN_DURATION_SEC, 30);
  assert.equal(VERDICT_MIN_WARMUP_SEC, 15);
  assert.equal(MAX_HOST_LOAD_PER_CPU, 0.35);
  assert.equal(MAX_CLIENT_CPU_BUSY_PCT, 70);
  assert.equal(MAX_CLIENT_SIBLING_NOISE_PCT, 15);
  assert.equal(MAX_SERVER_SIBLING_NOISE_PCT, 15);
  assert.equal(VERDICT_MIN_PAIRS, 5);
  assert.equal(PUBLISHABLE_MIN_PAIRS, 8);
  assert.equal(maxHostLoadForCpus(8), 2.8);
  assert.equal(maxHostLoadForCpus(16), 5.6);
});

test('C1: every publishable profile satisfies unified 30s steady, 15s warmup, and >=8 paired-run floors', () => {
  assert.ok(Array.isArray(PUBLISHABLE_PROFILE_NAMES) && PUBLISHABLE_PROFILE_NAMES.length > 0);
  for (const name of PUBLISHABLE_PROFILE_NAMES) {
    const profile = PROFILES[name];
    assert.equal(profile.publishable, true);
    assert.ok(parseDuration(profile.duration) >= 30, `${name}.duration must be >= 30s`);
    assert.ok(parseDuration(profile.warmupDuration) >= 15, `${name}.warmupDuration must be >= 15s`);
    assert.ok(profile.runs >= PUBLISHABLE_MIN_PAIRS, `${name}.runs (${profile.runs}) must be >= ${PUBLISHABLE_MIN_PAIRS}`);
  }
});

test('C1: invocationBlockers rejects publishable profile with fewer than PUBLISHABLE_MIN_PAIRS runs pre-flight', () => {
  const blockers = invocationBlockers(
    { publish: true, profile: 'modern' },
    { profileName: 'modern', baseProfile: { ...PROFILES.modern, runs: 3 }, options: [], env: {} }
  );
  assert.ok(blockers.some((b) => b.code === 'E_PUBLISH_RUNS'), `expected E_PUBLISH_RUNS, got ${JSON.stringify(blockers)}`);
});

test('C1: derivePublishable rejects runs shorter than 30s steady or 15s warmup', () => {
  const shortSteady = derivePublishable(makePublishableConfig({ mode: 'controlled', duration: '15s' }), resultsWithTimeouts(0));
  assert.equal(shortSteady.publishable, false);
  assert.match(shortSteady.reason, /30s/);

  const shortWarmup = derivePublishable(makePublishableConfig({ mode: 'controlled', warmupDuration: '5s' }), resultsWithTimeouts(0));
  assert.equal(shortWarmup.publishable, false);
  assert.match(shortWarmup.reason, /15s/);
});

test('C2: publishable and publishBlockers scale host load ceiling by logicalCpus instead of flat 1.0', () => {
  const cfg = makePublishableConfig({
    duration: '30s',
    warmupDuration: '15s',
    scenarioWarmupDuration: '2s',
    mode: 'controlled',
    runs: 8,
    hostLoadAvgAtStart: 2.1,
    logicalCpus: 8,
  });
  const results = resultsWithTimeouts(0, 8);
  for (const run of results['raw-node'].scenarios['hello-world'].concurrencyResults[64].runs) {
    run.clientCpu = { busyPct: 30 };
  }
  const outcome = derivePublishable(cfg, results);
  assert.equal(outcome.publishable, true);

  const blockers = publishBlockers({
    toolName: 'wrk',
    buildFreshness: { checked: true, staleCount: 0, stale: [] },
    environmentStart: { hostLoadAvg: 2.1, logicalCpus: 8 },
  });
  assert.deepEqual(blockers, []);

  const tooHigh = publishBlockers({
    toolName: 'wrk',
    buildFreshness: { checked: true, staleCount: 0, stale: [] },
    environmentStart: { hostLoadAvg: 2.9, logicalCpus: 8 },
  });
  assert.equal(tooHigh.length, 1);
  assert.equal(tooHigh[0].code, 'E_PUBLISH_HOST_LOAD');
  assert.match(tooHigh[0].message, /2\.8/);
});

test('C3: clientCpuBusyPct === 70 is treated as saturated (strict < 70 required) in both gates', () => {
  const tier = classifyEvidenceTier({
    passesRun: ['wire'],
    durationSec: 30,
    warmupSec: 15,
    pairs: 5,
    buildFreshness: { checked: true, staleCount: 0 },
    hostLoadAvg: 0.2,
    logicalCpus: 8,
    clientCpuPeaks: [70],
  });
  assert.equal(tier.tier, 'INVALID');

  const results = resultsWithTimeouts(0, 8);
  for (const run of results['raw-node'].scenarios['hello-world'].concurrencyResults[64].runs) {
    run.clientCpu = { busyPct: 70 };
  }
  const outcome = derivePublishable(
    makePublishableConfig({ duration: '30s', warmupDuration: '15s', scenarioWarmupDuration: '2s', mode: 'controlled', runs: 8 }),
    results
  );
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /70%/);
});

test('C4: client and server sibling noise ceilings are distinct exported constants', () => {
  assert.equal(typeof MAX_CLIENT_SIBLING_NOISE_PCT, 'number');
  assert.equal(typeof MAX_SERVER_SIBLING_NOISE_PCT, 'number');
  assert.equal(EVIDENCE_POLICY.maxClientSiblingNoisePct, MAX_CLIENT_SIBLING_NOISE_PCT);
  assert.equal(EVIDENCE_POLICY.maxServerSiblingNoisePct, MAX_SERVER_SIBLING_NOISE_PCT);
});

test('C5: non-publishable profile errors list publishable profile names dynamically', () => {
  const expectedNames = Object.entries(PROFILES)
    .filter(([, p]) => p.publishable === true)
    .map(([name]) => name);

  const [invBlocker] = invocationBlockers(
    { publish: true, profile: 'quick' },
    { profileName: 'quick', baseProfile: PROFILES.quick, options: [], env: {} }
  );
  for (const name of expectedNames) {
    assert.ok(invBlocker.fix.includes(name), `invocationBlocker fix missing "${name}": ${invBlocker.fix}`);
  }

  const outcome = derivePublishable(
    makePublishableConfig({ profile: 'quick', profilePublishable: false, duration: '30s', warmupDuration: '15s' }),
    resultsWithTimeouts(0)
  );
  assert.equal(outcome.publishable, false);
  for (const name of expectedNames) {
    assert.ok(outcome.reason.includes(name), `derivePublishable reason missing "${name}": ${outcome.reason}`);
  }
});

test('C6: classifyEvidenceTier separates pairs >= 5 (VERDICT_ELIGIBLE) from pairs >= 8 (PUBLISHABLE)', () => {
  const base = {
    passesRun: ['wire'],
    durationSec: 30,
    warmupSec: 15,
    buildFreshness: { checked: true, staleCount: 0 },
    hostLoadAvg: 0.2,
    logicalCpus: 8,
    clientCpuPeaks: [35],
    publishable: true,
  };
  assert.equal(classifyEvidenceTier({ ...base, pairs: 4 }).tier, 'DIAGNOSTIC_ONLY');
  assert.equal(classifyEvidenceTier({ ...base, pairs: 5 }).tier, 'VERDICT_ELIGIBLE');
  assert.equal(classifyEvidenceTier({ ...base, pairs: 7 }).tier, 'VERDICT_ELIGIBLE');
  assert.equal(classifyEvidenceTier({ ...base, pairs: 8 }).tier, 'PUBLISHABLE');
});

test('C8: shared blocker predicates produce identical codes across pre-flight and derivePublishable', () => {
  assert.equal(checkPublishProfile({ profile: 'quick', profilePublishable: false, publishableProfiles: ['full'] }).code, 'E_PUBLISH_PROFILE');
  assert.equal(checkPublishTool({ toolName: 'bad', isPublishableDriver: false, publishableDrivers: ['wrk'] }).code, 'E_PUBLISH_TOOL');
  assert.equal(checkBuildFreshness({ checked: false }).code, 'E_PUBLISH_BUILD_UNVERIFIED');
  assert.equal(checkBuildFreshness({ checked: true, staleCount: 1, stale: ['@nextrush/core'] }).code, 'E_PUBLISH_STALE_BUILD');
  assert.equal(checkHostLoad({ hostLoadAvg: 5, logicalCpus: 4 }).code, 'E_PUBLISH_HOST_LOAD');
});

test('captureEnvironmentSnapshot records logicalCpus and derivePublishable scales host-load ceiling on multi-core hosts', () => {
  const snap = captureEnvironmentSnapshot();
  assert.equal(snap.logicalCpus, os.cpus().length);

  assert.equal(checkHostLoad({ hostLoadAvg: 0.85, hostLoadAvgEnd: 1.78, logicalCpus: 8 }), null);
  assert.equal(checkHostLoad({ hostLoadAvg: 0.85, hostLoadAvgEnd: 2.81, logicalCpus: 8 }).code, 'E_PUBLISH_HOST_LOAD');

  const okViaEnv = derivePublishable(
    makePublishableConfig({
      mode: 'controlled',
      runs: 8,
      hostLoadAvgAtStart: 0.85,
      environmentStart: { hostLoadAvg: 0.85, logicalCpus: 8 },
      environmentEnd: { hostLoadAvg: 1.78, logicalCpus: 8 },
    }),
    resultsWithTimeouts(0, 8)
  );
  assert.equal(okViaEnv.publishable, true, okViaEnv.reason);

  const okViaSystemFallback = derivePublishable(
    makePublishableConfig({
      mode: 'controlled',
      runs: 8,
      hostLoadAvgAtStart: 0.85,
      environmentStart: { hostLoadAvg: 0.85 },
      environmentEnd: { hostLoadAvg: 1.78 },
      system: { cpuCores: 8 },
    }),
    resultsWithTimeouts(0, 8)
  );
  assert.equal(okViaSystemFallback.publishable, true, okViaSystemFallback.reason);
});

test('publishBlockers fails fast when a two-machine publish run lacks client CPU monitoring', () => {
  const blocked = publishBlockers({
    toolName: 'oha',
    buildFreshness: { checked: true, staleCount: 0, packageCount: 1 },
    environmentStart: { hostLoadAvg: 0.5, logicalCpus: 8 },
    topology: 'two-machine',
    clientPinCores: null,
    sampleAllClientCpus: false,
  });
  assert.ok(blocked.some((b) => b.code === 'E_PUBLISH_CLIENT_CPU_UNMONITORED'));

  const ok = publishBlockers({
    toolName: 'oha',
    buildFreshness: { checked: true, staleCount: 0, packageCount: 1 },
    environmentStart: { hostLoadAvg: 0.5, logicalCpus: 8 },
    topology: 'two-machine',
    clientPinCores: null,
    sampleAllClientCpus: true,
  });
  assert.equal(ok.length, 0);
});

test('publishable profile membership cannot be overridden by a caller supplied boolean', () => {
  assert.equal(
    checkPublishProfile({ profile: 'quick', profilePublishable: true, publishableProfiles: ['full'] }).code,
    'E_PUBLISH_PROFILE'
  );
  assert.equal(checkPublishProfile({ profile: 'full', profilePublishable: false, publishableProfiles: ['full'] }), null);
});

test('derivePublishable rejects fewer than eight runs even when the report otherwise qualifies', () => {
  const outcome = derivePublishable(
    makePublishableConfig({ mode: 'controlled', runs: 7 }),
    resultsWithTimeouts(0, 7)
  );
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /at least 8 paired runs/);
});

test('derivePublishable requires both warmup durations to be recorded', () => {
  const outcome = derivePublishable(
    makePublishableConfig({ mode: 'controlled', runs: 8, scenarioWarmupDuration: undefined }),
    resultsWithTimeouts(0, 8)
  );
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /scenario warmup duration was not recorded/);
});

test('derivePublishable requires controlled mode and recorded client CPU evidence', () => {
  const uncontrolled = derivePublishable(
    makePublishableConfig({ mode: 'developer', runs: 8 }),
    resultsWithTimeouts(0, 8)
  );
  assert.equal(uncontrolled.publishable, false);
  assert.match(uncontrolled.reason, /requires controlled mode/);

  const missingCpuResults = resultsWithTimeouts(0, 8);
  for (const run of missingCpuResults['raw-node'].scenarios['hello-world'].concurrencyResults[64].runs) {
    delete run.clientCpu;
  }
  const missingCpu = derivePublishable(
    makePublishableConfig({ mode: 'controlled', runs: 8, scenarioWarmupDuration: '2s' }),
    missingCpuResults
  );
  assert.equal(missingCpu.publishable, false);
  assert.match(missingCpu.reason, /client CPU was not recorded/);
});

test('multi-framework publishable runs require an observed position log', () => {
  const makeFrameworkResults = () => ({
    scenarios: {
      'hello-world': {
        concurrencyResults: {
          64: {
            stats: { mean: 10000 },
            validRuns: 8,
            runs: Array.from({ length: 8 }, () => ({ rps: 10000, clientCpu: { busyPct: 30 } })),
          },
        },
      },
    },
  });
  const results = {
    'raw-node': makeFrameworkResults(),
    'nextrush-node': makeFrameworkResults(),
  };
  const outcome = derivePublishable(
    makePublishableConfig({ mode: 'controlled', runs: 8, frameworks: ['raw-node', 'nextrush-node'], positionControl: 'rotated' }),
    results
  );
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /requires a non-empty position log/);
});
