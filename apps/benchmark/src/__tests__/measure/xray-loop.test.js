import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  computeDifferentialHotspots,
  parseCpuProfileMarkdown,
  parseDeoptLog,
  parseFoldedStacks,
  parseHwlocSummary,
  parsePidstatWait,
  parseSmapsRollup,
  parseStraceSummary,
  parseTraceGcOutput,
} from '../../measure/xray-parsers.js';
import { buildXrayDiff, renderXrayDiffMarkdown } from '../../../scripts/xray-diff.mjs';
import { buildBunPass3Args, classifyWireClientSaturation, parseRateSweepFactors, resolvePass5Timings } from '../../../scripts/xray.mjs';
import { decideVerdict, evaluateEnvironmentHealth, parseDevCheckProbeCounts, parseVitestSummary } from '../../../scripts/perf-loop.mjs';

test('parseTraceGcOutput parses Node 26 --trace-gc-nvp JSON lines accurately', () => {
  const stderr = [
    '[93179:0x1e08c000:0] 33 ms: GC: {"pause":4.282,"mutator":20.253,"gc":"s","reason":"allocation failure","allocated":5049264,"promoted":0}',
    '[93179:0x1e08c000:0] 50 ms: GC: {"pause":1.107,"mutator":5.0,"gc":"s","reason":"allocation failure","allocated":310464,"promoted":630904}',
    '[93179:0x1e08c000:0] 95 ms: GC: {"pause":12.5,"mutator":40.0,"gc":"mc","reason":"old gen","allocated":15960,"promoted":7819384}',
  ].join('\n');
  const out = parseTraceGcOutput(stderr);
  assert.equal(out.totalEvents, 3);
  assert.equal(out.minorCount, 2);
  assert.equal(out.majorCount, 1);
  assert.equal(out.totalPauseMs, 17.89);
  assert.equal(out.maxPauseMs, 12.5);
  assert.equal(out.p50PauseMs, 4.282);
});

test('parseSmapsRollup extracts Rss, Pss, Private_Dirty in kB', () => {
  const sample = `
Rss:               68400 kB
Pss:               45210 kB
Private_Dirty:     41000 kB
Anonymous:         41200 kB
Swap:                  0 kB
`;
  assert.deepEqual(parseSmapsRollup(sample), {
    rssKb: 68400,
    pssKb: 45210,
    privateCleanKb: null,
    privateDirtyKb: 41000,
    ussKb: null,
    anonymousKb: 41200,
    swapKb: 0,
  });
});

test('parseStraceSummary normalizes syscall calls and per-request rate', () => {
  const sample = `
% time     seconds  usecs/call     calls    errors syscall
------ ----------- ----------- --------- --------- ----------------
 65.00    0.120000           3     40000           write
 35.00    0.060000           6     10000         2 futex
------ ----------- ----------- --------- --------- ----------------
100.00    0.180000           3     50000         2 total
`;
  const parsed = parseStraceSummary(sample, 10_000);
  assert.equal(parsed.totalCalls, 50_000);
  assert.equal(parsed.syscallsPerReq, 5);
  assert.equal(parsed.totalErrors, 2);
  assert.equal(parsed.top[0].syscall, 'write');
  assert.equal(parsed.top[0].callsPerReq, 4);
});

test('parsePidstatWait reads Average context switches cleanly', () => {
  const sample = `Average:     1000     12345    412.50     18.25  node`;
  assert.deepEqual(parsePidstatWait(sample), { cswchPerSec: 412.5, nvcswchPerSec: 18.25 });
});

