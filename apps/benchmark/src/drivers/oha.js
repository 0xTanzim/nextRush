import { execSync } from 'node:child_process';

import { hasBinary } from '../core/binary.js';
import { METRIC_STATUS, createMetricEnvelope } from '../core/metric-status.js';
import { execDetached } from '../exec/process-supervisor.js';
import { wrapWithTaskset } from '../exec/pinning.js';
import { formatBytes } from '../exec/system.js';
import { parseDuration } from '../core/time.js';
import { describeRequest } from './contract.js';

export function hasOha() {
  return hasBinary('oha');
}

export function readOhaVersion() {
  try {
    return execSync('oha --version', { encoding: 'utf8' }).trim();
  } catch {
    return 'oha (not installed)';
  }
}

function fmtSecAsMs(sec) {
  return typeof sec === 'number' && Number.isFinite(sec) ? `${(sec * 1000).toFixed(2)}ms` : null;
}

function countSuccessfulStatusRequests(data, successStatuses = null) {
  const statusDist = data?.statusCodeDistribution;
  if (!statusDist || typeof statusDist !== 'object' || Array.isArray(statusDist)) return null;
  const entries = Object.entries(statusDist);
  if (entries.length === 0) return null;
  const allowedStatuses = Array.isArray(successStatuses) && successStatuses.length > 0 ? new Set(successStatuses) : null;
  let ok = 0;
  for (const [codeStr, count] of entries) {
    const code = Number(codeStr);
    const c = Number(count);
    if (!Number.isInteger(code) || !Number.isInteger(c) || c < 0) return null;
    const isOk = allowedStatuses ? allowedStatuses.has(code) : code >= 200 && code < 300;
    if (isOk) ok += c;
  }
  return ok;
}

