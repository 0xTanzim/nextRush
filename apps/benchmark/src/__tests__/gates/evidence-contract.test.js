import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MAX_CLIENT_CPU_BUSY_PCT,
  MAX_CLIENT_SIBLING_NOISE_PCT,
  MAX_HOST_LOAD_AVG,
  MAX_HOST_LOAD_PER_CPU,
  MIN_PMU_MUX_PCT,
  VERDICT_MIN_DURATION_SEC,
  VERDICT_MIN_PAIRS,
  VERDICT_MIN_WARMUP_SEC,
  classifyEvidenceTier,
  maxHostLoadForCpus,
} from '../../gates/evidence-contract.js';

test('evidence contract exposes canonical thresholds', () => {
  assert.equal(MAX_HOST_LOAD_AVG, 1.0);
  assert.equal(MAX_CLIENT_CPU_BUSY_PCT, 70);
  assert.equal(MAX_CLIENT_SIBLING_NOISE_PCT, 15);
  assert.equal(MIN_PMU_MUX_PCT, 90);
  assert.equal(VERDICT_MIN_DURATION_SEC, 30);
  assert.equal(VERDICT_MIN_WARMUP_SEC, 15);
  assert.equal(VERDICT_MIN_PAIRS, 5);
});

test('classifyEvidenceTier returns VERDICT_ELIGIBLE when all verdict gates pass', () => {
  const res = classifyEvidenceTier({
    passesRun: ['wire', 'pmu', 'cpu', 'mem'],
    durationSec: 30,
    warmupSec: 15,
    pairs: 5,
    buildFreshness: { checked: true, staleCount: 0 },
    hostLoadAvg: 0.45,
    clientCpuPeaks: [42.1, 38.0],
    clientSiblingNoisePeaks: [3.2, 4.1],
    minMuxPct: 95,
    pmuMuxValidity: {
      core: { group: 'CORE', valid: true, status: 'valid', minMuxPct: 95, thresholdPct: 95 },
    },
  });
  assert.equal(res.tier, 'VERDICT_ELIGIBLE');
  assert.deepEqual(res.reasons, []);
});

test('classifyEvidenceTier marks INVALID on stale dist, saturated client, or noisy HT siblings', () => {
  const stale = classifyEvidenceTier({
    passesRun: ['wire'],
    durationSec: 30,
    warmupSec: 15,
    buildFreshness: { checked: true, staleCount: 3 },
    hostLoadAvg: 0.4,
    clientCpuPeaks: [30],
    clientSiblingNoisePeaks: [2],
  });
  assert.equal(stale.tier, 'INVALID');
  assert.match(stale.reasons.join(' '), /stale/i);

  const sat = classifyEvidenceTier({
    passesRun: ['wire'],
    durationSec: 30,
    warmupSec: 15,
    buildFreshness: { checked: true, staleCount: 0 },
    hostLoadAvg: 0.4,
    clientCpuPeaks: [74.5],
    clientSiblingNoisePeaks: [2],
  });
  assert.equal(sat.tier, 'INVALID');
  assert.match(sat.reasons.join(' '), /client/i);

  const noisy = classifyEvidenceTier({
    passesRun: ['wire'],
    durationSec: 30,
    warmupSec: 15,
    buildFreshness: { checked: true, staleCount: 0 },
    hostLoadAvg: 0.4,
    clientCpuPeaks: [30],
    clientSiblingNoisePeaks: [22.4],
  });
  assert.equal(noisy.tier, 'INVALID');
  assert.match(noisy.reasons.join(' '), /sibling/i);
});

test('classifyEvidenceTier downgrades to DIAGNOSTIC_ONLY or SMOKE_ONLY honestly', () => {
  const noWire = classifyEvidenceTier({
    passesRun: ['pmu', 'cpu'],
    durationSec: 30,
    warmupSec: 15,
    buildFreshness: { checked: true, staleCount: 0 },
    hostLoadAvg: 0.3,
    minMuxPct: 79,
  });
  assert.equal(noWire.tier, 'DIAGNOSTIC_ONLY');
  assert.match(noWire.reasons.join(' '), /wire/i);
  assert.match(noWire.reasons.join(' '), /mux/i);

  const highLoad = classifyEvidenceTier({
    passesRun: ['wire'],
    durationSec: 30,
    warmupSec: 15,
    buildFreshness: { checked: true, staleCount: 0 },
    hostLoadAvg: 2.1,
    clientCpuPeaks: [30],
  });
  assert.equal(highLoad.tier, 'DIAGNOSTIC_ONLY');
  assert.match(highLoad.reasons.join(' '), /load/i);

  const shortRun = classifyEvidenceTier({
    passesRun: ['wire'],
    durationSec: 8,
    warmupSec: 3,
    buildFreshness: { checked: true, staleCount: 0 },
    hostLoadAvg: 0.3,
    clientCpuPeaks: [30],
  });
  assert.equal(shortRun.tier, 'SMOKE_ONLY');
  assert.match(shortRun.reasons.join(' '), /duration|warmup/i);
});

test('maxHostLoadForCpus scales load ceiling by logical CPU count and dev mode warns on sibling noise', () => {
  assert.equal(MAX_HOST_LOAD_PER_CPU, 0.35);
  assert.equal(maxHostLoadForCpus(8), 2.8);
  assert.equal(maxHostLoadForCpus(4), 1.4);
  assert.equal(maxHostLoadForCpus(null), MAX_HOST_LOAD_AVG);

  const laptopOk = classifyEvidenceTier({
    passesRun: ['wire'],
    durationSec: 30,
    warmupSec: 15,
    pairs: 5,
    buildFreshness: { checked: true, staleCount: 0 },
    hostLoadAvg: 1.65,
    logicalCpus: 8,
    clientCpuPeaks: [38],
    clientSiblingNoisePeaks: [6],
    mode: 'dev',
  });
  assert.equal(laptopOk.tier, 'VERDICT_ELIGIBLE');

  const devSibling = classifyEvidenceTier({
    passesRun: ['wire'],
    durationSec: 30,
    warmupSec: 15,
    pairs: 5,
    buildFreshness: { checked: true, staleCount: 0 },
    hostLoadAvg: 1.2,
    logicalCpus: 8,
    clientCpuPeaks: [38],
    clientSiblingNoisePeaks: [22],
    mode: 'dev',
  });
  assert.equal(devSibling.tier, 'DIAGNOSTIC_ONLY');
  assert.ok(devSibling.warnings.length > 0);
});
