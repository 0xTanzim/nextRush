import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { averageMetric } from '../../../scripts/bench-rotation.js';
import { reapStaleBenchmarkScopes } from '../../exec/crash-watchdog.js';
import { stopServer } from '../../exec/server.js';
import { computeAttributionSlice, parseProcStatCpus } from '../../measure/cpu-busy.js';
import { analyzeGcEvents } from '../../measure/metrics.js';
import { createTelemetryCoordinator } from '../../measure/telemetry-coordinator.js';

const SCOPE_UNIT = 'nextrush-bench-run1-server-123.scope';

test('stopServer fails closed when systemctl stop fails even with null cgroupDir', async () => {
  const res = await stopServer(
    { child: { pid: 123 }, scopeUnit: SCOPE_UNIT, cgroupDir: null },
    {
      killProcessGroup: async () => {},
      stopScopeUnit: () => ({ stopped: false, reason: 'stop_failed' }),
      isScopeUnitActive: () => false,
    }
  );
  assert.equal(res.cleanupVerified, false);
  assert.equal(res.reason, 'stop_failed');
});

test('stopServer falls back to isScopeUnitActive when cgroupDir is null', async () => {
  const activeRes = await stopServer(
    { child: { pid: 123 }, scopeUnit: SCOPE_UNIT, cgroupDir: null },
    {
      killProcessGroup: async () => {},
      stopScopeUnit: () => ({ stopped: true, reason: null }),
      isScopeUnitActive: () => true,
    }
  );
  assert.equal(activeRes.cleanupVerified, false);
  assert.equal(activeRes.reason, 'scope_still_active');

  const unverifiedRes = await stopServer(
    { child: { pid: 123 }, scopeUnit: SCOPE_UNIT, cgroupDir: null },
    {
      killProcessGroup: async () => {},
      stopScopeUnit: () => ({ stopped: true, reason: null }),
      isScopeUnitActive: () => null,
    }
  );
  assert.equal(unverifiedRes.cleanupVerified, false);
  assert.equal(unverifiedRes.reason, 'scope_state_unverified');

  const inactiveRes = await stopServer(
    { child: { pid: 123 }, scopeUnit: SCOPE_UNIT, cgroupDir: null },
    {
      killProcessGroup: async () => {},
      stopScopeUnit: () => ({ stopped: true, reason: null }),
      isScopeUnitActive: () => false,
    }
  );
  assert.equal(inactiveRes.cleanupVerified, true);
  assert.equal(inactiveRes.reason, null);
});

test('stopServer checks both stopRes.stopped and verifyScopeEmpty when cgroupDir is present', async () => {
  const stoppedButNotEmpty = await stopServer(
    { child: { pid: 123 }, scopeUnit: SCOPE_UNIT, cgroupDir: '/sys/fs/cgroup/fake' },
    {
      killProcessGroup: async () => {},
      stopScopeUnit: () => ({ stopped: true, reason: null }),
      verifyScopeEmpty: () => ({ empty: false, remainingPids: [456], reason: 'pids_still_present' }),
    }
  );
  assert.equal(stoppedButNotEmpty.cleanupVerified, false);
  assert.equal(stoppedButNotEmpty.reason, 'pids_still_present');

  const emptyButStopFailed = await stopServer(
    { child: { pid: 123 }, scopeUnit: SCOPE_UNIT, cgroupDir: '/sys/fs/cgroup/fake' },
    {
      killProcessGroup: async () => {},
      stopScopeUnit: () => ({ stopped: false, reason: 'stop_denied' }),
      verifyScopeEmpty: () => ({ empty: true, remainingPids: [], reason: null }),
    }
  );
  assert.equal(emptyButStopFailed.cleanupVerified, false);
  assert.equal(emptyButStopFailed.reason, 'stop_denied');
});

