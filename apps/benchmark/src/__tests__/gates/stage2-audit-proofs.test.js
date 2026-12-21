import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { computeExactGoodput, parseOhaJson } from '../../drivers/oha.js';
import { computeCgroupV2Delta, readAncestorCpuMax, readCgroupV2Metrics, verifyCgroupMembership } from '../../exec/cgroup-v2.js';
import { acquireRunLease, createUniqueOutputDir } from '../../exec/run-lease.js';
import { classifyEvidenceTier } from '../../gates/evidence-contract.js';
import { evaluateWorkloadBudget, holmBonferroniAdjust } from '../../gates/workload-budgets.js';
import { openLedger, recordXrayRun } from '../../ledger/ledger.js';
import { analyzeSoakMemorySeries } from '../../measure/memory-providers.js';
import { evaluateEventMuxValidity, parsePerfStatCsv } from '../../measure/perf-stat.js';

test('S9.1: arbitrary unrelated cgroup path is rejected as not isolated', () => {
  const res = verifyCgroupMembership({
    serverCgroupDir: '/sys/fs/cgroup/user.slice/unrelated.service',
    clientCgroupDir: '/sys/fs/cgroup/user.slice/antigravity.service',
    parentCgroupDir: '/sys/fs/cgroup/user.slice/antigravity.service',
  });
  assert.equal(res.isolated, false);
  assert.equal(res.status, 'failed');
  assert.equal(res.reason, 'server_not_in_benchmark_scope');
});

test('S9.2: server scope nested inside parent/client scope is rejected', () => {
  const nested = verifyCgroupMembership({
    serverCgroupDir: '/sys/fs/cgroup/user.slice/antigravity.service/nextrush-bench-1-2.scope',
    clientCgroupDir: '/sys/fs/cgroup/user.slice/antigravity.service',
    parentCgroupDir: '/sys/fs/cgroup/user.slice/antigravity.service',
    expectedScopeUnit: 'nextrush-bench-1-2',
  });
  assert.equal(nested.isolated, false);
  assert.equal(nested.nestedWithParent, true);
  assert.equal(nested.nestedWithClient, true);
});

test('S9.3: empty or missing PMU required events are NEVER valid', () => {
  const empty = evaluateEventMuxValidity({ events: {} }, 'CORE');
  assert.equal(empty.valid, false);
  assert.equal(empty.status, 'unavailable');
  assert.ok(empty.missingEvents.includes('cycles'));

  const partial = evaluateEventMuxValidity(
    { events: { cycles: { muxPct: 100 } } },
    'CORE'
  );
  assert.equal(partial.valid, false);
  assert.equal(partial.status, 'invalid_missing_events');
  assert.ok(partial.missingEvents.includes('instructions'));
});

test('S9.4: CORE mux at 92% fails 95% threshold and downgrades final evidence tier', () => {
  const csv = [
    '1000.00,msec,task-clock:u,1000000000,100.00,,',
    '3800000000,,cycles:u,920000000,92.00,,',
    '7600000000,,instructions:u,1000000000,100.00,,',
    '100000000,,branches:u,1000000000,100.00,,',
    '1000000,,branch-misses:u,1000000000,100.00,,',
    '10,,context-switches:u,1000000000,100.00,,',
    '0,,cpu-migrations:u,1000000000,100.00,,',
    '50,,page-faults:u,1000000000,100.00,,',
  ].join('\n');
  const parsed = parsePerfStatCsv(csv, 1000);
  const core = evaluateEventMuxValidity(parsed, 'CORE');
  assert.equal(core.valid, false);
  assert.equal(core.status, 'invalid_low_mux');

  const tier = classifyEvidenceTier({
    passesRun: [1, 2, 4],
    durationSec: 30,
    warmupSec: 15,
    minMuxPct: 92,
    pmuMuxValidity: { core },
    mode: 'ci',
  });
  assert.equal(tier.tier, 'DIAGNOSTIC_ONLY');
  assert.match(tier.reasons.join(' '), /CORE/);
});

test('S9.5: server HT-sibling interference at 22% invalidates CI evidence', () => {
  const tier = classifyEvidenceTier({
    passesRun: [1, 2, 4],
    durationSec: 30,
    warmupSec: 15,
    serverSiblingNoisePeaks: [22],
    mode: 'ci',
  });
  assert.equal(tier.tier, 'INVALID');
  assert.match(tier.reasons.join(' '), /server HT-sibling/);
});

