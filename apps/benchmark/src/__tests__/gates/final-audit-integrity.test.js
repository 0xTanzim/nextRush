import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildDiagnosticCompleteness, evaluateWireResponseIssues, resolveXrayMode } from '../../../scripts/xray.mjs';
import { renderXrayMarkdown } from '../../../scripts/xray/report.mjs';
import { averageMetric, mergePassResults } from '../../../scripts/bench-rotation.js';
import { aggregateLatency } from '../../core/stats.js';
import { parseOhaJson } from '../../drivers/oha.js';
import {
  getActiveProcessGroupCount,
  killProcessGroup,
  reapAllProcessGroups,
  spawnDetached,
} from '../../exec/process-supervisor.js';
import { classifyEvidenceTier } from '../../gates/evidence-contract.js';
import { analyzePositionBalance, derivePublishable, withRecomputedPublishable } from '../../gates/publishable.js';
import { analyzeSampleCoverage, startMetricsSampling } from '../../measure/metrics.js';
import { buildScoreboard } from '../../report/scoreboard.js';
import { resourcesSection } from '../../report/sections-detail.js';
import { latencySection } from '../../report/sections-per-scenario.js';
import { makePublishableConfig as makeConfig } from './publishable-fixtures.js';

function makeValidCell(runCount = 8, mean = 10000) {
  return {
    stats: {
      mean,
      stddev: 50,
      min: mean - 50,
      max: mean + 50,
      cv: 0.5,
      values: Array(runCount).fill(mean),
    },
    validRuns: runCount,
    runs: Array.from({ length: runCount }, () => ({
      rps: mean,
      clientCpu: { busyPct: 30 },
      okRequests: 100000,
      requests: 100000,
      errors: { total: 0, timeout: 0, nonOk: 0 },
      latency: { p50: '1.00ms', p75: '1.50ms', p90: '2.00ms', p95: '2.50ms', p99: '4.00ms' },
    })),
  };
}

test('P1-01: publishable rejects missing requested framework ID', () => {
  const config = makeConfig({
    positionControl: 'rotated',
    runs: 8,
    frameworks: ['raw-node', 'nextrush-node'],
    scenarios: ['hello-world'],
    connections: [64, 256],
  });
  const results = {
    'raw-node': {
      scenarios: { 'hello-world': { concurrencyResults: { 64: makeValidCell(8), 256: makeValidCell(8) } } },
    },
  };
  const out = derivePublishable(config, results);
  assert.equal(out.publishable, false);
  assert.match(out.reason, /missing required framework/i);
});

test('P1-01: publishable rejects missing runs, missing validRuns, negative RPS, and non-finite stats', () => {
  const baseConfig = makeConfig({ runs: 3, scenarios: ['hello-world'], connections: [64] });

  const noRuns = {
    'raw-node': {
      scenarios: { 'hello-world': { concurrencyResults: { 64: { stats: { mean: 1000 }, validRuns: 3 } } } },
    },
  };
  assert.equal(derivePublishable(baseConfig, noRuns).publishable, false);

  const noValidRuns = {
    'raw-node': {
      scenarios: {
        'hello-world': {
          concurrencyResults: { 64: { stats: { mean: 1000 }, runs: [{ rps: 1000 }, { rps: 1000 }, { rps: 1000 }] } },
        },
      },
    },
  };
  assert.equal(derivePublishable(baseConfig, noValidRuns).publishable, false);

  const negativeMean = {
    'raw-node': { scenarios: { 'hello-world': { concurrencyResults: { 64: makeValidCell(3, -10) } } } },
  };
  assert.equal(derivePublishable(baseConfig, negativeMean).publishable, false);

  const infStddev = {
    'raw-node': {
      scenarios: {
        'hello-world': {
          concurrencyResults: {
            64: {
              ...makeValidCell(3, 1000),
              stats: { mean: 1000, stddev: Infinity, min: 900, max: 1100, cv: 1 },
            },
          },
        },
      },
    },
  };
  assert.equal(derivePublishable(baseConfig, infStddev).publishable, false);
});

