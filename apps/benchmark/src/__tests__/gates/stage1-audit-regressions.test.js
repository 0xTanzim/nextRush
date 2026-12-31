import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { SCENARIOS } from '../../../catalog/scenarios.js';
import { collectInterferencePeaks, classifyWireClientSaturation } from '../../../scripts/xray.mjs';
import { decideVerdict } from '../../../scripts/perf-loop.mjs';
import { ROOT_DIR } from '../../core/paths.js';
import { STORED_REPORT_SCHEMA } from '../../report/report-validation.js';
import { wilcoxonSignedRank } from '../../core/paired-stats.js';
import { buildExperimentManifest, buildScenarioManifest } from '../../core/scenario-manifest.js';
import { resolveProcessCgroupV2Dir, verifyCgroupMembership, wrapWithSystemdUserScope } from '../../exec/cgroup-v2.js';
import { probePerfCapabilities } from '../../exec/perf-capabilities.js';
import { compareRuns } from '../../gates/compare-runs.js';
import { classifyEvidenceTier } from '../../gates/evidence-contract.js';
import { evaluateQuantileEligibility } from '../../core/quantile-eligibility.js';
import { evaluateWorkloadBudget, holmBonferroniAdjust } from '../../gates/workload-budgets.js';
import { analyzeSoakMemorySeries } from '../../measure/memory-providers.js';
import { computeTmaL1FromParts, parsePerfStatCsv } from '../../measure/perf-stat.js';
import { openLedger, recordXrayRun } from '../../ledger/ledger.js';

test('Audit #1: verifyCgroupMembership rejects inherited parent cgroup and accepts dedicated scope', () => {
  const inherited = verifyCgroupMembership({
    serverCgroupDir: '/sys/fs/cgroup/user.slice/snap.antigravity.scope',
    clientCgroupDir: '/sys/fs/cgroup/user.slice/snap.antigravity.scope',
    parentCgroupDir: '/sys/fs/cgroup/user.slice/snap.antigravity.scope',
  });
  assert.equal(inherited.isolated, false);
  assert.equal(inherited.reason, 'server_shares_parent_cgroup');

  const isolated = verifyCgroupMembership({
    serverCgroupDir: '/sys/fs/cgroup/user.slice/nextrush-bench-123-456.scope',
    clientCgroupDir: '/sys/fs/cgroup/user.slice/snap.antigravity.scope',
    parentCgroupDir: '/sys/fs/cgroup/user.slice/snap.antigravity.scope',
  });
  assert.equal(isolated.isolated, true);
  assert.equal(isolated.reason, null);
});

test('Audit #1 live: systemd-run --user --scope places child server in its own cgroup separate from parent', () => {
  if (process.platform !== 'linux') return;
  const scoped = wrapWithSystemdUserScope(
    process.execPath,
    ['-e', "import('node:fs').then(fs => process.stdout.write(fs.readFileSync('/proc/self/cgroup','utf8').trim()))"],
    { scopeUnit: `nextrush-bench-audit-${process.pid}-${Date.now()}` }
  );
  if (!scoped.wrapped) return;
  const res = spawnSync(scoped.command, scoped.args, { encoding: 'utf8', timeout: 5000 });
  assert.equal(res.status, 0, res.stderr);
  const childCgroup = res.stdout.trim().replace(/^0::/, '/sys/fs/cgroup');
  const parentCgroup = resolveProcessCgroupV2Dir(process.pid);
  const membership = verifyCgroupMembership({
    serverCgroupDir: childCgroup,
    clientCgroupDir: parentCgroup,
    parentCgroupDir: parentCgroup,
  });
  assert.equal(membership.isolated, true, `expected isolated scope, got ${JSON.stringify(membership)}`);
});

