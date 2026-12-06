/**
 * Process metrics: RSS + CPU sampling from /proc (Linux), and pure analyzers.
 * The pure analyzers (memory/gc/cpu) are unit-tested in __tests__/metrics.test.js.
 */

import { readFile } from 'node:fs/promises';

import { logWarn } from './logging.js';
import { formatBytes } from './system.js';

/** Linux USER_HZ — clock ticks per second for /proc utime+stime accounting. */
const USER_HZ = 100;

const UTIME_FIELD_AFTER_COMM = 11;
const STIME_FIELD_AFTER_COMM = 12;

/** utime and stime ticks from `/proc/<pid>/stat`, or null when malformed. The name is the only field that can hold spaces or parentheses, so split after the last `)`. */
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
      // Process may have died between samples.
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

/**
 * Derive CPU utilization (%) from consecutive tick samples (audit F-L01).
 * pct = (Δticks / USER_HZ) / Δseconds * 100. Reported avg + peak across the window.
 */
export function analyzeCpuSamples(samples, hz = USER_HZ) {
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

/**
 * Minimum share of the sampling window that must actually be covered before
 * CPU/RSS aggregates are treated as describing the load rather than the gaps
 * between it.
 */
export const MIN_SAMPLE_COVERAGE_PCT = 80;

/**
 * How much of its own wall-clock window the sampler actually observed.
 *
 * A `setInterval` sampler in a process that also runs a blocking child cannot
 * fire while that child runs. Before `runWrk` became async, the sampler only ever
 * fired during the idle pauses between tests — 65 samples where ~2,370 were due —
 * so every reported CPU/RSS figure described an idle server while looking exactly
 * like a valid measurement (audit F-19). Coverage is self-contained: it compares
 * the samples actually taken against the number the observed span should have
 * produced, so it needs no external clock and catches the failure whatever its
 * cause (blocking child, event-loop stall, process stopped early).
 *
 * @param {Array<{ timestamp: number }>} samples
 * @param {number} intervalMs The interval the sampler was configured with.
 * @returns {{ samples: number, spanMs: number, expectedSamples: number, coveragePct: number, starved: boolean }}
 */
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