test('S9.6: missing required p99/RSS/error guardrails return INCONCLUSIVE, never PASS', () => {
  const rpsOnly = evaluateWorkloadBudget('hello-world', {
    baseline: { rps: 40000 },
    candidate: { rps: 42000 },
  });
  assert.equal(rpsOnly.verdict, 'INCONCLUSIVE');
  assert.ok(rpsOnly.missingMetrics.includes('p99Ms'));
  assert.ok(rpsOnly.missingMetrics.includes('rssKb'));
  assert.ok(rpsOnly.missingMetrics.includes('errorRatePct'));

  const complete = evaluateWorkloadBudget('hello-world', {
    baseline: { rps: 40000, p99Ms: 2.0, rssKb: 45000, errorRatePct: 0 },
    candidate: { rps: 42000, p99Ms: 2.0, rssKb: 45000, errorRatePct: 0 },
  });
  assert.equal(complete.verdict, 'PASS');
  assert.deepEqual(complete.missingMetrics, []);
});

test('S9.7: malformed OHA histogram fails loudly instead of reporting measured zero', () => {
  const res = computeExactGoodput(
    {
      summary: { total: 10 },
      responseTimeHistogramSuccessful: { 'not-a-time': 'not-a-count' },
    },
    { sloMs: 5, windowSec: 10 }
  );
  assert.equal(res.goodputRps.status, 'failed');
  assert.equal(res.goodputRps.value, null);
  assert.equal(res.goodputRps.error, 'malformed_success_histogram');
});

test('S9.8: 5-second soak with 120-second minimum cannot report plateau_stable', () => {
  const samples = [
    { elapsedSec: 0, rssKb: 40000 },
    { elapsedSec: 2.5, rssKb: 40010 },
    { elapsedSec: 5, rssKb: 40005 },
  ];
  const res = analyzeSoakMemorySeries(samples, { durationSec: 5, minPlateauSec: 120 });
  assert.equal(res.plateauReached, false);
  assert.equal(res.horizonSatisfied, false);
  assert.equal(res.assessment, 'SHORT_WINDOW_UNCONFIRMED');
});

