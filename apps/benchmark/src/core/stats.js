export const MAX_CLIENT_CPU_BUSY_PCT = 70;
export const MAX_STEAL_PCT = 2;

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
  const expected = scenario.expectStatus;
  const expectsError = Boolean(expected) && expected >= 400;
  const nonOk = result.errors?.nonOk || 0;

  if (result.statusCodes) {
    const observed = Object.entries(result.statusCodes).filter(([, count]) => count > 0);
    if (observed.length === 0) return true;
    return observed.some(([code]) => (expectsError ? Number(code) !== expected : !isSuccessStatus(Number(code))));
  }

  if (!expectsError) return nonOk > 0;
  if (nonOk === 0) return true;
  return typeof result.requests === 'number' && result.requests > 0 && nonOk < result.requests;
}

export function partitionSaturatedRuns(runResults, pinned, maxBusyPct, maxStealPct = null) {
  const usable = [];
  let saturatedExcluded = 0;
  let unrecordedExcluded = 0;
  for (const run of runResults) {
    const busyPct = run?.clientCpu?.busyPct;
    const stealPct = run?.clientCpu?.stealPct;
    if (typeof busyPct === 'number') {
      if (busyPct > maxBusyPct || (maxStealPct !== null && typeof stealPct === 'number' && stealPct > maxStealPct)) {
        saturatedExcluded++;
      } else {
        usable.push(run);
      }
    } else if (pinned) {
      unrecordedExcluded++;
    } else {
      usable.push(run);
    }
  }
  return { usable, saturatedExcluded, unrecordedExcluded };
}

export function filterValidRuns(scenario, runResults) {
  const valid = runResults.filter((r) => !isInvalidRun(scenario, r));
  return {
    valid,
    anyInvalid: valid.length < runResults.length,
    allInvalid: runResults.length > 0 && valid.length === 0,
  };
}

export const median = (nums) => {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export function parseLatencyToMs(str) {
  if (typeof str !== 'string') return null;
  const m = str.match(/^([\d.]+)\s*(us|µs|ms|s|m)?$/);
  if (!m) return null;
  const v = parseFloat(m[1]);
  if (Number.isNaN(v)) return null;
  switch (m[2]) {
    case 'us':
    case 'µs':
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
  const p95 = collect('p95');
  const p99 = collect('p99');
  const p999 = collect('p999');
  return {
    p50: p50.length ? formatMs(median(p50)) : 'N/A',
    ...(p95.length ? { p95: formatMs(median(p95)) } : {}),
    p99: p99.length ? formatMs(median(p99)) : 'N/A',
    ...(p999.length ? { p999: formatMs(median(p999)) } : {}),
  };
}