test('P1-02: nine frameworks with five runs is not position-balanced and cannot be publishable', () => {
  const fws = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9'];
  const bal = analyzePositionBalance({ frameworkIds: fws, runs: 5 });
  assert.equal(bal.balanced, false);
  assert.match(bal.reason, /5 run\(s\) across 9 frameworks/i);

  const tooFewConfig = makeConfig({ positionControl: 'rotated', runs: 5, frameworks: fws });
  const tooFewResults = Object.fromEntries(
    fws.map((id) => [id, { scenarios: { 'hello-world': { concurrencyResults: { 64: makeValidCell(5) } } } }])
  );
  const tooFewOut = derivePublishable(tooFewConfig, tooFewResults);
  assert.equal(tooFewOut.publishable, false);
  assert.match(tooFewOut.reason, /at least 8 paired runs/i);

  const positionLog10 = Array.from({ length: 10 }, (_, repeat) => ({
    repeat,
    order: fws.map((_, idx) => fws[(idx + repeat) % fws.length]),
  }));
  const unbalancedConfig = makeConfig({ positionControl: 'rotated', runs: 10, frameworks: fws, positionLog: positionLog10 });
  const unbalancedResults = Object.fromEntries(
    fws.map((id) => [id, { scenarios: { 'hello-world': { concurrencyResults: { 64: makeValidCell(10) } } } }])
  );
  const out = derivePublishable(unbalancedConfig, unbalancedResults);
  assert.equal(out.publishable, false);
  assert.equal(out.positionBalance.balanced, false);
});