export function computeExactGoodput(data, { sloMs = null, windowSec = null, successStatuses = null } = {}) {
  const effectiveWindowSec =
    typeof windowSec === 'number' && Number.isFinite(windowSec) && windowSec > 0
      ? windowSec
      : Number(data?.summary?.total) > 0
        ? Number(data.summary.total)
        : null;

  if (
    typeof sloMs !== 'number' ||
    !Number.isFinite(sloMs) ||
    sloMs <= 0 ||
    effectiveWindowSec === null
  ) {
    return {
      sloMs,
      withinSloSuccessCount: null,
      totalSuccessCount: null,
      goodputRps: createMetricEnvelope({
        name: 'goodput_rps',
        status: METRIC_STATUS.UNAVAILABLE,
        value: null,
        unit: 'req/s',
        source: 'oha',
        error: 'missing_slo_or_window_duration',
      }),
    };
  }

  const successHist = data?.responseTimeHistogramSuccessful;
  if (!successHist || typeof successHist !== 'object') {
    return {
      sloMs,
      withinSloSuccessCount: null,
      totalSuccessCount: null,
      goodputRps: createMetricEnvelope({
        name: 'goodput_rps',
        status: METRIC_STATUS.UNAVAILABLE,
        value: null,
        unit: 'req/s',
        source: 'oha',
        error: 'missing_success_breakdown_histogram',
      }),
    };
  }

  const rawEntries = Object.entries(successHist);
  const buckets = [];
  let malformedCount = 0;
  for (const [secStr, countRaw] of rawEntries) {
    const sec = Number(secStr);
    const count = typeof countRaw === 'number' ? countRaw : Number(countRaw);
    if (!Number.isFinite(sec) || sec < 0 || !Number.isInteger(count) || count < 0) {
      malformedCount += 1;
      continue;
    }
    buckets.push({ sec, count });
  }
  buckets.sort((a, b) => a.sec - b.sec);

  if (malformedCount > 0) {
    return {
      sloMs,
      withinSloSuccessCount: null,
      totalSuccessCount: null,
      goodputRps: createMetricEnvelope({
        name: 'goodput_rps',
        status: METRIC_STATUS.FAILED,
        value: null,
        unit: 'req/s',
        source: 'oha_success_histogram',
        scope: successStatuses ? `status=${successStatuses.join(',')}` : '2xx',
        limitations: [`malformed_buckets=${malformedCount}`],
        error: 'malformed_success_histogram',
      }),
    };
  }

  const expectedOk = countSuccessfulStatusRequests(data, successStatuses);
  if (data?.statusCodeDistribution !== undefined && expectedOk === null) {
    return {
      sloMs,
      withinSloSuccessCount: null,
      totalSuccessCount: null,
      goodputRps: createMetricEnvelope({
        name: 'goodput_rps',
        status: METRIC_STATUS.FAILED,
        value: null,
        unit: 'req/s',
        source: 'oha_success_histogram',
        scope: successStatuses ? `status=${successStatuses.join(',')}` : '2xx',
        error: 'invalid_status_distribution',
      }),
    };
  }

  if (buckets.length === 0) {
    if (expectedOk === null || expectedOk > 0) {
      return {
        sloMs,
        withinSloSuccessCount: null,
        totalSuccessCount: 0,
        goodputRps: createMetricEnvelope({
          name: 'goodput_rps',
          status: METRIC_STATUS.FAILED,
          value: null,
          unit: 'req/s',
          source: 'oha_success_histogram',
          scope: successStatuses ? `status=${successStatuses.join(',')}` : '2xx',
          limitations: [`expected_ok=${expectedOk ?? 'unknown'}`, 'histogram_count=0'],
          error: expectedOk === null ? 'empty_success_histogram_unverified' : 'empty_success_histogram',
        }),
      };
    }
    return {
      sloMs,
      withinSloSuccessCount: 0,
      totalSuccessCount: 0,
      goodputRps: createMetricEnvelope({
        name: 'goodput_rps',
        status: METRIC_STATUS.MEASURED,
        value: 0,
        unit: 'req/s',
        source: 'oha_success_histogram',
        scope: successStatuses ? `status=${successStatuses.join(',')}` : '2xx',
      }),
    };
  }

  const sloSec = sloMs / 1000;
  let totalSuccessCount = 0;
  let withinSloSuccessCount = 0;
  for (let i = 0; i < buckets.length; i++) {
    const bucket = buckets[i];
    totalSuccessCount += bucket.count;
    if (bucket.sec <= sloSec) {
      withinSloSuccessCount += bucket.count;
    }
  }

  if (expectedOk !== null && expectedOk >= 0) {
    const diff = Math.abs(totalSuccessCount - expectedOk);
    const tolerance = expectedOk < 100 ? 0 : Math.round(expectedOk * 0.01);
    if (diff > tolerance) {
      return {
        sloMs,
        withinSloSuccessCount: null,
        totalSuccessCount,
        goodputRps: createMetricEnvelope({
          name: 'goodput_rps',
          status: METRIC_STATUS.FAILED,
          value: null,
          unit: 'req/s',
          source: 'oha_success_histogram',
          scope: successStatuses ? `status=${successStatuses.join(',')}` : '2xx',
          limitations: [`expected_ok=${expectedOk}`, `histogram_count=${totalSuccessCount}`],
          error: 'histogram_count_mismatch',
        }),
      };
    }
  }

  let straddlingIdx = -1;
  for (let i = 0; i < buckets.length - 1; i++) {
    if (buckets[i].sec < sloSec && buckets[i + 1].sec > sloSec) {
      const gapSec = buckets[i + 1].sec - buckets[i].sec;
      if (gapSec > 0.005) {
        straddlingIdx = i;
        break;
      }
    }
  }
  if (straddlingIdx >= 0 && totalSuccessCount > 0) {
    const lo = buckets[straddlingIdx];
    const hi = buckets[straddlingIdx + 1];
    return {
      sloMs,
      withinSloSuccessCount: null,
      totalSuccessCount,
      goodputRps: createMetricEnvelope({
        name: 'goodput_rps',
        status: METRIC_STATUS.UNAVAILABLE,
        value: null,
        unit: 'req/s',
        source: 'oha_success_histogram',
        scope: successStatuses ? `status=${successStatuses.join(',')}` : '2xx',
        limitations: [`bin_lower_ms=${(lo.sec * 1000).toFixed(2)}`, `bin_upper_ms=${(hi.sec * 1000).toFixed(2)}`],
        error: 'histogram_bucket_straddles_slo',
      }),
    };
  }

  const goodputVal = Math.round((withinSloSuccessCount / effectiveWindowSec) * 100) / 100;
  return {
    sloMs,
    withinSloSuccessCount,
    totalSuccessCount,
    goodputRps: createMetricEnvelope({
      name: 'goodput_rps',
      status: METRIC_STATUS.MEASURED,
      value: goodputVal,
      unit: 'req/s',
      source: 'oha_success_histogram',
      scope: successStatuses ? `status=${successStatuses.join(',')}` : '2xx',
    }),
  };
}

