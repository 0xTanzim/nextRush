import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { logWarn } from '../core/logging.js';
import { METRIC_STATUS } from '../core/metric-status.js';
import { formatBytes } from '../exec/system.js';
import { parseSmapsRollup } from './xray-parsers.js';

const ASSUMED_CLOCK_TICKS = 100;

export const VM_HWM_LIMITATIONS = Object.freeze([
  'approximate_kernel_counter',
  'includes_warmup_lifetime',
]);

export function parseClockTicks(text) {
  const value = String(text ?? '').trim();
  if (!/^[1-9]\d*$/.test(value)) return null;
  return Number(value);
}

const readClockTicks = () => execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8', timeout: 3000 });

export function clockTicksPerSecond({ read = readClockTicks } = {}) {
  try {
    const hz = parseClockTicks(read());
    if (hz) return { hz, source: 'getconf CLK_TCK' };
  } catch {
  }
  return { hz: ASSUMED_CLOCK_TICKS, source: 'assumed (getconf CLK_TCK unavailable)' };
}

let cachedClockTicks = null;
const defaultClockTicks = () => (cachedClockTicks ??= clockTicksPerSecond().hz);

const UTIME_FIELD_AFTER_COMM = 11;
const STIME_FIELD_AFTER_COMM = 12;
const NUM_THREADS_FIELD_AFTER_COMM = 17;
export const STARTTIME_FIELD_AFTER_COMM = 19;

export function parseProcStatProcess(statText) {
  const closeParen = String(statText ?? '').lastIndexOf(')');
  if (closeParen < 0) return null;
  const fields = statText.slice(closeParen + 2).trim().split(/\s+/);
  const utime = Number(fields[UTIME_FIELD_AFTER_COMM]);
  const stime = Number(fields[STIME_FIELD_AFTER_COMM]);
  if (!Number.isInteger(utime) || !Number.isInteger(stime)) return null;
  const rawThreads = Number(fields[NUM_THREADS_FIELD_AFTER_COMM]);
  const rawStarttime = Number(fields[STARTTIME_FIELD_AFTER_COMM]);
  return {
    utime,
    stime,
    ticks: utime + stime,
    numThreads: Number.isInteger(rawThreads) && rawThreads >= 0 ? rawThreads : null,
    starttime: Number.isInteger(rawStarttime) && rawStarttime >= 0 ? rawStarttime : null,
  };
}

export function parseProcStatTicks(statText) {
  const parsed = parseProcStatProcess(statText);
  if (!parsed) return null;
  return { utime: parsed.utime, stime: parsed.stime, ticks: parsed.ticks };
}

function matchKbField(statusText, name) {
  const match = new RegExp(`^${name}:\\s+(\\d+)\\s+kB$`, 'm').exec(String(statusText ?? ''));
  return match ? Number.parseInt(match[1], 10) * 1024 : null;
}

export function parseProcStatusMemory(statusText) {
  const rssBytes = matchKbField(statusText, 'VmRSS');
  const vmHwmBytes = matchKbField(statusText, 'VmHWM');
  const rssAnonBytes = matchKbField(statusText, 'RssAnon');
  const rssFileBytes = matchKbField(statusText, 'RssFile');
  const rssShmemBytes = matchKbField(statusText, 'RssShmem');
  return {
    rssBytes,
    vmHwmBytes,
    rssAnonBytes,
    rssFileBytes,
    rssShmemBytes,
    vmHwmLimitations: VM_HWM_LIMITATIONS,
  };
}

export function aggregateProcessTreeMemory(procEntries) {
  const entries = Array.isArray(procEntries) ? procEntries : [];
  if (entries.length === 0) {
    return {
      processCount: 0,
      rssSumRefused: false,
      rssStatus: METRIC_STATUS.FAILED,
      totalRssKb: null,
      totalPssKb: null,
      totalUssKb: null,
    };
  }
  const rssSumRefused = entries.length > 1;
  let totalPssKb = 0;
  let hasPss = false;
  let totalUssKb = 0;
  let hasUss = false;

  for (const entry of entries) {
    if (typeof entry?.pssKb === 'number' && Number.isFinite(entry.pssKb)) {
      totalPssKb += entry.pssKb;
      hasPss = true;
    }
    const uss =
      typeof entry?.ussKb === 'number' && Number.isFinite(entry.ussKb)
        ? entry.ussKb
        : typeof entry?.privateCleanKb === 'number' &&
            Number.isFinite(entry.privateCleanKb) &&
            typeof entry?.privateDirtyKb === 'number' &&
            Number.isFinite(entry.privateDirtyKb)
          ? entry.privateCleanKb + entry.privateDirtyKb
          : null;
    if (uss !== null) {
      totalUssKb += uss;
      hasUss = true;
    }
  }

  return {
    processCount: entries.length,
    rssSumRefused,
    rssStatus: rssSumRefused
      ? METRIC_STATUS.INVALID
      : typeof entries[0]?.rssKb === 'number'
        ? METRIC_STATUS.MEASURED
        : METRIC_STATUS.UNAVAILABLE,
    rssRefusalReason: rssSumRefused ? 'parent_child_rss_double_counts_shared_pages' : null,
    totalRssKb: rssSumRefused ? null : (entries[0]?.rssKb ?? null),
    totalPssKb: hasPss ? totalPssKb : null,
    totalUssKb: hasUss ? totalUssKb : null,
  };
}

