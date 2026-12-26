import assert from 'node:assert/strict';
import { test } from 'node:test';

import { METRIC_STATUS } from '../../core/metric-status.js';
import { classifyEvidenceTier } from '../../gates/evidence-contract.js';
import { computeAttributionSlice, cpuBusyPct, parseProcStatCpus } from '../../measure/cpu-busy.js';

function makeProcStat(rows) {
  return rows
    .map(
      ({ cpu, user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0 }) =>
        `cpu${cpu} ${user} ${nice} ${system} ${idle} ${iowait} ${irq} ${softirq} ${steal}`
    )
    .join('\n');
}

test('cpuBusyPct rejects negative deltas and busy > total', () => {
  const before = parseProcStatCpus(makeProcStat([{ cpu: 0, user: 100, idle: 100 }]));
  const negAfter = parseProcStatCpus(makeProcStat([{ cpu: 0, user: 90, idle: 120 }]));
  assert.equal(cpuBusyPct(before, negAfter, [0]), null);
});

test('computeAttributionSlice separates low driver + high foreign from high driver + low foreign', () => {
  // 1s interval (1_000_000 us), client pin = [2,3] (2 cores), server pin = [6,7] (2 cores)
  const prev = parseProcStatCpus(
    makeProcStat([
      { cpu: 2, user: 0, idle: 0 },
      { cpu: 3, user: 0, idle: 0 },
      { cpu: 6, user: 0, idle: 0 },
      { cpu: 7, user: 0, idle: 0 },
    ])
  );
  // Core 2 is 100% busy (100/100 ticks), core 3 is 10% busy -> 1.1 host busy cores on client set
  // Server cores 6,7 are 90% and 90% busy -> 1.8 host busy cores on server set
  const next = parseProcStatCpus(
    makeProcStat([
      { cpu: 2, user: 100, idle: 0 },
      { cpu: 3, user: 10, idle: 90 },
      { cpu: 6, user: 90, idle: 10 },
      { cpu: 7, user: 90, idle: 10 },
    ])
  );

  // Case A: low driver self (0.1 cores = 100_000 us), server self (1.8 cores = 1_800_000 us)
  const lowDriver = computeAttributionSlice({
    prevHost: prev,
    nextHost: next,
    clientCpus: [2, 3],
    serverCpus: [6, 7],
    driverSelfDeltaUs: 100_000,
    serverSelfDeltaUs: 1_800_000,
    dtUs: 1_000_000,
  });
  assert.equal(lowDriver.driverSelfCpuCores.value, 0.1);
  assert.equal(lowDriver.driverSelfCpuPct.value, 5);
  assert.equal(lowDriver.clientForeignCpuCores.status, METRIC_STATUS.MEASURED);
  assert.equal(lowDriver.clientForeignCpuCores.value, 1);
  assert.equal(lowDriver.clientMaxSingleCpuPct.value, 100);
  assert.equal(lowDriver.serverSelfCpuCores.value, 1.8);
  assert.equal(lowDriver.serverForeignCpuCores.value, 0);

  // Case B: high driver self (1.1 cores = 1_100_000 us) -> foreign = 0
  const highDriver = computeAttributionSlice({
    prevHost: prev,
    nextHost: next,
    clientCpus: [2, 3],
    serverCpus: [6, 7],
    driverSelfDeltaUs: 1_100_000,
    serverSelfDeltaUs: 1_800_000,
    dtUs: 1_000_000,
  });
  assert.equal(highDriver.driverSelfCpuCores.value, 1.1);
  assert.equal(highDriver.clientForeignCpuCores.value, 0);
});

test('non-disjoint CPU sets return unavailable per-role foreign CPU and compute sharedBenchmarkForeignCpuPct', () => {
  const prev = parseProcStatCpus(makeProcStat([{ cpu: 0, user: 0, idle: 0 }, { cpu: 1, user: 0, idle: 0 }]));
  const next = parseProcStatCpus(makeProcStat([{ cpu: 0, user: 80, idle: 20 }, { cpu: 1, user: 80, idle: 20 }]));
  const slice = computeAttributionSlice({
    prevHost: prev,
    nextHost: next,
    clientCpus: [0, 1],
    serverCpus: [0, 1],
    driverSelfDeltaUs: 600_000,
    serverSelfDeltaUs: 600_000,
    dtUs: 1_000_000,
  });
  assert.equal(slice.clientForeignCpuPct.status, METRIC_STATUS.UNAVAILABLE);
  assert.equal(slice.serverForeignCpuPct.status, METRIC_STATUS.UNAVAILABLE);
  assert.equal(slice.sharedBenchmarkForeignCpuPct.status, METRIC_STATUS.MEASURED);
  assert.equal(slice.sharedBenchmarkForeignCpuPct.value, 20);
});