test('parseCpuProfileMarkdown handles both @platformatic/flame pprof-to-md and bun --cpu-prof-md', () => {
  const flameMd = `
| Rank | Function | Self% | Cum% | Location |
|------|----------|-------|------|----------|
| 1 | \`composePipeline\` | 18.4% | 42.1% | \`pipeline.ts:88\` |
`;
  const bunMd = `
## Hot Functions (Self Time)
| Self% | Self | Total% | Total | Function | Location |
|------:|-----:|-------:|------:|----------|----------|
| 21.5% | 12.0ms | 44.0% | 24.5ms | \`matchRoute\` | \`router.ts:45\` |
`;
  assert.deepEqual(parseCpuProfileMarkdown(flameMd), [{ name: 'composePipeline', selfPct: 18.4, totalPct: 42.1, location: 'pipeline.ts:88' }]);
  assert.deepEqual(parseCpuProfileMarkdown(bunMd), [{ name: 'matchRoute', selfPct: 21.5, totalPct: 44.0, location: 'router.ts:45' }]);
});

test('computeDifferentialHotspots + buildXrayDiff produce Red/Blue diffs and G4 cross-metric verdict', () => {
  const diff = buildXrayDiff(
    {
      runtime: 'node',
      scenario: 'hello-world',
      verdictClass: 'VERDICT_ELIGIBLE',
      passes: {
        wire: { wrk: { rps: 40000 }, oha: { latency: { p50: '1.50ms', p99: '3.20ms' }, p95Ms: 2.5 }, serverCpuUsPerReq: 22 },
        pmu: { instructionsPerReq: 32000, cyclesPerReq: 41000, branchMissPct: 1.5 },
        cpu: { hotspots: [{ name: 'oldSlow', location: 'a.ts:1', selfPct: 18.0 }, { name: 'router', location: 'r.ts:9', selfPct: 10.0 }] },
      },
    },
    {
      runtime: 'node',
      scenario: 'hello-world',
      verdictClass: 'VERDICT_ELIGIBLE',
      passes: {
        wire: { wrk: { rps: 46000 }, oha: { latency: { p50: '1.20ms', p99: '2.40ms' }, p95Ms: 1.9 }, serverCpuUsPerReq: 18 },
        pmu: { instructionsPerReq: 26000, cyclesPerReq: 34000, branchMissPct: 1.1 },
        cpu: { hotspots: [{ name: 'oldSlow', location: 'a.ts:1', selfPct: 4.0 }, { name: 'router', location: 'r.ts:9', selfPct: 14.5 }] },
      },
    }
  );
  assert.equal(diff.crossMetricAgreement, 'AGREED_WIN');
  assert.equal(diff.metrics.closedLoopRps.pct, 15);
  assert.equal(diff.differentialFlamegraph[0].direction, 'BLUE');
  assert.equal(diff.differentialFlamegraph[0].deltaPct, -14);
  const md = renderXrayDiffMarkdown(diff);
  assert.match(md, /AGREED_WIN/);
  assert.match(md, /oldSlow/);

  const single = computeDifferentialHotspots([{ name: 'a', location: 'x', selfPct: 5 }], [{ name: 'b', location: 'y', selfPct: 9 }]);
  assert.equal(single[0].direction, 'NEW');
});

test('parseDeoptLog captures deopts and bailouts cleanly', () => {
  const out = parseDeoptLog('[deoptimizing (DEOPT eager): reason: wrong map]\n[bailout (kind: deopt-soft): ...]\n');
  assert.equal(out.deoptCount, 1);
  assert.equal(out.bailoutCount, 1);
  assert.equal(out.topReasons[0].reason, 'wrong map');
});

test('decideVerdict enforces oracle, >=30s duration floor, and statistical noise rejection', () => {
  assert.equal(
    decideVerdict({ oraclePassed: true, oracleMetaValid: true, durSec: 5, warmSec: 2, ciLowPct: 5, ciHighPct: 12, medianDiffPct: 8 }),
    'SMOKE_ONLY'
  );
  assert.equal(
    decideVerdict({ oraclePassed: true, oracleMetaValid: true, durSec: 30, warmSec: 15, ciLowPct: -1.5, ciHighPct: 3.2, medianDiffPct: 1.1 }),
    'NO_DETECTED_EFFECT'
  );
  assert.equal(
    decideVerdict({ oraclePassed: false, oracleMetaValid: true, durSec: 30, warmSec: 15, ciLowPct: 5, ciHighPct: 12, medianDiffPct: 8 }),
    'REJECT_CORRECTNESS'
  );
  assert.equal(
    decideVerdict({ oraclePassed: true, oracleMetaValid: true, durSec: 30, warmSec: 15, ciLowPct: 4.1, ciHighPct: 9.2, medianDiffPct: 6.5, thresholdPct: 2.0 }),
    'ACCEPT'
  );
});