export function readProcCpuTicks(pid, readFn = readFileSync) {
  try {
    return parseProcStatTicks(readFn(`/proc/${pid}/stat`, 'utf8'))?.ticks ?? null;
  } catch {
    return null;
  }
}

export function readSmapsFile(pid, readFn = readFileSync) {
  try {
    return parseSmapsRollup(readFn(`/proc/${pid}/smaps_rollup`, 'utf8'));
  } catch {
    return null;
  }
}

export function startMetricsSampling(
  pid,
  intervalMs = 1000,
  { platform = process.platform, readFileFn = readFile } = {}
) {
  if (platform !== 'linux') {
    logWarn(
      'Memory/CPU sampling requires Linux (/proc filesystem). Skipping on ' + platform + '.'
    );
    return {
      stop: () => [],
      stopAndDrain: async () => [],
      getSamples: () => [],
      sampleOnce: async () => null,
      getMeta: () => ({
        status: METRIC_STATUS.UNSUPPORTED,
        pidReused: false,
        expectedStarttime: null,
        readErrors: 0,
        sampleCount: 0,
        vmHwmBytes: null,
        vmHwmLimitations: VM_HWM_LIMITATIONS,
      }),
    };
  }

  const samples = [];
  let inFlight = false;
  let inFlightPromise = null;
  let stopped = false;
  let readErrors = 0;
  let expectedStarttime = null;
  let pidReused = false;
  let vmHwmBytes = null;

  async function sampleOnce() {
    if (inFlight || stopped || pidReused) return null;
    inFlight = true;
    const p = (async () => {
      try {
      const [statusText, procStat] = await Promise.all([
        readFileFn(`/proc/${pid}/status`, 'utf-8'),
        readFileFn(`/proc/${pid}/stat`, 'utf-8'),
      ]);

      const parsed = parseProcStatProcess(procStat);
      if (!parsed) {
        readErrors += 1;
        return null;
      }

      if (parsed.starttime !== null) {
        if (expectedStarttime === null) {
          expectedStarttime = parsed.starttime;
        } else if (parsed.starttime !== expectedStarttime) {
          pidReused = true;
          return null;
        }
      }

      const mem = parseProcStatusMemory(statusText);
      if (mem.vmHwmBytes !== null) {
        vmHwmBytes = vmHwmBytes === null ? mem.vmHwmBytes : Math.max(vmHwmBytes, mem.vmHwmBytes);
      }

      let smaps = null;
      try {
        smaps = parseSmapsRollup(await readFileFn(`/proc/${pid}/smaps_rollup`, 'utf-8'));
      } catch {
        smaps = null;
      }

      const sample = {
        timestamp: Date.now(),
        rss: mem.rssBytes,
        vmHwmBytes: mem.vmHwmBytes,
        rssAnonBytes: mem.rssAnonBytes,
        rssFileBytes: mem.rssFileBytes,
        rssShmemBytes: mem.rssShmemBytes,
        pssBytes: smaps?.pssKb !== null && smaps?.pssKb !== undefined ? smaps.pssKb * 1024 : null,
        ussBytes: smaps?.ussKb !== null && smaps?.ussKb !== undefined ? smaps.ussKb * 1024 : null,
        cpuTicks: parsed.ticks,
        starttime: parsed.starttime,
      };
      samples.push(sample);
      return sample;
    } catch {
      readErrors += 1;
      return null;
    } finally {
      inFlight = false;
      inFlightPromise = null;
    }
    })();
    inFlightPromise = p;
    return p;
  }

  const timer =
    intervalMs > 0
      ? setInterval(() => {
          void sampleOnce();
        }, intervalMs)
      : null;
  timer?.unref?.();

  return {
    sampleOnce,
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      return samples;
    },
    async stopAndDrain() {
      if (timer) clearInterval(timer);
      if (inFlightPromise) {
        try {
          await inFlightPromise;
        } catch {
        }
      }
      if (!stopped && !pidReused) {
        await sampleOnce();
      }
      stopped = true;
      return samples;
    },
    getSamples() {
      return [...samples];
    },
    getMeta() {
      const status = pidReused
        ? METRIC_STATUS.INVALID
        : samples.length === 0 || readErrors >= samples.length
          ? METRIC_STATUS.FAILED
          : METRIC_STATUS.MEASURED;
      return {
        status,
        pidReused,
        expectedStarttime,
        readErrors,
        sampleCount: samples.length,
        vmHwmBytes,
        vmHwmLimitations: VM_HWM_LIMITATIONS,
      };
    },
  };
}

