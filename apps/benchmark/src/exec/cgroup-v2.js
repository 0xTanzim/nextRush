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

function probeCgroupFile(cgroupDir, fileName, { readFile, name, unit = null, scope = 'cgroup_v2', parse }) {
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
        scope,
        error: 'unparseable_cgroup_value',
      });
    }
    return createMetricEnvelope({
      name,
      status: METRIC_STATUS.MEASURED,
      value,
      unit,
      source: fullPath,
      scope,
    });
  } catch {
    return createMetricEnvelope({
      name,
      status: METRIC_STATUS.UNAVAILABLE,
      value: null,
      unit,
      source: fullPath,
      scope,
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
    scope: 'cgroup_lifetime_includes_warmup',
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
  const memoryStat = probeCgroupFile(cgroupDir, 'memory.stat', {
    readFile,
    name: 'cgroup_memory_stat',
    unit: 'stat_map',
    parse: parseKeyValueLines,
  });
  const cpuStat = probeCgroupFile(cgroupDir, 'cpu.stat', {
    readFile,
    name: 'cgroup_cpu_stat',
    unit: 'stat_map',
    parse: parseKeyValueLines,
  });
  const cpuStatLocal = probeCgroupFile(cgroupDir, 'cpu.stat.local', {
    readFile,
    name: 'cgroup_cpu_stat_local',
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
    memoryStat,
    cpuStat,
    cpuStatLocal,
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
    memoryStat,
    cpuStat,
    cpuStatLocal,
    cpuMax,
    cpuPressure,
    cpusetEffective,
  };
}

export function readAncestorCpuMax(cgroupDir, { readFile = readFileSync, cgroupRoot = '/sys/fs/cgroup' } = {}) {
  if (!cgroupDir) return [];
  const rootNorm = cgroupRoot.replace(/\/+$/, '');
  let curr = cgroupDir.replace(/\/+$/, '');
  const chain = [];
  for (let depth = 0; depth < 32; depth++) {
    const parent = curr.slice(0, curr.lastIndexOf('/'));
    if (!parent || parent.length < rootNorm.length || curr === rootNorm) break;
    const cpuMaxPath = join(parent, 'cpu.max');
    try {
      const value = String(readFile(cpuMaxPath, 'utf8')).trim();
      const [quotaStr, periodStr] = value.split(/\s+/);
      const throttledConfig = quotaStr && quotaStr !== 'max' && Number(quotaStr) > 0 && Number(periodStr) > 0;
      chain.push({ cgroupDir: parent, cpuMax: value, throttledConfig: Boolean(throttledConfig) });
    } catch {
      chain.push({ cgroupDir: parent, cpuMax: null, throttledConfig: false });
    }
    if (parent === rootNorm) break;
    curr = parent;
  }
  return chain;
}

function diffStatMaps(beforeMap, afterMap, keys) {
  if (!beforeMap || !afterMap) return null;
  const delta = {};
  for (const key of keys) {
    if (typeof beforeMap[key] === 'number' && typeof afterMap[key] === 'number') {
      delta[key] = afterMap[key] - beforeMap[key];
    }
  }
  return Object.keys(delta).length > 0 ? delta : null;
}

export function computeCgroupV2Delta(before, after) {
  if (!before?.available || !after?.available) return null;
  const cpuStatDelta = diffStatMaps(
    before.cpuStat?.status === METRIC_STATUS.MEASURED ? before.cpuStat.value : null,
    after.cpuStat?.status === METRIC_STATUS.MEASURED ? after.cpuStat.value : null,
    ['usage_usec', 'user_usec', 'system_usec', 'nr_periods', 'nr_throttled', 'throttled_usec']
  );
  const cpuStatLocalDelta = diffStatMaps(
    before.cpuStatLocal?.status === METRIC_STATUS.MEASURED ? before.cpuStatLocal.value : null,
    after.cpuStatLocal?.status === METRIC_STATUS.MEASURED ? after.cpuStatLocal.value : null,
    ['usage_usec', 'user_usec', 'system_usec', 'nr_periods', 'nr_throttled', 'throttled_usec']
  );
  const memoryStatDelta = diffStatMaps(
    before.memoryStat?.status === METRIC_STATUS.MEASURED ? before.memoryStat.value : null,
    after.memoryStat?.status === METRIC_STATUS.MEASURED ? after.memoryStat.value : null,
    ['anon', 'file', 'kernel', 'slab', 'pgfault', 'pgmajfault']
  );
  const memoryEventsDelta = diffStatMaps(
    before.memoryEvents?.status === METRIC_STATUS.MEASURED ? before.memoryEvents.value : null,
    after.memoryEvents?.status === METRIC_STATUS.MEASURED ? after.memoryEvents.value : null,
    ['low', 'high', 'max', 'oom', 'oom_kill']
  );
  return {
    cpuStatDelta,
    cpuStatLocalDelta,
    memoryStatDelta,
    memoryEventsDelta,
  };
}

function isNestedPath(a, b) {
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

export function verifyCgroupMembership({
  serverCgroupDir = null,
  clientCgroupDir = null,
  parentCgroupDir = null,
  expectedScopeUnit = null,
} = {}) {
  if (!serverCgroupDir) {
    return {
      isolated: false,
      status: 'failed',
      reason: 'server_cgroup_unavailable',
      serverCgroupDir,
      clientCgroupDir,
      parentCgroupDir,
      expectedScopeUnit,
    };
  }
  const normalizedServer = serverCgroupDir.replace(/\/+$/, '');
  const normalizedParent = parentCgroupDir ? parentCgroupDir.replace(/\/+$/, '') : null;
  const normalizedClient = clientCgroupDir ? clientCgroupDir.replace(/\/+$/, '') : null;

  const sameAsParent = Boolean(normalizedParent && normalizedServer === normalizedParent);
  const sameAsClient = Boolean(normalizedClient && normalizedServer === normalizedClient);
  const nestedWithParent = Boolean(normalizedParent && !sameAsParent && isNestedPath(normalizedServer, normalizedParent));
  const nestedWithClient = Boolean(normalizedClient && !sameAsClient && isNestedPath(normalizedServer, normalizedClient));

  const scopeBase = normalizedServer.split('/').pop() ?? '';
  const matchesExpected = expectedScopeUnit
    ? scopeBase === `${expectedScopeUnit}.scope` || scopeBase === expectedScopeUnit
    : /^nextrush-bench-[^/]+\.scope$/.test(scopeBase);

  let reason = null;
  if (sameAsParent) reason = 'server_shares_parent_cgroup';
  else if (sameAsClient) reason = 'server_shares_client_cgroup';
  else if (nestedWithParent) reason = 'server_nested_with_parent_cgroup';
  else if (nestedWithClient) reason = 'server_nested_with_client_cgroup';
  else if (!matchesExpected) reason = expectedScopeUnit ? 'server_scope_unit_mismatch' : 'server_not_in_benchmark_scope';

  const isolated = reason === null;
  return {
    isolated,
    status: isolated ? 'verified' : 'failed',
    sameAsParent,
    sameAsClient,
    nestedWithParent,
    nestedWithClient,
    matchesExpected,
    reason,
    serverCgroupDir: normalizedServer,
    clientCgroupDir: normalizedClient,
    parentCgroupDir: normalizedParent,
    expectedScopeUnit,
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
