import { readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';

import { METRIC_STATUS, createMetricEnvelope } from '../core/metric-status.js';

const PACKAGE_TEMP_TYPES = ['x86_pkg_temp', 'TCPU', 'coretemp', 'k10temp'];

export function computeEffectiveGhz(cycles, taskClockMs, cyclesScope = 'user', clockScope = 'user') {
  if (cyclesScope !== clockScope) {
    return createMetricEnvelope({
      name: 'effective_ghz',
      status: METRIC_STATUS.INVALID,
      value: null,
      unit: 'GHz',
      scope: `${cyclesScope}/${clockScope}`,
      error: 'counter_scope_mismatch',
      limitations: [`cyclesScope=${cyclesScope}`, `clockScope=${clockScope}`],
    });
  }
  if (
    typeof cycles !== 'number' ||
    typeof taskClockMs !== 'number' ||
    !Number.isFinite(cycles) ||
    !Number.isFinite(taskClockMs) ||
    cycles <= 0 ||
    taskClockMs <= 0
  ) {
    return createMetricEnvelope({
      name: 'effective_ghz',
      status: METRIC_STATUS.UNAVAILABLE,
      value: null,
      unit: 'GHz',
      scope: cyclesScope,
      error: 'missing_or_non_positive_counters',
    });
  }
  const ghz = Math.round((cycles / (taskClockMs * 1e6)) * 1000) / 1000;
  return createMetricEnvelope({
    name: 'effective_ghz',
    status: METRIC_STATUS.MEASURED,
    value: ghz,
    unit: 'GHz',
    source: 'perf_stat',
    scope: cyclesScope,
  });
}

export function readPackageTempC({
  readdir = readdirSync,
  readFile = readFileSync,
  thermalRoot = '/sys/class/thermal',
} = {}) {
  try {
    const zones = readdir(thermalRoot).filter((entry) => entry.startsWith('thermal_zone'));
    for (const preferred of PACKAGE_TEMP_TYPES) {
      for (const zone of zones) {
        try {
          const type = String(readFile(`${thermalRoot}/${zone}/type`, 'utf8')).trim();
          if (type !== preferred) continue;
          const raw = Number.parseInt(String(readFile(`${thermalRoot}/${zone}/temp`, 'utf8')).trim(), 10);
          if (Number.isFinite(raw)) {
            return createMetricEnvelope({
              name: 'package_temp_c',
              status: METRIC_STATUS.MEASURED,
              value: Math.round((raw / 1000) * 10) / 10,
              unit: 'celsius',
              source: `${thermalRoot}/${zone}/temp`,
              scope: 'package',
            });
          }
        } catch {
        }
      }
    }
  } catch {
  }
  return createMetricEnvelope({
    name: 'package_temp_c',
    status: METRIC_STATUS.UNAVAILABLE,
    value: null,
    unit: 'celsius',
    source: thermalRoot,
    scope: 'package',
    error: 'thermal_sensor_unavailable',
  });
}

export function readCpuFreqMhz({
  readFile = readFileSync,
  cpus = Array.from({ length: os.cpus().length }, (_, i) => i),
  cpuRoot = '/sys/devices/system/cpu',
} = {}) {
  const readings = [];
  let baseFreqMhz = null;
  for (const cpu of cpus) {
    try {
      const khz = Number.parseInt(String(readFile(`${cpuRoot}/cpu${cpu}/cpufreq/scaling_cur_freq`, 'utf8')).trim(), 10);
      if (Number.isFinite(khz) && khz > 0) readings.push(khz / 1000);
    } catch {
    }
  }
  try {
    const baseKhz = Number.parseInt(String(readFile(`${cpuRoot}/cpu0/cpufreq/base_frequency`, 'utf8')).trim(), 10);
    if (Number.isFinite(baseKhz) && baseKhz > 0) baseFreqMhz = Math.round(baseKhz / 1000);
  } catch {
  }
  if (readings.length === 0) {
    return createMetricEnvelope({
      name: 'cpu_freq_mhz',
      status: METRIC_STATUS.UNAVAILABLE,
      value: null,
      unit: 'MHz',
      source: cpuRoot,
      scope: 'host',
      error: 'cpufreq_unavailable',
    });
  }
  const avg = Math.round((readings.reduce((a, b) => a + b, 0) / readings.length) * 10) / 10;
  return Object.freeze({
    ...createMetricEnvelope({
      name: 'cpu_freq_mhz',
      status: METRIC_STATUS.MEASURED,
      value: avg,
      unit: 'MHz',
      source: `${cpuRoot}/cpu*/cpufreq/scaling_cur_freq`,
      scope: 'host',
      aggregation: 'mean',
    }),
    minMhz: Math.round(Math.min(...readings) * 10) / 10,
    maxMhz: Math.round(Math.max(...readings) * 10) / 10,
    baseFreqMhz,
    cpuCount: readings.length,
  });
}

export function evaluateThermalFreqStatus({
  startTempC = null,
  endTempC = null,
  startFreqMhz = null,
  endFreqMhz = null,
  baseFreqMhz = null,
} = {}) {
  const hasTemp = typeof endTempC === 'number' && Number.isFinite(endTempC);
  const hasFreq =
    typeof startFreqMhz === 'number' &&
    typeof endFreqMhz === 'number' &&
    Number.isFinite(startFreqMhz) &&
    Number.isFinite(endFreqMhz) &&
    startFreqMhz > 0;

  if (!hasTemp && !hasFreq) {
    return { status: 'sensor_unavailable', tempDeltaC: null, freqDriftPct: null, baseFreqMhz };
  }
  const tempDeltaC =
    hasTemp && typeof startTempC === 'number' && Number.isFinite(startTempC)
      ? Math.round((endTempC - startTempC) * 10) / 10
      : null;
  const freqDriftPct = hasFreq
    ? Math.round(((endFreqMhz - startFreqMhz) / startFreqMhz) * 1000) / 10
    : null;

  if (hasTemp && (endTempC >= 85 || (tempDeltaC !== null && tempDeltaC >= 12))) {
    return { status: 'thermal_elevated', tempDeltaC, freqDriftPct, baseFreqMhz };
  }
  if (freqDriftPct !== null && Math.abs(freqDriftPct) >= 8) {
    return { status: 'freq_drift_observed', tempDeltaC, freqDriftPct, baseFreqMhz };
  }
  return { status: 'nominal', tempDeltaC, freqDriftPct, baseFreqMhz };
}

export function parsePsiText(text) {
  const out = { some: null, full: null };
  for (const rawLine of String(text ?? '').split('\n')) {
    const match = /^(some|full)\s+avg10=([\d.]+)\s+avg60=([\d.]+)\s+avg300=([\d.]+)\s+total=(\d+)/.exec(rawLine.trim());
    if (!match) continue;
    out[match[1]] = {
      avg10: Number(match[2]),
      avg60: Number(match[3]),
      avg300: Number(match[4]),
      totalUs: Number(match[5]),
    };
  }
  if (!out.some && !out.full) return null;
  return out;
}

export function readPsiSnapshot({ readFile = readFileSync } = {}) {
  const readOne = (path) => {
    try {
      return parsePsiText(readFile(path, 'utf8'));
    } catch {
      return null;
    }
  };
  return {
    cpu: readOne('/proc/pressure/cpu'),
    memory: readOne('/proc/pressure/memory'),
    io: readOne('/proc/pressure/io'),
  };
}

export function readBoottimeMs({ readFile = readFileSync } = {}) {
  try {
    const raw = readFile('/proc/uptime', 'utf8').trim();
    const first = Number.parseFloat(raw.split(/\s+/)[0]);
    return Number.isFinite(first) && first >= 0 ? Math.round(first * 1000) : null;
  } catch {
    return null;
  }
}

export function readPowerSupplyState({
  powerRoot = '/sys/class/power_supply',
  readdir = readdirSync,
  readFile = readFileSync,
} = {}) {
  let entries;
  try {
    entries = readdir(powerRoot);
  } catch {
    return {
      ...createMetricEnvelope({
        name: 'power.source',
        status: METRIC_STATUS.UNAVAILABLE,
        value: null,
        source: 'sysfs_power_supply',
        error: 'power_supply_unavailable',
      }),
      mainsOnline: null,
      batteryStatus: null,
      batteryCapacityPct: null,
    };
  }
  const readTrim = (file) => {
    try {
      return readFile(file, 'utf8').trim();
    } catch {
      return null;
    }
  };
  let mainsOnline = null;
  let batteryStatus = null;
  let batteryCapacityPct = null;
  for (const name of entries) {
    const base = join(powerRoot, name);
    const type = readTrim(join(base, 'type'));
    if (type === 'Mains') {
      const online = readTrim(join(base, 'online'));
      if (online === '1') mainsOnline = true;
      else if (online === '0' && mainsOnline !== true) mainsOnline = false;
    } else if (type === 'Battery') {
      const status = readTrim(join(base, 'status'));
      const capRaw = readTrim(join(base, 'capacity'));
      if (status !== null && batteryStatus === null) batteryStatus = status;
      const cap = capRaw !== null ? Number.parseFloat(capRaw) : Number.NaN;
      if (Number.isFinite(cap) && batteryCapacityPct === null) batteryCapacityPct = cap;
    }
  }
  if (mainsOnline === true) {
    return {
      ...createMetricEnvelope({ name: 'power.source', status: METRIC_STATUS.MEASURED, value: 'ac', source: 'sysfs_power_supply' }),
      mainsOnline: true,
      batteryStatus,
      batteryCapacityPct,
    };
  }
  if (mainsOnline === false || batteryStatus === 'Discharging') {
    return {
      ...createMetricEnvelope({ name: 'power.source', status: METRIC_STATUS.MEASURED, value: 'battery', source: 'sysfs_power_supply' }),
      mainsOnline: mainsOnline === false ? false : null,
      batteryStatus,
      batteryCapacityPct,
    };
  }
  return {
    ...createMetricEnvelope({
      name: 'power.source',
      status: METRIC_STATUS.UNAVAILABLE,
      value: null,
      source: 'sysfs_power_supply',
      error: 'no_power_supply_sensors',
    }),
    mainsOnline,
    batteryStatus,
    batteryCapacityPct,
  };
}

export function computePsiDelta(start, end, elapsedMs) {
  if (!start || !end || !(elapsedMs > 0)) return null;
  const elapsedUs = elapsedMs * 1000;
  const deltaUs = (a, b) => (a && b && b.totalUs >= a.totalUs ? b.totalUs - a.totalUs : null);
  const someUs = deltaUs(start.some, end.some);
  const fullUs = deltaUs(start.full, end.full);
  return {
    someUs,
    fullUs,
    somePct: someUs !== null ? Math.round((someUs / elapsedUs) * 10000) / 100 : null,
    fullPct: fullUs !== null ? Math.round((fullUs / elapsedUs) * 10000) / 100 : null,
  };
}

function sumProcCounterLines(text) {
  const lines = String(text ?? '').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) return null;
  const headerCols = lines[0].trim().split(/\s+/).filter((c) => /^CPU\d+$/.test(c));
  const cpuCount = headerCols.length;
  if (cpuCount === 0) return null;
  const byType = {};
  let total = 0;
  for (let i = 1; i < lines.length; i++) {
    const match = /^\s*([^:\s]+):\s+(.*)$/.exec(lines[i]);
    if (!match) continue;
    const key = match[1];
    const parts = match[2].trim().split(/\s+/);
    let rowSum = 0;
    for (let c = 0; c < cpuCount && c < parts.length; c++) {
      const n = Number(parts[c]);
      if (Number.isFinite(n)) rowSum += n;
    }
    byType[key] = (byType[key] ?? 0) + rowSum;
    total += rowSum;
  }
  return { total, byType };
}

