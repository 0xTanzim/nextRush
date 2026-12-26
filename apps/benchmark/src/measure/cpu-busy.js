import { readFileSync } from 'node:fs';
import os from 'node:os';
import { METRIC_STATUS, createMetricEnvelope } from '../core/metric-status.js';
import { DEFAULT_POLICY_CONFIG } from '../core/policy.js';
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
    cpus.set(Number(match[1]), { busy, total: busy + idle + iowait, iowait, irq, softirq, steal });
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
    const dBusy = end.busy - start.busy;
    const dTotal = end.total - start.total;
    if (!Number.isFinite(dBusy) || !Number.isFinite(dTotal) || dBusy < 0 || dTotal < 0 || dBusy > dTotal) {
      return null;
    }
    busy += dBusy;
    total += dTotal;
  }
  if (total <= 0) return null;
  return Number(((busy / total) * 100).toFixed(1));
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function setDeltaMetrics(before, after, cpus, dtUs) {
  if (!before || !after || !Array.isArray(cpus) || cpus.length === 0 || !(dtUs > 0)) {
    return { valid: false, reason: 'missing_inputs' };
  }
  let busyCores = 0;
  let maxSingleCpuPct = null;
  let softirqTotal = 0;
  let stealTotal = 0;
  let iowaitTotal = 0;
  let totalTicks = 0;
  for (const cpu of cpus) {
    const s = before.get(cpu);
    const e = after.get(cpu);
    if (!s || !e) return { valid: false, reason: `missing_cpu_${cpu}` };
    const dBusy = e.busy - s.busy;
    const dTotal = e.total - s.total;
    if (!Number.isFinite(dBusy) || !Number.isFinite(dTotal) || dBusy < 0 || dTotal <= 0 || dBusy > dTotal) {
      return { valid: false, reason: `negative_or_invalid_delta_cpu_${cpu}` };
    }
    const frac = dBusy / dTotal;
    busyCores += frac;
    const pct = frac * 100;
    maxSingleCpuPct = maxSingleCpuPct === null ? pct : Math.max(maxSingleCpuPct, pct);
    softirqTotal += Math.max(0, (e.softirq ?? 0) - (s.softirq ?? 0));
    stealTotal += Math.max(0, (e.steal ?? 0) - (s.steal ?? 0));
    iowaitTotal += Math.max(0, (e.iowait ?? 0) - (s.iowait ?? 0));
    totalTicks += dTotal;
  }
  return {
    valid: true,
    cpuCount: cpus.length,
    busyCores,
    busyUs: busyCores * dtUs,
    maxSingleCpuPct: round2(maxSingleCpuPct ?? 0),
    softirqPct: totalTicks > 0 ? round2((softirqTotal / totalTicks) * 100) : null,
    stealPct: totalTicks > 0 ? round2((stealTotal / totalTicks) * 100) : null,
    iowaitPct: totalTicks > 0 ? round2((iowaitTotal / totalTicks) * 100) : null,
  };
}

function isSubset(sub, sup) {
  if (!Array.isArray(sub) || sub.length === 0) return false;
  const supSet = new Set(sup);
  return sub.every((c) => supSet.has(c));
}

function hasOverlap(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || b.length === 0) return false;
  const bSet = new Set(b);
  return a.some((c) => bSet.has(c));
}

function unavailableMetric(name, error, source = 'cpu_attribution') {
  return createMetricEnvelope({ name, status: METRIC_STATUS.UNAVAILABLE, value: null, source, error });
}

function invalidMetric(name, error, extra = {}) {
  return {
    ...createMetricEnvelope({ name, status: METRIC_STATUS.INVALID, value: null, source: 'cpu_attribution', error }),
    ...extra,
  };
}

