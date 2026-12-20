import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  CORE_PERF_EVENTS,
  EXTENDED_PERF_EVENTS,
  PMU_GROUP_MUX_THRESHOLDS,
  TMA_L1_PART_A_EVENTS,
  TMA_L1_PART_B_EVENTS,
  TMA_L1_PERF_EVENTS,
  computeTmaL1FromParts,
  evaluateEventMuxValidity,
  parsePerfStatCsv,
} from '../../measure/perf-stat.js';

test('parsePerfStatCsv parses counters, computes IPC, miss rates, and ignores unsupported lines', () => {
  const sampleCsv = [
    '30.77,msec,task-clock:u,30773794,100.00,,',
    '4,,context-switches:u,30773794,100.00,,',
    '3548,,page-faults:u,30773794,100.00,,',
    '50000000,,cycles:u,20816190,67.00,,',
    '100000000,,instructions:u,25774344,83.00,,',
    '10000000,,branches:u,25787578,83.00,,',
    '250000,,branch-misses:u,25895777,84.00,,',
    '1000000,,cache-references:u,25244468,82.00,,',
    '50000,,cache-misses:u,25351163,82.00,,',
    '<not supported>,,L1-dcache-load-misses:u,0,100.00,,',
  ].join('\n');

  const res = parsePerfStatCsv(sampleCsv, 100_000);
  assert.equal(res.taskClockMs, 30.77);
  assert.equal(res.cycles, 50_000_000);
  assert.equal(res.instructions, 100_000_000);
  assert.equal(res.ipc, 2);
  assert.equal(res.cacheMissPct, 5);
  assert.equal(res.branchMissPct, 2.5);
  assert.equal(res.contextSwitches, 4);
  assert.equal(res.pageFaults, 3548);
  assert.equal(res.cyclesPerReq, 500);
  assert.equal(res.instructionsPerReq, 1000);
  assert.equal(res.l1dLoadMisses, null);
  assert.equal(res.l1iLoadMisses, null);
  assert.equal(res.dtlbLoadMisses, null);
  assert.equal(res.llcLoadMisses, null);
});

test('EXTENDED_PERF_EVENTS includes L1/dTLB/LLC user-space events and parsePerfStatCsv computes per-req counts', () => {
  assert.match(EXTENDED_PERF_EVENTS, /L1-dcache-load-misses:u/);
  assert.match(EXTENDED_PERF_EVENTS, /L1-icache-load-misses:u/);
  assert.match(EXTENDED_PERF_EVENTS, /dTLB-load-misses:u/);
  assert.match(EXTENDED_PERF_EVENTS, /LLC-load-misses:u/);

  const csv = [
    '1000000,,L1-dcache-load-misses:u,10000000,100.00,,',
    '250000,,L1-icache-load-misses:u,10000000,100.00,,',
    '50000,,dTLB-load-misses:u,10000000,100.00,,',
    '10000,,LLC-load-misses:u,10000000,100.00,,',
  ].join('\n');

  const res = parsePerfStatCsv(csv, 10_000);
  assert.equal(res.l1dLoadMisses, 1_000_000);
  assert.equal(res.l1iLoadMisses, 250_000);
  assert.equal(res.dtlbLoadMisses, 50_000);
  assert.equal(res.llcLoadMisses, 10_000);
  assert.equal(res.l1dLoadMissesPerReq, 100);
  assert.equal(res.l1iLoadMissesPerReq, 25);
  assert.equal(res.dtlbLoadMissesPerReq, 5);
  assert.equal(res.llcLoadMissesPerReq, 1);

  const zeroReq = parsePerfStatCsv(csv, 0);
  assert.equal(zeroReq.l1dLoadMissesPerReq, null);
});

