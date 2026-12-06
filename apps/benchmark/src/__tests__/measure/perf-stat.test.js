import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parsePerfStatCsv } from '../../measure/perf-stat.js';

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
