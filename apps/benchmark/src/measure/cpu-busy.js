import { readFileSync } from 'node:fs';

import { MAX_CLIENT_CPU_BUSY_PCT } from '../core/stats.js';

export { MAX_CLIENT_CPU_BUSY_PCT };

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
    cpus.set(Number(match[1]), { busy, total: busy + idle + iowait, steal });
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
      const after = parseProcStatCpus(endText);
      const busyPct = cpuBusyPct(before, after, cpus);
      if (busyPct === null) return null;
      let stealDelta = 0;
      let totalDelta = 0;
      for (const cpu of cpus) {
        stealDelta += (after.get(cpu)?.steal ?? 0) - (before.get(cpu)?.steal ?? 0);
        totalDelta += (after.get(cpu)?.total ?? 0) - (before.get(cpu)?.total ?? 0);
      }
      const stealPct = totalDelta > 0 ? Number(((stealDelta / totalDelta) * 100).toFixed(1)) : null;
      return { cpus: [...cpus], busyPct, stealPct };
    },
  };
}