test('jitter guard clamps small negative skew audit-visibly and invalidates large negative skew', () => {
  const prev = parseProcStatCpus(makeProcStat([{ cpu: 2, user: 0, idle: 0 }, { cpu: 3, user: 0, idle: 0 }]));
  const next = parseProcStatCpus(makeProcStat([{ cpu: 2, user: 50, idle: 50 }, { cpu: 3, user: 50, idle: 50 }]));

  // host busy = 1.0 core (50%). driver self = 1.03 cores (51.5%) -> raw = -1.5% (within 2.0% tolerance)
  const smallSkew = computeAttributionSlice({
    prevHost: prev,
    nextHost: next,
    clientCpus: [2, 3],
    driverSelfDeltaUs: 1_030_000,
    dtUs: 1_000_000,
  });
  assert.equal(smallSkew.clientForeignCpuPct.status, METRIC_STATUS.MEASURED);
  assert.equal(smallSkew.clientForeignCpuPct.value, 0);
  assert.equal(smallSkew.clientForeignCpuPct.quantizationClamped, true);
  assert.equal(smallSkew.clientForeignCpuPct.rawUnclampedPct, -1.5);

  // host busy = 1.0 core (50%). driver self = 1.1 cores (55%) -> raw = -5.0% (beyond 2.0% tolerance)
  const bigSkew = computeAttributionSlice({
    prevHost: prev,
    nextHost: next,
    clientCpus: [2, 3],
    driverSelfDeltaUs: 1_100_000,
    dtUs: 1_000_000,
  });
  assert.equal(bigSkew.clientForeignCpuPct.status, METRIC_STATUS.INVALID);
  assert.equal(bigSkew.clientForeignCpuPct.value, null);
});

test('observer subtraction runs only when observerCpus is a subset of target set', () => {
  const prev = parseProcStatCpus(makeProcStat([{ cpu: 0, user: 0, idle: 0 }, { cpu: 1, user: 0, idle: 0 }]));
  const next = parseProcStatCpus(makeProcStat([{ cpu: 0, user: 50, idle: 50 }, { cpu: 1, user: 50, idle: 50 }]));

  // Partial overlap: observer on [1, 2], client on [0, 1] -> must NOT subtract full observerUsec
  const partial = computeAttributionSlice({
    prevHost: prev,
    nextHost: next,
    clientCpus: [0, 1],
    observerCpus: [1, 2],
    driverSelfDeltaUs: 500_000,
    observerSelfDeltaUs: 300_000,
    dtUs: 1_000_000,
  });
  assert.equal(partial.observerOverlapAmbiguous, true);
  assert.equal(partial.clientForeignCpuCores.value, 0.5);

  // Full subset: observer on [0], client on [0, 1] -> subtract observerUsec cleanly
  const subset = computeAttributionSlice({
    prevHost: prev,
    nextHost: next,
    clientCpus: [0, 1],
    observerCpus: [0],
    driverSelfDeltaUs: 500_000,
    observerSelfDeltaUs: 200_000,
    dtUs: 1_000_000,
  });
  assert.equal(subset.observerOverlapAmbiguous, false);
  assert.equal(subset.clientForeignCpuCores.value, 0.3);
});

test('classifyEvidenceTier flags server foreign CPU contention separately from SMT sibling noise', () => {
  const res = classifyEvidenceTier({
    passesRun: ['wire'],
    durationSec: 30,
    warmupSec: 15,
    clientCpuPeaks: [40],
    serverForeignCpuCoresPeaks: [0.6],
    hostLoadAvg: 0.5,
    logicalCpus: 8,
    mode: 'ci',
  });
  assert.equal(res.tier, 'INVALID');
  assert.ok(res.reasons.some((r) => /server foreign CPU contention/i.test(r)));
});
