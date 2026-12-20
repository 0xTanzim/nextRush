export const QUANTILE_MIN_TAIL_SAMPLES = Object.freeze({
  p50: 10,
  p95: 20,
  p99: 20,
  p999: 50,
  p9999: 50,
});

const QUANTILE_TAIL_FRACTION = Object.freeze({
  p50: 0.5,
  p95: 0.05,
  p99: 0.01,
  p999: 0.001,
  p9999: 0.0001,
});

export function evaluateQuantileEligibility({
  okRequests = 0,
  quantiles = ['p50', 'p95', 'p99', 'p999', 'p9999'],
  driver = 'oha',
  trialCount = 1,
} = {}) {
  const nOk = typeof okRequests === 'number' && Number.isFinite(okRequests) && okRequests > 0 ? okRequests : 0;
  const out = {};
  for (const q of quantiles) {
    const tailFraction = QUANTILE_TAIL_FRACTION[q];
    const minTailObs = QUANTILE_MIN_TAIL_SAMPLES[q] ?? 20;
    if (tailFraction === undefined) continue;
    const rawExpectedTailObs = nOk * tailFraction;
    const expectedTailObs = Math.round(rawExpectedTailObs * 100) / 100;
    const eligible = rawExpectedTailObs >= minTailObs;
    out[q] = {
      quantile: q,
      expectedTailObs,
      minTailObs,
      minOkRequestsRequired: Math.ceil(minTailObs / tailFraction),
      status: eligible ? 'eligible' : 'diagnostic_insufficient_samples',
      publishable: eligible && trialCount >= 3,
    };
  }

  const caveats = [];
  if (driver === 'wrk2') {
    caveats.push('wrk2 uses ~1ms sleep pacing granularity (sub-millisecond p99 precision limited by ±1ms timer resolution)');
  }
  if (trialCount < 3) {
    caveats.push(`trialCount=${trialCount} (< 3 independent trials): tail quantiles are diagnostic-only`);
  }

  return {
    okRequests: nOk,
    driver,
    trialCount,
    quantiles: out,
    caveats,
  };
}
