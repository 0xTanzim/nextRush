import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runBenchmark } from '../../measure/bench-exec.js';
import { MAX_CLIENT_CPU_BUSY_PCT, cpuBusyPct, parseProcStatCpus, startCpuWindow } from '../../measure/cpu-busy.js';
import { DRIVER_REGISTRY, registerDriver } from '../../drivers/index.js';
import { derivePublishable } from '../../gates/publishable.js';
import { makePublishableConfig } from '../gates/publishable-fixtures.js';

const stat = (rows) =>
  [
    'cpu  1 1 1 1 1 1 1 1 0 0',
    ...Object.entries(rows).map(
      ([cpu, [user, system, idle, iowait = 0, steal = 0]]) =>
        `cpu${cpu} ${user} 0 ${system} ${idle} ${iowait} 0 0 ${steal} 0 0`
    ),
    'intr 5 6 7',
  ].join('\n');

test('parseProcStatCpus reads per-CPU busy and total ticks and ignores the aggregate and other lines', () => {
  const cpus = parseProcStatCpus(stat({ 1: [10, 5, 80, 5], 2: [0, 0, 100] }));
  assert.deepEqual([...cpus.keys()], [1, 2]);
  assert.deepEqual(cpus.get(1), { busy: 15, total: 100, steal: 0 });
  assert.deepEqual(cpus.get(2), { busy: 0, total: 100, steal: 0 });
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
  assert.deepEqual(window.stop(), { cpus: [1, 2], busyPct: 40, stealPct: 0 });
});

test('startCpuWindow reports steal percentage over the window', () => {
  const reads = [stat({ 1: [0, 0, 0, 0, 0] }), stat({ 1: [40, 0, 50, 0, 10] })];
  const window = startCpuWindow([1], { read: () => reads.shift() });
  const stopped = window.stop();
  assert.equal(stopped.busyPct, 50);
  assert.equal(stopped.stealPct, 10);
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
  assert.deepEqual(result.clientCpu, { cpus: [1], busyPct: 25, stealPct: 0 });
});

test('runBenchmark records nothing when the client is not pinned, so there is no CPU to attribute', async () => {
  registerFake({ rps: 5 });
  const result = await runBenchmark('fake-sat', { url: 'http://x', connections: 1, threads: 1, duration: '1s', scenario: {} });
  assert.equal('clientCpu' in result, false);
});

const cellsWith = (runs) => ({ 'raw-node': { scenarios: { 'hello-world': { concurrencyResults: { 64: { runs } } } } } });
const run = (busyPct, stealPct) => ({
  errors: { timeout: 0 },
  clientCpu:
    busyPct === undefined
      ? undefined
      : { cpus: [1, 2], busyPct, ...(stealPct === undefined ? {} : { stealPct }) },
});

test('a run with steal above the ceiling is excluded like saturation', () => {
  const outcome = derivePublishable(
    makePublishableConfig({ clientPinCores: '1,2' }),
    cellsWith([run(30, 0.5), run(30, 5)])
  );
  assert.equal(outcome.publishable, true);
  assert.equal(outcome.saturatedExcludedRuns, 1);
});

test('a saturated run is excluded per cell while clean runs keep the cell publishable', () => {
  const outcome = derivePublishable(makePublishableConfig({ clientPinCores: '1,2' }), cellsWith([run(40), run(MAX_CLIENT_CPU_BUSY_PCT + 1)]));
  assert.equal(outcome.publishable, true);
  assert.equal(outcome.saturatedExcludedRuns, 1);
});

test('a cell whose every run is saturated is not publishable and names the cell', () => {
  const outcome = derivePublishable(
    makePublishableConfig({ clientPinCores: '1,2' }),
    cellsWith([run(MAX_CLIENT_CPU_BUSY_PCT + 5), run(MAX_CLIENT_CPU_BUSY_PCT + 9)])
  );
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /client CPU/);
  assert.match(outcome.reason, /hello-world/);
});

test('a pinned run with no client CPU recorded fails closed', () => {
  const outcome = derivePublishable(makePublishableConfig({ clientPinCores: '1,2' }), cellsWith([run(undefined)]));
  assert.equal(outcome.publishable, false);
  assert.match(outcome.reason, /client CPU/);
});

test('a pinned run whose client stayed under the ceiling is publishable', () => {
  const outcome = derivePublishable(makePublishableConfig({ clientPinCores: '1,2' }), cellsWith([run(30), run(MAX_CLIENT_CPU_BUSY_PCT)]));
  assert.equal(outcome.publishable, true);
});

test('an unpinned run has no client CPU to check, so this rule does not apply', () => {
  const outcome = derivePublishable(makePublishableConfig(), cellsWith([run(undefined)]));
  assert.equal(outcome.publishable, true);
});

test.after(() => {
  delete DRIVER_REGISTRY['fake-sat'];
});
