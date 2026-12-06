/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

export interface CgroupAndMemorySnapshot {
  readonly memoryMaxBytes?: number;
  readonly memoryCurrentBytes?: number;
  readonly memoryMaxMb?: number;
  readonly cpuQuota?: number;
  readonly cpuNrThrottled?: number;
  readonly cpuThrottledUsec?: number;
  readonly pssBytes?: number;
  readonly privateDirtyBytes?: number;
  readonly sharedCleanBytes?: number;
}

export interface CgroupReadOptions {
  readonly cgroupRoot?: string;
  readonly smapsPath?: string;
}

const DEFAULT_CGROUP_ROOT = '/sys/fs/cgroup';
const DEFAULT_SMAPS_PATH = '/proc/self/smaps_rollup';
const BYTES_PER_MIB = 1024 * 1024;

export function parseCgroupInt(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === 'max') {
    return undefined;
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0) {
    return undefined;
  }
  return value;
}

export function parseCgroupCpuMax(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return undefined;
  }
  const parts = trimmed.split(/\s+/);
  const quotaStr = parts[0];
  const periodStr = parts[1];
  if (quotaStr === undefined || quotaStr === 'max' || periodStr === undefined) {
    return undefined;
  }
  const quota = Number(quotaStr);
  const period = Number(periodStr);
  if (!Number.isFinite(quota) || !Number.isFinite(period) || quota <= 0 || period <= 0) {
    return undefined;
  }
  return quota / period;
}

export function parseCgroupCpuStat(raw: string): {
  readonly cpuNrThrottled?: number;
  readonly cpuThrottledUsec?: number;
} {
  let cpuNrThrottled: number | undefined;
  let cpuThrottledUsec: number | undefined;

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const spaceIdx = trimmed.indexOf(' ');
    if (spaceIdx === -1) continue;
    const key = trimmed.slice(0, spaceIdx);
    const val = parseCgroupInt(trimmed.slice(spaceIdx + 1));
    if (val === undefined) continue;
    if (key === 'nr_throttled') {
      cpuNrThrottled = val;
    } else if (key === 'throttled_usec') {
      cpuThrottledUsec = val;
    }
  }

  return {
    ...(cpuNrThrottled !== undefined ? { cpuNrThrottled } : {}),
    ...(cpuThrottledUsec !== undefined ? { cpuThrottledUsec } : {}),
  };
}

function parseSmapsKbLine(line: string): number | undefined {
  const colonIdx = line.indexOf(':');
  if (colonIdx === -1) return undefined;
  const rest = line.slice(colonIdx + 1).trim();
  const numStr = rest.split(/\s+/)[0];
  if (numStr === undefined) return undefined;
  const kb = Number(numStr);
  if (!Number.isFinite(kb) || kb < 0) return undefined;
  return kb * 1024;
}

export function parseSmapsRollup(raw: string): {
  readonly pssBytes?: number;
  readonly privateDirtyBytes?: number;
  readonly sharedCleanBytes?: number;
} {
  let pssBytes: number | undefined;
  let privateDirtyBytes: number | undefined;
  let sharedCleanBytes: number | undefined;

  for (const line of raw.split('\n')) {
    if (line.startsWith('Pss:')) {
      pssBytes = parseSmapsKbLine(line);
    } else if (line.startsWith('Private_Dirty:')) {
      privateDirtyBytes = parseSmapsKbLine(line);
    } else if (line.startsWith('Shared_Clean:')) {
      sharedCleanBytes = parseSmapsKbLine(line);
    }
  }

  return {
    ...(pssBytes !== undefined ? { pssBytes } : {}),
    ...(privateDirtyBytes !== undefined ? { privateDirtyBytes } : {}),
    ...(sharedCleanBytes !== undefined ? { sharedCleanBytes } : {}),
  };
}

async function safeReadText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

function safeReadTextSync(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
}

function buildSnapshot(
  memMaxRaw: string | undefined,
  memCurrentRaw: string | undefined,
  cpuMaxRaw: string | undefined,
  cpuStatRaw: string | undefined,
  smapsRaw: string | undefined,
): CgroupAndMemorySnapshot {
  const memoryMaxBytes = memMaxRaw !== undefined ? parseCgroupInt(memMaxRaw) : undefined;
  const memoryCurrentBytes = memCurrentRaw !== undefined ? parseCgroupInt(memCurrentRaw) : undefined;
  const memoryMaxMb = memoryMaxBytes !== undefined ? memoryMaxBytes / BYTES_PER_MIB : undefined;
  const cpuQuota = cpuMaxRaw !== undefined ? parseCgroupCpuMax(cpuMaxRaw) : undefined;
  const cpuStat = cpuStatRaw !== undefined ? parseCgroupCpuStat(cpuStatRaw) : {};
  const smaps = smapsRaw !== undefined ? parseSmapsRollup(smapsRaw) : {};

  return {
    ...(memoryMaxBytes !== undefined ? { memoryMaxBytes } : {}),
    ...(memoryCurrentBytes !== undefined ? { memoryCurrentBytes } : {}),
    ...(memoryMaxMb !== undefined ? { memoryMaxMb } : {}),
    ...(cpuQuota !== undefined ? { cpuQuota } : {}),
    ...cpuStat,
    ...smaps,
  };
}

export async function readCgroupAndMemoryStats(
  options?: CgroupReadOptions,
): Promise<CgroupAndMemorySnapshot> {
  const root = options?.cgroupRoot ?? DEFAULT_CGROUP_ROOT;
  const smapsPath = options?.smapsPath ?? DEFAULT_SMAPS_PATH;

  const [memMaxRaw, memCurrentRaw, cpuMaxRaw, cpuStatRaw, smapsRaw] = await Promise.all([
    safeReadText(`${root}/memory.max`),
    safeReadText(`${root}/memory.current`),
    safeReadText(`${root}/cpu.max`),
    safeReadText(`${root}/cpu.stat`),
    safeReadText(smapsPath),
  ]);

  return buildSnapshot(memMaxRaw, memCurrentRaw, cpuMaxRaw, cpuStatRaw, smapsRaw);
}

export function readCgroupAndMemoryStatsSync(options?: CgroupReadOptions): CgroupAndMemorySnapshot {
  const root = options?.cgroupRoot ?? DEFAULT_CGROUP_ROOT;
  const smapsPath = options?.smapsPath ?? DEFAULT_SMAPS_PATH;

  return buildSnapshot(
    safeReadTextSync(`${root}/memory.max`),
    safeReadTextSync(`${root}/memory.current`),
    safeReadTextSync(`${root}/cpu.max`),
    safeReadTextSync(`${root}/cpu.stat`),
    safeReadTextSync(smapsPath),
  );
}
