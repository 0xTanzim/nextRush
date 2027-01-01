import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseOhaJson } from '../../drivers/oha.js';
import { aggregateLatency } from '../../core/stats.js';
import { parseRatesList, resolveOfferedRates } from '../../measure/optional-passes.js';
import { buildScoreboard } from '../../report/scoreboard.js';
import { generateMarkdownReport } from '../../../scripts/report-md.js';
import { buildCloudPlan } from '../../cloud/cloud-plan.js';
import { REMOTE_TOOLCHAIN, setupScript } from '../../cloud/cloud-remote.js';
import { composedReport } from '../report/report-fixtures.js';

test('aggregateLatency and parseOhaJson surface p50, p95, p99 and p99.9', () => {
  const oha = parseOhaJson({
    summary: { requestsPerSec: 25000, sizePerSec: 1000000, average: 0.001, slowest: 0.015 },
    latencyPercentiles: { p50: 0.0008, p75: 0.0011, p90: 0.0016, p95: 0.0021, p99: 0.0042, 'p99.9': 0.0098 },
    statusCodeDistribution: { '200': 50000 },
    errorDistribution: {},
  });
  assert.equal(oha.latency.p95, '2.10ms');
  assert.equal(oha.latency.p999, '9.80ms');

  const agg = aggregateLatency([oha, oha]);
  assert.equal(agg.p50, '0.80ms');
  assert.equal(agg.p95, '2.10ms');
  assert.equal(agg.p99, '4.20ms');
  assert.equal(agg.p999, '9.80ms');
});

test('parseRatesList validates rates and resolveOfferedRates scales percentage entries against peak RPS', () => {
  assert.deepEqual(parseRatesList(undefined), [25, 50, 75, 90]);
  assert.deepEqual(parseRatesList('50, 25, 15000, 50'), [25, 50, 15000]);
  assert.deepEqual(resolveOfferedRates(80000, [25, 50, 15000]), [20000, 40000, 15000]);
  assert.throws(() => parseRatesList('25,abc'), (err) => err.code === 'E_INVALID_RATES');
});

test('REPORT.md renders p95/p99.9 columns plus optional rateSweep and gcSaturation sections', () => {
  const report = composedReport();
  report.rateSweep = [
    { frameworkId: 'nextrush-node', framework: 'NextRush v4', scenarioId: 'hello-world', offeredRps: 25000, achievedRps: 24990, p50: '0.45ms', p95: '0.92ms', p99: '1.85ms', p999: '3.40ms', nonOk: 0 },
  ];
  report.gcSaturation = [
    { frameworkId: 'nextrush-node', framework: 'NextRush v4', count: 140, scavenges: 138, markCompacts: 2, totalPauseMs: 42.5, avgPauseMs: 0.3, maxPauseMs: 1.8, rssPeak: '48.2 MB' },
  ];
  const board = buildScoreboard(report);
  assert.equal(board.rateSweep.length, 1);
  assert.equal(board.gcSaturation.length, 1);

  const md = generateMarkdownReport(report);
  assert.match(md, /\| p50 \| p95 \| p99 \| p99\.9 \|/);
  assert.match(md, /### Latency vs RPS Curve \(Open-Loop `--rate-sweep`\)/);
  assert.match(md, /\| 25,000 \| 24,990 \| unavailable \| scheduled_start_corrected \| 0\.45ms \| 0\.92ms \| 1\.85ms \| 3\.40ms \|/);
  assert.match(md, /### GC & Memory Behaviour at Saturation \(`--gc-pass`\)/);
  assert.match(md, /\| NextRush v4 \| node \| 140 \| 138 \| 2 \| 42\.5ms \| 0\.3ms \| 1\.8ms \| 48\.2 MB \|/);
});

test('two-machine cloud plan doubles instance cost estimate and adds placement group', () => {
  const plan = buildCloudPlan({
    region: 'ap-southeast-1',
    instanceType: 'c5.xlarge',
    pricePerHour: 0.196,
    maxHours: 3,
    maxUsd: 10,
    runId: 'nb-two',
    now: new Date('2026-12-06T09:00:00.000Z'),
    sshCidrs: ['103.73.225.222/32'],
    twoMachine: true,
  });
  assert.equal(plan.topology, 'two-machine');
  assert.equal(plan.instanceCount, 2);
  assert.equal(plan.estimatedMaxUsd, 1.18);
  assert.equal(plan.placementGroup.strategy, 'cluster');
  assert.ok(plan.resources.some((r) => r.type === 'placement-group'));
  assert.match(setupScript(), new RegExp(REMOTE_TOOLCHAIN.oha));
});
