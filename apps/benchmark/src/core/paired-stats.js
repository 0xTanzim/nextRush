import { mad, median } from './stats.js';

export function createSeededRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function quantile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function iqr(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return quantile(sorted, 0.75) - quantile(sorted, 0.25);
}

function assertFiniteArray(values, label) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error(`${label} must be a non-empty array`);
  }
  for (let i = 0; i < values.length; i++) {
    if (typeof values[i] !== 'number' || !Number.isFinite(values[i])) {
      throw new Error(`${label}[${i}] must be a finite number`);
    }
  }
}

export function pairedBootstrapCI(
  baselineValues,
  candidateValues,
  { iterations = 4000, alpha = 0.05, seed = 42, direction = 'higher' } = {}
) {
  assertFiniteArray(baselineValues, 'baselineValues');
  assertFiniteArray(candidateValues, 'candidateValues');
  if (baselineValues.length !== candidateValues.length) {
    throw new Error(`Paired sample length mismatch: ${baselineValues.length} vs ${candidateValues.length}`);
  }
  if (direction !== 'higher' && direction !== 'lower') {
    throw new Error(`Unsupported direction "${direction}". Use "higher" or "lower".`);
  }

  const n = baselineValues.length;
  const baselineMedian = median(baselineValues);
  const candidateMedian = median(candidateValues);
  if (baselineMedian === 0) {
    throw new Error('Cannot compute relative delta when baseline median is 0');
  }

  const deltas = new Array(n);
  let favored = 0;
  for (let i = 0; i < n; i++) {
    const d = candidateValues[i] - baselineValues[i];
    deltas[i] = d;
    if ((direction === 'higher' && d > 0) || (direction === 'lower' && d < 0)) favored++;
  }

  const medianDelta = median(deltas);
  const rng = createSeededRng(seed);
  const resamples = new Array(iterations);
  const sample = new Array(n);
  for (let b = 0; b < iterations; b++) {
    for (let i = 0; i < n; i++) {
      sample[i] = deltas[Math.floor(rng() * n)];
    }
    resamples[b] = median(sample);
  }
  resamples.sort((a, b) => a - b);

  const ciLow = quantile(resamples, alpha / 2);
  const ciHigh = quantile(resamples, 1 - alpha / 2);
  const round2 = (v) => Math.round(v * 100) / 100;
  const round4 = (v) => Math.round(v * 10000) / 10000;

  return {
    n,
    seed,
    direction,
    baselineMedian: round4(baselineMedian),
    candidateMedian: round4(candidateMedian),
    medianDelta: round4(medianDelta),
    medianDeltaPct: round2((medianDelta / baselineMedian) * 100),
    ciLow: round4(ciLow),
    ciHigh: round4(ciHigh),
    ciLowPct: round2((ciLow / baselineMedian) * 100),
    ciHighPct: round2((ciHigh / baselineMedian) * 100),
    iqrBaseline: round4(iqr(baselineValues)),
    iqrCandidate: round4(iqr(candidateValues)),
    madBaseline: round4(mad(baselineValues) ?? 0),
    madCandidate: round4(mad(candidateValues) ?? 0),
    signConsistency: round4(favored / n),
    containsZero: ciLow <= 0 && ciHigh >= 0,
  };
}
