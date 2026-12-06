/** System information and byte formatting. */

import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';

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

/** Whether the `taskset` binary is available (Linux CPU pinning). */
export function hasTaskset() {
  try {
    execSync('command -v taskset', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Count the logical CPUs a `taskset -c` spec selects.
 *
 * Accepts the same forms taskset does: `2`, `0-3`, `0,2,4`, `0-1,4-5`.
 *
 * @param {string | null | undefined} spec
 * @returns {number | null} the CPU count, or null when the spec is absent/unparseable
 */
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

/**
 * Load-generator thread count, capped to the CPUs it is actually pinned to.
 *
 * Thread count (a profile setting) and client pinning (a CLI flag) were chosen
 * independently, so a `standard` run pinned wrk's 4 threads onto 2 logical CPUs.
 * Measured on one unchanged raw-node process at 256 connections: 4 threads on
 * cores 0-1 gave 27,381 and 28,391 RPS, while a SINGLE thread on core 0 gave
 * 29,384 — the measuring instrument was contending with itself and adding
 * variance to every cell (audit F-25).
 *
 * @param {number} requested The profile's declared thread count.
 * @param {string | null} clientPinCores The `--client-pin` spec, if any.
 * @returns {{ threads: number, capped: boolean, pinnedCpus: number | null }}
 */
export function resolveClientThreads(requested, clientPinCores) {
  const pinnedCpus = countPinnedCpus(clientPinCores);
  if (pinnedCpus === null || requested <= pinnedCpus) {
    return { threads: requested, capped: false, pinnedCpus };
  }
  return { threads: pinnedCpus, capped: true, pinnedCpus };
}

/**
 * Host 1-minute load average at a point in time, or null off Linux/macOS.
 *
 * Recorded at run start so `derivePublishable` can refuse to stamp a comparison
 * publishable when it was measured on a busy machine (audit F-20).
 */
export function hostLoadAverage() {
  const [oneMinute] = os.loadavg();
  return typeof oneMinute === 'number' && Number.isFinite(oneMinute)
    ? Math.round(oneMinute * 100) / 100
    : null;
}

/** Host state at one instant. Taken before the first server starts and again after the last one stops. */
export function captureEnvironmentSnapshot() {
  const { governors, turboDisabled } = checkCpuGovernorAndTurbo();
  return {
    capturedAt: new Date().toISOString(),
    hostLoadAvg: hostLoadAverage(),
    governors,
    turboDisabled,
  };
}

/** Expand a Linux CPU list (`0,4` or `0-3`) into sorted numeric CPU IDs. */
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

/**
 * Group logical CPUs by physical core using Linux sysfs `thread_siblings_list`.
 * Returns an array of physical core groups (each sorted ascending by CPU ID).
 */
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
      // ignore offline or unreadable CPU
    }
  }

  return [...groups.values()].sort((a, b) => a[0] - b[0]);
}

/**
 * Allocate SMT-disjoint CPU pins: picks the primary logical CPU of distinct
 * physical cores for the server and the remaining physical cores for the client.
 * Never assigns SMT siblings of the same physical core to both sides.
 */
export function allocateDisjointPins({ serverCount = 1 } = {}) {
  const groups = readPhysicalCoreGroups();
  if (groups.length >= serverCount + 1) {
    const serverCpus = groups.slice(0, serverCount).map((g) => g[0]);
    const clientCpus = groups.slice(serverCount).map((g) => g[0]);
    return {
      serverPin: serverCpus.join(','),
      clientPin: clientCpus.join(','),
      physicalCores: groups.length,
      logicalCpus: groups.reduce((acc, g) => acc + g.length, 0),
    };
  }

  const logical = os.cpus().length;
  if (logical >= 2) {
    return {
      serverPin: '0',
      clientPin: logical > 2 ? `1-${logical - 1}` : '1',
      physicalCores: logical,
      logicalCpus: logical,
    };
  }

  return { serverPin: null, clientPin: null, physicalCores: logical, logicalCpus: logical };
}

/** Check whether two CPU pin specs share any physical core (including SMT siblings). */
export function pinsSharePhysicalCore(pinA, pinB) {
  const cpusA = new Set(expandCpuList(pinA));
  const cpusB = new Set(expandCpuList(pinB));
  if (cpusA.size === 0 || cpusB.size === 0) return false;

  for (const c of cpusA) {
    if (cpusB.has(c)) return true;
  }

  const groups = readPhysicalCoreGroups();
  for (const group of groups) {
    const hasA = group.some((c) => cpusA.has(c));
    const hasB = group.some((c) => cpusB.has(c));
    if (hasA && hasB) return true;
  }
  return false;
}

/**
 * Read Linux CPU scaling governor and Intel Turbo Boost status (zero sudo).
 * Returns pre-flight diagnostics so variance sources are always visible.
 */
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
    // ignore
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
      // ignore
    }
  }

  return { governors, powersave, turboDisabled, warnings };
}