test('parseVitestSummary and parseDevCheckProbeCounts detect skipped tests accurately', () => {
  const v = parseVitestSummary(' Test Files  18 passed (18)\n      Tests  370 passed | 3 skipped (373)');
  assert.deepEqual(v, { passed: 370, failed: 0, skipped: 3, executed: 370 });
  const p = parseDevCheckProbeCounts('PASS 42 WARN 1 KNOWN 0 FAIL 0 INFO 2');
  assert.deepEqual(p, { pass: 42, warn: 1, known: 0, fail: 0, executed: 42 });
});

test('buildBunPass3Args strips leading run token so --cpu-prof-md and --preload precede script path', () => {
  assert.deepEqual(buildBunPass3Args(['run', '/srv/app.js'], '/tmp/cpu', '/tmp/pre.js'), [
    '--cpu-prof',
    '--cpu-prof-md',
    '--cpu-prof-dir=/tmp/cpu',
    '--preload',
    '/tmp/pre.js',
    '/srv/app.js',
  ]);
  assert.deepEqual(buildBunPass3Args(['/srv/entry.js'], '/tmp/cpu', '/tmp/pre.js'), [
    '--cpu-prof',
    '--cpu-prof-md',
    '--cpu-prof-dir=/tmp/cpu',
    '--preload',
    '/tmp/pre.js',
    '/srv/entry.js',
  ]);
});

test('classifyWireClientSaturation flags clientCpuPct >= 70 across wrk and oha', () => {
  assert.deepEqual(classifyWireClientSaturation({ wrkClientCpuPct: 42.2, ohaClientCpuPct: 69.9 }), {
    status: 'OK',
    saturatedTools: [],
  });
  assert.deepEqual(classifyWireClientSaturation({ wrkClientCpuPct: 42.2, ohaClientCpuPct: 75.2 }), {
    status: 'INVALID_CLIENT_SATURATED',
    saturatedTools: ['oha(75.2%)'],
  });
  assert.deepEqual(classifyWireClientSaturation({ wrkClientCpuPct: 70, ohaClientCpuPct: null }), {
    status: 'INVALID_CLIENT_SATURATED',
    saturatedTools: ['wrk(70%)'],
  });
});

test('parseFoldedStacks aggregates leaf self% and inclusive total% from inferno folded output', () => {
  const folded = [
    'node;JS:dispatchRaw;JS:handleGet 50',
    'node;JS:dispatchRaw;uv__io_poll 30',
    'node;JS:handleGet 20',
    'bad line without count',
    '',
  ].join('\n');

  const out = parseFoldedStacks(folded, 10);
  assert.equal(out.length, 4);
  assert.deepEqual(out[0], { name: 'JS:handleGet', selfPct: 70, totalPct: 70, location: 'folded' });
  assert.deepEqual(out[1], { name: 'uv__io_poll', selfPct: 30, totalPct: 30, location: 'folded' });
  assert.deepEqual(out[2], { name: 'node', selfPct: 0, totalPct: 100, location: 'folded' });
  assert.deepEqual(out[3], { name: 'JS:dispatchRaw', selfPct: 0, totalPct: 80, location: 'folded' });
});

test('parseHwlocSummary extracts core, PU, and cache sizes from lstopo-no-graphics console output', () => {
  const consoleOut = [
    'Machine (15GB total)',
    '  Package L#0',
    '    NUMANode L#0 (P#0 15GB)',
    '    L3 L#0 (8192KB)',
    '      L2 L#0 (256KB) + L1d L#0 (32KB) + L1i L#0 (32KB) + Core L#0',
    '        PU L#0 (P#0)',
    '        PU L#1 (P#4)',
    '      L2 L#1 (256KB) + L1d L#1 (32KB) + L1i L#1 (32KB) + Core L#1',
    '        PU L#2 (P#1)',
    '        PU L#3 (P#5)',
  ].join('\n');

  assert.deepEqual(parseHwlocSummary(consoleOut), {
    cores: 2,
    pus: 4,
    l1dKb: 32,
    l1iKb: 32,
    l2Kb: 256,
    l3Kb: 8192,
  });
});

