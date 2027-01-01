import assert from 'node:assert/strict';
import { test } from 'node:test';

import { METRIC_STATUS } from '../../core/metric-status.js';
import {
  readBoottimeMs,
  readPowerSupplyState,
  readPsiSnapshot,
  summarizeHostTelemetryDelta,
} from '../../exec/host-telemetry.js';
import {
  aggregateProcessTreeMemory,
  analyzeCpuSamples,
  analyzeGcEvents,
} from '../../measure/metrics.js';
import { createTelemetryCoordinator } from '../../measure/telemetry-coordinator.js';
import { parseSmapsRollup } from '../../measure/xray-parsers.js';

test('readPsiSnapshot includes /proc/pressure/io alongside cpu and memory', () => {
  const samplePsi = (avg) => `some avg10=${avg} avg60=0.00 avg300=0.00 total=100000\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=20000\n`;
  const snap = readPsiSnapshot({
    readFile: (path) => {
      if (path === '/proc/pressure/cpu') return samplePsi('1.00');
      if (path === '/proc/pressure/memory') return samplePsi('0.50');
      if (path === '/proc/pressure/io') return samplePsi('2.50');
      throw new Error('ENOENT');
    },
  });
  assert.ok(snap.cpu);
  assert.ok(snap.memory);
  assert.ok(snap.io);
  const delta = summarizeHostTelemetryDelta(
    { psi: { cpu: snap.cpu, memory: snap.memory, io: snap.io } },
    {
      psi: {
        cpu: { some: { totalUs: 200000 }, full: { totalUs: 20000 } },
        memory: { some: { totalUs: 100000 }, full: { totalUs: 20000 } },
        io: { some: { totalUs: 300000 }, full: { totalUs: 40000 } },
      },
    },
    1000
  );
  assert.equal(delta.psiIo.somePct, 20);
});

test('readPowerSupplyState uses mains-first AC detection and marks missing sensors unavailable', () => {
  const ac = readPowerSupplyState({
    powerRoot: '/sys/class/power_supply',
    readdir: () => ['AC0', 'BAT0'],
    readFile: (path) => {
      if (path === '/sys/class/power_supply/AC0/type') return 'Mains\n';
      if (path === '/sys/class/power_supply/AC0/online') return '1\n';
      if (path === '/sys/class/power_supply/BAT0/type') return 'Battery\n';
      if (path === '/sys/class/power_supply/BAT0/status') return 'Not charging\n';
      if (path === '/sys/class/power_supply/BAT0/capacity') return '99\n';
      throw new Error('ENOENT');
    },
  });
  assert.equal(ac.status, METRIC_STATUS.MEASURED);
  assert.equal(ac.value, 'ac');
  assert.equal(ac.mainsOnline, true);
  assert.equal(ac.batteryStatus, 'Not charging');
  assert.equal(ac.batteryCapacityPct, 99);

  const missing = readPowerSupplyState({
    powerRoot: '/sys/class/power_supply',
    readdir: () => {
      throw new Error('ENOENT');
    },
  });
  assert.equal(missing.status, METRIC_STATUS.UNAVAILABLE);
  assert.equal(missing.value, null);
});

test('readBoottimeMs parses /proc/uptime seconds into milliseconds', () => {
  const ms = readBoottimeMs({ readFile: () => '1234.56 9876.54\n' });
  assert.equal(ms, 1234560);
  assert.equal(readBoottimeMs({ readFile: () => { throw new Error('ENOENT'); } }), null);
});

