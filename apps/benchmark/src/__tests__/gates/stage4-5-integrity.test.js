import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { ROOT_DIR } from '../../core/paths.js';
import { parseOhaJson } from '../../drivers/oha.js';
import { classifyEvidenceTier } from '../../gates/evidence-contract.js';
import { evaluateWorkloadBudget } from '../../gates/workload-budgets.js';
import { selectQuietestDisjointPins } from '../../measure/cpu-busy.js';
import { analyzeSoakMemorySeries } from '../../measure/memory-providers.js';
import { startMetricsSampling } from '../../measure/metrics.js';
import { evaluateEventMuxValidity, parsePerfStatCsv } from '../../measure/perf-stat.js';
import { runWrkLoad } from '../../measure/xray-load-runner.js';
import { parseTraceGcOutput } from '../../measure/xray-parsers.js';
import { buildXrayDiff } from '../../../scripts/xray-diff.mjs';
import { analyzeRateSweep, buildInterleavedSweepOrder, passesSweepSlo } from '../../../scripts/xray/pass-wire.mjs';

test('passesSweepSlo rejects negative p95, large rate drop, malformed dist, missing CPU, and sibling noise', () => {
  const base = {
    offeredRate: 10000,
    goodputRps: 9800,
    goodputStatus: 'measured',
    p95Ms: 2.0,
    nonOk: 0,
    errorsTotal: 0,
    malformedStatusCount: 0,
    malformedErrorCount: 0,
    distributionIntegrityValid: true,
    clientCpuPct: 40,
    clientSiblingNoisePct: 2,
    serverSiblingNoisePct: 1,
    saturated: false,
  };
  assert.equal(passesSweepSlo(base, 5), true);
  assert.equal(passesSweepSlo({ ...base, p95Ms: -1 }, 5), false);
  assert.equal(passesSweepSlo({ ...base, goodputRps: 100 }, 5), false);
  assert.equal(passesSweepSlo({ ...base, malformedStatusCount: 1 }, 5), false);
  assert.equal(passesSweepSlo({ ...base, malformedErrorCount: 1 }, 5), false);
  assert.equal(passesSweepSlo({ ...base, clientCpuPct: null }, 5), false);
  assert.equal(passesSweepSlo({ ...base, saturated: null }, 5), false);
  assert.equal(passesSweepSlo({ ...base, clientSiblingNoisePct: 20 }, 5), false);
  assert.equal(passesSweepSlo({ ...base, serverSiblingNoisePct: 20 }, 5), false);
});

test('analyzeRateSweep classifies lower_bound_only, non_monotonic_unstable, and bounded_knee', () => {
  const validPt = (offeredRate, p95Ms = 2) => ({
    offeredRate,
    goodputRps: offeredRate,
    goodputStatus: 'measured',
    p95Ms,
    nonOk: 0,
    errorsTotal: 0,
    malformedStatusCount: 0,
    malformedErrorCount: 0,
    distributionIntegrityValid: true,
    clientCpuPct: 35,
    clientSiblingNoisePct: 1,
    serverSiblingNoisePct: 1,
    saturated: false,
  });

  assert.equal(analyzeRateSweep([validPt(1000), validPt(2000)], 5).capacityStatus, 'lower_bound_only');
  assert.equal(analyzeRateSweep([validPt(1000), validPt(2000, 9)], 5).capacityStatus, 'bounded_knee');
  assert.equal(analyzeRateSweep([validPt(1000, 9), validPt(2000, 2)], 5).capacityStatus, 'non_monotonic_unstable');
  assert.equal(analyzeRateSweep([validPt(1000, 9), validPt(2000, 10)], 5).capacityStatus, 'below_lowest_rate');

  const order = buildInterleavedSweepOrder([1000, 2000, 3000, 4000]);
  assert.equal(order.length, 4);
  assert.deepEqual([...order].sort((a, b) => a - b), [1000, 2000, 3000, 4000]);
});

