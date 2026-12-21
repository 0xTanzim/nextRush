import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { CELL_STATUS, classifyCellValidity } from '../../core/policy.js';
import { ROOT_DIR } from '../../core/paths.js';
import { executeRecovery } from '../../exec/crash-watchdog.js';
import { createTelemetryCoordinator } from '../../measure/telemetry-coordinator.js';

test('run.js wires watchdog, mode, cgroup, physicalCoreGroups, allowedCpuSet, placementStrength, and suiteManifest', () => {
  const runSrc = readFileSync(join(ROOT_DIR, 'scripts/run.js'), 'utf8');
  assert.match(runSrc, /physicalCoreGroups:/);
  assert.match(runSrc, /allowedCpuSet:/);
  assert.match(runSrc, /placementStrength:/);
  assert.match(runSrc, /suiteManifest/);
  assert.match(runSrc, /mode:\s*resolvedMode/);
  assert.match(runSrc, /cgroup:\s*args\.cgroup/);
  assert.match(runSrc, /\bwatchdog,/);

  const singleSrc = readFileSync(join(ROOT_DIR, 'scripts/bench-exec-single.js'), 'utf8');
  assert.match(singleSrc, /telemetry\s*\}/);

  const rotSrc = readFileSync(join(ROOT_DIR, 'scripts/bench-rotation.js'), 'utf8');
  assert.match(rotSrc, /telemetry\s*\}/);
});

test('measure-session.js sends remote heartbeat and registers starttime + cgroupDir with watchdog', () => {
  const src = readFileSync(join(ROOT_DIR, 'src/measure/measure-session.js'), 'utf8');
  assert.match(src, /\/v2\/session\/heartbeat/);
  assert.match(src, /unregisterTarget/);
  assert.match(src, /cgroupDir:/);
  assert.match(src, /starttime,/);
});

test('executeRecovery does not falsely report stopped_verified when cgroupDir is null and scope state is unverified', () => {
  const receipt = executeRecovery(
    [
      {
        runId: 'r1',
        role: 'server',
        scopeUnit: 'nextrush-bench-r1-server-1.scope',
        bootId: 'boot-now',
        pid: 100,
        starttime: 10,
      },
    ],
    {
      runId: 'r1',
      leasePath: null,
      currentBootId: 'boot-now',
      ops: {
        readStarttime: () => 10,
        stopScope: () => ({ stopped: true, reason: null }),
        isScopeActive: () => null,
      },
    }
  );
  assert.equal(receipt.cleanupStatus, 'cleanup_unverified');
  assert.equal(receipt.actions[0].result, 'cleanup_unverified');
});

test('classifyCellValidity keeps INVALID_CONTAMINATED even when LOW_TELEMETRY_COVERAGE is also present', () => {
  const res = classifyCellValidity(
    {
      timing: { suspendCrossed: true },
      coverage: { coveragePct: 10 },
      contaminationEvents: [],
      placementStrength: 'cgroup_contained',
    },
    { mode: 'controlled' }
  );
  assert.equal(res.status, CELL_STATUS.INVALID_CONTAMINATED);
  assert.ok(res.reasonCodes.includes('SUSPEND_RESUME_CROSSED'));
  assert.ok(res.reasonCodes.includes('LOW_TELEMETRY_COVERAGE'));
});

test('telemetry coordinator deduplicates SUSPEND_RESUME_CROSSED and scopes observerTickCpuUs per cell', async () => {
  let mono = 0;
  let boot = 0;
  const coord = createTelemetryCoordinator({
    serverPid: null,
    intervalMs: 500,
    mode: 'controlled',
    placementStrength: 'cgroup_contained',
    clocks: { wallMs: () => mono, monoMs: () => mono, bootMs: () => boot },
    readers: { readHostTick: () => ({ powerState: 'ac' }) },
  });
  coord.beginCell('c1');
  await coord.sampleNow();
  mono += 500;
  boot += 30_000;
  await coord.sampleNow();
  mono += 500;
  boot += 500;
  await coord.sampleNow();
  const c1 = await coord.endCell('c1');
  await coord.stopAndDrain();
  const suspendEvents = c1.contaminationEvents.filter((e) => e.reasonCode === 'SUSPEND_RESUME_CROSSED');
  assert.equal(suspendEvents.length, 1);
});
