import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_LEASE_PATH = join(tmpdir(), 'nextrush-bench-run.lease.json');

function isPidAlive(pid) {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function acquireRunLease({
  leasePath = DEFAULT_LEASE_PATH,
  runId = `run-${process.pid}-${Date.now()}`,
  cpuReservation = null,
  outputDir = null,
  branch = null,
  commit = null,
  pid = process.pid,
  pidAlive = isPidAlive,
} = {}) {
  const payload = {
    runId,
    pid,
    hostname: hostname(),
    startedAt: new Date().toISOString(),
    branch,
    commit,
    cpuReservation,
    outputDir,
  };

  const tryCreate = () => {
    const fd = openSync(leasePath, 'wx');
    try {
      writeFileSync(fd, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    } finally {
      closeSync(fd);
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
      existing = null;
    }
    if (existing && pidAlive(existing.pid)) {
      const conflict = new Error(
        `Benchmark run lease held by pid=${existing.pid} (runId=${existing.runId}, startedAt=${existing.startedAt})`
      );
      conflict.code = 'E_BENCH_LEASE_BUSY';
      conflict.holder = existing;
      throw conflict;
    }
    const quarantinePath = `${leasePath}.stale.${process.pid}.${Date.now()}`;
    try {
      renameSync(leasePath, quarantinePath);
    } catch {
    }
    try {
      tryCreate();
    } finally {
      rmSync(quarantinePath, { force: true });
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
