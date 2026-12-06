/** Unit tests for lib/metrics.js analyzers — run via `node --test`. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  analyzeCpuSamples,
  analyzeGcEvents,
  analyzeMemorySamples,
  clockTicksPerSecond,
  parseClockTicks,
  summarizeWindow,
} from '../../measure/metrics.js';

test('analyzeCpuSamples: <2 samples yields 0%', () => {
  assert.deepEqual(analyzeCpuSamples([]), { cpuAvgPct: 0, cpuMaxPct: 0, samples: 0 });
  assert.deepEqual(analyzeCpuSamples([{ timestamp: 0, cpuTicks: 0 }]), {
    cpuAvgPct: 0,
    cpuMaxPct: 0,
    samples: 1,
  });
});

test('analyzeCpuSamples: 100 ticks over 1s at hz=100 is 100%', () => {
  const samples = [
    { timestamp: 0, cpuTicks: 0 },
    { timestamp: 1000, cpuTicks: 100 },
  ];
  const r = analyzeCpuSamples(samples, 100);
  assert.equal(r.cpuAvgPct, 100);
  assert.equal(r.cpuMaxPct, 100);
});

test('analyzeCpuSamples: half a core over the window', () => {
  const samples = [
    { timestamp: 0, cpuTicks: 0 },
    { timestamp: 1000, cpuTicks: 50 }, // 50%
    { timestamp: 2000, cpuTicks: 150 }, // 100%
  ];
  const r = analyzeCpuSamples(samples, 100);
  assert.equal(r.cpuMaxPct, 100);
  assert.equal(r.cpuAvgPct, 75); // mean of 50 and 100
});

test('analyzeMemorySamples: empty yields zeros', () => {
  assert.deepEqual(analyzeMemorySamples([]), { rssMin: 0, rssMax: 0, rssAvg: 0, rssPeak: 0 });
});

test('analyzeMemorySamples: formats peak/avg', () => {
  const r = analyzeMemorySamples([{ rss: 1048576 }, { rss: 2097152 }]);
  assert.equal(r.samples, 2);
  assert.equal(r.rssPeak, '2.0 MB');
  assert.equal(r.rssAvg, '1.5 MB');
});

test('analyzeGcEvents: empty yields zero counts', () => {
  assert.deepEqual(analyzeGcEvents([]), {
    count: 0,
    totalPauseMs: 0,
    maxPauseMs: 0,
    avgPauseMs: 0,
  });
});

test('analyzeGcEvents: counts scavenges and mark-compacts', () => {
  const r = analyzeGcEvents([
    { type: 'Scavenge', pauseMs: 1 },
    { type: 'Mark-Compact', pauseMs: 3 },
  ]);
  assert.equal(r.count, 2);
  assert.equal(r.scavenges, 1);
  assert.equal(r.markCompacts, 1);
  assert.equal(r.maxPauseMs, '3.00');
});

test('FA8: the kernel clock tick rate is read, not assumed to be 100', () => {
  assert.equal(parseClockTicks('100\n'), 100);
  assert.equal(parseClockTicks('250'), 250);
  for (const bad of ['', 'abc', '0', '-4', '1.5']) assert.equal(parseClockTicks(bad), null, bad);

  assert.deepEqual(clockTicksPerSecond({ read: () => '250\n' }), { hz: 250, source: 'getconf CLK_TCK' });
  assert.deepEqual(clockTicksPerSecond({ read: () => { throw new Error('no getconf'); } }), {
    hz: 100,
    source: 'assumed (getconf CLK_TCK unavailable)',
  });
  assert.deepEqual(clockTicksPerSecond({ read: () => 'garbage' }), {
    hz: 100,
    source: 'assumed (getconf CLK_TCK unavailable)',
  });
});

test('FA8: CPU percent scales with the tick rate that was read', () => {
  const samples = [
    { timestamp: 0, cpuTicks: 0 },
    { timestamp: 1000, cpuTicks: 250 },
  ];
  assert.equal(analyzeCpuSamples(samples, 250).cpuAvgPct, 100);
  assert.equal(analyzeCpuSamples(samples, 100).cpuAvgPct, 250);
});

function window(count, { rss = 100 * 1024 * 1024, ticksPerSecond = 100, gapMs = 1000 } = {}) {
  return Array.from({ length: count }, (_, i) => ({
    timestamp: i * gapMs,
    rss: rss + i * 1024,
    cpuTicks: i * ticksPerSecond * (gapMs / 1000),
  }));
}

test('FA8: a run window reports CPU, peak RSS and its own sampler coverage', () => {
  const summary = summarizeWindow(window(6), 1000, 100);

  assert.equal(summary.cpuAvgPct, 100);
  assert.equal(summary.rssPeakBytes, 100 * 1024 * 1024 + 5 * 1024);
  assert.equal(summary.samples, 6);
  assert.equal(summary.starved, false);
});

test('FA8: a window with too few samples is marked starved and carries no usable figures', () => {
  const summary = summarizeWindow(window(1), 1000, 100);

  assert.equal(summary.starved, true);
  assert.equal(summary.cpuAvgPct, null);
  assert.equal(summary.rssPeakBytes, null);
});

test('FA8: a window sampled far less often than asked is starved, not trusted', () => {
  const summary = summarizeWindow(window(3, { gapMs: 5000 }), 1000, 100);

  assert.equal(summary.starved, true);
  assert.equal(summary.cpuAvgPct, null);
});
