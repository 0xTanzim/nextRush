import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';

import { hasBinary } from '../core/binary.js';

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

function readBunVersion() {
  try {
    return execSync('bun --version', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

export function getSystemInfo() {
  const bunVersion = readBunVersion();
  return {
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    ...(bunVersion ? { bunVersion: `v${bunVersion}` } : {}),
    cpuModel: os.cpus()[0]?.model || 'unknown',
    cpuCores: os.cpus().length,
    totalMemory: formatBytes(os.totalmem()),
    freeMemory: formatBytes(os.freemem()),
    kernelVersion: os.release(),
    uptime: `${Math.floor(os.uptime() / 3600)}h`,
    timestamp: new Date().toISOString(),
  };
}

export function hasTaskset() {
  return hasBinary('taskset');
}

export function countPinnedCpus(spec) {
  if (typeof spec !== 'string' || spec.trim() === '') return null;

  let total = 0;
  for (const part of spec.split(',')) {
    const range = part.trim();
    if (range === '') continue;
    const match = /^(\d+)(?:-(\d+))?$/.exec(range);
    if (!match) return null;
    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);
    if (end < start) return null;
    total += end - start + 1;
  }
  return total > 0 ? total : null;
}

export function resolveClientThreads(requested, clientPinCores) {
  const pinnedCpus = countPinnedCpus(clientPinCores);
  if (pinnedCpus === null || requested <= pinnedCpus) {
    return { threads: requested, capped: false, pinnedCpus };
  }
  return { threads: pinnedCpus, capped: true, pinnedCpus };
}

export function hostLoadAverage() {
  const [oneMinute] = os.loadavg();
  return typeof oneMinute === 'number' && Number.isFinite(oneMinute)
    ? Math.round(oneMinute * 100) / 100
    : null;
}

export function captureEnvironmentSnapshot() {
  const { governors, turboDisabled } = checkCpuGovernorAndTurbo();
  return {
    capturedAt: new Date().toISOString(),
    hostLoadAvg: hostLoadAverage(),
    governors,
    turboDisabled,
  };
}

export function expandCpuList(spec) {
  if (typeof spec !== 'string' || spec.trim() === '') return [];
  const cpus = new Set();
  for (const part of spec.split(',')) {
    const range = part.trim();
    if (!range) continue;
    const match = /^(\d+)(?:-(\d+))?$/.exec(range);
    if (!match) return [];
    const start = Number(match[1]);
    const end = match[2] === undefined ? start : Number(match[2]);
    if (end < start) return [];
    for (let i = start; i <= end; i++) cpus.add(i);
  }
  return [...cpus].sort((a, b) => a - b);
}

export function readPhysicalCoreGroups() {
  if (process.platform !== 'linux') return [];
  const cpuDir = '/sys/devices/system/cpu';
  if (!existsSync(cpuDir)) return [];

  const groups = new Map();
  let entries;
  try {
    entries = readdirSync(cpuDir);
  } catch {
    return [];
  }

  for (const entry of entries) {
    if (!/^cpu\d+$/.test(entry)) continue;
    const sibPath = `${cpuDir}/${entry}/topology/thread_siblings_list`;
    if (!existsSync(sibPath)) continue;
    try {
      const list = expandCpuList(readFileSync(sibPath, 'utf8'));
      if (list.length === 0) continue;
      const key = list.join(',');
      if (!groups.has(key)) groups.set(key, list);
    } catch {
    }
  }

  return [...groups.values()].sort((a, b) => a[0] - b[0]);
}

const byNumber = (x, y) => x - y;

export function allocateDisjointPins({
  serverCount = 1,
  groups = readPhysicalCoreGroups(),
  logicalCpus = os.cpus().length,
} = {}) {
  if (groups.length >= serverCount + 1) {
    const reserveForOs = groups.length >= serverCount + 3;
    const serverGroups = groups.slice(groups.length - serverCount);
    const remaining = groups.slice(0, groups.length - serverCount);
    const reservedGroup = reserveForOs ? remaining[0] : null;
    const clientGroups = reserveForOs ? remaining.slice(1) : remaining;
    return {
      serverPin: serverGroups.flat().sort(byNumber).join(','),
      clientPin: clientGroups.map((g) => g[0]).join(','),
      reservedPin: reservedGroup ? [...reservedGroup].sort(byNumber).join(',') : null,
      physicalCores: groups.length,
      logicalCpus: groups.reduce((acc, g) => acc + g.length, 0),
    };
  }

  if (logicalCpus >= 2) {
    return {
      serverPin: '0',
      clientPin: logicalCpus > 2 ? `1-${logicalCpus - 1}` : '1',
      reservedPin: null,
      physicalCores: groups.length || logicalCpus,
      logicalCpus,
    };
  }

  return { serverPin: null, clientPin: null, reservedPin: null, physicalCores: logicalCpus, logicalCpus };
}

export function allocateServerOnlyPin({
  groups = readPhysicalCoreGroups(),
  logicalCpus = os.cpus().length,
} = {}) {
  if (groups.length >= 3) {
    const reserved = groups[0];
    return {
      serverPin: groups.slice(1).flat().sort(byNumber).join(','),
      reservedPin: [...reserved].sort(byNumber).join(','),
      physicalCores: groups.length,
      logicalCpus: groups.reduce((acc, g) => acc + g.length, 0),
    };
  }
  if (logicalCpus >= 2) {
    return {
      serverPin: logicalCpus > 2 ? `1-${logicalCpus - 1}` : '1',
      reservedPin: '0',
      physicalCores: groups.length || logicalCpus,
      logicalCpus,
    };
  }
  return { serverPin: null, reservedPin: null, physicalCores: groups.length || logicalCpus, logicalCpus };
}

export function allocateClientOnlyPin({ logicalCpus = os.cpus().length } = {}) {
  if (logicalCpus >= 2) {
    return {
      clientPin: logicalCpus > 2 ? `1-${logicalCpus - 1}` : '1',
      reservedPin: '0',
      logicalCpus,
    };
  }
  return { clientPin: null, reservedPin: null, logicalCpus };
}

export function pinsSharePhysicalCore(pinA, pinB, { groups = readPhysicalCoreGroups() } = {}) {
  const cpusA = new Set(expandCpuList(pinA));
  const cpusB = new Set(expandCpuList(pinB));
  if (cpusA.size === 0 || cpusB.size === 0) return false;

  for (const c of cpusA) {
    if (cpusB.has(c)) return true;
  }

  for (const group of groups) {
    const hasA = group.some((c) => cpusA.has(c));
    const hasB = group.some((c) => cpusB.has(c));
    if (hasA && hasB) return true;
  }
  return false;
}

export function checkCpuGovernorAndTurbo() {
  const warnings = [];
  if (process.platform !== 'linux') {
    return { governors: [], powersave: false, turboDisabled: null, warnings };
  }

  const govSet = new Set();
  const cpuDir = '/sys/devices/system/cpu';
  try {
    for (const entry of readdirSync(cpuDir)) {
      if (!/^cpu\d+$/.test(entry)) continue;
      const govPath = `${cpuDir}/${entry}/cpufreq/scaling_governor`;
      if (existsSync(govPath)) {
        govSet.add(readFileSync(govPath, 'utf8').trim());
      }
    }
  } catch {
  }

  const governors = [...govSet];
  const powersave = governors.includes('powersave');
  if (powersave) {
    warnings.push(
      `CPU governor is "${governors.join(', ')}" (frequency scaling can add 5-15% latency/RPS variance; consider "cpupower frequency-set -g performance").`
    );
  }

  let turboDisabled = null;
  const noTurboPath = `${cpuDir}/intel_pstate/no_turbo`;
  if (existsSync(noTurboPath)) {
    try {
      turboDisabled = readFileSync(noTurboPath, 'utf8').trim() === '1';
      if (!turboDisabled && powersave) {
        warnings.push('Intel Turbo Boost is active alongside powersave — thermal throttling may occur on sustained multi-run sweeps.');
      }
    } catch {
    }
  }

  return { governors, powersave, turboDisabled, warnings };
}