test('generateArtifacts renders perf stat hardware counter table and CSV columns when result.perf is present', async () => {
  const { generateArtifacts } = await import('../../../scripts/report-md.js');
  const report = {
    runId: 'perf-test',
    timestamp: '2026-11-30T00:00:00Z',
    profile: 'quick',
    tool: 'oha',
    configuration: { runs: 1, connections: [64], duration: '2s', scenarios: ['hello-world'] },
    results: {
      'nextrush-v4': {
        framework: 'NextRush v4',
        frameworkId: 'nextrush-v4',
        memory: { samples: 2, rssPeak: '40.0 MB', rssAvg: '38.0 MB' },
        cpu: { samples: 2, cpuAvgPct: 80, cpuMaxPct: 90 },
        sampleCoverage: { coveragePct: 100, starved: false },
        scenarios: {
          'hello-world': {
            concurrencyResults: {
              64: {
                connections: 64,
                stats: { mean: 30000, stddev: 0, cv: 0 },
                latency: { p50: '1.2ms', p99: '2.5ms' },
                runs: [
                  {
                    rps: 30000,
                    perf: { ipc: 1.85, cyclesPerReq: 4100, instructions: 250000000, cacheMisses: 12000 },
                  },
                ],
              },
            },
          },
        },
      },
    },
  };

  const artifacts = generateArtifacts(report);
  assert.match(artifacts['REPORT.md'], /### Hardware Counters \(`perf stat`\)/);
  assert.match(artifacts['REPORT.md'], /1\.85/);
  assert.match(artifacts['REPORT.md'], /4,100/);
  assert.match(artifacts['results.csv'], /perf_ipc,perf_cycles_per_req/);
  assert.match(artifacts['results.csv'], /,1\.85,4100,/);
});

test('resolveFrameworkVersions resolves installedVersions over catalog: and includes raw-bun', async () => {
  const { resolveFrameworkVersions } = await import('../../report/versions.js');
  const versions = resolveFrameworkVersions({
    devDependencies: { fastify: '^5.11.2', elysia: 'catalog:' },
    installedVersions: { fastify: '5.11.2', elysia: '2.0.0-rc.6' },
    nodeVersion: 'v26.12.1',
    bunVersion: '1.4.5',
    nextrushVersion: '4.2.0',
  });
  assert.equal(versions['elysia-bun'], '2.0.0-rc.6');
  assert.equal(versions['raw-bun'], 'Bun v1.4.5');
  assert.equal(versions['raw-node'], 'Node v26.12.1');
});

test('startPerfStat stop() is idempotent when called multiple times', async () => {
  const { startPerfStat } = await import('../../measure/perf-stat.js');
  const handle = startPerfStat(process.pid);
  const first = await handle.stop(100);
  const second = await handle.stop(100);
  assert.equal(second, null);
  assert.ok(first === null || typeof first === 'object');
});

test('TMA_L1_PERF_EVENTS exposes verified Coffee Lake user-space events and parsePerfStatCsv computes TMA L1 breakdown and minMuxPct', () => {
  assert.match(TMA_L1_PERF_EVENTS, /cpu_clk_unhalted\.thread:u/);
  assert.match(TMA_L1_PERF_EVENTS, /uops_issued\.any:u/);
  assert.match(TMA_L1_PERF_EVENTS, /uops_retired\.retire_slots:u/);
  assert.match(TMA_L1_PERF_EVENTS, /idq_uops_not_delivered\.core:u/);
  assert.match(TMA_L1_PERF_EVENTS, /int_misc\.recovery_cycles:u/);

  const csv = [
    '100000000,,cpu_clk_unhalted.thread:u,50000000,100.00,,',
    '220000000,,uops_issued.any:u,50000000,100.00,,',
    '180000000,,uops_retired.retire_slots:u,50000000,100.00,,',
    '120000000,,idq_uops_not_delivered.core:u,40000000,80.00,,',
    '5000000,,int_misc.recovery_cycles:u,50000000,100.00,,',
  ].join('\n');

  const res = parsePerfStatCsv(csv, 1000);
  assert.equal(res.minMuxPct, 80);
  assert.deepEqual(res.tma, {
    totalSlots: 400_000_000,
    retiringPct: 45,
    badSpecPct: 15,
    frontendBoundPct: 30,
    backendBoundPct: 10,
    minMuxPct: 80,
  });

  const partial = parsePerfStatCsv('100000000,,cpu_clk_unhalted.thread:u,50000000,100.00,,\n', 1000);
  assert.equal(partial.tma, null);
  assert.equal(partial.minMuxPct, 100);
});

test('computeTmaL1FromParts merges two non-multiplexed sub-passes normalized by each pass clock', () => {
  assert.equal(TMA_L1_PART_A_EVENTS.split(',').length, 3);
  assert.equal(TMA_L1_PART_B_EVENTS.split(',').length, 3);

  const partA = parsePerfStatCsv([
    '100000000,,cpu_clk_unhalted.thread:u,50000000,100.00,,',
    '220000000,,uops_issued.any:u,50000000,100.00,,',
    '180000000,,uops_retired.retire_slots:u,50000000,100.00,,',
  ].join('\n'), 1000);
  const partB = parsePerfStatCsv([
    '200000000,,cpu_clk_unhalted.thread:u,100000000,100.00,,',
    '240000000,,idq_uops_not_delivered.core:u,100000000,100.00,,',
    '10000000,,int_misc.recovery_cycles:u,100000000,100.00,,',
  ].join('\n'), 2000);

  const merged = computeTmaL1FromParts(partA, partB);
  assert.equal(merged.totalSlots, 400_000_000);
  assert.equal(merged.retiringPct, 45);
  assert.equal(merged.badSpecPct, 15);
  assert.equal(merged.frontendBoundPct, 30);
  assert.equal(merged.backendBoundPct, 10);
  assert.equal(merged.minMuxPct, 100);
  assert.equal(merged.split, true);
  assert.equal(merged.method, 'split_composite_estimate');
  assert.equal(merged.partA.clk, 100_000_000);
  assert.equal(merged.partB.notDelivered, 240_000_000);
  assert.equal(computeTmaL1FromParts(null, partB), null);
});

test('parsePerfStatCsv preserves per-event raw/scaled/timeEnabled/timeRunning/mux, cpu-migrations, and scope-aligned effective GHz', () => {
  assert.match(CORE_PERF_EVENTS, /cpu-migrations:u/);
  assert.equal(PMU_GROUP_MUX_THRESHOLDS.CORE, 95);
  assert.equal(PMU_GROUP_MUX_THRESHOLDS.CACHE_SPLIT, 90);
  assert.equal(PMU_GROUP_MUX_THRESHOLDS.FRONTEND_SPLIT, 80);

  const csv = [
    '1000.00,msec,task-clock:u,1000000000,100.00,,',
    '3800000000,,cycles:u,800000000,80.00,,',
    '7600000000,,instructions:u,1000000000,100.00,,',
    '12,,cpu-migrations:u,1000000000,100.00,,',
  ].join('\n');

  const res = parsePerfStatCsv(csv, 1_000_000);
  assert.equal(res.cpuMigrations, 12);
  assert.equal(res.userCyclesPerReq, 3800);
  assert.equal(res.totalCyclesPerReq, null);
  assert.equal(res.events.cycles.scaledCount, 3_800_000_000);
  assert.equal(res.events.cycles.rawCount, 3_040_000_000);
  assert.equal(res.events.cycles.timeRunningNs, 800_000_000);
  assert.equal(res.events.cycles.timeEnabledNs, 1_000_000_000);
  assert.equal(res.events.cycles.muxPct, 80);
  assert.equal(res.events.cycles.scope, 'user');
  assert.equal(res.userEffectiveGhz.status, 'measured');
  assert.equal(res.userEffectiveGhz.value, 3.8);

  const validity = evaluateEventMuxValidity(res, 'CORE');
  assert.equal(validity.valid, false);
  assert.deepEqual(validity.invalidEvents, ['cycles']);

  const mismatched = parsePerfStatCsv(
    ['1000.00,msec,task-clock,1000000000,100.00,,', '3800000000,,cycles:u,1000000000,100.00,,'].join('\n'),
    1_000_000
  );
  assert.equal(mismatched.userEffectiveGhz.status, 'invalid');
  assert.equal(mismatched.userEffectiveGhz.value, null);
  assert.equal(mismatched.userEffectiveGhz.error, 'counter_scope_mismatch');
});
