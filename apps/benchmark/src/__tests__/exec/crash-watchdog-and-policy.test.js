import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import {
  POLICY_ACTIONS,
  RUN_MODES,
  RUN_STATES,
  assertRunTransition,
  createPolicyEngine,
  detectClockAnomalies,
} from '../../core/policy.js';
import { executeRecovery, reapStaleBenchmarkScopes } from '../../exec/crash-watchdog.js';

const tmpDirs = [];
function makeTmp(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

test('FSM allows valid edges and throws E_ILLEGAL_TRANSITION on illegal skips', () => {
  assert.equal(assertRunTransition(RUN_STATES.CELL_RUNNING, RUN_STATES.CELL_FINALISING), RUN_STATES.CELL_FINALISING);
  assert.throws(
    () => assertRunTransition(RUN_STATES.CELL_RUNNING, RUN_STATES.COMPLETED),
    (err) => err.code === 'E_ILLEGAL_TRANSITION'
  );
  assert.throws(
    () => assertRunTransition(RUN_STATES.COMPLETED, RUN_STATES.CELL_READY),
    (err) => err.code === 'E_ILLEGAL_TRANSITION'
  );
});

test('Developer policy engine uses Schmitt hysteresis and single-tick hard invariants', () => {
  const engine = createPolicyEngine({ mode: RUN_MODES.DEVELOPER });

  // Transient 2-tick spike -> WARN only
  assert.equal(engine.evaluateTick({ clientForeignCpuCores: 1.2 }).action, POLICY_ACTIONS.WARN);
  assert.equal(engine.evaluateTick({ clientForeignCpuCores: 1.2 }).action, POLICY_ACTIONS.WARN);
  assert.equal(engine.isYielded(), false);

  // 4 more ticks (6 total) -> YIELD_AFTER_CELL
  for (let i = 0; i < 3; i++) engine.evaluateTick({ clientForeignCpuCores: 1.2 });
  assert.equal(engine.evaluateTick({ clientForeignCpuCores: 1.2 }).action, POLICY_ACTIONS.YIELD_AFTER_CELL);
  assert.equal(engine.isYielded(), true);

  // 12 quiet ticks below 50% of yield threshold -> RESUME_REQUIRES_WARMUP
  for (let i = 0; i < 11; i++) {
    assert.notEqual(engine.evaluateTick({ clientForeignCpuCores: 0.1 }).action, POLICY_ACTIONS.RESUME_REQUIRES_WARMUP);
  }
  assert.equal(engine.evaluateTick({ clientForeignCpuCores: 0.1 }).action, POLICY_ACTIONS.RESUME_REQUIRES_WARMUP);
  assert.equal(engine.isYielded(), false);

  // Hard single-tick invariants
  assert.equal(engine.evaluateTick({ suspendCrossed: true }).action, POLICY_ACTIONS.ABORT_CELL);
  assert.equal(engine.evaluateTick({ packageTempC: 96 }).action, POLICY_ACTIONS.ABORT_RUN);
});

test('detectClockAnomalies distinguishes suspend/resume from wall-only NTP jump', () => {
  const suspend = detectClockAnomalies({ wallDeltaMs: 30000, monoDeltaMs: 500, bootDeltaMs: 30000 });
  assert.equal(suspend.suspendCrossed, true);
  assert.equal(suspend.wallJumpDetected, false);
  assert.equal(suspend.anomalies[0].code, 'SUSPEND_RESUME_CROSSED');

  const ntp = detectClockAnomalies({ wallDeltaMs: 30000, monoDeltaMs: 500, bootDeltaMs: 500 });
  assert.equal(ntp.suspendCrossed, false);
  assert.equal(ntp.wallJumpDetected, true);
  assert.equal(ntp.anomalies[0].code, 'WALL_CLOCK_JUMP_NTP');
});

test('executeRecovery enforces 4-factor ownership proof and writes recovery receipt', () => {
  const dir = makeTmp('dab-watchdog-');
  const leasePath = join(dir, 'run.lease.json');
  const stoppedUnits = [];

  const result = executeRecovery(
    [
      {
        runId: 'r1',
        role: 'server',
        scopeUnit: 'nextrush-bench-r1-server-1.scope',
        bootId: 'boot-now',
        pid: 100,
        starttime: 555,
      },
      {
        runId: 'r1',
        role: 'server',
        scopeUnit: 'nextrush-bench-r1-server-2.scope',
        bootId: 'boot-old',
        pid: 101,
        starttime: 556,
      },
      {
        runId: 'r1',
        role: 'server',
        scopeUnit: 'nextrush-bench-r1-server-3.scope',
        bootId: 'boot-now',
        pid: 102,
        starttime: 999, // PID reused (current is 777)
      },
      {
        runId: 'r1',
        role: 'server',
        scopeUnit: 'chrome-browser.scope',
        bootId: 'boot-now',
        pid: 103,
        starttime: 111,
      },
    ],
    {
      runId: 'r1',
      leasePath,
      currentBootId: 'boot-now',
      ops: {
        readStarttime: (pid) => (pid === 100 ? 555 : pid === 102 ? 777 : 111),
        stopScope: (unit) => {
          stoppedUnits.push(unit);
          return { stopped: true, reason: null };
        },
        verifyEmpty: () => ({ empty: true, remainingPids: [], reason: null }),
        isScopeActive: () => false,
        killPgid: () => {},
      },
    }
  );

  assert.deepEqual(stoppedUnits, ['nextrush-bench-r1-server-1.scope']);
  assert.equal(result.cleanupStatus, 'verified');
  assert.equal(result.actions.find((a) => a.scopeUnit === 'nextrush-bench-r1-server-2.scope').result, 'skipped_boot_mismatch');
  assert.equal(result.actions.find((a) => a.scopeUnit === 'nextrush-bench-r1-server-3.scope').result, 'skipped_pid_reuse');
  assert.equal(result.actions.find((a) => a.scopeUnit === 'chrome-browser.scope').result, 'skipped_invalid_unit');
  assert.ok(existsSync(`${leasePath}.last-recovery.json`));
  const receipt = JSON.parse(readFileSync(`${leasePath}.last-recovery.json`, 'utf8'));
  assert.equal(receipt.cleanupStatus, 'verified');
});

test('reapStaleBenchmarkScopes reports orphan scopes without killing them', () => {
  const dir = makeTmp('dab-reap-');
  const stopped = [];
  const res = reapStaleBenchmarkScopes({
    leasePath: join(dir, 'nonexistent.lease.json'),
    listScopes: () => ({ status: 'measured', units: ['nextrush-bench-orphan-server-1.scope'], error: null }),
    stopScope: (unit) => {
      stopped.push(unit);
      return { stopped: true, reason: null };
    },
  });
  assert.deepEqual(stopped, []);
  assert.deepEqual(res.orphanScopes, ['nextrush-bench-orphan-server-1.scope']);
});