test('Audit #2: single-core client saturation invalidates X-Ray verdict even when average CPU is safe', () => {
  const peaks = collectInterferencePeaks(
    {
      wrk: { clientCpuPct: 39.6, clientSiblingNoisePct: 7.9 },
      oha: { clientCpuPct: 63.2, clientSiblingNoisePct: 5.6 },
      interference: {
        wrk: { clientCpuPct: 39.6, clientMaxSingleCpuPct: 54.5, clientSiblingNoisePct: 7.9, clientSiblingPeakPct: 32.7 },
        oha: { clientCpuPct: 63.2, clientMaxSingleCpuPct: 100, clientSiblingNoisePct: 5.6, clientSiblingPeakPct: 13.4 },
      },
    },
    null
  );
  assert.ok(peaks.clientCpuPeaks.includes(100));
  assert.ok(peaks.clientSiblingNoisePeaks.includes(32.7));

  const tier = classifyEvidenceTier({
    passesRun: [1, 2, 4],
    durationSec: 30,
    warmupSec: 15,
    ...peaks,
    mode: 'dev',
  });
  assert.equal(tier.tier, 'INVALID');
  assert.match(tier.reasons.join(' '), /100%/);

  const wireSat = classifyWireClientSaturation({
    wrkClientCpuPct: 39.6,
    wrkClientMaxSingleCpuPct: 54.5,
    ohaClientCpuPct: 63.2,
    ohaClientMaxSingleCpuPct: 100,
  });
  assert.equal(wireSat.status, 'INVALID_CLIENT_SATURATED');
});

test('Audit #3 & #16: perf-loop rejects short actual duration and never returns ACCEPT in dev mode', () => {
  const shortActual = decideVerdict({
    oraclePassed: true,
    oracleMetaValid: true,
    durSec: 6,
    warmSec: 3,
    ciLowPct: 5,
    ciHighPct: 10,
    medianDiffPct: 7,
    thresholdPct: 2,
    higherIsBetter: true,
    mode: 'ci',
  });
  assert.equal(shortActual, 'SMOKE_ONLY');

  const devWin = decideVerdict({
    oraclePassed: true,
    oracleMetaValid: true,
    durSec: 30,
    warmSec: 15,
    ciLowPct: 5,
    ciHighPct: 10,
    medianDiffPct: 7,
    thresholdPct: 2,
    higherIsBetter: true,
    mode: 'dev',
  });
  assert.equal(devWin, 'DIRECTIONAL_WIN');
});

test('Audit #4: check-regression CLI fails when workload p99 budget is violated even if RPS passes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-audit-reg-'));
  try {
    const mkReport = (rps, p99) => ({
      schemaVersion: STORED_REPORT_SCHEMA,
      runId: 'r',
      profile: 'standard',
      publishable: true,
      tool: 'oha',
      system: {
        platform: 'linux',
        arch: 'x64',
        kernelVersion: '6.17.0',
        cpuModel: 'CPU',
        cpuCores: 8,
        nodeVersion: 'v26.15.1',
        toolVersion: '1.17.0',
        physicalCoreGroups: [[0, 1], [2, 3]],
        allowedCpuSet: [0, 1, 2, 3],
      },
      configuration: {
        duration: '10s',
        connections: [64],
        threads: 2,
        pinCores: '0,1',
        clientPinCores: '2,3',
        placementStrength: 'cgroup_contained',
        environmentStart: { governors: ['performance'], turboDisabled: false },
        buildFreshness: { fingerprint: 'dist-fp' },
        suiteManifest: { suiteHash: 'suite-hash' },
      },
      results: {
        'nextrush-node': {
          scenarios: {
            'hello-world': {
              concurrencyResults: {
                64: { stats: { mean: rps }, latency: { p99 } },
              },
            },
          },
        },
      },
    });
    const baseDir = join(dir, 'base');
    const latestDir = join(dir, 'latest');
    spawnSync('mkdir', ['-p', baseDir, latestDir]);
    writeFileSync(join(baseDir, 'results.json'), JSON.stringify(mkReport(40000, '2.00ms')));
    writeFileSync(join(latestDir, 'results.json'), JSON.stringify(mkReport(42000, '3.50ms')));

    const res = spawnSync(
      process.execPath,
      [join(ROOT_DIR, 'scripts/check-regression.js'), '--baseline', baseDir, '--latest', latestDir],
      { encoding: 'utf8' }
    );
    assert.notEqual(res.status, 0, 'check-regression must fail non-zero when p99 budget is violated');
    assert.match(res.stdout + res.stderr, /budget:p99Ms/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Audit #4b: unknown scenario returns INCONCLUSIVE and Holm-Bonferroni adjusts p-values', () => {
  const unknown = evaluateWorkloadBudget('unknown-custom-scenario', {
    baseline: { rps: 1000 },
    candidate: { rps: 1100 },
  });
  assert.equal(unknown.verdict, 'INCONCLUSIVE');
  assert.equal(unknown.reason, 'unknown_workload_budget');

  const adj = holmBonferroniAdjust([0.01, 0.04, 0.2], 0.05);
  assert.equal(adj[0].significant, true);
  assert.equal(adj[1].significant, false);
  assert.equal(adj[2].significant, false);
});