test('runWrkLoad rejects empty stdout and zero-request output', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-lr-'));
  try {
    await assert.rejects(
      () =>
        runWrkLoad({
          url: 'http://127.0.0.1:1/',
          scenario: { method: 'GET' },
          connections: 1,
          threads: 1,
          duration: '1s',
          clientPin: null,
          workDir: dir,
          exec: async () => ({ stdout: '   ', stderr: '' }),
        }),
      /empty stdout/
    );
    await assert.rejects(
      () =>
        runWrkLoad({
          url: 'http://127.0.0.1:1/',
          scenario: { method: 'GET' },
          connections: 1,
          threads: 1,
          duration: '1s',
          clientPin: null,
          workDir: dir,
          exec: async () => ({ stdout: 'Running 1s test\nRequests/sec: 0.00', stderr: '' }),
        }),
      /invalid throughput/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PMU negative counters, malformed OHA status dist, and negative GC pause fail closed', () => {
  const csv = [
    '1000.00,msec,task-clock:u,1000000000,100.00,,',
    '-100,,cycles:u,1000000000,100.00,,',
    '100,,instructions:u,1000000000,100.00,,',
    '10,,branches:u,1000000000,100.00,,',
    '1,,branch-misses:u,1000000000,100.00,,',
    '1,,context-switches:u,1000000000,100.00,,',
    '0,,cpu-migrations:u,1000000000,100.00,,',
    '1,,page-faults:u,1000000000,100.00,,',
  ].join('\n');
  const parsedPmu = parsePerfStatCsv(csv, 100);
  assert.equal(parsedPmu.cycles, null);
  assert.equal(parsedPmu.ipc, null);
  assert.equal(evaluateEventMuxValidity(parsedPmu, 'CORE').status, 'invalid_counter_values');

  const ohaBad = parseOhaJson(
    {
      summary: { total: 5, requestsPerSec: 20 },
      statusCodeDistribution: { '200': -1 },
      errorDistribution: {},
      responseTimeHistogramSuccessful: { '0.001': 50 },
    },
    { offeredRps: 20, sloMs: 5 }
  );
  assert.equal(ohaBad.rates.goodputRps.status, 'failed');
  assert.equal(ohaBad.rates.goodputRps.error, 'invalid_status_distribution');

  const gcBad = parseTraceGcOutput('GC: {"gc":"s","pause":-5,"allocated":-100,"promoted":-50}', 10);
  assert.equal(gcBad.totalEvents, 0);
  assert.equal(gcBad.malformedEvents, 1);
  assert.equal(gcBad.p50PauseMs, null);
});

test('missing PMU/host telemetry downgrades CI and zero-baseline guardrail rejects regression', () => {
  assert.equal(
    classifyEvidenceTier({ passesRun: [1, 2], durationSec: 30, warmupSec: 15, pmuMuxValidity: null, mode: 'ci' }).tier,
    'DIAGNOSTIC_ONLY'
  );
  assert.equal(
    classifyEvidenceTier({ passesRun: [1], durationSec: 30, warmupSec: 15, hostLoadAvg: null, clientCpuPeaks: [], mode: 'ci' }).tier,
    'DIAGNOSTIC_ONLY'
  );
  assert.equal(
    evaluateWorkloadBudget('hello-world', {
      baseline: { rps: 1000, p99Ms: 0, rssKb: 45000, errorRatePct: 0 },
      candidate: { rps: 1000, p99Ms: 10, rssKb: 45000, errorRatePct: 0 },
    }).verdict,
    'REJECT_REGRESSION'
  );
});

test('soak horizon uses actual sample span, missing CPU is excluded, and stopAndDrain awaits sample', async () => {
  const soak = analyzeSoakMemorySeries(
    [0, 1, 2, 3, 4, 5].map((t) => ({ elapsedSec: t, rssKb: 40000 })),
    { durationSec: 120, minPlateauSec: 120 }
  );
  assert.equal(soak.horizonSatisfied, false);
  assert.equal(soak.plateauReached, false);
  assert.equal(soak.assessment, 'SHORT_WINDOW_UNCONFIRMED');

  const snaps = [
    'cpu0 100 0 0 100 0 0 0 0\ncpu1 100 0 0 100 0 0 0 0\ncpu2 100 0 0 100 0 0 0 0\ncpu3 100 0 0 100 0 0 0 0',
    'cpu0 190 0 0 110 0 0 0 0\ncpu1 190 0 0 110 0 0 0 0\ncpu2 190 0 0 110 0 0 0 0',
  ];
  let idx = 0;
  const pins = await selectQuietestDisjointPins({ groups: [[0], [1], [2], [3]], sampleMs: 0, read: () => snaps[Math.min(idx++, 1)] });
  assert.notEqual(pins.serverPin, '3');

  const sampler = startMetricsSampling(12345, 0, {
    platform: 'linux',
    readFileFn: async (p) => {
      if (p.endsWith('/status')) return 'VmRSS:\t4096 kB\nVmHWM:\t4096 kB\n';
      return '12345 (node) S 1 1 1 0 -1 0 0 0 0 0 10 5 0 0 20 0 1 0 100 0 0';
    },
  });
  const drained = await sampler.stopAndDrain();
  assert.equal(drained.length, 1);
  assert.equal(sampler.getMeta().status, 'measured');
});

test('bench-calibrate exits 1 on high overhead and xray-diff blocks cross-runtime event loop delta', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-cal-test-'));
  const file = join(dir, 'samples.json');
  writeFileSync(file, JSON.stringify({ offRps: [100, 101, 99, 100], onRps: [50, 49, 51, 50] }));
  try {
    const r = spawnSync(process.execPath, [join(ROOT_DIR, 'scripts/bench-calibrate.mjs'), '--samples', file, '--json'], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    const parsed = JSON.parse(r.stdout);
    assert.equal(parsed.result.status, 'measured');
    assert.equal(parsed.result.withinBudget, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const diff = buildXrayDiff(
    { runtime: 'node', passes: { mem: { eventLoop: { metricName: 'node.event_loop_delay.p99_ms', comparableAcrossRuntimes: false, p99Ms: 1.2 } }, pmu: { minMuxPct: null } } },
    { runtime: 'bun', passes: { mem: { eventLoop: { metricName: 'bun.timer_wakeup_lag.p99_ms', comparableAcrossRuntimes: false, p99Ms: 2.5 } }, pmu: { minMuxPct: 100 } } }
  );
  assert.equal(diff.metrics.eventLoopP99Ms, null);
  assert.equal(diff.comparable, false);
});
