import { readFileSync } from 'node:fs';
import os from 'node:os';
import { allocateDisjointPins, expandCpuList, readPhysicalCoreGroups } from '../exec/system.js';

export const MAX_CLIENT_CPU_BUSY_PCT = 70;

export function readProcStat() {
  try {
    return readFileSync('/proc/stat', 'utf8');
  } catch {
    return null;
  }
}

export function parseProcStatCpus(text) {
  const cpus = new Map();
  for (const line of String(text ?? '').split('\n')) {
    const match = /^cpu(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const [user = 0, nice = 0, system = 0, idle = 0, iowait = 0, irq = 0, softirq = 0, steal = 0] = match[2]
      .trim()
      .split(/\s+/)
      .map(Number);
    const busy = user + nice + system + irq + softirq + steal;
    cpus.set(Number(match[1]), { busy, total: busy + idle + iowait });
  }
  return cpus;
}

export function cpuBusyPct(before, after, cpus) {
  let busy = 0;
  let total = 0;
  for (const cpu of cpus) {
    const start = before.get(cpu);
    const end = after.get(cpu);
    if (!start || !end) return null;
    busy += end.busy - start.busy;
    total += end.total - start.total;
  }
  if (total <= 0) return null;
  return Number(((busy / total) * 100).toFixed(1));
}

export function startCpuWindow(cpus, { read = readProcStat } = {}) {
  const startText = read();
  if (startText === null || startText === undefined) return { stop: () => null };
  const before = parseProcStatCpus(startText);
  return {
    stop() {
      const endText = read();
      if (endText === null || endText === undefined) return null;
      const busyPct = cpuBusyPct(before, parseProcStatCpus(endText), cpus);
      return busyPct === null ? null : { cpus: [...cpus], busyPct };
    },
  };
}

export function startInterferenceWindow(
  { clientCpus = [], clientSiblingCpus = [], serverCpus = [], serverSiblingCpus = [], osCpus = [] } = {},
  { read = readProcStat, maxClientBusyPct = MAX_CLIENT_CPU_BUSY_PCT, maxSiblingNoisePct = 15 } = {}
) {
  const startText = read();
  if (startText === null || startText === undefined) return { stop: () => null };
  const before = parseProcStatCpus(startText);
  return {
    stop() {
      const endText = read();
      if (endText === null || endText === undefined) return null;
      const after = parseProcStatCpus(endText);
      const clientCpuPct = clientCpus.length > 0 ? cpuBusyPct(before, after, clientCpus) : null;
      const clientSiblingNoisePct = clientSiblingCpus.length > 0 ? cpuBusyPct(before, after, clientSiblingCpus) : null;
      const serverCpuPct = serverCpus.length > 0 ? cpuBusyPct(before, after, serverCpus) : null;
      const serverSiblingNoisePct = serverSiblingCpus.length > 0 ? cpuBusyPct(before, after, serverSiblingCpus) : null;
      const osCpuPct = osCpus.length > 0 ? cpuBusyPct(before, after, osCpus) : null;
      return {
        clientCpuPct,
        clientSiblingNoisePct,
        serverCpuPct,
        serverSiblingNoisePct,
        osCpuPct,
        saturated: typeof clientCpuPct === 'number' && clientCpuPct >= maxClientBusyPct,
        noisy: typeof clientSiblingNoisePct === 'number' && clientSiblingNoisePct >= maxSiblingNoisePct,
        serverNoisy: typeof serverSiblingNoisePct === 'number' && serverSiblingNoisePct >= maxSiblingNoisePct,
      };
    },
  };
}

const byNumber = (x, y) => x - y;

export async function selectQuietestDisjointPins({
  serverCount = 1,
  sampleMs = 500,
  groups = readPhysicalCoreGroups(),
  logicalCpus = os.cpus().length,
  read = readProcStat,
} = {}) {
  const fallback = () => {
    const base = allocateDisjointPins({ serverCount, groups, logicalCpus });
    const serverCpus = expandCpuList(base.serverPin);
    return { ...base, serverCpus, serverSiblingCpus: [], coreBusySnapshot: [] };
  };
  if (groups.length < serverCount + 1) return fallback();
  const startText = read();
  if (!startText) return fallback();
  const before = parseProcStatCpus(startText);
  if (sampleMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, sampleMs));
  }
  const endText = read();
  if (!endText) return fallback();
  const after = parseProcStatCpus(endText);

  const scored = groups.map((group) => {
    const busy = cpuBusyPct(before, after, group);
    return { group, busyPct: busy ?? 0, firstCpu: group[0] };
  });

  const sortedByQuiet = [...scored].sort((a, b) => a.busyPct - b.busyPct || b.firstCpu - a.firstCpu);
  const reserveForOs = groups.length >= serverCount + 3;
  const serverGroups = sortedByQuiet.slice(0, serverCount).map((s) => s.group);
  const rest = sortedByQuiet.slice(serverCount);
  const reservedGroup = reserveForOs
    ? [...rest].sort((a, b) => b.busyPct - a.busyPct || a.firstCpu - b.firstCpu)[0].group
    : null;
  const clientGroups = reserveForOs
    ? rest.filter((s) => s.group !== reservedGroup).map((s) => s.group)
    : rest.map((s) => s.group);

  const serverPinCpus = serverGroups.flat().sort(byNumber);
  const clientPinCpus = clientGroups.map((g) => g[0]).sort(byNumber);
  const clientSet = new Set(clientPinCpus);
  const clientSiblingCpus = clientGroups.flat().filter((c) => !clientSet.has(c)).sort(byNumber);
  const osCpus = reservedGroup ? [...reservedGroup].sort(byNumber) : [];
  const allNonServerCpus = [...new Set([...osCpus, ...clientSiblingCpus])].sort(byNumber);

  return {
    serverPin: serverPinCpus.join(','),
    clientPin: clientPinCpus.join(','),
    reservedPin: reservedGroup ? osCpus.join(',') : null,
    serverCpus: serverPinCpus,
    serverSiblingCpus: [],
    clientSiblingCpus,
    osCpus,
    allNonServerCpus,
    physicalCores: groups.length,
    logicalCpus: groups.reduce((acc, g) => acc + g.length, 0),
    coreBusySnapshot: scored.map(({ group, busyPct }) => ({ cpus: group.join(','), busyPct })),
  };
}
