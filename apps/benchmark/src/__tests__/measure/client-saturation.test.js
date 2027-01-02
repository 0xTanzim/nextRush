import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runBenchmark } from '../../measure/bench-exec.js';
import {
  MAX_CLIENT_CPU_BUSY_PCT,
  cpuBusyPct,
  parseProcStatCpus,
  startCpuWindow,
  startInterferenceWindow,
} from '../../measure/cpu-busy.js';
import { DRIVER_REGISTRY, registerDriver } from '../../drivers/index.js';
import { derivePublishable } from '../../gates/publishable.js';
import { makePublishableConfig } from '../gates/publishable-fixtures.js';

const stat = (rows) =>
  [
    'cpu  1 1 1 1 1 1 1 1 0 0',
    ...Object.entries(rows).map(([cpu, [user, system, idle, iowait = 0]]) => `cpu${cpu} ${user} 0 ${system} ${idle} ${iowait} 0 0 0 0 0`),
    'intr 5 6 7',
  ].join('\n');

test('parseProcStatCpus reads per-CPU busy and total ticks and ignores the aggregate and other lines', () => {
  const cpus = parseProcStatCpus(stat({ 1: [10, 5, 80, 5], 2: [0, 0, 100] }));
  assert.deepEqual([...cpus.keys()], [1, 2]);
  assert.deepEqual(cpus.get(1), { busy: 15, total: 100, iowait: 5, irq: 0, softirq: 0, steal: 0 });
  assert.deepEqual(cpus.get(2), { busy: 0, total: 100, iowait: 0, irq: 0, softirq: 0, steal: 0 });
});

test('cpuBusyPct averages busy over total across the requested CPUs only', () => {
  const before = parseProcStatCpus(stat({ 1: [0, 0, 0], 2: [0, 0, 0], 3: [0, 0, 0] }));
  const after = parseProcStatCpus(stat({ 1: [50, 0, 50], 2: [10, 0, 90], 3: [100, 0, 0] }));
  assert.equal(cpuBusyPct(before, after, [1, 2]), 30);
  assert.equal(cpuBusyPct(before, after, [3]), 100);
});

test('cpuBusyPct is null when no tick elapsed or a CPU is missing, never a made-up number', () => {
  const same = parseProcStatCpus(stat({ 1: [5, 5, 5] }));
  assert.equal(cpuBusyPct(same, same, [1]), null);
  assert.equal(cpuBusyPct(same, parseProcStatCpus(stat({ 1: [6, 5, 5] })), [9]), null);
});

test('startCpuWindow reports the busy percentage of the pinned client CPUs over the window', () => {
  const reads = [stat({ 1: [0, 0, 0], 2: [0, 0, 0] }), stat({ 1: [60, 0, 40], 2: [20, 0, 80] })];
  const window = startCpuWindow([1, 2], { read: () => reads.shift() });
  assert.deepEqual(window.stop(), { cpus: [1, 2], busyPct: 40 });
});

test('startCpuWindow is inert when /proc/stat cannot be read', () => {
  const window = startCpuWindow([1], { read: () => null });
  assert.equal(window.stop(), null);
});

test('the saturation ceiling is the repo guideline value', () => {
  assert.equal(MAX_CLIENT_CPU_BUSY_PCT, 70);
});

function registerFake(result) {
  registerDriver({ id: 'fake-sat', isAvailable: () => true, getVersion: () => 't', async run() { return { ...result }; } }, { replace: true });
}

test('runBenchmark attaches the client CPU window when the client is pinned', async () => {
  registerFake({ rps: 5 });
  const reads = [stat({ 1: [0, 0, 0] }), stat({ 1: [25, 0, 75] })];
  const result = await runBenchmark('fake-sat', { url: 'http://x', connections: 1, threads: 1, duration: '1s', scenario: {}, clientPinCores: '1', readCpuStat: () => reads.shift() });
  assert.deepEqual(result.clientCpu, { cpus: [1], busyPct: 25 });
});

test('runBenchmark records nothing when the client is not pinned, so there is no CPU to attribute', async () => {
  registerFake({ rps: 5 });
  const result = await runBenchmark('fake-sat', { url: 'http://x', connections: 1, threads: 1, duration: '1s', scenario: {} });
  assert.equal('clientCpu' in result, false);
});

