import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { atomicWriteFileSync } from '../core/fsx.js';
import { SCOPE_UNIT_REGEX, buildScopeUnitName } from '../core/policy.js';
import {
  isScopeUnitActive,
  listStaleBenchmarkScopes,
  stopScopeUnit,
  verifyScopeEmpty,
  wrapWithSystemdUserScope,
} from './cgroup-v2.js';
import { DEFAULT_LEASE_PATH } from './run-lease.js';
import { readBootId } from './system.js';

function readProcessStarttime(pid) {
  if (process.platform !== 'linux' || typeof pid !== 'number' || pid <= 0) return null;
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const closeParen = raw.lastIndexOf(')');
    if (closeParen < 0) return null;
    const fields = raw.slice(closeParen + 2).trim().split(/\s+/);
    const starttime = Number.parseInt(fields[19], 10);
    return Number.isInteger(starttime) ? starttime : null;
  } catch {
    return null;
  }
}

function unitMatchesRunId(scopeUnit, runId) {
  if (!SCOPE_UNIT_REGEX.test(String(scopeUnit ?? ''))) return false;
  if (!runId) return false;
  const safeRunId = String(runId)
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'run';
  return scopeUnit.startsWith(`nextrush-bench-${safeRunId}-`);
}

export function executeRecovery(
  targets = [],
  {
    runId = null,
    leasePath = DEFAULT_LEASE_PATH,
    currentBootId = readBootId(),
    ops = null,
  } = {}
) {
  const readStart = ops?.readStarttime ?? readProcessStarttime;
  const stopScope = ops?.stopScope ?? stopScopeUnit;
  const verifyEmpty = ops?.verifyEmpty ?? verifyScopeEmpty;
  const isActive = ops?.isScopeActive ?? isScopeUnitActive;
  const killPgid = ops?.killPgid ?? ((pgid) => {
    try {
      process.kill(-pgid, 'SIGTERM');
    } catch {
    }
  });

  const actions = [];
  let unverified = false;

  for (const target of [...targets].reverse()) {
    const scopeUnit = target?.scopeUnit ?? null;
    const targetRunId = target?.runId ?? runId;
    if (scopeUnit && !SCOPE_UNIT_REGEX.test(scopeUnit)) {
      actions.push({ scopeUnit, pid: target?.pid ?? null, result: 'skipped_invalid_unit' });
      continue;
    }
    if (scopeUnit && !unitMatchesRunId(scopeUnit, targetRunId)) {
      actions.push({ scopeUnit, pid: target?.pid ?? null, result: 'skipped_run_id_mismatch' });
      continue;
    }
    if (target?.bootId && currentBootId && target.bootId !== currentBootId) {
      actions.push({ scopeUnit, pid: target?.pid ?? null, result: 'skipped_boot_mismatch' });
      continue;
    }
    if (typeof target?.pid === 'number' && typeof target?.starttime === 'number') {
      const liveStart = readStart(target.pid);
      if (liveStart !== null && liveStart !== target.starttime) {
        actions.push({ scopeUnit, pid: target.pid, result: 'skipped_pid_reuse' });
        continue;
      }
    }

    if (scopeUnit) {
      const stopRes = stopScope(scopeUnit);
      const emptyRes = target?.cgroupDir
        ? verifyEmpty(target.cgroupDir)
        : (() => {
            const active = isActive(scopeUnit);
            if (active === false) return { empty: true, remainingPids: [], reason: 'scope_inactive' };
            if (active === true) return { empty: false, remainingPids: [], reason: 'scope_still_active' };
            return { empty: false, remainingPids: [], reason: 'scope_state_unverified' };
          })();
      if (stopRes.stopped && emptyRes.empty) {
        actions.push({ scopeUnit, pid: target?.pid ?? null, result: 'stopped_verified' });
      } else {
        unverified = true;
        actions.push({
          scopeUnit,
          pid: target?.pid ?? null,
          result: 'cleanup_unverified',
          reason: stopRes.reason ?? emptyRes.reason ?? 'stop_failed',
        });
      }
    } else if (typeof target?.pgid === 'number' && target.pgid > 0) {
      killPgid(target.pgid);
      actions.push({ scopeUnit: null, pid: target?.pid ?? null, pgid: target.pgid, result: 'pgid_signaled' });
    }
  }

  const cleanupStatus = unverified ? 'cleanup_unverified' : 'verified';
  const receipt = {
    schemaVersion: 1,
    runId,
    bootId: currentBootId,
    recoveredAt: new Date().toISOString(),
    cleanupStatus,
    actions,
  };
  if (leasePath) {
    atomicWriteFileSync(`${leasePath}.last-recovery.json`, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
  }
  return receipt;
}

export function reapStaleBenchmarkScopes({
  leasePath = DEFAULT_LEASE_PATH,
  listScopes = listStaleBenchmarkScopes,
  stopScope = stopScopeUnit,
  verifyEmpty = verifyScopeEmpty,
  isScopeActive = isScopeUnitActive,
  readStarttime = readProcessStarttime,
  currentBootId = readBootId(),
} = {}) {
  const discovered = listScopes();
  const units = Array.isArray(discovered?.units) ? discovered.units : [];
  let lease = null;
  if (leasePath && existsSync(leasePath)) {
    try {
      lease = JSON.parse(readFileSync(leasePath, 'utf8'));
    } catch {
      lease = null;
    }
  }

  const ownedUnits = new Set(Array.isArray(lease?.scopeUnits) ? lease.scopeUnits : []);
  const orphanScopes = units.filter((u) => !ownedUnits.has(u));
  let recovery = null;

  if (lease && ownedUnits.size > 0) {
    const liveStart =
      typeof lease.pid === 'number' && lease.pid > 0 ? readStarttime(lease.pid) : null;
    const ownerLive =
      typeof lease.pid === 'number' &&
      currentBootId !== null &&
      lease.bootId !== null &&
      lease.processStarttime !== null &&
      liveStart !== null &&
      lease.bootId === currentBootId &&
      liveStart === lease.processStarttime;
    if (!ownerLive) {
      const targets = [...ownedUnits].map((scopeUnit) => ({
        runId: lease.runId,
        scopeUnit,
        bootId: lease.bootId,
      }));
      recovery = executeRecovery(targets, {
        runId: lease.runId,
        leasePath,
        currentBootId,
        ops: { stopScope, verifyEmpty, isScopeActive, readStarttime },
      });
      if (recovery.cleanupStatus === 'verified') {
        try {
          rmSync(leasePath, { force: true });
        } catch {
        }
      }
    }
  }

  return {
    listStatus: discovered?.status ?? 'unavailable',
    orphanScopes,
    recovery,
  };
}

export function startCrashWatchdog({
  runId,
  leasePath = DEFAULT_LEASE_PATH,
  useScope = true,
  onUnexpectedExit = null,
} = {}) {
  const scopeUnit = useScope ? buildScopeUnitName(runId, 'watchdog', process.pid) : null;
  const entryPath = fileURLToPath(new URL('./crash-watchdog.js', import.meta.url));
  const nodeArgs = [entryPath, '--watchdog', runId, leasePath];
  const launch = useScope
    ? wrapWithSystemdUserScope(process.execPath, nodeArgs, { scopeUnit })
    : { wrapped: false, scopeUnit: null, command: process.execPath, args: nodeArgs };

  const child = spawn(launch.command, launch.args, {
    detached: true,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  child.stdin.on('error', () => {});
  child.once('error', (err) => {
    if (!disarmed && typeof onUnexpectedExit === 'function') {
      onUnexpectedExit({ code: null, signal: null, error: err });
    }
  });
  child.unref();

  let disarmed = false;
  if (typeof onUnexpectedExit === 'function') {
    child.once('exit', (code, signal) => {
      if (!disarmed) onUnexpectedExit({ code, signal });
    });
  }

  const send = (msg) => {
    if (disarmed || child.stdin.destroyed || !child.stdin.writable) return;
    child.stdin.write(`${JSON.stringify(msg)}\n`);
  };

  return {
    pid: child.pid,
    scopeUnit: launch.scopeUnit,
    registerTarget(target) {
      send({ type: 'register', target });
    },
    unregisterTarget(scopeUnitOrPid) {
      send({ type: 'unregister', key: scopeUnitOrPid });
    },
    async disarm(timeoutMs = 500) {
      if (disarmed) return;
      disarmed = true;
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        try {
          child.stdin.end('DISARM\n');
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    },
  };
}

function runWatchdogLoop(runId, leasePath) {
  const targets = new Map();
  let disarmed = false;

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (raw) => {
    const line = raw.trim();
    if (!line) return;
    if (line === 'DISARM') {
      disarmed = true;
      rl.close();
      process.exit(0);
    }
    try {
      const msg = JSON.parse(line);
      if (msg.type === 'register' && msg.target) {
        const key = msg.target.scopeUnit ?? String(msg.target.pid ?? targets.size);
        targets.set(key, { ...msg.target, runId: msg.target.runId ?? runId });
      } else if (msg.type === 'unregister' && msg.key !== undefined) {
        targets.delete(String(msg.key));
      }
    } catch {
    }
  });

  rl.on('close', () => {
    if (disarmed) return;
    const receipt = executeRecovery([...targets.values()], { runId, leasePath });
    process.exit(receipt.cleanupStatus === 'verified' ? 0 : 3);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === '--watchdog') {
  runWatchdogLoop(process.argv[3] || 'run', process.argv[4] || DEFAULT_LEASE_PATH);
}