export function parseInterruptsText(text) {
  return sumProcCounterLines(text);
}

export function parseSoftirqsText(text) {
  return sumProcCounterLines(text);
}

export function readIrqSnapshot({ readFile = readFileSync } = {}) {
  const safeRead = (path, parser) => {
    try {
      return parser(readFile(path, 'utf8'));
    } catch {
      return null;
    }
  };
  return {
    interrupts: safeRead('/proc/interrupts', parseInterruptsText),
    softirqs: safeRead('/proc/softirqs', parseSoftirqsText),
  };
}

export function computeIrqDelta(start, end, elapsedSec) {
  if (!start || !end || !(elapsedSec > 0)) return null;
  const interruptsDelta =
    start.interrupts && end.interrupts && end.interrupts.total >= start.interrupts.total
      ? end.interrupts.total - start.interrupts.total
      : null;
  const softirqsDelta =
    start.softirqs && end.softirqs && end.softirqs.total >= start.softirqs.total
      ? end.softirqs.total - start.softirqs.total
      : null;
  const netRxDelta =
    start.softirqs?.byType?.NET_RX !== undefined && end.softirqs?.byType?.NET_RX !== undefined
      ? Math.max(0, end.softirqs.byType.NET_RX - start.softirqs.byType.NET_RX)
      : null;
  const netTxDelta =
    start.softirqs?.byType?.NET_TX !== undefined && end.softirqs?.byType?.NET_TX !== undefined
      ? Math.max(0, end.softirqs.byType.NET_TX - start.softirqs.byType.NET_TX)
      : null;
  const rate = (delta) => (delta !== null ? Math.round((delta / elapsedSec) * 10) / 10 : null);
  return {
    interruptsDelta,
    interruptsPerSec: rate(interruptsDelta),
    softirqsDelta,
    softirqsPerSec: rate(softirqsDelta),
    netRxSoftirqsPerSec: rate(netRxDelta),
    netTxSoftirqsPerSec: rate(netTxDelta),
  };
}