test('S9.9: acquireRunLease blocks concurrent active runs and reclaims stale PID leases', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-lease-'));
  const leasePath = join(dir, 'bench.lease');
  try {
    const first = acquireRunLease({ leasePath, runId: 'r1', pid: 1001, pidAlive: (p) => p === 1001 });
    assert.throws(
      () => acquireRunLease({ leasePath, runId: 'r2', pid: 1002, pidAlive: (p) => p === 1001 }),
      (err) => err.code === 'E_BENCH_LEASE_BUSY'
    );
    first.release();

    const staleReclaimed = acquireRunLease({
      leasePath,
      runId: 'r3',
      pid: 1003,
      pidAlive: () => false,
    });
    assert.equal(staleReclaimed.lease.runId, 'r3');
    staleReclaimed.release();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S9.10: createUniqueOutputDir creates unique directories even within the same millisecond', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-uniq-'));
  try {
    const a = createUniqueOutputDir(dir, 'xray');
    const b = createUniqueOutputDir(dir, 'xray');
    assert.notEqual(a, b);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S9.11: ledger v3 persists experiment_hash and OHA success histograms', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-ledger-v3-'));
  const dbPath = join(dir, 'ledger.sqlite');
  try {
    const runId = recordXrayRun(
      {
        runtime: 'node',
        scenario: 'hello-world',
        scenarioManifest: { manifestHash: 'scenhash123' },
        experimentManifest: { experimentHash: 'exphash456' },
        passes: {
          wire: {
            wrk: { rps: 44000 },
            oha: {
              rps: 24000,
              p95Ms: 1.2,
              raw: {
                responseTimeHistogramSuccessful: { '0.001': 12000, '0.002': 8000 },
              },
            },
          },
        },
      },
      { dbPath }
    );
    const db = openLedger(dbPath);
    const run = db.prepare('SELECT manifest_hash, experiment_hash FROM perf_runs WHERE id = ?').get(runId);
    assert.equal(run.manifest_hash, 'scenhash123');
    assert.equal(run.experiment_hash, 'exphash456');
    const hists = db.prepare('SELECT COUNT(*) c FROM perf_histograms WHERE run_id = ?').get(runId).c;
    assert.equal(hists, 2);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S9.12: cgroup v2 phase deltas and ancestor cpu.max chain are computed accurately', () => {
  const beforeFiles = {
    '/cg/parent/cpu.max': '200000 100000\n',
    '/sys/fs/cgroup/cpu.max': 'max 100000\n',
    '/cg/parent/child/cpu.stat': 'usage_usec 1000\nuser_usec 800\nsystem_usec 200\nnr_periods 10\nnr_throttled 1\nthrottled_usec 50\n',
    '/cg/parent/child/memory.stat': 'anon 1024\nfile 2048\nkernel 512\nslab 256\npgfault 10\npgmajfault 0\n',
    '/cg/parent/child/memory.events': 'low 0\nhigh 1\nmax 0\noom 0\noom_kill 0\n',
  };
  const afterFiles = {
    ...beforeFiles,
    '/cg/parent/child/cpu.stat': 'usage_usec 3500\nuser_usec 2800\nsystem_usec 700\nnr_periods 15\nnr_throttled 3\nthrottled_usec 150\n',
    '/cg/parent/child/memory.stat': 'anon 2048\nfile 2048\nkernel 612\nslab 256\npgfault 25\npgmajfault 1\n',
    '/cg/parent/child/memory.events': 'low 0\nhigh 2\nmax 0\noom 0\noom_kill 0\n',
  };
  const before = readCgroupV2Metrics('/cg/parent/child', {
    readFile: (p) => {
      if (!(p in beforeFiles)) throw new Error('ENOENT');
      return beforeFiles[p];
    },
  });
  const after = readCgroupV2Metrics('/cg/parent/child', {
    readFile: (p) => {
      if (!(p in afterFiles)) throw new Error('ENOENT');
      return afterFiles[p];
    },
  });
  const delta = computeCgroupV2Delta(before, after);
  assert.deepEqual(delta.cpuStatDelta, {
    usage_usec: 2500,
    user_usec: 2000,
    system_usec: 500,
    nr_periods: 5,
    nr_throttled: 2,
    throttled_usec: 100,
  });
  assert.equal(delta.memoryStatDelta.anon, 1024);
  assert.equal(delta.memoryStatDelta.pgmajfault, 1);
  assert.equal(delta.memoryEventsDelta.high, 1);

  const chain = readAncestorCpuMax('/cg/parent/child', {
    cgroupRoot: '/cg',
    readFile: (p) => {
      if (!(p in beforeFiles)) throw new Error('ENOENT');
      return beforeFiles[p];
    },
  });
  assert.equal(chain[0].cgroupDir, '/cg/parent');
  assert.equal(chain[0].throttledConfig, true);
  assert.equal(chain[0].cpuMax, '200000 100000');
});

test('S9.13: evaluateEventMuxValidity fails closed on null and out-of-range muxPct and downgrades verdict', () => {
  const coreNullMux = {
    events: {
      'task-clock': { muxPct: null },
      cycles: { muxPct: null },
      instructions: { muxPct: null },
      branches: { muxPct: null },
      'branch-misses': { muxPct: null },
      'context-switches': { muxPct: null },
      'cpu-migrations': { muxPct: null },
      'page-faults': { muxPct: null },
    },
  };
  const missingMuxRes = evaluateEventMuxValidity(coreNullMux, 'CORE');
  assert.equal(missingMuxRes.valid, false);
  assert.equal(missingMuxRes.status, 'invalid_missing_mux');
  assert.ok(missingMuxRes.missingMuxEvents.includes('cycles'));

  const tier = classifyEvidenceTier({
    passesRun: [1, 2, 4],
    durationSec: 30,
    warmupSec: 15,
    pmuMuxValidity: { core: missingMuxRes },
    mode: 'ci',
  });
  assert.equal(tier.tier, 'DIAGNOSTIC_ONLY');
  assert.match(tier.reasons.join(' '), /missing mux/);

  const badMux = evaluateEventMuxValidity(
    {
      events: {
        'task-clock': { muxPct: 100 },
        cycles: { muxPct: 150 },
        instructions: { muxPct: 100 },
        branches: { muxPct: 100 },
        'branch-misses': { muxPct: 100 },
        'context-switches': { muxPct: 100 },
        'cpu-migrations': { muxPct: 100 },
        'page-faults': { muxPct: 100 },
      },
    },
    'CORE'
  );
  assert.equal(badMux.valid, false);
  assert.equal(badMux.status, 'invalid_malformed_mux');
  assert.deepEqual(badMux.malformedMuxEvents, ['cycles']);
});

