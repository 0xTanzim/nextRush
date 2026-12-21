import { METRIC_STATUS, createMetricEnvelope } from '../core/metric-status.js';
import { pairedBootstrapCI } from '../core/paired-stats.js';
import { VM_HWM_LIMITATIONS } from './metrics.js';

export const NodeMemoryProvider = Object.freeze({
  runtime: 'node',
  heapProfileKind: 'allocation-sampling',
  collectSnapshot(memUsage, heapStats = null) {
    const externalBytes = Number(memUsage?.external ?? 0);
    const arrayBuffersBytes = Number(memUsage?.arrayBuffers ?? 0);
    return {
      runtime: 'node',
      rssBytes: Number.isFinite(memUsage?.rss) ? memUsage.rss : null,
      heapTotalBytes: Number.isFinite(memUsage?.heapTotal) ? memUsage.heapTotal : null,
      heapUsedBytes: Number.isFinite(memUsage?.heapUsed) ? memUsage.heapUsed : null,
      externalBytes: Number.isFinite(memUsage?.external) ? externalBytes : null,
      arrayBuffersBytes: Number.isFinite(memUsage?.arrayBuffers) ? arrayBuffersBytes : null,
      externalExclusiveOfArrayBuffersBytes:
        Number.isFinite(memUsage?.external) && Number.isFinite(memUsage?.arrayBuffers)
          ? Math.max(0, externalBytes - arrayBuffersBytes)
          : null,
      arrayBuffersSubsetOfExternal: true,
      mallocedMemoryBytes: Number.isFinite(heapStats?.malloced_memory) ? heapStats.malloced_memory : null,
      peakMallocedMemoryBytes: Number.isFinite(heapStats?.peak_malloced_memory) ? heapStats.peak_malloced_memory : null,
      heapSizeLimitBytes: Number.isFinite(heapStats?.heap_size_limit) ? heapStats.heap_size_limit : null,
      totalAvailableSizeBytes: Number.isFinite(heapStats?.total_available_size) ? heapStats.total_available_size : null,
    };
  },
  generatePreloadScript({ sampleIntervalMs = 1000 } = {}) {
    const interval = Math.max(250, Number(sampleIntervalMs) || 1000);
    return `import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';
import v8 from 'node:v8';

const outFile = process.env.NR_XRAY_ELU_OUT;
const memOutFile = process.env.NR_XRAY_MEM_OUT;
const h = monitorEventLoopDelay({ resolution: 20 });
h.enable();
const eluStart = performance.eventLoopUtilization();
const startMs = Date.now();
const memSamples = [];

function takeSample() {
  const m = process.memoryUsage();
  const hs = v8.getHeapStatistics();
  memSamples.push({
    elapsedSec: Math.round(((Date.now() - startMs) / 1000) * 100) / 100,
    rssBytes: m.rss,
    heapTotalBytes: m.heapTotal,
    heapUsedBytes: m.heapUsed,
    externalBytes: m.external,
    arrayBuffersBytes: m.arrayBuffers,
    externalExclusiveOfArrayBuffersBytes: Math.max(0, m.external - m.arrayBuffers),
    mallocedMemoryBytes: hs.malloced_memory,
    peakMallocedMemoryBytes: hs.peak_malloced_memory,
  });
}

takeSample();
const timer = setInterval(takeSample, ${interval});
timer.unref?.();

let dumped = false;
function dump() {
  if (dumped) return;
  dumped = true;
  clearInterval(timer);
  try {
    h.disable();
    const eluEnd = performance.eventLoopUtilization(eluStart);
    if (outFile) {
      writeFileSync(outFile, JSON.stringify({
        metricName: 'node.event_loop_delay.p99_ms',
        comparableAcrossRuntimes: false,
        resolutionMs: 20,
        utilization: Math.round(eluEnd.utilization * 1000) / 1000,
        p50Ms: Math.round((h.percentile(50) / 1e6) * 1000) / 1000,
        p95Ms: Math.round((h.percentile(95) / 1e6) * 1000) / 1000,
        p99Ms: Math.round((h.percentile(99) / 1e6) * 1000) / 1000,
        maxMs: Math.round((h.max / 1e6) * 1000) / 1000,
      }));
    }
    if (memOutFile) {
      takeSample();
      writeFileSync(memOutFile, JSON.stringify({
        runtime: 'node',
        lifecycleScope: 'process_lifetime_includes_startup_and_warmup',
        arrayBuffersSubsetOfExternal: true,
        sampleIntervalMs: ${interval},
        samples: memSamples,
      }));
    }
  } catch {}
}
process.on('exit', dump);
process.on('SIGTERM', () => { dump(); process.exit(0); });
process.on('SIGINT', () => { dump(); process.exit(0); });
`;
  },
});

