import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

import { logWarn } from '../core/logging.js';
import { formatBytes } from '../exec/system.js';

const ASSUMED_CLOCK_TICKS = 100;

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

export function parseProcStatTicks(statText) {
  const closeParen = statText.lastIndexOf(')');
  if (closeParen < 0) return null;
  const fields = statText.slice(closeParen + 2).trim().split(' ');
  const utime = Number(fields[UTIME_FIELD_AFTER_COMM]);
  const stime = Number(fields[STIME_FIELD_AFTER_COMM]);
  if (!Number.isInteger(utime) || !Number.isInteger(stime)) return null;
  return { utime, stime, ticks: utime + stime };
}

export function startMetricsSampling(pid, intervalMs = 1000) {
  if (process.platform !== 'linux') {
    logWarn(
      'Memory/CPU sampling requires Linux (/proc filesystem). Skipping on ' + process.platform + '.'
    );
    return { stop: () => [], getSamples: () => [] };
  }

  const samples = [];
  let inFlight = false;
  const timer = setInterval(async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const [status, procStat] = await Promise.all([
        readFile(`/proc/${pid}/status`, 'utf-8'),
        readFile(`/proc/${pid}/stat`, 'utf-8'),
      ]);
      const rssMatch = status.match(/VmRSS:\s+(\d+)\s+kB/);
      const rss = rssMatch ? parseInt(rssMatch[1], 10) * 1024 : 0;

      const parsed = parseProcStatTicks(procStat);
      if (!parsed) return;

      samples.push({ timestamp: Date.now(), rss, cpuTicks: parsed.ticks });
    } catch {
    } finally {
      inFlight = false;
    }
  }, intervalMs);
  timer.unref?.();

  return {
    stop() {
      clearInterval(timer);
      return samples;
    },
    getSamples() {
      return [...samples];
    },
  };
}

export function analyzeMemorySamples(samples) {
  if (samples.length === 0) return { rssMin: 0, rssMax: 0, rssAvg: 0, rssPeak: 0 };

  const rssValues = samples.map((s) => s.rss);
  return {
    rssMin: formatBytes(Math.min(...rssValues)),
    rssMax: formatBytes(Math.max(...rssValues)),
    rssAvg: formatBytes(rssValues.reduce((a, b) => a + b, 0) / rssValues.length),
    rssPeak: formatBytes(Math.max(...rssValues)),
    samples: samples.length,
  };
}

export function analyzeCpuSamples(samples, hz = defaultClockTicks()) {
  if (samples.length < 2) return { cpuAvgPct: 0, cpuMaxPct: 0, samples: samples.length };

  const pcts = [];
  for (let i = 1; i < samples.length; i++) {
    const dtSec = (samples[i].timestamp - samples[i - 1].timestamp) / 1000;
    const dTicks = samples[i].cpuTicks - samples[i - 1].cpuTicks;
    if (dtSec > 0 && dTicks >= 0) pcts.push((dTicks / hz / dtSec) * 100);
  }
  if (pcts.length === 0) return { cpuAvgPct: 0, cpuMaxPct: 0, samples: samples.length };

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
  return {
    cpuAvgPct: analyzeCpuSamples(samples, hz).cpuAvgPct,
    rssPeakBytes: Math.max(...samples.map((sample) => sample.rss)),
    samples: coverage.samples,
    coveragePct: coverage.coveragePct,
    starved: false,
  };
}
