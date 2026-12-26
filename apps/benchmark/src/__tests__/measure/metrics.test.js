import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  aggregateProcessTreeMemory,
  analyzeCpuSamples,
  analyzeGcEvents,
  analyzeMemorySamples,
  clockTicksPerSecond,
  parseClockTicks,
  parseProcStatusMemory,
  startMetricsSampling,
  summarizeWindow,
} from '../../measure/metrics.js';

test('analyzeCpuSamples: <2 samples yields null (unavailable, never fake 0%)', () => {
  assert.deepEqual(analyzeCpuSamples([]), { cpuAvgPct: null, cpuMaxPct: null, samples: 0 });
  assert.deepEqual(analyzeCpuSamples([{ timestamp: 0, cpuTicks: 0 }]), {
    cpuAvgPct: null,
    cpuMaxPct: null,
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
    { timestamp: 1000, cpuTicks: 50 },
    { timestamp: 2000, cpuTicks: 150 },
  ];
  const r = analyzeCpuSamples(samples, 100);
  assert.equal(r.cpuMaxPct, 100);
  assert.equal(r.cpuAvgPct, 75);
});

test('analyzeMemorySamples: empty yields failed status with null stats (never fake 0)', () => {
  const res = analyzeMemorySamples([]);
  assert.equal(res.status, 'failed');
  assert.equal(res.rssMin, null);
  assert.equal(res.rssAvg, null);
  assert.equal(res.rssPeak, null);
  assert.equal(res.samples, 0);
});

test('analyzeMemorySamples: ignores null rss samples and marks failed if all samples lack rss', () => {
  const allMissing = analyzeMemorySamples([{ rss: null }, { rss: null }]);
  assert.equal(allMissing.status, 'failed');
  assert.equal(allMissing.rssPeak, null);

  const mixed = analyzeMemorySamples([{ rss: null }, { rss: 1048576 }, { rss: 2097152 }]);
  assert.equal(mixed.status, 'measured');
  assert.equal(mixed.samples, 2);
  assert.equal(mixed.rssPeak, '2.0 MB');
  assert.equal(mixed.rssAvg, '1.5 MB');
});

test('parseProcStatusMemory returns null when VmRSS is absent and tags VmHWM limitations', () => {
  const missing = parseProcStatusMemory('Name:\tnode\nState:\tS (sleeping)\n');
  assert.equal(missing.rssBytes, null);
  assert.equal(missing.vmHwmBytes, null);

  const present = parseProcStatusMemory(
    'VmHWM:\t   65536 kB\nVmRSS:\t   49152 kB\nRssAnon:\t   40960 kB\nRssFile:\t    8192 kB\nRssShmem:\t       0 kB\n'
  );
  assert.equal(present.rssBytes, 49152 * 1024);
  assert.equal(present.vmHwmBytes, 65536 * 1024);
  assert.equal(present.rssAnonBytes, 40960 * 1024);
  assert.deepEqual(present.vmHwmLimitations, ['approximate_kernel_counter', 'includes_warmup_lifetime']);
});

test('aggregateProcessTreeMemory refuses to sum parent+child RSS and aggregates PSS/USS instead', () => {
  const agg = aggregateProcessTreeMemory([
    { pid: 10, rssKb: 40000, pssKb: 30000, privateCleanKb: 1000, privateDirtyKb: 25000 },
    { pid: 11, rssKb: 35000, pssKb: 25000, privateCleanKb: 500, privateDirtyKb: 20000 },
  ]);
  assert.equal(agg.rssSumRefused, true);
  assert.equal(agg.rssStatus, 'invalid');
  assert.equal(agg.totalRssKb, null);
  assert.equal(agg.totalPssKb, 55000);
  assert.equal(agg.totalUssKb, 46500);
});

test('startMetricsSampling detects PID reuse via field-22 starttime change and counts read errors', async () => {
  const makeStat = (ticks, starttime) =>
    `4242 (node) S 1 1 1 0 -1 4194560 100 0 0 0 ${ticks} 0 0 0 20 0 4 0 ${starttime} 1000000 500\n`;
  let tick = 0;
  const reader = async (path) => {
    if (path.endsWith('/smaps_rollup')) throw new Error('EACCES');
    if (tick === 0) {
      return path.endsWith('/status') ? 'VmRSS:\t   20480 kB\nVmHWM:\t   24576 kB\n' : makeStat(10, 55555);
    }
    if (tick === 1) {
      throw new Error('EIO');
    }
    return path.endsWith('/status') ? 'VmRSS:\t   10240 kB\n' : makeStat(5, 99999);
  };
  const sampler = startMetricsSampling(4242, 15, {
    platform: 'linux',
    readFileFn: async (p) => {
      const out = await reader(p);
      return out;
    },
  });
  await sampler.sampleOnce();
  tick = 1;
  await sampler.sampleOnce();
  tick = 2;
  await sampler.sampleOnce();
  sampler.stop();

  const meta = sampler.getMeta();
  assert.equal(meta.readErrors, 1);
  assert.equal(meta.pidReused, true);
  assert.equal(meta.status, 'invalid');
  assert.equal(meta.expectedStarttime, 55555);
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
  assert.equal(r.maxPauseMs, 3);
  assert.equal(r.totalPauseMs, 4);
  assert.equal(r.avgPauseMs, 2);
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