test('evaluateEnvironmentHealth normalizes load cap by CPU count and distinguishes dev warnings from ci rejections', () => {
  const devLaptop = evaluateEnvironmentHealth({
    mode: 'dev',
    saturatedTrials: [],
    noisyTrials: ['before#1(sib=22%)'],
    staleCount: 0,
    loadNow: 1.85,
    logicalCpus: 8,
  });
  assert.equal(devLaptop.envInvalid, false);
  assert.equal(devLaptop.loadCap, 2.8);
  assert.equal(devLaptop.loadOverCap, false);
  assert.equal(devLaptop.warnings.length, 1);
  assert.match(devLaptop.warnings[0], /sibling/i);

  const devHighLoad = evaluateEnvironmentHealth({
    mode: 'dev',
    saturatedTrials: [],
    noisyTrials: [],
    staleCount: 0,
    loadNow: 3.4,
    logicalCpus: 8,
  });
  assert.equal(devHighLoad.envInvalid, false);
  assert.equal(devHighLoad.loadOverCap, true);
  assert.match(devHighLoad.warnings.join(' '), /3\.4.*2\.8/);

  const devSaturated = evaluateEnvironmentHealth({
    mode: 'dev',
    saturatedTrials: ['after#2(client=74%)'],
    noisyTrials: [],
    staleCount: 0,
    loadNow: 1.2,
    logicalCpus: 8,
  });
  assert.equal(devSaturated.envInvalid, true);
  assert.match(devSaturated.reason, /saturated/i);

  const ciNoisy = evaluateEnvironmentHealth({
    mode: 'ci',
    saturatedTrials: [],
    noisyTrials: ['before#1(sib=22%)'],
    staleCount: 0,
    loadNow: 1.2,
    logicalCpus: 8,
  });
  assert.equal(ciNoisy.envInvalid, true);
  assert.match(ciNoisy.reason, /sibling/i);

  const ciLoadOver = evaluateEnvironmentHealth({
    mode: 'ci',
    saturatedTrials: [],
    noisyTrials: [],
    staleCount: 0,
    loadNow: 3.2,
    logicalCpus: 8,
  });
  assert.equal(ciLoadOver.envInvalid, true);
  assert.match(ciLoadOver.reason, /load/i);
});

test('resolvePass5Timings derives bounded strace and pidstat windows from diagDuration', () => {
  assert.deepEqual(resolvePass5Timings(15), {
    straceWarmup: '3s',
    straceDuration: '15s',
    pidstatSamples: 14,
    pidstatWrkDuration: '15s',
  });
  assert.deepEqual(resolvePass5Timings(3), {
    straceWarmup: '3s',
    straceDuration: '5s',
    pidstatSamples: 4,
    pidstatWrkDuration: '5s',
  });
  assert.deepEqual(resolvePass5Timings(40), {
    straceWarmup: '3s',
    straceDuration: '15s',
    pidstatSamples: 14,
    pidstatWrkDuration: '15s',
  });
});

test('parseRateSweepFactors handles disabled, boolean default, and explicit bounded CSV ratios', () => {
  assert.deepEqual(parseRateSweepFactors(undefined), []);
  assert.deepEqual(parseRateSweepFactors(false), []);
  assert.deepEqual(parseRateSweepFactors(true), [0.25, 0.4, 0.55, 0.7, 0.85]);
  assert.deepEqual(parseRateSweepFactors('0.3, 0.5, 0.7'), [0.3, 0.5, 0.7]);
  assert.deepEqual(parseRateSweepFactors('0, 0.4, 1.5, bad, 0.6'), [0.4, 0.6]);
});