export const BunMemoryProvider = Object.freeze({
  runtime: 'bun',
  heapProfileKind: 'exit-snapshot',
  collectSnapshot(jscMemUsage) {
    return {
      runtime: 'bun',
      currentBytes: Number.isFinite(jscMemUsage?.current) ? jscMemUsage.current : null,
      peakBytes: Number.isFinite(jscMemUsage?.peak) ? jscMemUsage.peak : null,
      currentCommitBytes: Number.isFinite(jscMemUsage?.currentCommit) ? jscMemUsage.currentCommit : null,
      peakCommitBytes: Number.isFinite(jscMemUsage?.peakCommit) ? jscMemUsage.peakCommit : null,
      pageFaults: Number.isFinite(jscMemUsage?.pageFaults) ? jscMemUsage.pageFaults : null,
      gc: createMetricEnvelope({
        name: 'bun_gc_stream',
        status: METRIC_STATUS.UNSUPPORTED,
        value: null,
        unit: 'events',
        runtime: 'bun',
        error: 'JSC runtime does not expose V8 --trace-gc-nvp stream',
      }),
    };
  },
  generatePreloadScript({ sampleIntervalMs = 1000 } = {}) {
    const interval = Math.max(250, Number(sampleIntervalMs) || 1000);
    return `import { writeFileSync } from 'node:fs';
import { heapStats, memoryUsage } from 'bun:jsc';

const outFile = process.env.NR_XRAY_ELU_OUT;
const memOutFile = process.env.NR_XRAY_MEM_OUT;
const startNs = Bun.nanoseconds();
const lagsMs = [];
const memSamples = [];
const heapBefore = heapStats();

let lastTickNs = Bun.nanoseconds();
const lagIntervalMs = 50;
const lagTimer = setInterval(() => {
  const nowNs = Bun.nanoseconds();
  const deltaMs = (nowNs - lastTickNs) / 1e6 - lagIntervalMs;
  lastTickNs = nowNs;
  if (deltaMs >= 0) lagsMs.push(deltaMs);
}, lagIntervalMs);
lagTimer.unref?.();

function takeLightSample() {
  const m = memoryUsage();
  memSamples.push({
    elapsedSec: Math.round(((Bun.nanoseconds() - startNs) / 1e9) * 100) / 100,
    currentBytes: m.current,
    peakBytes: m.peak,
    currentCommitBytes: m.currentCommit,
    peakCommitBytes: m.peakCommit,
    pageFaults: m.pageFaults,
  });
}

takeLightSample();
const memTimer = setInterval(() => {
  takeLightSample();
}, ${interval});
memTimer.unref?.();

function pct(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 1000) / 1000;
}

let dumped = false;
function dump() {
  if (dumped) return;
  dumped = true;
  clearInterval(lagTimer);
  clearInterval(memTimer);
  try {
    takeLightSample();
    const heapAfter = heapStats();
    const sorted = [...lagsMs].sort((a, b) => a - b);
    if (outFile) {
      writeFileSync(outFile, JSON.stringify({
        metricName: 'bun.timer_wakeup_lag.p99_ms',
        comparableAcrossRuntimes: false,
        resolutionMs: 50,
        utilization: null,
        p50Ms: pct(sorted, 50),
        p95Ms: pct(sorted, 95),
        p99Ms: pct(sorted, 99),
        maxMs: sorted.length ? Math.round(sorted[sorted.length - 1] * 1000) / 1000 : null,
        samples: sorted.length,
        clock: 'Bun.nanoseconds',
      }));
    }
    if (memOutFile) {
      writeFileSync(memOutFile, JSON.stringify({
        runtime: 'bun',
        lifecycleScope: 'process_lifetime_includes_startup_and_warmup',
        sampleIntervalMs: ${interval},
        samples: memSamples,
        heapStatsBefore: {
          heapSize: heapBefore.heapSize,
          heapCapacity: heapBefore.heapCapacity,
          objectCount: heapBefore.objectCount,
          extraMemorySize: heapBefore.extraMemorySize,
        },
        heapStatsAfter: {
          heapSize: heapAfter.heapSize,
          heapCapacity: heapAfter.heapCapacity,
          objectCount: heapAfter.objectCount,
          extraMemorySize: heapAfter.extraMemorySize,
        },
        gc: { status: 'unsupported', value: null, error: 'JSC runtime does not expose V8 --trace-gc-nvp stream' },
      }));
    }
  } catch {}
}
process.on('exit', dump);
process.on('SIGTERM', () => { dump(); process.exit(0); });
process.on('SIGINT', () => { dump(); process.exit(0); });
`;
  },
});

