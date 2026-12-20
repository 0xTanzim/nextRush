import { readFileSync } from 'node:fs';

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
  { clientCpus = [], clientSiblingCpus = [], osCpus = [] } = {},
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
      const osCpuPct = osCpus.length > 0 ? cpuBusyPct(before, after, osCpus) : null;
      return {
        clientCpuPct,
        clientSiblingNoisePct,
        osCpuPct,
        saturated: typeof clientCpuPct === 'number' && clientCpuPct >= maxClientBusyPct,
        noisy: typeof clientSiblingNoisePct === 'number' && clientSiblingNoisePct >= maxSiblingNoisePct,
      };
    },
  };
}