test('S9.14: parseOhaJson rejects empty or truncated success histograms and flags malformed distributions', () => {
  const emptyHist = parseOhaJson(
    {
      summary: { total: 5, requestsPerSec: 20 },
      statusCodeDistribution: { '200': 100 },
      errorDistribution: {},
      responseTimeHistogramSuccessful: {},
      latencyPercentiles: { p95: 0.001 },
    },
    { offeredRps: 20, sloMs: 5 }
  );
  assert.equal(emptyHist.rates.goodputRps.status, 'failed');
  assert.equal(emptyHist.rates.goodputRps.value, null);
  assert.equal(emptyHist.rates.goodputRps.error, 'empty_success_histogram');

  const truncated = parseOhaJson(
    {
      summary: { total: 5, requestsPerSec: 200 },
      statusCodeDistribution: { '200': 1000 },
      errorDistribution: {},
      responseTimeHistogramSuccessful: { '0.001': 10 },
      latencyPercentiles: { p95: 0.001 },
    },
    { offeredRps: 200, sloMs: 5 }
  );
  assert.equal(truncated.rates.goodputRps.status, 'failed');
  assert.equal(truncated.rates.goodputRps.error, 'histogram_count_mismatch');

  const badDist = parseOhaJson(
    {
      summary: { total: 5, requestsPerSec: 10 },
      statusCodeDistribution: { '200': -5, bad: 1 },
      errorDistribution: { timeout: 'oops' },
      responseTimeHistogramSuccessful: {},
      latencyPercentiles: { p95: 0.001 },
    },
    { offeredRps: 10, sloMs: 5 }
  );
  assert.equal(badDist.distributionIntegrity.malformedStatusCount, 2);
  assert.equal(badDist.distributionIntegrity.malformedErrorCount, 1);
});

test('S9.15: ledger persists OHA successHistogram emitted by parseOhaJson without raw wrapper', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-ledger-hist-'));
  const dbPath = join(dir, 'ledger.sqlite');
  try {
    const parsed = parseOhaJson(
      {
        summary: { total: 5, requestsPerSec: 20 },
        statusCodeDistribution: { '200': 100 },
        errorDistribution: {},
        responseTimeHistogramSuccessful: { '0.001': 60, '0.002': 40 },
        latencyPercentiles: { p95: 0.002 },
      },
      { offeredRps: 20, sloMs: 5 }
    );
    const runId = recordXrayRun(
      {
        runtime: 'node',
        scenario: 'hello-world',
        passes: { wire: { oha: parsed } },
      },
      { dbPath }
    );
    const db = openLedger(dbPath);
    const count = db.prepare('SELECT COUNT(*) c FROM perf_histograms WHERE run_id = ?').get(runId).c;
    assert.equal(count, 2);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('S9.16: holmBonferroniAdjust rejects out-of-range p-values instead of marking them significant', () => {
  const res = holmBonferroniAdjust([-0.5, 1.5, 0.01], 0.05);
  assert.equal(res[0].invalidPValue, true);
  assert.equal(res[0].significant, false);
  assert.equal(res[1].invalidPValue, true);
  assert.equal(res[1].significant, false);
  assert.equal(res[2].significant, true);
});

test('S9.17: cgroup cpu.stat.local delta and memory.peak lifetime scope are captured', () => {
  const beforeFiles = {
    '/cg/child/memory.peak': '4096\n',
    '/cg/child/cpu.stat.local': 'usage_usec 100\nnr_throttled 1\nthrottled_usec 20\n',
  };
  const afterFiles = {
    '/cg/child/memory.peak': '8192\n',
    '/cg/child/cpu.stat.local': 'usage_usec 400\nnr_throttled 4\nthrottled_usec 95\n',
  };
  const before = readCgroupV2Metrics('/cg/child', {
    readFile: (p) => {
      if (!(p in beforeFiles)) throw new Error('ENOENT');
      return beforeFiles[p];
    },
  });
  const after = readCgroupV2Metrics('/cg/child', {
    readFile: (p) => {
      if (!(p in afterFiles)) throw new Error('ENOENT');
      return afterFiles[p];
    },
  });
  assert.equal(before.memoryPeak.scope, 'cgroup_lifetime_includes_warmup');
  const delta = computeCgroupV2Delta(before, after);
  assert.deepEqual(delta.cpuStatLocalDelta, {
    usage_usec: 300,
    nr_throttled: 3,
    throttled_usec: 75,
  });
});