function computeForeignEnvelope({ nameCores, namePct, setStats, selfDeltaUs, observerDeltaUs, observerSubset, observerOverlaps, dtUs, jitterTolerancePct }) {
  if (!setStats.valid) {
    return {
      cores: invalidMetric(nameCores, setStats.reason),
      pct: invalidMetric(namePct, setStats.reason),
      observerOverlapAmbiguous: observerOverlaps && !observerSubset,
    };
  }
  if (typeof selfDeltaUs !== 'number' || !Number.isFinite(selfDeltaUs) || selfDeltaUs < 0) {
    return {
      cores: unavailableMetric(nameCores, 'self_cpu_unavailable'),
      pct: unavailableMetric(namePct, 'self_cpu_unavailable'),
      observerOverlapAmbiguous: observerOverlaps && !observerSubset,
    };
  }
  const obsSub = observerSubset && typeof observerDeltaUs === 'number' && Number.isFinite(observerDeltaUs) && observerDeltaUs >= 0
    ? observerDeltaUs
    : 0;
  const rawForeignUs = setStats.busyUs - selfDeltaUs - obsSub;
  const capacityUs = dtUs * setStats.cpuCount;
  const rawPct = round2((rawForeignUs / capacityUs) * 100);
  const rawCores = round2(rawForeignUs / dtUs);
  const observerOverlapAmbiguous = observerOverlaps && !observerSubset;

  if (rawPct < -jitterTolerancePct) {
    return {
      cores: invalidMetric(nameCores, 'foreign_cpu_negative_beyond_tolerance', { rawUnclampedPct: rawPct }),
      pct: invalidMetric(namePct, 'foreign_cpu_negative_beyond_tolerance', { rawUnclampedPct: rawPct }),
      observerOverlapAmbiguous,
    };
  }

  const clamped = rawPct < 0;
  const pctVal = clamped ? 0 : rawPct;
  const coreVal = clamped ? 0 : rawCores;
  const limitations = [];
  if (clamped) limitations.push(`clamped_within_${jitterTolerancePct}pct_accounting_jitter`);
  if (observerOverlapAmbiguous) limitations.push('observer_overlap_ambiguous_not_subtracted');
  if (typeof setStats.softirqPct === 'number' && setStats.softirqPct >= 5) {
    limitations.push('loopback_softirq_may_appear_in_foreign_delta');
  }

  return {
    cores: {
      ...createMetricEnvelope({
        name: nameCores,
        status: METRIC_STATUS.MEASURED,
        value: coreVal,
        unit: 'cores',
        source: 'proc_stat_minus_self',
        limitations,
      }),
      ...(clamped ? { quantizationClamped: true, rawUnclampedPct: rawPct } : {}),
    },
    pct: {
      ...createMetricEnvelope({
        name: namePct,
        status: METRIC_STATUS.MEASURED,
        value: pctVal,
        unit: 'pct',
        source: 'proc_stat_minus_self',
        limitations,
      }),
      ...(clamped ? { quantizationClamped: true, rawUnclampedPct: rawPct } : {}),
    },
    observerOverlapAmbiguous,
  };
}

