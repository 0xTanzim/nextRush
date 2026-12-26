import { mad, median } from './stats.js';

export const FORMAL_WILCOXON_MIN_PAIRS = 8;
export const EXPLORATORY_MIN_PAIRS = 5;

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

export function wilcoxonSignedRank(beforeValues, afterValues, { alpha = 0.05 } = {}) {
  assertFiniteArray(beforeValues, 'beforeValues');
  assertFiniteArray(afterValues, 'afterValues');
  if (beforeValues.length !== afterValues.length) {
    throw new Error(`Paired sample length mismatch: ${beforeValues.length} vs ${afterValues.length}`);
  }

  const n = beforeValues.length;
  const nonZero = [];
  for (let i = 0; i < n; i++) {
    const diff = afterValues[i] - beforeValues[i];
    if (diff !== 0) {
      nonZero.push({ diff, abs: Math.abs(diff) });
    }
  }

  const nonZeroN = nonZero.length;
  if (nonZeroN === 0) {
    return {
      n,
      nonZeroN: 0,
      wPlus: 0,
      wMinus: 0,
      wStat: 0,
      exactPValue: 1,
      minAchievableP: 1,
      alpha,
      significantAtAlpha: false,
      formalVerdictEligible: false,
      method: 'exact',
    };
  }

  nonZero.sort((a, b) => a.abs - b.abs);
  const ranks = new Array(nonZeroN);
  let i = 0;
  while (i < nonZeroN) {
    let j = i;
    while (j + 1 < nonZeroN && nonZero[j + 1].abs === nonZero[i].abs) j++;
    const avgRank = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k++) ranks[k] = avgRank;
    i = j + 1;
  }

  let wPlus = 0;
  let wMinus = 0;
  for (let k = 0; k < nonZeroN; k++) {
    if (nonZero[k].diff > 0) wPlus += ranks[k];
    else wMinus += ranks[k];
  }
  const wStat = Math.min(wPlus, wMinus);
  const minAchievableP = nonZeroN <= 20 ? 2 / 2 ** nonZeroN : null;

  let exactPValue;
  let method;
  let mcDraws = null;
  let mcSeed = null;
  let mcStandardError = null;
  if (nonZeroN <= 20) {
    method = 'exact';
    const totalAssignments = 1 << nonZeroN;
    let extremeCount = 0;
    const totalRankSum = (nonZeroN * (nonZeroN + 1)) / 2;
    for (let mask = 0; mask < totalAssignments; mask++) {
      let sum = 0;
      for (let bit = 0; bit < nonZeroN; bit++) {
        if ((mask & (1 << bit)) !== 0) sum += ranks[bit];
      }
      const stat = Math.min(sum, totalRankSum - sum);
      if (stat <= wStat + 1e-12) extremeCount += 1;
    }
    exactPValue = Math.min(1, extremeCount / totalAssignments);
  } else {
    method = 'monte_carlo_approx';
    mcSeed = 104729;
    mcDraws = 20000;
    const rng = createSeededRng(mcSeed);
    const totalRankSum = (nonZeroN * (nonZeroN + 1)) / 2;
    let extremeCount = 0;
    for (let d = 0; d < mcDraws; d++) {
      let sum = 0;
      for (let bit = 0; bit < nonZeroN; bit++) {
        if (rng() < 0.5) sum += ranks[bit];
      }
      const stat = Math.min(sum, totalRankSum - sum);
      if (stat <= wStat + 1e-12) extremeCount += 1;
    }
    exactPValue = Math.min(1, (extremeCount + 1) / (mcDraws + 1));
    mcStandardError = Math.round(Math.sqrt((exactPValue * (1 - exactPValue)) / (mcDraws + 1)) * 1_000_000) / 1_000_000;
  }

  return {
    n,
    nonZeroN,
    wPlus,
    wMinus,
    wStat,
    exactPValue,
    minAchievableP,
    alpha,
    significantAtAlpha: exactPValue < alpha,
    formalVerdictEligible: nonZeroN >= FORMAL_WILCOXON_MIN_PAIRS,
    method,
    ...(mcDraws !== null ? { mcDraws, mcSeed, mcStandardError } : {}),
  };
}

export function detectWarmupConvergence(
  windowMetrics,
  { minWarmupSec = 15, maxDeltaPct = 2.0, maxWarmupSec = 45 } = {}
) {
  const valid = (Array.isArray(windowMetrics) ? windowMetrics : []).filter(
    (w) => typeof w?.elapsedSec === 'number' && typeof w?.rps === 'number' && Number.isFinite(w.rps) && w.rps > 0
  );
  if (valid.length < 2) {
    return { converged: false, status: 'WARMING', elapsedSec: valid[0]?.elapsedSec ?? 0, lastDeltaPct: null };
  }
  const latest = valid[valid.length - 1];
  const prev = valid[valid.length - 2];
  const lastDeltaPct = Math.round((Math.abs(latest.rps - prev.rps) / prev.rps) * 1000) / 10;

  if (latest.elapsedSec >= minWarmupSec && lastDeltaPct < maxDeltaPct) {
    return { converged: true, status: 'CONVERGED', elapsedSec: latest.elapsedSec, lastDeltaPct };
  }
  if (latest.elapsedSec >= maxWarmupSec) {
    return { converged: false, status: 'WARMUP_UNSTABLE', elapsedSec: latest.elapsedSec, lastDeltaPct };
  }
  return { converged: false, status: 'WARMING', elapsedSec: latest.elapsedSec, lastDeltaPct };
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
