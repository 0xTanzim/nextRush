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

function maxSingleCpuBusy(before, after, cpus) {
  let peak = null;
  for (const cpu of cpus) {
    const pct = cpuBusyPct(before, after, [cpu]);
    if (pct !== null) peak = peak === null ? pct : Math.max(peak, pct);
  }
  return peak;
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
  {
    read = readProcStat,
    maxClientBusyPct = MAX_CLIENT_CPU_BUSY_PCT,
    maxSiblingNoisePct = 15,
    sampleIntervalMs = read === readProcStat ? 1000 : 0,
    groups = null,
  } = {}
) {
  const startText = read();
  if (startText === null || startText === undefined) {
    return { sampleNow: () => null, stop: () => null };
  }
  const before = parseProcStatCpus(startText);
  let prev = before;
  let intervalCount = 0;
  let clientMaxSingleCpuPct = null;
  let clientPeakIntervalCpuPct = null;
  let clientSiblingPeakPct = null;
  let serverSiblingPeakPct = null;

  const updateMax = (current, candidate) =>
    candidate === null ? current : current === null ? candidate : Math.max(current, candidate);

  function recordSlice(next) {
    intervalCount += 1;
    if (clientCpus.length > 0) {
      clientPeakIntervalCpuPct = updateMax(clientPeakIntervalCpuPct, cpuBusyPct(prev, next, clientCpus));
      clientMaxSingleCpuPct = updateMax(clientMaxSingleCpuPct, maxSingleCpuBusy(prev, next, clientCpus));
    }
    if (clientSiblingCpus.length > 0) {
      clientSiblingPeakPct = updateMax(clientSiblingPeakPct, maxSingleCpuBusy(prev, next, clientSiblingCpus));
    }
    if (serverSiblingCpus.length > 0) {
      serverSiblingPeakPct = updateMax(serverSiblingPeakPct, maxSingleCpuBusy(prev, next, serverSiblingCpus));
    }
    prev = next;
  }

  function sampleNow() {
    const text = read();
    if (text === null || text === undefined) return null;
    recordSlice(parseProcStatCpus(text));
    return intervalCount;
  }

  const timer = sampleIntervalMs > 0 ? setInterval(sampleNow, sampleIntervalMs) : null;
  timer?.unref?.();

  return {
    sampleNow,
    stop() {
      if (timer) clearInterval(timer);
      const endText = read();
      if (endText === null || endText === undefined) return null;
      const after = parseProcStatCpus(endText);
      recordSlice(after);

      const clientCpuPct = clientCpus.length > 0 ? cpuBusyPct(before, after, clientCpus) : null;
      const clientSiblingNoisePct = clientSiblingCpus.length > 0 ? cpuBusyPct(before, after, clientSiblingCpus) : null;
      const serverCpuPct = serverCpus.length > 0 ? cpuBusyPct(before, after, serverCpus) : null;
      const serverSiblingNoisePct = serverSiblingCpus.length > 0 ? cpuBusyPct(before, after, serverSiblingCpus) : null;
      const osCpuPct = osCpus.length > 0 ? cpuBusyPct(before, after, osCpus) : null;

      const overallClientSinglePeak = clientCpus.length > 0 ? maxSingleCpuBusy(before, after, clientCpus) : null;
      clientMaxSingleCpuPct = updateMax(clientMaxSingleCpuPct, overallClientSinglePeak);
      const smtSiblingPeakPct = updateMax(clientSiblingPeakPct, serverSiblingPeakPct);

      const trackedCpus = [...new Set([...clientCpus, ...clientSiblingCpus, ...serverCpus, ...serverSiblingCpus, ...osCpus])].sort(
        (a, b) => a - b
      );
      const perCpuBusyPct = {};
      for (const cpu of trackedCpus) {
        const pct = cpuBusyPct(before, after, [cpu]);
        if (pct !== null) perCpuBusyPct[cpu] = pct;
      }

      const resolvedGroups = groups ?? (read === readProcStat ? readPhysicalCoreGroups() : []);
      const physicalCores = resolvedGroups.length > 0 ? resolvedGroups.length : null;
      const logicalCpus =
        resolvedGroups.length > 0 ? resolvedGroups.reduce((acc, g) => acc + g.length, 0) : null;

      return {
        clientCpuPct,
        clientCpuAvgPct: clientCpuPct,
        clientMaxSingleCpuPct,
        clientPeakIntervalCpuPct,
        clientSiblingNoisePct,
        clientSiblingPeakPct,
        serverCpuPct,
        serverSiblingNoisePct,
        serverSiblingPeakPct,
        smtSiblingPeakPct,
        osCpuPct,
        perCpuBusyPct,
        intervalCount,
        topology:
          physicalCores !== null
            ? {
                physicalCores,
                logicalCpus,
                smtThreadsPerCore: logicalCpus && physicalCores ? Math.round((logicalCpus / physicalCores) * 10) / 10 : null,
              }
            : null,
        saturated:
          (typeof clientCpuPct === 'number' && clientCpuPct >= maxClientBusyPct) ||
          (typeof clientMaxSingleCpuPct === 'number' && clientMaxSingleCpuPct >= maxClientBusyPct),
        noisy:
          (typeof clientSiblingNoisePct === 'number' && clientSiblingNoisePct >= maxSiblingNoisePct) ||
          (typeof clientSiblingPeakPct === 'number' && clientSiblingPeakPct >= maxSiblingNoisePct),
        serverNoisy:
          (typeof serverSiblingNoisePct === 'number' && serverSiblingNoisePct >= maxSiblingNoisePct) ||
          (typeof serverSiblingPeakPct === 'number' && serverSiblingPeakPct >= maxSiblingNoisePct),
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

  const rawScored = groups.map((group) => {
    const busy = cpuBusyPct(before, after, group);
    return { group, busyPct: busy, firstCpu: group[0] };
  });
  const scored = rawScored.filter((s) => typeof s.busyPct === 'number' && Number.isFinite(s.busyPct));
  if (scored.length < serverCount + 1) return fallback();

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
