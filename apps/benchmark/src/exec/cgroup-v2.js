import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { hasBinary } from '../core/binary.js';
import { METRIC_STATUS, createMetricEnvelope } from '../core/metric-status.js';
import { PLACEMENT_STRENGTH, SCOPE_UNIT_REGEX } from '../core/policy.js';
import { parsePsiText } from './host-telemetry.js';
import { expandCpuList } from './system.js';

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

function diffStatMaps(beforeMap, afterMap, keys, { monotonicKeys = keys } = {}) {
  if (!beforeMap || !afterMap) return null;
  const monotonicSet = new Set(monotonicKeys);
  const delta = {};
  for (const key of keys) {
    if (typeof beforeMap[key] === 'number' && typeof afterMap[key] === 'number') {
      const diff = afterMap[key] - beforeMap[key];
      if (!Number.isFinite(diff)) {
        return createMetricEnvelope({
          name: `cgroup.delta.${key}`,
          status: METRIC_STATUS.INVALID,
          value: null,
          source: 'cgroup_v2',
          error: `non_finite_cgroup_delta:${key}:${diff}`,
        });
      }
      if (monotonicSet.has(key) && diff < 0) {
        return createMetricEnvelope({
          name: `cgroup.delta.${key}`,
          status: METRIC_STATUS.INVALID,
          value: null,
          source: 'cgroup_v2',
          error: `negative_cgroup_delta:${key}:${diff}`,
        });
      }
      delta[key] = diff;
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
    ['anon', 'file', 'kernel', 'slab', 'pgfault', 'pgmajfault'],
    { monotonicKeys: ['pgfault', 'pgmajfault'] }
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

export function probeCgroupCapabilities({
  hasSystemdRun = hasBinary('systemd-run'),
  readFile = readFileSync,
  exists = existsSync,
  userSlicePath = typeof process.getuid === 'function' ? `/sys/fs/cgroup/user.slice/user-${process.getuid()}.slice` : null,
} = {}) {
  const cgroupV2Mounted = exists('/sys/fs/cgroup');
  let delegatedControllers = [];
  let ancestorCpuMax = null;
  if (cgroupV2Mounted && userSlicePath) {
    try {
      const raw = readFile(join(userSlicePath, 'cgroup.controllers'), 'utf8').trim();
      delegatedControllers = raw ? raw.split(/\s+/).filter(Boolean).sort((a, b) => a.localeCompare(b)) : [];
    } catch {
      delegatedControllers = [];
    }
    try {
      const rawMax = readFile(join(userSlicePath, 'cpu.max'), 'utf8').trim();
      ancestorCpuMax = rawMax || null;
    } catch {
      ancestorCpuMax = null;
    }
  }
  const hasCpu = delegatedControllers.includes('cpu');
  const hasIo = delegatedControllers.includes('io');
  const hasMemory = delegatedControllers.includes('memory');
  const cpusetDelegated = delegatedControllers.includes('cpuset');
  return {
    cgroupV2Mounted,
    systemdRunAvailable: Boolean(hasSystemdRun && process.platform === 'linux'),
    userSlicePath,
    delegatedControllers,
    cpusetDelegated,
    cpuAccountingAvailable: hasCpu,
    memoryAccountingAvailable: hasMemory,
    cpuWeightAvailable: hasCpu,
    ioWeightAvailable: hasIo,
    ancestorCpuMax,
    niceAvailable: hasBinary('nice'),
    ioniceAvailable: hasBinary('ionice'),
  };
}

function normalizeCpuSetKey(spec) {
  const list = expandCpuList(spec);
  return list.length > 0 ? [...new Set(list)].sort((a, b) => a - b).join(',') : null;
}

export function verifyProcessAffinity(pid, expectedPin, { readFile = readFileSync } = {}) {
  if (!expectedPin) {
    return { status: 'unpinned', expectedPin: null, effectiveCpusAllowed: null };
  }
  let effectiveCpusAllowed = null;
  try {
    const status = readFile(`/proc/${pid}/status`, 'utf8');
    const match = /^Cpus_allowed_list:\s*(.+)$/m.exec(status);
    effectiveCpusAllowed = match ? match[1].trim() : null;
  } catch {
    return { status: 'unavailable', expectedPin, effectiveCpusAllowed: null };
  }
  const expectedKey = normalizeCpuSetKey(expectedPin);
  const effectiveKey = normalizeCpuSetKey(effectiveCpusAllowed);
  if (!expectedKey || !effectiveKey) {
    return { status: 'unavailable', expectedPin, effectiveCpusAllowed };
  }
  return {
    status: expectedKey === effectiveKey ? 'verified' : 'failed',
    expectedPin,
    effectiveCpusAllowed,
  };
}

export function verifyPlacement({ server = null, driver = null, capabilities = null, isolatedHostProof = false } = {}) {
  const reasons = [];
  const evalRole = (entry) => {
    if (!entry) return null;
    const aff = entry.effectiveCpusAllowed !== undefined
      ? {
          status: !entry.expectedPin
            ? 'unpinned'
            : normalizeCpuSetKey(entry.expectedPin) === normalizeCpuSetKey(entry.effectiveCpusAllowed)
              ? 'verified'
              : 'failed',
          expectedPin: entry.expectedPin ?? null,
          effectiveCpusAllowed: entry.effectiveCpusAllowed ?? null,
        }
      : verifyProcessAffinity(entry.pid, entry.expectedPin ?? null);
    const containmentVerified = Boolean(entry.cgroupDir && entry.cgroupProcsVerified === true);
    return { ...entry, affinityStatus: aff.status, effectiveCpusAllowed: aff.effectiveCpusAllowed, containmentVerified };
  };

  const s = evalRole(server);
  const d = evalRole(driver);
  const roles = [s, d].filter(Boolean);
  const anyAffinityFailed = roles.some((r) => r.affinityStatus === 'failed');
  const allAffinityVerified = roles.length > 0 && roles.every((r) => r.affinityStatus === 'verified');
  const allContainmentVerified = roles.length > 0 && roles.every((r) => r.containmentVerified);
  const cpusetDelegated = capabilities?.cpusetDelegated === true;

  let affinity = 'unavailable';
  if (anyAffinityFailed) {
    affinity = 'failed';
    reasons.push('effective_cpus_allowed_mismatch');
  } else if (allAffinityVerified) {
    affinity = 'verified';
  }

  let containment = 'unavailable';
  if (allContainmentVerified) {
    containment = 'cgroup_verified';
  } else if (roles.some((r) => r.cgroupDir)) {
    containment = 'unverified';
    reasons.push('cgroup_membership_unverified');
  }

  let isolation = 'not_enforced';
  let placementStrength = PLACEMENT_STRENGTH.UNVERIFIED;
  if (affinity === 'verified' && containment === 'cgroup_verified' && cpusetDelegated && isolatedHostProof === true) {
    isolation = 'isolated_verified';
    placementStrength = PLACEMENT_STRENGTH.ISOLATED_VERIFIED;
  } else if (containment === 'cgroup_verified' && affinity !== 'failed') {
    placementStrength = PLACEMENT_STRENGTH.CGROUP_CONTAINED;
    if (!cpusetDelegated) reasons.push('cpuset_not_delegated_and_no_kernel_cpu_reservation');
  } else if (affinity === 'verified') {
    placementStrength = PLACEMENT_STRENGTH.AFFINITY_ONLY;
    reasons.push('cgroup_containment_unavailable');
  } else if (reasons.length === 0) {
    reasons.push('placement_unverified');
  }

  return {
    applied: {
      affinity,
      containment,
      isolation,
      server: s,
      driver: d,
    },
    placementStrength,
    reasons,
  };
}

export function listStaleBenchmarkScopes({ execFile = execFileSync } = {}) {
  if (process.platform !== 'linux' || !hasBinary('systemctl')) {
    return { status: 'unavailable', units: [], error: null };
  }
  try {
    const raw = execFile(
      'systemctl',
      ['--user', 'list-units', '--type=scope', '--all', '--plain', '--no-legend', 'nextrush-bench-*.scope'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000 }
    );
    const units = raw
      .split('\n')
      .map((line) => line.trim().split(/\s+/)[0])
      .filter((unit) => unit && SCOPE_UNIT_REGEX.test(unit));
    return { status: 'measured', units, error: null };
  } catch (err) {
    return { status: 'failed', units: [], error: err?.message ?? String(err) };
  }
}

export function stopScopeUnit(scopeUnit, { execFile = execFileSync, timeoutMs = 5000 } = {}) {
  if (!SCOPE_UNIT_REGEX.test(String(scopeUnit ?? ''))) {
    return { stopped: false, reason: 'invalid_scope_unit_name' };
  }
  if (process.platform !== 'linux' || !hasBinary('systemctl')) {
    return { stopped: false, reason: 'systemctl_unavailable' };
  }
  try {
    execFile('systemctl', ['--user', 'stop', scopeUnit], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
    });
    return { stopped: true, reason: null };
  } catch (err) {
    return { stopped: false, reason: err?.message ?? String(err) };
  }
}

export function isScopeUnitActive(scopeUnit, { execFile = execFileSync, timeoutMs = 5000 } = {}) {
  if (!SCOPE_UNIT_REGEX.test(String(scopeUnit ?? ''))) return null;
  if (process.platform !== 'linux' || !hasBinary('systemctl')) return null;
  try {
    const out = execFile('systemctl', ['--user', 'is-active', scopeUnit], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
    }).trim();
    return out === 'active' || out === 'activating' || out === 'deactivating';
  } catch (err) {
    const stdout = String(err?.stdout ?? '').trim();
    if (stdout === 'inactive' || stdout === 'failed' || stdout === 'unknown' || stdout === 'dead') return false;
    return null;
  }
}

export function verifyScopeEmpty(cgroupDir, { readFile = readFileSync, exists = existsSync } = {}) {
  if (!cgroupDir) return { empty: false, remainingPids: [], reason: 'no_cgroup_dir' };
  const procsPath = join(cgroupDir, 'cgroup.procs');
  if (!exists(procsPath)) return { empty: true, remainingPids: [], reason: 'cgroup_removed' };
  try {
    const raw = readFile(procsPath, 'utf8').trim();
    const remainingPids = raw ? raw.split(/\s+/).map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
    return { empty: remainingPids.length === 0, remainingPids, reason: remainingPids.length === 0 ? null : 'pids_still_present' };
  } catch (err) {
    return { empty: false, remainingPids: [], reason: err?.message ?? String(err) };
  }
}

export function wrapWithSystemdUserScope(
  command,
  args,
  {
    scopeUnit = `nextrush-bench-${process.pid}-${Date.now()}`,
    hasSystemdRun = hasBinary('systemd-run'),
    cpuWeight = null,
    ioWeight = null,
    cpuQuota = null,
  } = {}
) {
  if (!hasSystemdRun || process.platform !== 'linux') {
    return { wrapped: false, scopeUnit: null, command, args: [...args] };
  }
  const propArgs = ['-p', 'MemoryAccounting=yes'];
  if (typeof cpuWeight === 'number' && Number.isInteger(cpuWeight) && cpuWeight >= 1 && cpuWeight <= 10000) {
    propArgs.push('-p', `CPUWeight=${cpuWeight}`);
  }
  if (typeof ioWeight === 'number' && Number.isInteger(ioWeight) && ioWeight >= 1 && ioWeight <= 10000) {
    propArgs.push('-p', `IOWeight=${ioWeight}`);
  }
  if (typeof cpuQuota === 'string' && cpuQuota.trim() !== '') {
    propArgs.push('-p', `CPUQuota=${cpuQuota.trim()}`);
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
      ...propArgs,
      '--',
      command,
      ...args,
    ],
  };
}
