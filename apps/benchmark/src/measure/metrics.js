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
  let missingPssPids = [];
  let totalUssKb = 0;
  let missingUssPids = [];

  for (const entry of entries) {
    if (typeof entry?.pssKb === 'number' && Number.isFinite(entry.pssKb)) {
      totalPssKb += entry.pssKb;
    } else {
      missingPssPids.push(entry?.pid ?? null);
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
    } else {
      missingUssPids.push(entry?.pid ?? null);
    }
  }

  const pssComplete = missingPssPids.length === 0;
  const ussComplete = missingUssPids.length === 0;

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
    pssStatus: pssComplete ? METRIC_STATUS.MEASURED : METRIC_STATUS.UNAVAILABLE,
    ussStatus: ussComplete ? METRIC_STATUS.MEASURED : METRIC_STATUS.UNAVAILABLE,
    totalPssKb: pssComplete ? totalPssKb : null,
    totalUssKb: ussComplete ? totalUssKb : null,
    ...(!pssComplete || !ussComplete
      ? {
          details: {
            partialPssSumKb: missingPssPids.length < entries.length ? totalPssKb : null,
            missingPssPids,
            partialUssSumKb: missingUssPids.length < entries.length ? totalUssKb : null,
            missingUssPids,
          },
        }
      : {}),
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
  { platform = process.platform, readFileFn = readFile, expectedStarttime: initialStarttime = null } = {}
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
        expectedStarttime: initialStarttime,
        readErrors: 0,
        droppedTicks: 0,
        boundarySamples: 0,
        firstSampleTs: null,
        lastSampleTs: null,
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
  let droppedTicks = 0;
  let boundarySamples = 0;
  let expectedStarttime = initialStarttime;
  let pidReused = false;
  let vmHwmBytes = null;

  async function sampleOnce({ boundary = false } = {}) {
    if (stopped || pidReused) return null;
    if (inFlight) {
      droppedTicks += 1;
      return null;
    }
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
        monotonicMs: performance.now(),
        boundary,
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
      if (boundary) boundarySamples += 1;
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
    async stopAndDrain({ boundary = true } = {}) {
      if (timer) clearInterval(timer);
      if (inFlightPromise) {
        try {
          await inFlightPromise;
        } catch {
        }
      }
      if (!stopped && !pidReused) {
        await sampleOnce({ boundary });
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
        droppedTicks,
        boundarySamples,
        firstSampleTs: samples[0]?.timestamp ?? null,
        lastSampleTs: samples[samples.length - 1]?.timestamp ?? null,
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
    const t0 = typeof samples[i - 1].monotonicMs === 'number' ? samples[i - 1].monotonicMs : samples[i - 1].timestamp;
    const t1 = typeof samples[i].monotonicMs === 'number' ? samples[i].monotonicMs : samples[i].timestamp;
    const dtSec = (t1 - t0) / 1000;
    const dTicks = samples[i].cpuTicks - samples[i - 1].cpuTicks;
    if (dtSec > 0 && dTicks < 0) {
      return {
        status: METRIC_STATUS.INVALID,
        error: 'negative_cpu_ticks_delta',
        cpuAvgPct: null,
        cpuMaxPct: null,
        samples: samples.length,
      };
    }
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

export function analyzeGcEvents(events, { enabled = true } = {}) {
  if (!enabled) {
    return {
      status: METRIC_STATUS.NOT_REQUESTED,
      count: null,
      totalPauseMs: null,
      maxPauseMs: null,
      avgPauseMs: null,
    };
  }
  if (events.length === 0) return { count: 0, totalPauseMs: 0, maxPauseMs: 0, avgPauseMs: 0 };

  const pauses = events.map((e) => e.pauseMs);
  const totalPause = pauses.reduce((a, b) => a + b, 0);
  return {
    count: events.length,
    totalPauseMs: Number(totalPause.toFixed(2)),
    maxPauseMs: Number(Math.max(...pauses).toFixed(2)),
    avgPauseMs: Number((totalPause / pauses.length).toFixed(2)),
    scavenges: events.filter((e) => e.type === 'Scavenge' || e.type === 'MinorGC').length,
    markCompacts: events.filter((e) => e.type === 'Mark-Compact' || e.type === 'MajorGC').length,
  };
}

export const MIN_SAMPLE_COVERAGE_PCT = 80;

export function analyzeSampleCoverage(samples, intervalMs, { windowStartMs = null, windowEndMs = null } = {}) {
  const all = Array.isArray(samples) ? samples : [];
  const inWindow = all.filter((s) => s?.boundary !== true);
  const boundarySamples = all.length - inWindow.length;
  const hasWindow =
    typeof windowStartMs === 'number' &&
    typeof windowEndMs === 'number' &&
    Number.isFinite(windowStartMs) &&
    Number.isFinite(windowEndMs) &&
    windowEndMs > windowStartMs;
  if (inWindow.length < 2 || !(intervalMs > 0)) {
    return {
      samples: inWindow.length,
      boundarySamples,
      spanMs: 0,
      expectedSpanMs: hasWindow ? windowEndMs - windowStartMs : 0,
      windowSource: hasWindow ? 'expected_window' : 'observed_span',
      expectedSamples: 0,
      coveragePct: 0,
      starved: true,
    };
  }

  const tsOf = (s) => (typeof s?.monotonicMs === 'number' ? s.monotonicMs : s.timestamp);
  const observedSpanMs = tsOf(inWindow[inWindow.length - 1]) - tsOf(inWindow[0]);
  const expectedSpanMs = hasWindow ? windowEndMs - windowStartMs : observedSpanMs;
  const expectedSamples = Math.max(1, Math.round(expectedSpanMs / intervalMs) + 1);
  const coveragePct = Math.round((inWindow.length / expectedSamples) * 1000) / 10;

  return {
    samples: inWindow.length,
    boundarySamples,
    spanMs: observedSpanMs,
    expectedSpanMs,
    windowSource: hasWindow ? 'expected_window' : 'observed_span',
    expectedSamples,
    coveragePct,
    starved: coveragePct < MIN_SAMPLE_COVERAGE_PCT,
  };
}

export function summarizeWindow(samples, intervalMs, hz = defaultClockTicks(), windowOpts = {}) {
  const coverage = analyzeSampleCoverage(samples, intervalMs, windowOpts);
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