export function planRefinedRateSweep({
  peakRps,
  coarseFactors = [0.25, 0.4, 0.55, 0.7, 0.85],
  minRate = 100,
  confirmRepeats = 2,
} = {}) {
  const validPeak = typeof peakRps === 'number' && Number.isFinite(peakRps) && peakRps > 0 ? peakRps : 0;
  const coarseRates = coarseFactors
    .filter((f) => typeof f === 'number' && Number.isFinite(f) && f > 0 && f <= 1)
    .map((f) => Math.max(minRate, Math.round(validPeak * f)));
  return {
    coarseRates: [...new Set(coarseRates)].sort((a, b) => a - b),
    confirmRepeats: Math.max(2, Number(confirmRepeats) || 2),
  };
}

export function refineKneeMidpoint({ highestPassingRps, lowestFailingRps, minStepRps = 50 } = {}) {
  if (
    typeof highestPassingRps !== 'number' ||
    typeof lowestFailingRps !== 'number' ||
    !Number.isFinite(highestPassingRps) ||
    !Number.isFinite(lowestFailingRps) ||
    lowestFailingRps - highestPassingRps < minStepRps * 2
  ) {
    return null;
  }
  return Math.round((highestPassingRps + lowestFailingRps) / 2);
}

export function parseOhaJson(jsonText, { offeredRps = null, sloMs = null, successStatuses = null } = {}) {
  const data = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
  const summary = data?.summary ?? {};
  const pct = data?.latencyPercentiles ?? {};
  const pctOk = data?.latencyPercentilesSuccessful ?? null;
  const isPlainObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const missingStatusDist = !isPlainObj(data?.statusCodeDistribution);
  const missingErrorDist = !isPlainObj(data?.errorDistribution);
  const statusDist = missingStatusDist ? {} : data.statusCodeDistribution;
  const errorDist = missingErrorDist ? {} : data.errorDistribution;
  const allowedStatuses = Array.isArray(successStatuses) && successStatuses.length > 0 ? new Set(successStatuses) : null;

  let totalRequests = 0;
  let nonOk = 0;
  let okRequests = 0;
  let malformedStatusCount = 0;
  for (const [codeStr, count] of Object.entries(statusDist)) {
    const code = Number(codeStr);
    const c = Number(count);
    if (!Number.isInteger(code) || !Number.isInteger(c) || c < 0) {
      malformedStatusCount++;
      continue;
    }
    totalRequests += c;
    const isOk = allowedStatuses ? allowedStatuses.has(code) : code >= 200 && code < 300;
    if (isOk) okRequests += c;
    else nonOk += c;
  }

  let totalErrors = 0;
  let timeoutErrors = 0;
  let malformedErrorCount = 0;
  for (const [msg, count] of Object.entries(errorDist)) {
    const c = Number(count);
    if (!Number.isInteger(c) || c < 0) {
      malformedErrorCount++;
      continue;
    }
    totalErrors += c;
    if (/timeout|timed out/i.test(msg)) timeoutErrors += c;
  }

  const emptyStatusDist = !missingStatusDist && Object.keys(statusDist).length === 0;
  const distIntegrityValid =
    !missingStatusDist &&
    !missingErrorDist &&
    !emptyStatusDist &&
    malformedStatusCount === 0 &&
    malformedErrorCount === 0;
  const rawRps = summary.requestsPerSec;
  const hasSummaryRps = typeof rawRps === 'number' && Number.isFinite(rawRps) && rawRps >= 0;
  const rps = hasSummaryRps ? rawRps : 0;
  const bytesPerSec = Number(summary.sizePerSec) || 0;
  const windowSec = typeof summary.total === 'number' && Number.isFinite(summary.total) && summary.total > 0 ? summary.total : null;
  const impliedRequests = hasSummaryRps && windowSec !== null ? rps * windowSec : null;
  const observedTotal = totalRequests + totalErrors;
  const countMismatch =
    impliedRequests !== null &&
    impliedRequests >= 20 &&
    !missingStatusDist &&
    !emptyStatusDist &&
    malformedStatusCount === 0 &&
    malformedErrorCount === 0 &&
    Math.abs(observedTotal - impliedRequests) > Math.max(5, Math.round(impliedRequests * 0.05));
  const completedRps = rps;
  const rawGoodput = computeExactGoodput(data, { sloMs, windowSec, successStatuses });
  const goodput = distIntegrityValid && !countMismatch
    ? rawGoodput
    : {
        ...rawGoodput,
        withinSloSuccessCount: null,
        goodputRps: createMetricEnvelope({
          name: 'goodput_rps',
          status: METRIC_STATUS.FAILED,
          value: null,
          unit: 'req/s',
          source: 'oha_success_histogram',
          scope: successStatuses ? `status=${successStatuses.join(',')}` : '2xx',
          error: countMismatch
            ? 'summary_status_count_mismatch'
            : malformedStatusCount > 0
              ? 'invalid_status_distribution'
              : 'invalid_response_distributions',
        }),
      };
  const requiredPercentiles = ['p50', 'p95', 'p99'];
  const missingPercentiles = requiredPercentiles.filter((k) => typeof pct[k] !== 'number' || !Number.isFinite(pct[k]) || pct[k] < 0);
  const pctSeq = [pct.p50, pct.p75, pct.p90, pct.p95, pct.p99, pct['p99.9'], pct['p99.99']].filter((v) => v !== undefined && v !== null);
  let latencyPercentilesValid = missingPercentiles.length === 0 && pctSeq.length > 0;
  let prevPct = -Infinity;
  for (const val of pctSeq) {
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val < prevPct) {
      latencyPercentilesValid = false;
      break;
    }
    prevPct = val;
  }
  const round2 = (v) => Math.round(v * 100) / 100;
  const hasOffered = typeof offeredRps === 'number' && Number.isFinite(offeredRps) && offeredRps > 0;
  const scheduleShortfallPct = hasOffered ? round2(Math.max(0, (1 - completedRps / offeredRps) * 100)) : null;
  const completionGapPct =
    observedTotal > 0 ? round2((totalErrors / observedTotal) * 100) : null;
  const rateDropPct =
    hasOffered && goodput.goodputRps.status === METRIC_STATUS.MEASURED
      ? round2(Math.max(0, (1 - goodput.goodputRps.value / offeredRps) * 100))
      : null;
  const latencyBasis = hasOffered ? 'scheduled_start_corrected' : 'observed_completion';
  const cleanStatusCodes = {};
  for (const [code, count] of Object.entries(statusDist)) {
    const c = Number(count);
    if (Number.isInteger(Number(code)) && Number.isInteger(c) && c >= 0) {
      cleanStatusCodes[code] = c;
    }
  }

  return {
    driver: 'oha',
    rps,
    requests: missingStatusDist || emptyStatusDist ? null : totalRequests,
    impliedRequests: impliedRequests !== null ? Math.round(impliedRequests) : null,
    windowSec,
    windowSource: windowSec !== null ? 'oha_summary_total' : null,
    latencyBasis,
    okRequests: missingStatusDist || emptyStatusDist ? null : okRequests,
    transferPerSec: `${formatBytes(bytesPerSec)}/s`,
    latency: {
      avg: fmtSecAsMs(summary.average),
      p50: fmtSecAsMs(pct.p50),
      p75: fmtSecAsMs(pct.p75),
      p90: fmtSecAsMs(pct.p90),
      p95: fmtSecAsMs(pct.p95),
      p99: fmtSecAsMs(pct.p99),
      p999: fmtSecAsMs(pct['p99.9']),
      p9999: fmtSecAsMs(pct['p99.99']),
      max: fmtSecAsMs(summary.slowest),
    },
    actualObservedLatency: pctOk
      ? {
          p50: fmtSecAsMs(pctOk.p50),
          p95: fmtSecAsMs(pctOk.p95),
          p99: fmtSecAsMs(pctOk.p99),
          p999: fmtSecAsMs(pctOk['p99.9']),
        }
      : null,
    scheduledStartToCompletionLatency: hasOffered
      ? {
          p50: fmtSecAsMs(pct.p50),
          p95: fmtSecAsMs(pct.p95),
          p99: fmtSecAsMs(pct.p99),
          p999: fmtSecAsMs(pct['p99.9']),
        }
      : null,
    rates: {
      offeredRps: hasOffered ? offeredRps : null,
      completedRps,
      goodputRps: goodput.goodputRps,
      scheduleShortfallPct,
      completionGapPct,
      rateDropPct,
    },
    successHistogram:
      data?.responseTimeHistogramSuccessful &&
      typeof data.responseTimeHistogramSuccessful === 'object' &&
      !Array.isArray(data.responseTimeHistogramSuccessful)
        ? data.responseTimeHistogramSuccessful
        : null,
    distributionIntegrity: {
      missingStatusDist,
      missingErrorDist,
      emptyStatusDist,
      malformedStatusCount,
      malformedErrorCount,
      missingSummaryRps: !hasSummaryRps,
      countMismatch,
      missingPercentiles,
      latencyPercentilesValid,
      valid: distIntegrityValid && latencyPercentilesValid && !countMismatch && hasSummaryRps,
    },
    errors: {
      total: totalErrors,
      timeout: timeoutErrors,
      nonOk,
    },
    statusCodes: cleanStatusCodes,
    raw: data,
  };
}