test('reapStaleBenchmarkScopes does not treat null bootId/starttime as live owner', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-reap-null-'));
  const leasePath = join(dir, 'run.lease.json');
  try {
    writeFileSync(
      leasePath,
      JSON.stringify({
        runId: 'run1',
        pid: 9999999,
        bootId: null,
        processStarttime: null,
        scopeUnits: [SCOPE_UNIT],
      })
    );
    const stopped = [];
    const res = reapStaleBenchmarkScopes({
      leasePath,
      currentBootId: null,
      listScopes: () => ({ status: 'measured', units: [SCOPE_UNIT] }),
      stopScope: (unit) => {
        stopped.push(unit);
        return { stopped: true, reason: null };
      },
      isScopeActive: () => false,
      readStarttime: () => null,
    });
    assert.deepEqual(stopped, [SCOPE_UNIT]);
    assert.equal(res.recovery?.cleanupStatus, 'verified');
    assert.equal(res.recovery?.actions?.[0]?.result, 'stopped_verified');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reapStaleBenchmarkScopes passes isScopeActive and skips reaping only when owner identity matches', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nr-reap-live-'));
  const leasePath = join(dir, 'run.lease.json');
  try {
    writeFileSync(
      leasePath,
      JSON.stringify({
        runId: 'run1',
        pid: 4242,
        bootId: 'boot-abc',
        processStarttime: 12345,
        scopeUnits: [SCOPE_UNIT],
      })
    );
    const stopped = [];
    const liveRes = reapStaleBenchmarkScopes({
      leasePath,
      currentBootId: 'boot-abc',
      listScopes: () => ({ status: 'measured', units: [SCOPE_UNIT] }),
      stopScope: (unit) => {
        stopped.push(unit);
        return { stopped: true, reason: null };
      },
      isScopeActive: () => false,
      readStarttime: () => 12345,
    });
    assert.deepEqual(stopped, []);
    assert.equal(liveRes.recovery, null);

    const activeRes = reapStaleBenchmarkScopes({
      leasePath,
      currentBootId: 'boot-abc',
      listScopes: () => ({ status: 'measured', units: [SCOPE_UNIT] }),
      stopScope: (unit) => {
        stopped.push(unit);
        return { stopped: true, reason: null };
      },
      isScopeActive: () => true,
      readStarttime: () => 99999,
    });
    assert.deepEqual(stopped, [SCOPE_UNIT]);
    assert.equal(activeRes.recovery?.cleanupStatus, 'cleanup_unverified');
    assert.equal(activeRes.recovery?.actions?.[0]?.reason, 'scope_still_active');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('telemetryCoordinator serializes concurrent sampleNow calls and returns null cpu stats when empty', async () => {
  let concurrent = 0;
  let maxConcurrent = 0;
  const coord = createTelemetryCoordinator({
    intervalMs: 1000,
    readers: {
      readHostTick: async () => {
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        await new Promise((r) => setTimeout(r, 15));
        concurrent -= 1;
        return { powerState: 'ac', powerStatus: 'measured' };
      },
    },
  });

  coord.beginPhase('empty');
  const emptyEnv = coord.endPhase();
  assert.deepEqual(emptyEnv.observerTickCpuUs, { avg: null, p99: null, max: null });

  coord.beginPhase('concurrent');
  await Promise.all([coord.sampleNow(), coord.sampleNow(), coord.sampleNow()]);
  const env = coord.endPhase();
  await coord.stopAndDrain();

  assert.equal(maxConcurrent, 1);
  assert.equal(env.coverage.sampleCount, 3);
  assert.equal(typeof env.observerTickCpuUs.avg, 'number');
});

test('telemetryCoordinator default host tick includes psi, packageTempC, and cpuFreqMhz fields', async () => {
  const coord = createTelemetryCoordinator({ intervalMs: 1000 });
  coord.beginPhase('default-tick');
  const sample = await coord.sampleNow();
  coord.endPhase();
  await coord.stopAndDrain();

  assert.ok('powerState' in sample);
  assert.ok('powerStatus' in sample);
  assert.ok('psi' in sample);
  assert.ok('packageTempC' in sample);
  assert.ok('cpuFreqMhz' in sample);
});

test('computeAttributionSlice rejects negative self delta on non-disjoint CPU sets', () => {
  const prevHost = parseProcStatCpus('cpu0 1000 0 0 1000 0 0 0 0\n');
  const nextHost = parseProcStatCpus('cpu0 1050 0 0 1050 0 0 0 0\n');

  const negServer = computeAttributionSlice({
    prevHost,
    nextHost,
    clientCpus: [0],
    serverCpus: [0],
    driverSelfDeltaUs: 1000,
    serverSelfDeltaUs: -100,
    dtUs: 1000,
  });
  assert.equal(negServer.serverSelfCpuPct.status, 'invalid');
  assert.equal(negServer.sharedBenchmarkForeignCpuPct.status, 'invalid');
  assert.equal(negServer.sharedBenchmarkForeignCpuPct.value, null);

  const negDriver = computeAttributionSlice({
    prevHost,
    nextHost,
    clientCpus: [0],
    serverCpus: [0],
    driverSelfDeltaUs: -10,
    serverSelfDeltaUs: 500,
    dtUs: 1000,
  });
  assert.equal(negDriver.driverSelfCpuPct.status, 'invalid');
  assert.equal(negDriver.sharedBenchmarkForeignCpuPct.status, 'invalid');
  assert.equal(negDriver.sharedBenchmarkForeignCpuPct.value, null);
});

test('analyzeGcEvents returns finite numbers so averageMetric preserves non-empty GC pauses', () => {
  const gc1 = analyzeGcEvents([
    { type: 'Scavenge', pauseMs: 12.34 },
    { type: 'Mark-Compact', pauseMs: 4.56 },
  ]);
  const gc2 = analyzeGcEvents([{ type: 'Scavenge', pauseMs: 8 }]);
  assert.equal(typeof gc1.totalPauseMs, 'number');
  assert.equal(typeof gc1.maxPauseMs, 'number');
  assert.equal(typeof gc1.avgPauseMs, 'number');
  assert.equal(gc1.totalPauseMs, 16.9);
  assert.equal(gc1.maxPauseMs, 12.34);
  assert.equal(gc1.avgPauseMs, 8.45);

  const avg = averageMetric([{ gc: gc1 }, { gc: gc2 }], 'gc');
  assert.equal(avg.maxPauseMs, 12.34);
  assert.equal(avg.totalPauseMs, 12.45);
});

test('driver .run() adapters forward onSpawn and abortSignal (plus oha sloMs/successStatuses)', () => {
  const wrkSrc = readFileSync(new URL('../../drivers/wrk.js', import.meta.url), 'utf8');
  const ohaSrc = readFileSync(new URL('../../drivers/oha.js', import.meta.url), 'utf8');
  const wrk2Src = readFileSync(new URL('../../drivers/wrk2.js', import.meta.url), 'utf8');

  const wrkRun = wrkSrc.slice(wrkSrc.indexOf('export const wrkDriver'));
  assert.match(wrkRun, /onSpawn:\s*opts\.onSpawn\s*\?\?\s*null/);
  assert.match(wrkRun, /abortSignal:\s*opts\.abortSignal\s*\?\?\s*null/);

  const ohaRun = ohaSrc.slice(ohaSrc.indexOf('export const ohaDriver'));
  assert.match(ohaRun, /sloMs:\s*opts\.sloMs\s*\?\?\s*null/);
  assert.match(ohaRun, /successStatuses:\s*opts\.successStatuses\s*\?\?\s*null/);
  assert.match(ohaRun, /onSpawn:\s*opts\.onSpawn\s*\?\?\s*null/);
  assert.match(ohaRun, /abortSignal:\s*opts\.abortSignal\s*\?\?\s*null/);

  const wrk2Run = wrk2Src.slice(wrk2Src.indexOf('export const wrk2Driver'));
  assert.match(wrk2Run, /onSpawn:\s*opts\.onSpawn\s*\?\?\s*null/);
  assert.match(wrk2Run, /abortSignal:\s*opts\.abortSignal\s*\?\?\s*null/);
});