test('P1-03: killProcessGroup and reapAllProcessGroups kill descendants after leader exits', async () => {
  const child = spawnDetached('sh', ['-c', 'sleep 30 >/dev/null 2>&1 & echo $!; exit 0'], {
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let out = '';
  child.stdout.on('data', (chunk) => {
    out += chunk.toString();
  });
  await new Promise((resolve) => child.once('exit', resolve));
  await new Promise((resolve) => setTimeout(resolve, 50));
  const descendantPid = Number.parseInt(out.trim(), 10);
  assert.ok(Number.isInteger(descendantPid) && descendantPid > 0, `expected descendant pid, got ${out}`);

  const isAlive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  assert.equal(isAlive(descendantPid), true, 'descendant should still be running after leader exit');
  assert.ok(getActiveProcessGroupCount() >= 1, 'activePgids must keep group registered while descendant lives');

  await killProcessGroup(child, 200);
  assert.equal(isAlive(descendantPid), false, 'descendant must be terminated by killProcessGroup');

  reapAllProcessGroups();
});

test('P1-04: resolveXrayMode rejects invalid modes instead of falling back to dev', () => {
  assert.equal(resolveXrayMode(undefined, false), 'dev');
  assert.equal(resolveXrayMode(undefined, true), 'ci');
  assert.equal(resolveXrayMode('dev', false), 'dev');
  assert.equal(resolveXrayMode('ci', false), 'ci');
  assert.throws(() => resolveXrayMode('cii', false), /Invalid --mode/i);
  assert.throws(() => resolveXrayMode('', false), /Invalid --mode/i);
});

test('P1-05: parseOhaJson rejects empty percentiles, missing p99, and summary/status mismatch', () => {
  const emptyPct = parseOhaJson({
    summary: { requestsPerSec: 100, total: 10 },
    statusCodeDistribution: { 200: 1000 },
    errorDistribution: {},
    latencyPercentiles: {},
  });
  assert.equal(emptyPct.distributionIntegrity.latencyPercentilesValid, false);
  assert.equal(emptyPct.distributionIntegrity.valid, false);
  assert.deepEqual(emptyPct.distributionIntegrity.missingPercentiles, ['p50', 'p95', 'p99']);

  const missingP99 = parseOhaJson({
    summary: { requestsPerSec: 100, total: 10 },
    statusCodeDistribution: { 200: 1000 },
    errorDistribution: {},
    latencyPercentiles: { p50: 0.001, p95: 0.002 },
  });
  assert.equal(missingP99.distributionIntegrity.latencyPercentilesValid, false);
  assert.equal(missingP99.distributionIntegrity.valid, false);

  const contradictory = parseOhaJson(
    {
      summary: { requestsPerSec: 1000, total: 10 },
      statusCodeDistribution: { 200: 0 },
      errorDistribution: {},
      responseTimeHistogramSuccessful: {},
      latencyPercentiles: { p50: 0.001, p95: 0.002, p99: 0.003 },
    },
    { sloMs: 5 }
  );
  assert.equal(contradictory.distributionIntegrity.countMismatch, true);
  assert.equal(contradictory.distributionIntegrity.valid, false);
  assert.equal(contradictory.rates.goodputRps.status, 'failed');
});

test('P1-05 (live bug fix): evaluateWireResponseIssues reads ohaRes.rates.goodputRps and rejects unavailable when SLO requested', () => {
  const issuesUnavailable = evaluateWireResponseIssues({
    scenario: { id: 'hello-world' },
    sloMs: 5,
    wire: {
      status: 'OK',
      oha: {
        distributionIntegrity: { valid: true },
        errors: { total: 0, nonOk: 0 },
        rates: { goodputRps: { status: 'unavailable', value: null, error: 'missing_success_breakdown_histogram' } },
      },
    },
  });
  assert.ok(issuesUnavailable.some((m) => /goodput unavailable/i.test(m)));

  const issuesFailed = evaluateWireResponseIssues({
    scenario: { id: 'hello-world' },
    sloMs: 5,
    wire: {
      status: 'OK',
      oha: {
        distributionIntegrity: { valid: true },
        errors: { total: 0, nonOk: 0 },
        rates: { goodputRps: { status: 'failed', value: null, error: 'histogram_count_mismatch' } },
      },
    },
  });
  assert.ok(issuesFailed.some((m) => /goodput failed/i.test(m)));
});

test('P1-06: stopAndDrain awaits delayed in-flight sample and window coverage rejects short span inside 30s window', async () => {
  let reads = 0;
  const fakeRead = async (path) => {
    if (path.endsWith('/smaps_rollup')) {
      await new Promise((r) => setTimeout(r, 60));
      return 'Rss: 1024 kB\nPss: 512 kB\nPrivate_Clean: 200 kB\nPrivate_Dirty: 300 kB\n';
    }
    if (path.endsWith('/status')) {
      reads += 1;
      return 'VmRSS:\t1024 kB\nVmHWM:\t2048 kB\n';
    }
    if (path.endsWith('/stat')) {
      return '123 (node) S 1 1 1 0 -1 0 0 0 0 0 10 5 0 0 20 0 1 0 12345 0 0\n';
    }
    throw new Error(`unexpected ${path}`);
  };

  const sampler = startMetricsSampling(123, 0, { platform: 'linux', readFileFn: fakeRead });
  const pending = sampler.sampleOnce();
  assert.equal(sampler.getSamples().length, 0);
  const drained = await sampler.stopAndDrain();
  await pending;
  assert.ok(drained.length >= 1 && reads >= 1);

  const shortSpanSamples = [
    { timestamp: 1000 },
    { timestamp: 2000 },
    { timestamp: 3000 },
    { timestamp: 4000 },
    { timestamp: 5000 },
  ];
  const cov = analyzeSampleCoverage(shortSpanSamples, 1000, { windowStartMs: 0, windowEndMs: 30_000 });
  assert.equal(cov.windowSource, 'expected_window');
  assert.equal(cov.starved, true);
  assert.ok(cov.coveragePct < 25, `expected low coverage inside 30s window, got ${cov.coveragePct}%`);
});

test('P2-01: averageMetric uses max() for cpuMaxPct and OR for starved across passes', () => {
  const mergedCpu = averageMetric(
    [
      { cpu: { cpuMaxPct: 95, cpuAvgPct: 60, samples: 10 } },
      { cpu: { cpuMaxPct: 40, cpuAvgPct: 20, samples: 10 } },
    ],
    'cpu'
  );
  assert.equal(mergedCpu.cpuMaxPct, 95);
  assert.equal(mergedCpu.cpuAvgPct, 40);

  const mergedFw = mergePassResults(
    [
      {
        scenarios: { 'hello-world': { scenario: 'Hello', concurrencyResults: { 64: { run: { rps: 100, requests: 100, errors: { total: 0, nonOk: 0 } } } } } },
        memory: { rssPeak: '10 MB' },
        cpu: { cpuMaxPct: 95, cpuAvgPct: 60, samples: 10 },
        sampleCoverage: { coveragePct: 100, starved: false },
      },
      {
        scenarios: { 'hello-world': { scenario: 'Hello', concurrencyResults: { 64: { run: { rps: 100, requests: 100, errors: { total: 0, nonOk: 0 } } } } } },
        memory: { rssPeak: '12 MB' },
        cpu: { cpuMaxPct: 40, cpuAvgPct: 20, samples: 10 },
        sampleCoverage: { coveragePct: 79, starved: true },
      },
    ],
    { name: 'Raw Node' },
    'raw-node'
  );
  assert.equal(mergedFw.sampleCoverage.starved, true);
  assert.equal(mergedFw.sampleCoverage.minCoveragePct, 79);
  assert.equal(mergedFw.sampleCoverage.perPass.length, 2);
});

test('P2-02, P2-06, P2-07: scoreboard excludes low-mux PMU, aggregates p75/p90 without runs[0] fallback, and keeps null CPU as null', () => {
  const agg = aggregateLatency([
    { latency: { p50: '1.00ms', p75: '2.00ms', p90: '3.00ms', p95: '4.00ms', p99: '5.00ms' } },
    { latency: { p50: '3.00ms', p75: '4.00ms', p90: '5.00ms', p95: '6.00ms', p99: '7.00ms' } },
  ]);
  assert.equal(agg.p75, '3.00ms');
  assert.equal(agg.p90, '4.00ms');

  const board = buildScoreboard({
    runId: 'r1',
    profile: 'modern',
    publishable: false,
    configuration: { runs: 2, connections: [64], scenarios: ['hello-world'], positionControl: 'rotated' },
    results: {
      'raw-node': {
        framework: 'Raw Node',
        scenarios: {
          'hello-world': {
            scenario: 'Hello',
            concurrencyResults: {
              64: {
                stats: { mean: 1000, values: [1000, 1000], stddev: 0, cv: 0 },
                validRuns: 2,
                latency: { p50: '1.00ms', p99: '5.00ms' },
                runs: [
                  {
                    rps: 1000,
                    okRequests: 1000,
                    errors: { total: 0, nonOk: 0 },
                    latency: { p75: '99.00ms', p90: '99.00ms' },
                    resources: { starved: false, cpuAvgPct: null, rssPeakBytes: null },
                    perf: { ipc: 1.5, cyclesPerReq: 1000, hasMuxWarning: true },
                  },
                  {
                    rps: 1000,
                    okRequests: 1000,
                    errors: { total: 0, nonOk: 0 },
                    latency: { p75: '2.00ms', p90: '3.00ms' },
                    resources: { starved: false, cpuAvgPct: null, rssPeakBytes: null },
                    perf: { ipc: 2.0, cyclesPerReq: 800, hasMuxWarning: false },
                  },
                ],
              },
            },
          },
        },
      },
    },
  });

  const cell = board.cells['raw-node']['hello-world'][64];
  assert.equal(cell.resources.cpuAvgPct, null);
  assert.equal(cell.resources.rssPeakBytes, null);
  assert.equal(cell.p75, 'N/A');
  assert.equal(cell.p90, 'N/A');
  assert.equal(cell.perf.ipc, 2);
  assert.equal(cell.perf.excludedMuxSamples, 1);
  assert.equal(cell.quantileEligibility.quantiles.p9999.status, 'diagnostic_insufficient_samples');
  assert.equal(board.evidenceStrength, 'descriptive');
});

test('P2-05: diagnosticCompleteness flags failed Pass 4 and blocks VERDICT_ELIGIBLE in CI mode', () => {
  const completeness = buildDiagnosticCompleteness(new Set([1, 4]), {
    wire: { status: 'OK' },
    mem: { status: 'UNCONFIRMED', statusReasons: ['soak_short_window(15s<120s)'] },
  });
  assert.equal(completeness.allRequestedComplete, false);
  assert.equal(completeness.byPass.mem.complete, false);

  const tier = classifyEvidenceTier({
    passesRun: [1, 4],
    durationSec: 30,
    warmupSec: 15,
    hostLoadAvg: 0.2,
    logicalCpus: 8,
    clientCpuPeaks: [20],
    requestedPassStatuses: completeness.byPass,
    mode: 'ci',
  });
  assert.equal(tier.tier, 'DIAGNOSTIC_ONLY');
  assert.ok(tier.reasons.some((r) => /mem/i.test(r)));
});

test('B1-01/B1-02: rejects fabricated stats.mean, malformed errors, duplicate/omitted rotation, and plan mismatch', () => {
  const fabricated = {
    'raw-node': {
      scenarios: {
        'hello-world': {
          concurrencyResults: {
            64: {
              ...makeValidCell(8, 100),
              stats: { mean: 999999, stddev: 0, min: 100, max: 100, cv: 0 },
            },
            256: makeValidCell(8, 100),
          },
        },
      },
    },
  };
  const fabOut = derivePublishable(makeConfig({ runs: 8, scenarios: ['hello-world'], connections: [64, 256] }), fabricated);
  assert.equal(fabOut.publishable, false);
  assert.match(fabOut.reason, /does not match raw runs mean/i);

  const badErrors = {
    'raw-node': {
      scenarios: {
        'hello-world': {
          concurrencyResults: {
            64: {
              ...makeValidCell(8, 10000),
              runs: Array.from({ length: 8 }, () => ({ rps: 10000, clientCpu: { busyPct: 30 }, errors: { timeout: -5 } })),
            },
            256: makeValidCell(8, 10000),
          },
        },
      },
    },
  };
  const badErrOut = derivePublishable(makeConfig({ runs: 8, scenarios: ['hello-world'], connections: [64, 256] }), badErrors);
  assert.equal(badErrOut.publishable, false);
  assert.match(badErrOut.reason, /errors\.timeout/i);

  assert.equal(withRecomputedPublishable({ publishable: true, configuration: {}, results: {} }).publishable, false);

  const fws9 = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9'];
  assert.equal(analyzePositionBalance({ frameworkIds: fws9, runs: 9 }).balanced, true);

  const dupPass = analyzePositionBalance({
    frameworkIds: ['a', 'b'],
    runs: 2,
    positionLog: [{ order: ['a', 'a'] }, { order: ['b', 'b'] }],
  });
  assert.equal(dupPass.balanced, false);
  assert.match(dupPass.reason, /duplicated/i);

  const mismatch = analyzePositionBalance({
    frameworkIds: ['a', 'b'],
    runs: 2,
    plannedPositionLog: [{ order: ['a', 'b'] }, { order: ['b', 'a'] }],
    positionLog: [{ order: ['b', 'a'] }, { order: ['a', 'b'] }],
  });
  assert.equal(mismatch.balanced, false);
  assert.equal(mismatch.matchesPlan, false);
});

test('B1-04: resolveXrayMode rejects case/whitespace variants with UsageError exitCode 2', () => {
  for (const bad of ['cii', '', ' ci ', 'CI', 'DEV']) {
    assert.throws(
      () => resolveXrayMode(bad, false),
      (err) => err.exitCode === 2 && err.code === 'E_INVALID_MODE'
    );
  }
});

test('B2-01: oha reconciles impliedRequests against status+errors and preserves null completionGapPct/requests', () => {
  const highErrorValid = parseOhaJson({
    summary: { requestsPerSec: 100, total: 10 },
    statusCodeDistribution: { 200: 600 },
    errorDistribution: { 'aborted due to deadline': 400 },
    latencyPercentiles: { p50: 0.001, p95: 0.002, p99: 0.003 },
  });
  assert.equal(highErrorValid.distributionIntegrity.countMismatch, false);
  assert.equal(highErrorValid.distributionIntegrity.valid, true);
  assert.equal(highErrorValid.latencyBasis, 'observed_completion');
  assert.equal(highErrorValid.windowSource, 'oha_summary_total');

  const zeroTotal = parseOhaJson({
    summary: { requestsPerSec: 0, total: 10 },
    statusCodeDistribution: {},
    errorDistribution: {},
    latencyPercentiles: {},
  });
  assert.equal(zeroTotal.requests, null);
  assert.equal(zeroTotal.rates.completionGapPct, null);

  const md = renderXrayMarkdown(
    {
      verdictClass: 'DIAGNOSTIC_ONLY',
      verdictReasons: [],
      verdictWarnings: [],
      git: { commit: 'abc', dirty: false },
      runtimeVersion: 'v26',
      host: { loadAvgStart: 0.1, loadAvgEnd: 0.1, loadCap: 2.8, logicalCpus: 8 },
      pinning: { coreBusySnapshot: [] },
      scenarioManifest: { manifestHash: '0123456789abcdef' },
      passes: {
        wire: {
          serverCpuUsPerReq: 10,
          oha: {
            loadModel: 'open-loop',
            latencyBasis: 'scheduled_start_corrected',
            offeredRate: 500,
            latency: { p50: '1ms', p99: '2ms', p999: '3ms' },
            p95Ms: 1.5,
            clientCpuPct: 10,
            rates: { goodputRps: { value: null, status: 'unavailable' } },
          },
          rateSweep: [
            { factor: 0.5, offeredRate: 500, rps: 499, goodputRps: null, goodputStatus: 'unavailable', latencyBasis: 'scheduled_start_corrected', distributionIntegrityValid: false },
          ],
        },
      },
    },
    { rt: 'node', scenarioId: 'hello-world', warmup: '1s', duration: '1s', diagWarmup: '1s', diagDuration: '1s', connections: 64, mode: 'dev', pins: { serverPin: '0', clientPin: '1', reservedPin: '2' } }
  );
  assert.match(md, /basis=scheduled_start_corrected/);
  assert.match(md, /goodput=unavailable/);
  assert.match(md, /\| invalid \|/);
});

test('B2-02/B2-03: boundary drain samples are excluded from in-window coverage and droppedTicks is counted', async () => {
  const fakeRead = async (path) => {
    if (path.endsWith('/smaps_rollup')) {
      await new Promise((r) => setTimeout(r, 40));
      return 'Rss: 1024 kB\nPss: 512 kB\nPrivate_Clean: 200 kB\nPrivate_Dirty: 300 kB\n';
    }
    if (path.endsWith('/status')) return 'VmRSS:\t1024 kB\nVmHWM:\t2048 kB\n';
    if (path.endsWith('/stat')) return '123 (node) S 1 1 1 0 -1 0 0 0 0 0 10 5 0 0 20 0 1 0 12345 0 0\n';
    throw new Error(`unexpected ${path}`);
  };
  const sampler = startMetricsSampling(123, 0, { platform: 'linux', readFileFn: fakeRead });
  const p1 = sampler.sampleOnce();
  const p2 = sampler.sampleOnce();
  await Promise.all([p1, p2]);
  await sampler.stopAndDrain({ boundary: true });
  const meta = sampler.getMeta();
  assert.equal(meta.droppedTicks, 1);
  assert.equal(meta.boundarySamples, 1);

  const cov = analyzeSampleCoverage(sampler.getSamples(), 1000, { windowStartMs: 0, windowEndMs: 10_000 });
  assert.equal(cov.boundarySamples, 1);
  assert.equal(cov.samples, 1);
  assert.equal(cov.starved, true);
});

test('B2-04: mergePassResults never silently drops a failed rotation pass', () => {
  const merged = mergePassResults(
    [
      {
        scenarios: { 'hello-world': { scenario: 'Hello', concurrencyResults: { 64: { run: { rps: 100, requests: 100, errors: { total: 0, nonOk: 0 } } } } } },
        memory: { rssPeak: '10 MB' },
        cpu: { cpuMaxPct: 80, cpuAvgPct: 40, samples: 10 },
        sampleCoverage: { coveragePct: 100, spanMs: 1000, starved: false },
      },
      { error: 'server crashed on pass 2' },
    ],
    { name: 'Raw Node' },
    'raw-node'
  );
  assert.ok(merged.error, 'failed pass 2 must surface on merged framework error');
  assert.equal(merged.passErrors.length, 1);
  assert.equal(merged.passErrors[0].pass, 2);
});

test('B2-05/B2-06/B2-07: report sections never crash on null IPC and never render null CPU/GC/rateSweep as 0 or null%', () => {
  const resLines = resourcesSection({
    frameworks: [
      {
        name: 'Raw Node',
        memory: { rssPeak: '10 MB', rssAvg: '9 MB', samples: 5 },
        cpu: { cpuAvgPct: null, cpuMaxPct: null, samples: 5 },
        sampleCoverage: { coveragePct: 100, starved: false },
        perf: { samples: 0, excludedMuxSamples: 2, ipc: null, cyclesPerReq: null, instructions: null, cacheMisses: null },
      },
    ],
    gcSaturation: [{ framework: 'Raw Node', runtime: 'node', gcStatus: 'unavailable', count: null, rssPeak: '10 MB' }],
  }).join('\n');
  assert.doesNotMatch(resLines, /null%/);
  assert.match(resLines, /not measured/);
  assert.match(resLines, /Excluded \(low mux\)/);
  assert.match(resLines, /unavailable/);

  const sweepLines = latencySection({
    scenarios: [{ id: 'hello-world', name: 'Hello', identicalOutput: true }],
    frameworks: [{ id: 'raw-node', name: 'Raw Node' }],
    connections: [64],
    primaryConnection: 64,
    cells: { 'raw-node': { 'hello-world': { 64: null } } },
    rankings: { 'hello-world': { 64: [] } },
    overhead: { 'hello-world': { 64: {} } },
    rateSweep: [
      {
        frameworkId: 'raw-node',
        framework: 'Raw Node',
        scenarioId: 'hello-world',
        offeredRps: 1000,
        achievedRps: null,
        goodputRps: null,
        goodputStatus: 'unavailable',
        latencyBasis: 'scheduled_start_corrected',
        nonOk: null,
        valid: false,
        invalidReason: 'invalid_distribution',
      },
    ],
  }).join('\n');
  assert.match(sweepLines, /invalid \(invalid_distribution\)/);
  assert.match(sweepLines, /unavailable/);
  assert.match(sweepLines, /scheduled_start_corrected/);
});
