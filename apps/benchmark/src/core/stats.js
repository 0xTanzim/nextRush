export function computeStats(values) {
  if (values.length === 0) return { mean: 0, stddev: 0, min: 0, max: 0, cv: 0, values: [] };

  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const divisor = values.length > 1 ? values.length - 1 : 1;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / divisor;
  const stddev = Math.sqrt(variance);

  return {
    mean: Math.round(mean * 100) / 100,
    stddev: Math.round(stddev * 100) / 100,
    min: Math.min(...values),
    max: Math.max(...values),
    cv: mean > 0 ? Math.round((stddev / mean) * 100 * 100) / 100 : 0,
    values,
  };
}

const isSuccessStatus = (code) => code >= 200 && code < 400;

export function isInvalidRun(scenario, result) {
  if (!result || typeof result !== 'object') return true;
  if (typeof result.requests === 'number' && result.requests <= 0) return true;
  if (result.distributionIntegrity?.valid === false) return true;
  if (result.evidence?.validity?.status === 'INVALID_CONTAMINATED') return true;
  const errs = result.errors;
  const expected = scenario.expectStatus;
  const expectsError = Boolean(expected) && expected >= 400;
  const nonOk = errs?.nonOk || 0;
  if (errs && typeof errs === 'object') {
    if ((errs.connect || 0) > 0 || (errs.read || 0) > 0 || (errs.write || 0) > 0 || (errs.timeout || 0) > 0) {
      return true;
    }
    const transportErrors = (errs.total || 0) - nonOk;
    if (!expectsError && (errs.total || 0) > 0) return true;
    if (expectsError && transportErrors > 0) return true;
  }

  if (result.statusCodes && typeof result.statusCodes === 'object') {
    const observed = Object.entries(result.statusCodes).filter(([, count]) => count > 0);
    if (observed.length === 0) return true;
    return observed.some(([code]) => {
      if (code === '2xx') return expectsError || (expected ? Math.floor(expected / 100) !== 2 : false);
      if (code === '3xx') return expectsError || (expected ? Math.floor(expected / 100) !== 3 : false);
      if (/^[45]xx$/.test(code)) return !expectsError || Number(code[0]) !== Math.floor(expected / 100);
      const num = Number(code);
      if (!Number.isInteger(num)) return true;
      if (expected) return num !== expected;
      return expectsError ? num < 400 : !isSuccessStatus(num);
    });
  }

  if (!expectsError) return nonOk > 0 || (errs?.total || 0) > 0;
  if (nonOk === 0) return true;
  return typeof result.requests === 'number' && result.requests > 0 && nonOk < result.requests;
}

export function filterValidRuns(scenario, runResults) {
  const valid = runResults.filter((r) => !isInvalidRun(scenario, r));
  return {
    valid,
    anyInvalid: valid.length < runResults.length,
    allInvalid: runResults.length > 0 && valid.length === 0,
  };
}

export function percentile(sorted, p) {
  if (!Array.isArray(sorted) || sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export const median = (nums) => {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export function trimmedMean(nums, trimFraction = 0.2) {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const trim = Math.floor(sorted.length * trimFraction);
  const slice = trim > 0 && trim * 2 < sorted.length ? sorted.slice(trim, sorted.length - trim) : sorted;
  const sum = slice.reduce((a, b) => a + b, 0);
  return Math.round((sum / slice.length) * 10000) / 10000;
}

export function mad(nums) {
  const med = median(nums);
  if (med === null) return null;
  const deviations = nums.map((n) => Math.abs(n - med));
  const raw = median(deviations);
  return raw === null ? null : Math.round(raw * 10000) / 10000;
}

export function parseLatencyToMs(str) {
  if (typeof str !== 'string') return null;
  const m = str.match(/^\s*(\d+(?:\.\d+)?)\s*(ns|us|µs|μs|ms|s|m)?\s*$/);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v) || v < 0) return null;
  switch (m[2]) {
    case 'ns':
      return v / 1_000_000;
    case 'us':
    case 'µs':
    case 'μs':
      return v / 1000;
    case 's':
      return v * 1000;
    case 'm':
      return v * 60000;
    default:
      return v;
  }
}

const formatMs = (n) => `${(Math.round(n * 100) / 100).toFixed(2)}ms`;

export function aggregateLatency(runs) {
  const collect = (key) =>
    runs.map((r) => parseLatencyToMs(r?.latency?.[key])).filter((n) => n !== null);
  const p50 = collect('p50');
  const p75 = collect('p75');
  const p90 = collect('p90');
  const p95 = collect('p95');
  const p99 = collect('p99');
  const p999 = collect('p999');
  return {
    p50: p50.length ? formatMs(median(p50)) : 'N/A',
    ...(p75.length ? { p75: formatMs(median(p75)) } : {}),
    ...(p90.length ? { p90: formatMs(median(p90)) } : {}),
    ...(p95.length ? { p95: formatMs(median(p95)) } : {}),
    p99: p99.length ? formatMs(median(p99)) : 'N/A',
    ...(p999.length ? { p999: formatMs(median(p999)) } : {}),
  };
}
