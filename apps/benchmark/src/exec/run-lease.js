import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_LEASE_PATH = join(tmpdir(), 'nextrush-bench-run.lease.json');

function readBootId() {
  try {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() || null;
  } catch {
    return null;
  }
}

function readProcessStarttime(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const closeParen = stat.lastIndexOf(')');
    if (closeParen < 0) return null;
    const fields = stat.slice(closeParen + 2).trim().split(/\s+/);
    const starttime = Number(fields[19]);
    return Number.isFinite(starttime) ? starttime : null;
  } catch {
    return null;
  }
}

function isPidAlive(pid, expectedStarttime = null, expectedBootId = null) {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  const currentBootId = readBootId();
  if (expectedBootId && currentBootId && expectedBootId !== currentBootId) return false;
  try {
    process.kill(pid, 0);
  } catch (err) {
    return err?.code === 'EPERM';
  }
  if (typeof expectedStarttime === 'number' && Number.isFinite(expectedStarttime)) {
    const currentStarttime = readProcessStarttime(pid);
    if (currentStarttime !== null && currentStarttime !== expectedStarttime) return false;
  }
  return true;
}

export function acquireRunLease({
  leasePath = DEFAULT_LEASE_PATH,
  runId = `run-${process.pid}-${Date.now()}`,
  plannedCpuPlacement = null,
  mode = null,
  scopeUnits = [],
  watchdogPid = null,
  watchdogStarttime = null,
  watchdogScopeUnit = null,
  manifestPath = null,
  staticFingerprintHash = null,
  outputDir = null,
  branch = null,
  commit = null,
  pid = process.pid,
  pidAlive = isPidAlive,
} = {}) {
  const payload = {
    runId,
    pid,
    bootId: readBootId(),
    processStarttime: readProcessStarttime(pid),
    hostname: hostname(),
    startedAt: new Date().toISOString(),
    branch,
    commit,
    mode,
    plannedCpuPlacement,
    scopeUnits: Array.isArray(scopeUnits) ? [...scopeUnits] : [],
    watchdogPid,
    watchdogStarttime,
    watchdogScopeUnit,
    manifestPath,
    staticFingerprintHash,
    outputDir,
  };

  const tryCreate = () => {
    const tmpPath = `${leasePath}.tmp.${pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`;
    const fd = openSync(tmpPath, 'wx');
    try {
      writeFileSync(fd, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    } finally {
      closeSync(fd);
    }
    try {
      linkSync(tmpPath, leasePath);
    } finally {
      rmSync(tmpPath, { force: true });
    }
  };

  try {
    tryCreate();
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
    let existing = null;
    try {
      existing = JSON.parse(readFileSync(leasePath, 'utf8'));
    } catch {
      const conflict = new Error(`Benchmark run lease at ${leasePath} is unreadable or corrupted; remove manually after confirming no run is active.`);
      conflict.code = 'E_BENCH_LEASE_BUSY';
      throw conflict;
    }
    if (existing?.cleanupStatus === 'cleanup_unverified') {
      const conflict = new Error(
        `Benchmark run lease at ${leasePath} has cleanup_unverified from runId=${existing.runId}; verify/stop stale scopes before starting a new run.`
      );
      conflict.code = 'E_BENCH_CLEANUP_UNVERIFIED';
      conflict.holder = existing;
      throw conflict;
    }
    if (existing && pidAlive(existing.pid, existing.processStarttime ?? null, existing.bootId ?? null)) {
      const conflict = new Error(
        `Benchmark run lease held by pid=${existing.pid} (runId=${existing.runId}, startedAt=${existing.startedAt})`
      );
      conflict.code = 'E_BENCH_LEASE_BUSY';
      conflict.holder = existing;
      throw conflict;
    }
    const recoverLockPath = `${leasePath}.recover`;
    const acquireRecoverLock = () => {
      const fd = openSync(recoverLockPath, 'wx');
      writeFileSync(fd, JSON.stringify({ pid, bootId: payload.bootId, processStarttime: payload.processStarttime, startedAt: payload.startedAt }) + '\n', 'utf8');
      return fd;
    };
    let recoverFd = null;
    try {
      recoverFd = acquireRecoverLock();
    } catch {
      let recOwner = null;
      try {
        recOwner = JSON.parse(readFileSync(recoverLockPath, 'utf8'));
      } catch {
        recOwner = null;
      }
      if (recOwner && !pidAlive(recOwner.pid, recOwner.processStarttime ?? null, recOwner.bootId ?? null)) {
        rmSync(recoverLockPath, { force: true });
        recoverFd = acquireRecoverLock();
      } else {
        const conflict = new Error(`Benchmark run lease recovery already in progress at ${leasePath}`);
        conflict.code = 'E_BENCH_LEASE_BUSY';
        throw conflict;
      }
    }
    const quarantinePath = `${leasePath}.stale.${process.pid}.${Date.now()}`;
    try {
      let current = null;
      try {
        current = JSON.parse(readFileSync(leasePath, 'utf8'));
      } catch {
        current = null;
      }
      if (current && pidAlive(current.pid, current.processStarttime ?? null, current.bootId ?? null)) {
        const conflict = new Error(
          `Benchmark run lease held by pid=${current.pid} (runId=${current.runId}, startedAt=${current.startedAt})`
        );
        conflict.code = 'E_BENCH_LEASE_BUSY';
        conflict.holder = current;
        throw conflict;
      }
      try {
        renameSync(leasePath, quarantinePath);
      } catch {
      }
      try {
        tryCreate();
      } finally {
        rmSync(quarantinePath, { force: true });
      }
    } finally {
      closeSync(recoverFd);
      rmSync(recoverLockPath, { force: true });
    }
  }

  let released = false;
  return {
    lease: payload,
    release() {
      if (released) return;
      released = true;
      try {
        const current = JSON.parse(readFileSync(leasePath, 'utf8'));
        if (current.runId === runId && current.pid === pid) {
          rmSync(leasePath, { force: true });
        }
      } catch {
      }
    },
  };
}

export function createUniqueOutputDir(baseDir, prefix = 'xray') {
  mkdirSync(baseDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (let seq = 0; seq < 100; seq++) {
    const candidate = join(baseDir, `${prefix}-${stamp}-${process.pid}${seq > 0 ? `-${seq}` : ''}`);
    if (!existsSync(candidate)) {
      mkdirSync(candidate, { recursive: false });
      return candidate;
    }
  }
  throw new Error(`Could not allocate unique output directory under ${baseDir}`);
}