test('telemetry coordinator keeps observerCount=1, isolates mid-cell event, throttles smaps, and caps ring buffer', async () => {
  let mono = 0;
  let boot = 1000;
  let smapsReads = 0;
  let hostLoadSpike = false;

  const coordinator = createTelemetryCoordinator({
    serverPid: 1234,
    intervalMs: 500,
    smapsIntervalMs: 2000,
    maxSamplesPerPhase: 5,
    mode: 'controlled',
    placementStrength: 'cgroup_contained',
    clocks: {
      wallMs: () => 1_700_000_000_000 + mono,
      monoMs: () => mono,
      bootMs: () => boot,
    },
    readers: {
      readHostTick: () => ({
        packageTempC: hostLoadSpike ? 90 : 55,
        psiCpuSomePct: hostLoadSpike ? 12 : 0.2,
        psiMemorySomePct: 0,
        psiIoSomePct: 0,
        powerState: 'ac',
      }),
      readSmaps: () => {
        smapsReads += 1;
        return { rssKb: 4096, pssKb: 3000, ussKb: 2000 };
      },
    },
  });

  // Warmup spike must NOT invalidate measured cell 1
  coordinator.beginPhase('warmup');
  hostLoadSpike = true;
  await coordinator.sampleNow();
  mono += 500; boot += 500;
  await coordinator.sampleNow();
  coordinator.endPhase();

  hostLoadSpike = false;
  coordinator.beginCell('cell-1', { frameworkId: 'nextrush-node', scenarioId: 'hello-world', connections: 64 });
  for (let i = 0; i < 8; i++) {
    mono += 500; boot += 500;
    await coordinator.sampleNow();
  }
  const cell1 = await coordinator.endCell('cell-1');

  // Cell 2 gets sustained spike -> INVALID_CONTAMINATED
  coordinator.beginCell('cell-2', { frameworkId: 'nextrush-node', scenarioId: 'hello-world', connections: 256 });
  hostLoadSpike = true;
  for (let i = 0; i < 5; i++) {
    mono += 500; boot += 500;
    await coordinator.sampleNow();
  }
  const cell2 = await coordinator.endCell('cell-2');
  await coordinator.stopAndDrain();

  assert.equal(cell1.coverage.observerCountForServerPid, 1);
  assert.equal(cell1.validity.status, 'VALID');
  assert.equal(cell1.rawSamples.length, 5); // capped at maxSamplesPerPhase
  assert.ok(cell1.coverage.sampleCount >= 8);
  assert.equal(cell2.validity.status, 'INVALID_CONTAMINATED');
  assert.ok(smapsReads < 12, `expected smaps throttling, got ${smapsReads} reads`);
});

test('parseSmapsRollup returns null for missing Swap instead of 0', () => {
  const parsed = parseSmapsRollup('Rss: 100 kB\nPss: 80 kB\nPrivate_Clean: 10 kB\nPrivate_Dirty: 70 kB\n');
  assert.equal(parsed.swapKb, null);
});

test('aggregateProcessTreeMemory refuses silent partial PSS/USS sums', () => {
  const res = aggregateProcessTreeMemory([
    { pid: 1, rssKb: 100, pssKb: 80, ussKb: 60 },
    { pid: 2, rssKb: 120, pssKb: null, ussKb: 70 },
  ]);
  assert.equal(res.rssSumRefused, true);
  assert.equal(res.pssStatus, METRIC_STATUS.UNAVAILABLE);
  assert.equal(res.totalPssKb, null);
  assert.equal(res.details.partialPssSumKb, 80);
  assert.deepEqual(res.details.missingPssPids, [2]);
});

test('analyzeCpuSamples flags negative dTicks invalid and analyzeGcEvents reports not_requested when disabled', () => {
  const cpu = analyzeCpuSamples([
    { monotonicMs: 0, cpuTicks: 100 },
    { monotonicMs: 1000, cpuTicks: 50 },
  ], 100);
  assert.equal(cpu.status, METRIC_STATUS.INVALID);
  assert.equal(cpu.cpuAvgPct, null);

  const gcOff = analyzeGcEvents([], { enabled: false });
  assert.equal(gcOff.status, METRIC_STATUS.NOT_REQUESTED);
  assert.equal(gcOff.count, null);
});
