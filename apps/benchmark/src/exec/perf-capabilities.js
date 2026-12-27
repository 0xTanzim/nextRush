import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

import { hasBinary } from '../core/binary.js';
import { METRIC_STATUS } from '../core/metric-status.js';

export function parseSysctlInt(text) {
  const trimmed = String(text ?? '').trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  return Number.parseInt(trimmed, 10);
}

export function readSysctlText(path, readFile = readFileSync) {
  try {
    return String(readFile(path, 'utf8')).trim();
  } catch {
    return null;
  }
}

function readSysctl(path, readFile) {
  const text = readSysctlText(path, readFile);
  return text === null ? null : parseSysctlInt(text);
}

function classifyPerfProbe(result, perfEventParanoid) {
  const stderr = String(result?.stderr ?? '').trim();
  if (result && result.status === 0) {
    let permissionMechanism = 'unknown';
    if (typeof process.geteuid === 'function' && process.geteuid() === 0) {
      permissionMechanism = 'root';
    } else if (perfEventParanoid !== null && perfEventParanoid <= 1) {
      permissionMechanism = 'unprivileged_or_cap_perfmon';
    } else if (perfEventParanoid !== null && perfEventParanoid >= 2) {
      permissionMechanism = 'cap_perfmon_or_user_only';
    }
    return {
      available: true,
      status: METRIC_STATUS.MEASURED,
      permissionMechanism,
      reason: null,
    };
  }
  const blocked =
    /perf_event_paranoid|permission|not permitted|access to performance monitoring|failure to open event/i.test(stderr);
  return {
    available: false,
    status: blocked ? METRIC_STATUS.UNAVAILABLE : METRIC_STATUS.FAILED,
    permissionMechanism: blocked ? 'blocked' : 'unavailable',
    reason: stderr.split('\n').filter(Boolean).slice(-2).join(' | ') || `exit code ${result?.status ?? 'unknown'}`,
  };
}

export function probePerfCapabilities({
  platform = process.platform,
  run = spawnSync,
  readFile = readFileSync,
  binaryExists = hasBinary,
  timeoutMs = 3000,
} = {}) {
  if (platform !== 'linux') {
    const unsupported = {
      available: false,
      status: METRIC_STATUS.UNSUPPORTED,
      permissionMechanism: 'unsupported',
      reason: `Linux perf is unsupported on ${platform}`,
    };
    return {
      platform,
      binaryPresent: false,
      perfEventParanoid: null,
      unprivilegedBpfDisabled: null,
      perfStat: unsupported,
      perfRecord: unsupported,
    };
  }

  const perfEventParanoid = readSysctl('/proc/sys/kernel/perf_event_paranoid', readFile);
  const unprivilegedBpfDisabled = readSysctl('/proc/sys/kernel/unprivileged_bpf_disabled', readFile);

  if (!binaryExists('perf')) {
    const unavailable = {
      available: false,
      status: METRIC_STATUS.UNAVAILABLE,
      permissionMechanism: 'unavailable',
      reason: 'perf binary not found on PATH',
    };
    return {
      platform,
      binaryPresent: false,
      perfEventParanoid,
      unprivilegedBpfDisabled,
      perfStat: unavailable,
      perfRecord: unavailable,
    };
  }

  const statRes = run('perf', ['stat', '-e', 'cycles:u', '-x', ',', '--', 'true'], {
    encoding: 'utf8',
    timeout: timeoutMs,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const recordRes = run('perf', ['record', '-e', 'cycles:u', '-o', '/dev/null', '--', 'true'], {
    encoding: 'utf8',
    timeout: timeoutMs,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  return {
    platform,
    binaryPresent: true,
    perfEventParanoid,
    unprivilegedBpfDisabled,
    perfStat: classifyPerfProbe(statRes, perfEventParanoid),
    perfRecord: classifyPerfProbe(recordRes, perfEventParanoid),
  };
}