test('Audit #4c: compareRuns marks mandatory coverage INCONCLUSIVE when the matching cell is invalid', () => {
  const mk = (invalid) => ({
    schemaVersion: STORED_REPORT_SCHEMA,
    runId: 'r',
    profile: 'standard',
    tool: 'wrk',
    system: {
      platform: 'linux',
      arch: 'x64',
      kernelVersion: '6.17.0',
      cpuModel: 'CPU',
      cpuCores: 8,
      nodeVersion: 'v26.15.1',
      toolVersion: 'wrk 4.2.0',
      physicalCoreGroups: [[0, 1], [2, 3]],
      allowedCpuSet: [0, 1, 2, 3],
    },
    configuration: {
      duration: '10s',
      connections: [64],
      threads: 2,
      pinCores: '0,1',
      clientPinCores: '2,3',
      placementStrength: 'cgroup_contained',
      environmentStart: { governors: ['performance'], turboDisabled: false },
      buildFreshness: { fingerprint: 'dist-fp' },
      suiteManifest: { suiteHash: 'suite-hash' },
    },
    results: {
      'nextrush-node': {
        scenarios: {
          'hello-world': {
            concurrencyResults: {
              64: { invalid, stats: { mean: 40000, values: [40000, 40100, 39900] } },
            },
          },
        },
      },
    },
  });
  const cmp = compareRuns(mk(false), mk(true), {
    mandatoryCells: ['nextrush-node|hello-world|64'],
  });
  assert.equal(cmp.coverage.verdict, 'INCONCLUSIVE');
  assert.deepEqual(cmp.coverage.missingCells, ['nextrush-node|hello-world|64']);
});

test('Audit #5: quantileEligibility enforces trialCount >= 3 consistently for publishable flag', () => {
  const t2 = evaluateQuantileEligibility({ okRequests: 100_000, driver: 'oha', trialCount: 2 });
  assert.equal(t2.quantiles.p99.status, 'eligible');
  assert.equal(t2.quantiles.p99.publishable, false);

  const t3 = evaluateQuantileEligibility({ okRequests: 100_000, driver: 'oha', trialCount: 3 });
  assert.equal(t3.quantiles.p99.publishable, true);
});

test('Audit #8: computeTmaL1FromParts preserves raw part A/B counters and labels split_composite_estimate', () => {
  const partA = parsePerfStatCsv(
    [
      '1000.00,msec,task-clock:u,1000000000,100.00,,',
      '100000000,,cpu_clk_unhalted.thread:u,50000000,100.00,,',
      '220000000,,uops_issued.any:u,50000000,100.00,,',
      '180000000,,uops_retired.retire_slots:u,50000000,100.00,,',
    ].join('\n'),
    1000
  );
  const partB = parsePerfStatCsv(
    [
      '1000.00,msec,task-clock:u,1000000000,100.00,,',
      '200000000,,cpu_clk_unhalted.thread:u,100000000,100.00,,',
      '240000000,,idq_uops_not_delivered.core:u,100000000,100.00,,',
      '10000000,,int_misc.recovery_cycles:u,100000000,100.00,,',
    ].join('\n'),
    2000
  );
  const tma = computeTmaL1FromParts(partA, partB);
  assert.equal(tma.method, 'split_composite_estimate');
  assert.equal(tma.partA.clk, 100_000_000);
  assert.equal(tma.partB.notDelivered, 240_000_000);
});