export function buildOhaArgs({
  url,
  method = 'GET',
  headers = {},
  body,
  connections,
  threads,
  duration,
  requestTimeout = '10s',
  rate = null,
  disableKeepalive = false,
  http2 = false,
}) {
  const durSec = parseDuration(duration);
  const args = [
    '-c',
    String(connections),
    '-z',
    `${durSec}s`,
    '-t',
    requestTimeout,
    '-m',
    method,
    '--no-tui',
    '--stats-success-breakdown',
    '--output-format',
    'json',
  ];
  if (typeof threads === 'number' && threads > 0) {
    args.push('--worker-threads', String(Math.max(1, Math.min(threads, connections))));
  }
  if (disableKeepalive) args.push('--disable-keepalive');
  if (http2) args.push('--http2');
  args.push('-w');
  if (rate) args.push('-q', String(rate), '--latency-correction');
  for (const [k, v] of Object.entries(headers || {})) {
    args.push('-H', `${k}: ${v}`);
  }
  if (body) {
    args.push('-d', typeof body === 'string' ? body : JSON.stringify(body));
  }
  args.push(url);
  return args;
}

export async function runOha({ pinCores = null, sloMs = null, successStatuses = null, onSpawn = null, abortSignal = null, ...options }) {
  const args = buildOhaArgs(options);
  const durSec = parseDuration(options.duration);

  const { command, args: commandArgs } = wrapWithTaskset('oha', args, pinCores, { label: 'Client' });

  const { stdout } = await execDetached(command, commandArgs, {
    timeoutMs: (durSec + 20) * 1000,
    maxBuffer: 16 * 1024 * 1024,
    onSpawn,
    abortSignal,
  });
  return parseOhaJson(stdout, { offeredRps: options.rate ?? null, sloMs, successStatuses });
}

export const ohaDriver = Object.freeze({
  id: 'oha',
  loadModel: 'closed-loop',
  binary: 'oha',
  capabilities: Object.freeze({ publishable: true, openLoop: true, defaultRank: 20 }),
  doctor: Object.freeze({ role: 'optional', purpose: 'open-loop cross-check driver' }),
  isAvailable: hasOha,
  getVersion: readOhaVersion,
  async run(opts) {
    return runOha({
      ...describeRequest(opts),
      rate: opts.rate ?? null,
      sloMs: opts.sloMs ?? null,
      successStatuses: opts.successStatuses ?? null,
      onSpawn: opts.onSpawn ?? null,
      abortSignal: opts.abortSignal ?? null,
    });
  },
});