export function computeAttributionSlice({
  prevHost = null,
  nextHost = null,
  clientCpus = [],
  serverCpus = [],
  observerCpus = [],
  driverSelfDeltaUs = null,
  serverSelfDeltaUs = null,
  observerSelfDeltaUs = null,
  dtUs = null,
  jitterTolerancePct = DEFAULT_POLICY_CONFIG.attributionJitterTolerancePct,
} = {}) {
  const clientSet = [...new Set(clientCpus)].sort((a, b) => a - b);
  const serverSet = [...new Set(serverCpus)].sort((a, b) => a - b);
  const obsSet = [...new Set(observerCpus)].sort((a, b) => a - b);
  const disjoint = !hasOverlap(clientSet, serverSet);

  const clientStats = setDeltaMetrics(prevHost, nextHost, clientSet, dtUs);
  const serverStats = setDeltaMetrics(prevHost, nextHost, serverSet, dtUs);

  const mkSelf = (name, deltaUs, cpuCount) => {
    if (!(dtUs > 0) || typeof deltaUs !== 'number' || !Number.isFinite(deltaUs)) {
      return { cores: unavailableMetric(`${name}Cores`, 'self_cpu_unavailable'), pct: unavailableMetric(`${name}Pct`, 'self_cpu_unavailable') };
    }
    if (deltaUs < 0) {
      return { cores: invalidMetric(`${name}Cores`, 'negative_self_cpu_delta'), pct: invalidMetric(`${name}Pct`, 'negative_self_cpu_delta') };
    }
    const cores = round2(deltaUs / dtUs);
    const pct = cpuCount > 0 ? round2((deltaUs / (dtUs * cpuCount)) * 100) : null;
    return {
      cores: createMetricEnvelope({ name: `${name}Cores`, status: METRIC_STATUS.MEASURED, value: cores, unit: 'cores', source: 'cgroup_or_proc_tree' }),
      pct: pct !== null
        ? createMetricEnvelope({ name: `${name}Pct`, status: METRIC_STATUS.MEASURED, value: pct, unit: 'pct', source: 'cgroup_or_proc_tree' })
        : unavailableMetric(`${name}Pct`, 'cpu_set_empty'),
    };
  };

  const driverSelf = mkSelf('driverSelfCpu', driverSelfDeltaUs, clientSet.length);
  const serverSelf = mkSelf('serverSelfCpu', serverSelfDeltaUs, serverSet.length);

  let clientForeign = {
    cores: unavailableMetric('clientForeignCpuCores', 'non_disjoint_cpu_set_use_shared_foreign'),
    pct: unavailableMetric('clientForeignCpuPct', 'non_disjoint_cpu_set_use_shared_foreign'),
    observerOverlapAmbiguous: false,
  };
  let serverForeign = {
    cores: unavailableMetric('serverForeignCpuCores', 'non_disjoint_cpu_set_use_shared_foreign'),
    pct: unavailableMetric('serverForeignCpuPct', 'non_disjoint_cpu_set_use_shared_foreign'),
    observerOverlapAmbiguous: false,
  };
  let sharedBenchmarkForeignCpuPct = unavailableMetric('sharedBenchmarkForeignCpuPct', 'sets_are_disjoint');

  if (disjoint) {
    clientForeign = computeForeignEnvelope({
      nameCores: 'clientForeignCpuCores',
      namePct: 'clientForeignCpuPct',
      setStats: clientStats,
      selfDeltaUs: driverSelfDeltaUs,
      observerDeltaUs: observerSelfDeltaUs,
      observerSubset: isSubset(obsSet, clientSet),
      observerOverlaps: hasOverlap(obsSet, clientSet),
      dtUs,
      jitterTolerancePct,
    });
    serverForeign = computeForeignEnvelope({
      nameCores: 'serverForeignCpuCores',
      namePct: 'serverForeignCpuPct',
      setStats: serverStats,
      selfDeltaUs: serverSelfDeltaUs,
      observerDeltaUs: observerSelfDeltaUs,
      observerSubset: isSubset(obsSet, serverSet),
      observerOverlaps: hasOverlap(obsSet, serverSet),
      dtUs,
      jitterTolerancePct,
    });
  } else {
    const unionSet = [...new Set([...clientSet, ...serverSet])].sort((a, b) => a - b);
    const unionStats = setDeltaMetrics(prevHost, nextHost, unionSet, dtUs);
    const validSelfDelta = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
    const hasInvalidSelfDelta =
      (typeof driverSelfDeltaUs === 'number' && (!Number.isFinite(driverSelfDeltaUs) || driverSelfDeltaUs < 0)) ||
      (typeof serverSelfDeltaUs === 'number' && (!Number.isFinite(serverSelfDeltaUs) || serverSelfDeltaUs < 0));
    const combinedSelf =
      validSelfDelta(driverSelfDeltaUs) && validSelfDelta(serverSelfDeltaUs)
        ? driverSelfDeltaUs + serverSelfDeltaUs
        : null;
    sharedBenchmarkForeignCpuPct = hasInvalidSelfDelta
      ? invalidMetric('sharedBenchmarkForeignCpuPct', 'negative_or_invalid_self_cpu_delta')
      : computeForeignEnvelope({
          nameCores: 'sharedBenchmarkForeignCpuCores',
          namePct: 'sharedBenchmarkForeignCpuPct',
          setStats: unionStats,
          selfDeltaUs: combinedSelf,
          observerDeltaUs: observerSelfDeltaUs,
          observerSubset: isSubset(obsSet, unionSet),
          observerOverlaps: hasOverlap(obsSet, unionSet),
          dtUs,
          jitterTolerancePct,
        }).pct;
  }

  return {
    disjoint,
    driverSelfCpuCores: driverSelf.cores,
    driverSelfCpuPct: driverSelf.pct,
    serverSelfCpuCores: serverSelf.cores,
    serverSelfCpuPct: serverSelf.pct,
    clientForeignCpuCores: clientForeign.cores,
    clientForeignCpuPct: clientForeign.pct,
    serverForeignCpuCores: serverForeign.cores,
    serverForeignCpuPct: serverForeign.pct,
    sharedBenchmarkForeignCpuPct,
    observerOverlapAmbiguous: clientForeign.observerOverlapAmbiguous || serverForeign.observerOverlapAmbiguous,
    clientMaxSingleCpuPct: clientStats.valid
      ? createMetricEnvelope({ name: 'clientMaxSingleCpuPct', status: METRIC_STATUS.MEASURED, value: clientStats.maxSingleCpuPct, unit: 'pct', source: 'proc_stat' })
      : unavailableMetric('clientMaxSingleCpuPct', clientStats.reason),
    serverMaxSingleCpuPct: serverStats.valid
      ? createMetricEnvelope({ name: 'serverMaxSingleCpuPct', status: METRIC_STATUS.MEASURED, value: serverStats.maxSingleCpuPct, unit: 'pct', source: 'proc_stat' })
      : unavailableMetric('serverMaxSingleCpuPct', serverStats.reason),
    softirqPct: clientStats.valid && clientStats.softirqPct !== null
      ? createMetricEnvelope({ name: 'softirqPct', status: METRIC_STATUS.MEASURED, value: clientStats.softirqPct, unit: 'pct', source: 'proc_stat' })
      : unavailableMetric('softirqPct', 'unavailable'),
    stealPct: clientStats.valid && clientStats.stealPct !== null
      ? createMetricEnvelope({ name: 'stealPct', status: METRIC_STATUS.MEASURED, value: clientStats.stealPct, unit: 'pct', source: 'proc_stat' })
      : unavailableMetric('stealPct', 'unavailable'),
    iowaitPct: clientStats.valid && clientStats.iowaitPct !== null
      ? createMetricEnvelope({ name: 'iowaitPct', status: METRIC_STATUS.MEASURED, value: clientStats.iowaitPct, unit: 'pct', source: 'proc_stat' })
      : unavailableMetric('iowaitPct', 'unavailable'),
  };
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