function summarizeSeriesMetric(samples, key, minPlateauSec = 120) {
  const valid = (Array.isArray(samples) ? samples : []).filter(
    (s) => typeof s?.elapsedSec === 'number' && typeof s?.[key] === 'number' && Number.isFinite(s[key])
  );
  if (valid.length < 2) {
    return {
      status: METRIC_STATUS.UNAVAILABLE,
      idleSettledKb: null,
      peakKb: null,
      finalSettledKb: null,
      slopeKbPerMin: null,
      sampleVariance: null,
      plateauReached: false,
      sampleCount: valid.length,
    };
  }
  const idleSettledKb = valid[0][key];
  const finalSettledKb = valid[valid.length - 1][key];
  const peakKb = Math.max(...valid.map((s) => s[key]));
  const spanSec = Math.max(0, valid[valid.length - 1].elapsedSec - valid[0].elapsedSec);
  const steadyStartIdx = Math.min(valid.length - 2, Math.floor(valid.length * 0.2));
  const steady = valid.slice(steadyStartIdx);
  const n = steady.length;
  const meanX = steady.reduce((acc, s) => acc + s.elapsedSec, 0) / n;
  const meanY = steady.reduce((acc, s) => acc + s[key], 0) / n;
  let num = 0;
  let den = 0;
  let varSum = 0;
  for (const s of steady) {
    const dx = s.elapsedSec - meanX;
    const dy = s[key] - meanY;
    num += dx * dy;
    den += dx * dx;
    varSum += dy * dy;
  }
  const slopeKbPerMin = Math.round((den > 0 ? num / den : 0) * 60 * 100) / 100;
  const sampleVariance = Math.round((varSum / Math.max(1, n - 1)) * 100) / 100;
  const meetsHorizon = spanSec >= minPlateauSec;
  const plateauReached = meetsHorizon && Math.abs(slopeKbPerMin) <= Math.max(256, meanY * 0.01);
  return {
    status: METRIC_STATUS.MEASURED,
    idleSettledKb,
    peakKb,
    finalSettledKb,
    slopeKbPerMin,
    sampleVariance,
    plateauReached,
    horizonSatisfied: meetsHorizon,
    spanSec: Math.round(spanSec * 10) / 10,
    minPlateauSec,
    sampleCount: valid.length,
  };
}

export function analyzeSoakMemorySeries(
  samples,
  {
    vmHwmKb = null,
    postGcDiagnosticKb = null,
    requestCount = 0,
    durationSec = 0,
    minPlateauSec = 120,
  } = {}
) {
  const valid = (Array.isArray(samples) ? samples : []).filter(
    (s) => typeof s?.elapsedSec === 'number' && typeof s?.rssKb === 'number' && Number.isFinite(s.rssKb)
  );
  if (valid.length < 2) {
    return {
      status: METRIC_STATUS.FAILED,
      idleSettledKb: null,
      peakKb: null,
      vmHwmKb,
      vmHwmLimitations: VM_HWM_LIMITATIONS,
      finalSettledKb: null,
      postGcDiagnosticKb,
      slopeKbPerMin: null,
      sampleVariance: null,
      soakDurationSec: durationSec,
      requestCount,
      kbPerMillionReq: null,
      plateauReached: false,
      assessment: 'insufficient_samples',
      pss: summarizeSeriesMetric(samples, 'pssKb', minPlateauSec),
      uss: summarizeSeriesMetric(samples, 'ussKb', minPlateauSec),
    };
  }

  const rssStats = summarizeSeriesMetric(samples, 'rssKb', minPlateauSec);
  const pssStats = summarizeSeriesMetric(samples, 'pssKb', minPlateauSec);
  const ussStats = summarizeSeriesMetric(samples, 'ussKb', minPlateauSec);
  const spanSec = rssStats.spanSec ?? 0;
  const growthKb = rssStats.finalSettledKb - rssStats.idleSettledKb;
  const kbPerMillionReq =
    requestCount > 0 ? Math.round((growthKb / (requestCount / 1_000_000)) * 100) / 100 : null;

  const meetsHorizon = spanSec >= minPlateauSec;
  const pssGrowing = pssStats.status === METRIC_STATUS.MEASURED && pssStats.horizonSatisfied && !pssStats.plateauReached && pssStats.slopeKbPerMin > 0;
  const ussGrowing = ussStats.status === METRIC_STATUS.MEASURED && ussStats.horizonSatisfied && !ussStats.plateauReached && ussStats.slopeKbPerMin > 0;
  const plateauReached = meetsHorizon && rssStats.plateauReached && !pssGrowing && !ussGrowing;
  let assessment = 'plateau_stable';
  if (!meetsHorizon) {
    assessment = rssStats.slopeKbPerMin > Math.max(256, rssStats.finalSettledKb * 0.01)
      ? 'short_window_growth_unconfirmed'
      : 'SHORT_WINDOW_UNCONFIRMED';
  } else if (pssGrowing || ussGrowing) {
    assessment = 'private_memory_growth_candidate';
  } else if (!plateauReached && rssStats.slopeKbPerMin > 0) {
    assessment = 'sustained_growth_candidate';
  } else if (!plateauReached && rssStats.slopeKbPerMin < 0) {
    assessment = 'reclaiming_memory';
  }

  return {
    status: METRIC_STATUS.MEASURED,
    idleSettledKb: rssStats.idleSettledKb,
    peakKb: rssStats.peakKb,
    vmHwmKb,
    vmHwmLimitations: VM_HWM_LIMITATIONS,
    finalSettledKb: rssStats.finalSettledKb,
    postGcDiagnosticKb,
    slopeKbPerMin: rssStats.slopeKbPerMin,
    sampleVariance: rssStats.sampleVariance,
    soakDurationSec: Math.round(spanSec * 10) / 10,
    minPlateauSec,
    horizonSatisfied: meetsHorizon,
    requestCount,
    kbPerMillionReq,
    plateauReached,
    assessment,
    sampleCount: rssStats.sampleCount,
    pss: pssStats,
    uss: ussStats,
  };
}