test('runBenchmark samples all logical CPUs on a dedicated two-machine client when sampleAllClientCpus is true', async () => {
  const os = await import('node:os');
  const cpuCount = os.default.cpus().length;
  const expectedCpus = Array.from({ length: cpuCount }, (_, i) => i);
  const zero = Object.fromEntries(expectedCpus.map((c) => [c, [0, 0, 0]]));
  const busy = Object.fromEntries(expectedCpus.map((c) => [c, [30, 0, 70]]));
  registerFake({ rps: 5 });
  const reads = [stat(zero), stat(busy)];
  const result = await runBenchmark('fake-sat', {
    url: 'http://x',
    connections: 1,
    threads: 1,
    duration: '1s',
    scenario: {},
    clientPinCores: null,
    sampleAllClientCpus: true,
    readCpuStat: () => reads.shift(),
  });
  assert.deepEqual(result.clientCpu, { cpus: expectedCpus, busyPct: 30 });
});

const cellsWith = (runs) => ({
  'raw-node': {
    scenarios: {
      'hello-world': {
        concurrencyResults: {
          64: { stats: { mean: 10000 }, validRuns: runs.length, runs },
        },
      },
    },
  },
});
const run = (busyPct) => ({ rps: 10000, errors: { timeout: 0 }, clientCpu: busyPct === undefined ? undefined : { cpus: [1, 2], busyPct } });

test('a pinned run whose client was saturated is not publishable', () => {
  const outcome = derivePublishable(
    makePublishableConfig({ clientPinCores: '1,2', runs: 2 }),
    cellsWith([run(40), run(MAX_CLIENT_CPU_BUSY_PCT + 1)])
  );
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /client CPU|run/i);
  const runs8 = Array.from({ length: 8 }, (_, i) => run(i === 7 ? MAX_CLIENT_CPU_BUSY_PCT + 1 : 40));
  const outcome8 = derivePublishable(
    makePublishableConfig({ clientPinCores: '1,2', runs: 8 }),
    cellsWith(runs8)
  );
  assert.equal(outcome8.publishable, false);
  assert.match(outcome8.reason, /client CPU/);
  assert.match(outcome8.reason, /hello-world/);
});

test('a pinned run with no client CPU recorded fails closed', () => {
  const outcome = derivePublishable(
    makePublishableConfig({ clientPinCores: '1,2', runs: 8 }),
    cellsWith(Array.from({ length: 8 }, () => run(undefined)))
  );
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /client CPU/);
});

test('a pinned run whose client stayed under the ceiling is publishable', () => {
  const outcome = derivePublishable(
    makePublishableConfig({ clientPinCores: '1,2', runs: 8 }),
    cellsWith(Array.from({ length: 8 }, (_, i) => run(i === 7 ? MAX_CLIENT_CPU_BUSY_PCT - 1 : 35)))
  );
  assert.equal(outcome.publishable, true);

  const atCeiling = derivePublishable(
    makePublishableConfig({ clientPinCores: '1,2', runs: 8 }),
    cellsWith(Array.from({ length: 8 }, (_, i) => run(i === 7 ? MAX_CLIENT_CPU_BUSY_PCT : 35)))
  );
  assert.equal(atCeiling.publishable, false);
  assert.match(atCeiling.reason, /client CPU/);
});

test('an unpinned run with no client CPU recorded also fails closed', () => {
  const outcome = derivePublishable(
    makePublishableConfig({ runs: 8 }),
    cellsWith(Array.from({ length: 8 }, () => run(undefined)))
  );
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /client CPU/);
});

test('startInterferenceWindow flags single-core client saturation even when multi-core average is under 70%', () => {
  const reads = [
    stat({ 1: [0, 0, 0], 2: [0, 0, 0], 5: [0, 0, 0], 6: [0, 0, 0], 3: [0, 0, 0] }),
    stat({ 1: [92, 0, 8], 2: [20, 0, 80], 5: [40, 0, 60], 6: [2, 0, 98], 3: [50, 0, 50] }),
    stat({ 1: [112, 0, 88], 2: [40, 0, 160], 5: [42, 0, 158], 6: [4, 0, 196], 3: [100, 0, 100] }),
  ];
  const win = startInterferenceWindow(
    { clientCpus: [1, 2], clientSiblingCpus: [5, 6], serverCpus: [3] },
    { read: () => reads.shift(), sampleIntervalMs: 0 }
  );
  win.sampleNow();
  const res = win.stop();
  assert.equal(res.clientCpuPct, 38);
  assert.equal(res.clientMaxSingleCpuPct, 92);
  assert.equal(res.smtSiblingPeakPct, 40);
  assert.equal(res.saturated, true, '92% peak on CPU1 must mark client saturated despite 38% average');
  assert.equal(res.noisy, true, '40% peak on sibling CPU5 must mark noisy');
  assert.equal(res.intervalCount, 2);
});

test.after(() => {
  delete DRIVER_REGISTRY['fake-sat'];
});
