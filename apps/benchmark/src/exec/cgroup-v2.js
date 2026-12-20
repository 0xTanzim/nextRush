import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { hasBinary } from '../core/binary.js';
import { METRIC_STATUS, createMetricEnvelope } from '../core/metric-status.js';
import { parsePsiText } from './host-telemetry.js';

export function parseProcCgroupV2Path(procCgroupText, cgroupRoot = '/sys/fs/cgroup') {
  for (const rawLine of String(procCgroupText ?? '').split('\n')) {
    const line = rawLine.trim();
    if (!line.startsWith('0::')) continue;
    const rel = line.slice(3).trim();
    if (!rel) return cgroupRoot;
    return `${cgroupRoot}${rel.startsWith('/') ? rel : `/${rel}`}`;
  }
  return null;
}

export function resolveProcessCgroupV2Dir(pid, { readFile = readFileSync, cgroupRoot = '/sys/fs/cgroup' } = {}) {
  try {
    return parseProcCgroupV2Path(readFile(`/proc/${pid}/cgroup`, 'utf8'), cgroupRoot);
  } catch {
    return null;
  }
}

export function parseKeyValueLines(text) {
  const out = {};
  for (const rawLine of String(text ?? '').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const val = Number(parts[1]);
    if (Number.isFinite(val)) out[parts[0]] = val;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function probeCgroupFile(cgroupDir, fileName, { readFile, name, unit = null, parse }) {
  const fullPath = join(cgroupDir, fileName);
  try {
    const raw = readFile(fullPath, 'utf8');
    const value = parse(raw);
    if (value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))) {
      return createMetricEnvelope({
        name,
        status: METRIC_STATUS.UNAVAILABLE,
        value: null,
        unit,
        source: fullPath,
        scope: 'cgroup_v2',
        error: 'unparseable_cgroup_value',
      });
    }
    return createMetricEnvelope({
      name,
      status: METRIC_STATUS.MEASURED,
      value,
      unit,
      source: fullPath,
      scope: 'cgroup_v2',
    });
  } catch {
    return createMetricEnvelope({
      name,
      status: METRIC_STATUS.UNAVAILABLE,
      value: null,
      unit,
      source: fullPath,
      scope: 'cgroup_v2',
      error: 'cgroup_file_unavailable',
    });
  }
}

const parsePositiveInt = (raw) => {
  const trimmed = String(raw ?? '').trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Number.parseInt(trimmed, 10);
};

export function readCgroupV2Metrics(cgroupDir, { readFile = readFileSync } = {}) {
  if (!cgroupDir) {
    return { available: false, cgroupDir: null };
  }
  const memoryCurrent = probeCgroupFile(cgroupDir, 'memory.current', {
    readFile,
    name: 'cgroup_memory_current',
    unit: 'bytes',
    parse: parsePositiveInt,
  });
  const memoryPeak = probeCgroupFile(cgroupDir, 'memory.peak', {
    readFile,
    name: 'cgroup_memory_peak',
    unit: 'bytes',
    parse: parsePositiveInt,
  });
  const memoryEvents = probeCgroupFile(cgroupDir, 'memory.events', {
    readFile,
    name: 'cgroup_memory_events',
    unit: 'count_map',
    parse: parseKeyValueLines,
  });
  const memoryPressure = probeCgroupFile(cgroupDir, 'memory.pressure', {
    readFile,
    name: 'cgroup_memory_pressure',
    unit: 'psi',
    parse: parsePsiText,
  });
  const cpuStat = probeCgroupFile(cgroupDir, 'cpu.stat', {
    readFile,
    name: 'cgroup_cpu_stat',
    unit: 'stat_map',
    parse: parseKeyValueLines,
  });
  const cpuMax = probeCgroupFile(cgroupDir, 'cpu.max', {
    readFile,
    name: 'cgroup_cpu_max',
    unit: 'quota_period',
    parse: (raw) => String(raw ?? '').trim() || null,
  });
  const cpuPressure = probeCgroupFile(cgroupDir, 'cpu.pressure', {
    readFile,
    name: 'cgroup_cpu_pressure',
    unit: 'psi',
    parse: parsePsiText,
  });
  const cpusetEffective = probeCgroupFile(cgroupDir, 'cpuset.cpus.effective', {
    readFile,
    name: 'cgroup_cpuset_effective',
    unit: 'cpu_list',
    parse: (raw) => String(raw ?? '').trim() || null,
  });

  const anyMeasured = [
    memoryCurrent,
    memoryPeak,
    memoryEvents,
    memoryPressure,
    cpuStat,
    cpuMax,
    cpuPressure,
    cpusetEffective,
  ].some((m) => m.status === METRIC_STATUS.MEASURED);

  return {
    available: anyMeasured,
    cgroupDir,
    memoryCurrent,
    memoryPeak,
    memoryEvents,
    memoryPressure,
    cpuStat,
    cpuMax,
    cpuPressure,
    cpusetEffective,
  };
}

export function verifyCgroupMembership({
  serverCgroupDir = null,
  clientCgroupDir = null,
  parentCgroupDir = null,
} = {}) {
  if (!serverCgroupDir) {
    return { isolated: false, reason: 'server_cgroup_unavailable', serverCgroupDir, clientCgroupDir, parentCgroupDir };
  }
  const sameAsParent = Boolean(parentCgroupDir && serverCgroupDir === parentCgroupDir);
  const sameAsClient = Boolean(clientCgroupDir && serverCgroupDir === clientCgroupDir);
  const isDedicatedScope = /\/nextrush-bench-[^/]+\.scope$/.test(serverCgroupDir) || (!sameAsParent && !sameAsClient);
  const isolated = !sameAsParent && !sameAsClient && isDedicatedScope;
  return {
    isolated,
    sameAsParent,
    sameAsClient,
    reason: isolated
      ? null
      : sameAsParent
        ? 'server_shares_parent_cgroup'
        : sameAsClient
          ? 'server_shares_client_cgroup'
          : 'server_not_in_dedicated_scope',
    serverCgroupDir,
    clientCgroupDir,
    parentCgroupDir,
  };
}

export function wrapWithSystemdUserScope(
  command,
  args,
  { scopeUnit = `nextrush-bench-${process.pid}-${Date.now()}`, hasSystemdRun = hasBinary('systemd-run') } = {}
) {
  if (!hasSystemdRun || process.platform !== 'linux') {
    return { wrapped: false, scopeUnit: null, command, args: [...args] };
  }
  return {
    wrapped: true,
    scopeUnit,
    command: 'systemd-run',
    args: [
      '--user',
      '--scope',
      '--quiet',
      `--unit=${scopeUnit}`,
      '-p',
      'MemoryAccounting=yes',
      '--',
      command,
      ...args,
    ],
  };
}