export function computeObserverOverhead({ baselineRps, observedRps, maxOverheadPct = 15 } = {}) {
  if (
    typeof baselineRps !== 'number' ||
    typeof observedRps !== 'number' ||
    !Number.isFinite(baselineRps) ||
    !Number.isFinite(observedRps) ||
    baselineRps <= 0 ||
    observedRps <= 0
  ) {
    return {
      status: METRIC_STATUS.UNAVAILABLE,
      method: 'single_unpaired_diagnostic',
      baselineRps: null,
      observedRps: null,
      overheadPct: null,
      maxOverheadPct,
      withinBudget: null,
    };
  }
  const overheadPct = Math.round(((baselineRps - observedRps) / baselineRps) * 1000) / 10;
  return {
    status: METRIC_STATUS.MEASURED,
    method: 'single_unpaired_diagnostic',
    limitations: ['unpaired_single_comparison_pass4_vs_pass1_not_causal_ci'],
    baselineRps: Math.round(baselineRps),
    observedRps: Math.round(observedRps),
    overheadPct,
    maxOverheadPct,
    withinBudget: overheadPct <= maxOverheadPct,
  };
}

export function evaluateObserverCalibration({
  offRps = [],
  onRps = [],
  maxOverheadPct = 15,
  seed = 42,
  observerName = 'unknown',
} = {}) {
  if (!Array.isArray(offRps) || !Array.isArray(onRps) || offRps.length < 3 || offRps.length !== onRps.length) {
    return {
      status: METRIC_STATUS.UNAVAILABLE,
      method: 'paired_on_off_bootstrap',
      observerName,
      n: Math.min(offRps?.length ?? 0, onRps?.length ?? 0),
      overheadPct: null,
      ciLowPct: null,
      ciHighPct: null,
      withinBudget: null,
      error: 'requires_at_least_3_paired_on_off_samples',
    };
  }
  const ci = pairedBootstrapCI(offRps, onRps, { direction: 'lower', seed, iterations: 4000 });
  const overheadPct = Math.round(-ci.medianDeltaPct * 100) / 100;
  const overheadCiLowPct = Math.round(-ci.ciHighPct * 100) / 100;
  const overheadCiHighPct = Math.round(-ci.ciLowPct * 100) / 100;
  return {
    status: METRIC_STATUS.MEASURED,
    method: 'paired_on_off_bootstrap',
    observerName,
    n: ci.n,
    seed,
    baselineMedianRps: ci.baselineMedian,
    observedMedianRps: ci.candidateMedian,
    overheadPct,
    ciLowPct: overheadCiLowPct,
    ciHighPct: overheadCiHighPct,
    maxOverheadPct,
    containsZero: ci.containsZero,
    withinBudget: overheadCiHighPct <= maxOverheadPct,
  };
}