export function captureHostTelemetrySnapshot(opts = {}) {
  return {
    capturedAt: new Date().toISOString(),
    packageTempC: readPackageTempC(opts),
    cpuFreqMhz: readCpuFreqMhz(opts),
    psi: readPsiSnapshot(opts),
    irq: readIrqSnapshot(opts),
  };
}

export function summarizeHostTelemetryDelta(start, end, elapsedMs) {
  const thermalFreq = evaluateThermalFreqStatus({
    startTempC: start?.packageTempC?.value ?? null,
    endTempC: end?.packageTempC?.value ?? null,
    startFreqMhz: start?.cpuFreqMhz?.value ?? null,
    endFreqMhz: end?.cpuFreqMhz?.value ?? null,
    baseFreqMhz: start?.cpuFreqMhz?.baseFreqMhz ?? end?.cpuFreqMhz?.baseFreqMhz ?? null,
  });
  return {
    thermalFreq,
    psiCpu: computePsiDelta(start?.psi?.cpu, end?.psi?.cpu, elapsedMs),
    psiMemory: computePsiDelta(start?.psi?.memory, end?.psi?.memory, elapsedMs),
    psiIo: computePsiDelta(start?.psi?.io, end?.psi?.io, elapsedMs),
    irq: computeIrqDelta(start?.irq, end?.irq, elapsedMs > 0 ? elapsedMs / 1000 : 0),
  };
}