export function analyzeMemorySamples(samples) {
  const validRss = (Array.isArray(samples) ? samples : [])
    .map((s) => s?.rss)
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);

  if (validRss.length === 0) {
    return {
      status: METRIC_STATUS.FAILED,
      rssMin: null,
      rssAvg: null,
      rssPeak: null,
      rssPeakBytes: null,
      samples: 0,
    };
  }

  const min = Math.min(...validRss);
  const max = Math.max(...validRss);
  const avg = validRss.reduce((a, b) => a + b, 0) / validRss.length;
  return {
    status: METRIC_STATUS.MEASURED,
    rssMin: formatBytes(min),
    rssAvg: formatBytes(avg),
    rssPeak: formatBytes(max),
    rssPeakBytes: Math.round(max),
    samples: validRss.length,
  };
}

export function analyzeCpuSamples(samples, hz = defaultClockTicks()) {
  if (samples.length < 2) return { cpuAvgPct: null, cpuMaxPct: null, samples: samples.length };

  const pcts = [];
  for (let i = 1; i < samples.length; i++) {
    const dtSec = (samples[i].timestamp - samples[i - 1].timestamp) / 1000;
    const dTicks = samples[i].cpuTicks - samples[i - 1].cpuTicks;
    if (dtSec > 0 && dTicks >= 0) pcts.push((dTicks / hz / dtSec) * 100);
  }
  if (pcts.length === 0) return { cpuAvgPct: null, cpuMaxPct: null, samples: samples.length };

  const avg = pcts.reduce((a, b) => a + b, 0) / pcts.length;
  return {
    cpuAvgPct: Math.round(avg * 10) / 10,
    cpuMaxPct: Math.round(Math.max(...pcts) * 10) / 10,
    samples: samples.length,
  };
}

export function analyzeGcEvents(events) {
  if (events.length === 0) return { count: 0, totalPauseMs: 0, maxPauseMs: 0, avgPauseMs: 0 };

  const pauses = events.map((e) => e.pauseMs);
  return {
    count: events.length,
    totalPauseMs: pauses.reduce((a, b) => a + b, 0).toFixed(2),
    maxPauseMs: Math.max(...pauses).toFixed(2),
    avgPauseMs: (pauses.reduce((a, b) => a + b, 0) / pauses.length).toFixed(2),
    scavenges: events.filter((e) => e.type === 'Scavenge' || e.type === 'MinorGC').length,
    markCompacts: events.filter((e) => e.type === 'Mark-Compact' || e.type === 'MajorGC').length,
  };
}

export const MIN_SAMPLE_COVERAGE_PCT = 80;

export function analyzeSampleCoverage(samples, intervalMs) {
  if (samples.length < 2 || !(intervalMs > 0)) {
    return { samples: samples.length, spanMs: 0, expectedSamples: 0, coveragePct: 0, starved: true };
  }

  const spanMs = samples[samples.length - 1].timestamp - samples[0].timestamp;
  const expectedSamples = Math.max(1, Math.round(spanMs / intervalMs) + 1);
  const coveragePct = Math.round((samples.length / expectedSamples) * 1000) / 10;

  return {
    samples: samples.length,
    spanMs,
    expectedSamples,
    coveragePct,
    starved: coveragePct < MIN_SAMPLE_COVERAGE_PCT,
  };
}

export function summarizeWindow(samples, intervalMs, hz = defaultClockTicks()) {
  const coverage = analyzeSampleCoverage(samples, intervalMs);
  if (coverage.starved) {
    return {
      cpuAvgPct: null,
      rssPeakBytes: null,
      samples: coverage.samples,
      coveragePct: coverage.coveragePct,
      starved: true,
    };
  }
  const rssValues = samples
    .map((sample) => sample?.rss)
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  return {
    cpuAvgPct: analyzeCpuSamples(samples, hz).cpuAvgPct,
    rssPeakBytes: rssValues.length > 0 ? Math.max(...rssValues) : null,
    samples: coverage.samples,
    coveragePct: coverage.coveragePct,
    starved: false,
  };
}