test('Audit #10: analyzeSoakMemorySeries computes independent PSS and USS peaks and slopes', () => {
  const res = analyzeSoakMemorySeries(
    [
      { elapsedSec: 0, rssKb: 40000, pssKb: 35000, ussKb: 30000 },
      { elapsedSec: 15, rssKb: 41000, pssKb: 36500, ussKb: 31200 },
      { elapsedSec: 30, rssKb: 42000, pssKb: 37000, ussKb: 32500 },
    ],
    { vmHwmKb: 45000, durationSec: 30 }
  );
  assert.equal(res.pss.status, 'measured');
  assert.equal(res.pss.peakKb, 37000);
  assert.equal(res.uss.status, 'measured');
  assert.equal(res.uss.peakKb, 32500);
});

test('Audit #13 & #14: ScenarioManifest maps real catalog expectStatus, deep-freezes, and ExperimentManifest hashes cleanly', () => {
  const errScenario = SCENARIOS.find((s) => s.id === 'error-handling' || s.expectStatus === 500);
  assert.ok(errScenario, 'expected a non-200 scenario in catalog/scenarios.js');
  const m = buildScenarioManifest(errScenario);
  assert.equal(m.expectedStatus, errScenario.expectStatus);
  assert.equal(m.runtimeCompatibility, null);
  assert.ok(Object.isFrozen(m.headers));

  const exp = buildExperimentManifest({
    scenarioManifestHash: m.manifestHash,
    runtime: 'node',
    driver: 'wrk+oha',
    seed: 42,
  });
  assert.match(exp.experimentHash, /^[a-f0-9]{64}$/);
  assert.ok(Object.isFrozen(exp));
});

test('Audit #15: wilcoxonSignedRank labels >20 pairs monte_carlo_approx with draws, seed, and SE', () => {
  const a = Array.from({ length: 22 }, (_, i) => 100 + i);
  const b = Array.from({ length: 22 }, (_, i) => 110 + i);
  const res = wilcoxonSignedRank(a, b);
  assert.equal(res.method, 'monte_carlo_approx');
  assert.equal(res.minAchievableP, null);
  assert.equal(res.mcDraws, 20000);
  assert.equal(typeof res.mcSeed, 'number');
  assert.equal(typeof res.mcStandardError, 'number');
});

test('Audit #18: recordXrayRun persists separate driver-scoped metrics for wrk, oha, and perf_stat', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-audit-ledger-'));
  const dbPath = join(dir, 'ledger.sqlite');
  try {
    const runId = recordXrayRun(
      {
        runtime: 'node',
        scenario: 'hello-world',
        passes: {
          wire: { wrk: { rps: 45000 }, oha: { rps: 25000, p95Ms: 1.1 } },
          pmu: { cyclesPerReq: 42000 },
        },
      },
      { dbPath }
    );
    const db = openLedger(dbPath);
    const metrics = db.prepare('SELECT name, source, scope, value FROM perf_metrics WHERE run_id = ?').all(runId);
    const byName = Object.fromEntries(metrics.map((m) => [m.name, m]));
    assert.equal(byName['wrk.closed_loop.rps'].source, 'wrk');
    assert.equal(byName['oha.open_loop.rps'].source, 'oha');
    assert.equal(byName['oha.open_loop.p95_ms'].source, 'oha');
    assert.equal(byName['perf.cycles_per_req'].source, 'perf_stat');
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Audit #19: perf-capabilities does not blindly report unprivileged and tools-preference has no sysctl-1 shortcut', () => {
  const cap = probePerfCapabilities({
    platform: 'linux',
    binaryExists: () => true,
    readFile: () => '2\n',
    run: () => ({ status: 0, stdout: '', stderr: '' }),
  });
  assert.notEqual(cap.perfRecord.permissionMechanism, 'unprivileged');

  const doc = readFileSync(join(ROOT_DIR, '../../docs/engineering/tools-preference.md'), 'utf8');
  assert.ok(!/Temporarily set `sudo sysctl -w kernel\.perf_event_paranoid=1`/.test(doc));
});
