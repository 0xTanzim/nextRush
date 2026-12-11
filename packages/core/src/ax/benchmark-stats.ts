import type { LatencyPercentiles, LatencyQuality } from '@nextrush/types';

export const P50_MIN_OBSERVATIONS = 50;
export const P75_MIN_OBSERVATIONS = 100;
export const P95_MIN_OBSERVATIONS = 500;
export const P99_MIN_OBSERVATIONS = 1_000;

export function percentileR7(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0] ?? 0;
  const clamped = Math.min(1, Math.max(0, q));
  const pos = clamped * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const loVal = sorted[lo] ?? 0;
  const hiVal = sorted[hi] ?? loVal;
  if (lo === hi) return loVal;
  return loVal + (pos - lo) * (hiVal - loVal);
}

export function computeLatencyPercentiles(latencies: readonly number[]): LatencyPercentiles {
  const n = latencies.length;
  if (n === 0) {
    return { minMs: 0, p50Ms: 0, p75Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, meanMs: 0 };
  }
  const buf = new Float64Array(n);
  let valid = 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const val = latencies[i];
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      buf[valid++] = val;
      sum += val;
    }
  }
  if (valid === 0) {
    return { minMs: 0, p50Ms: 0, p75Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, meanMs: 0 };
  }
  const sorted = valid === n ? buf : buf.subarray(0, valid);
  sorted.sort();
  return {
    minMs: sorted[0] ?? 0,
    p50Ms: percentileR7(sorted, 0.5),
    p75Ms: percentileR7(sorted, 0.75),
    p95Ms: percentileR7(sorted, 0.95),
    p99Ms: percentileR7(sorted, 0.99),
    maxMs: sorted[valid - 1] ?? 0,
    meanMs: sum / valid,
  };
}

export function computeLatencyQuality(
  observations: number,
  reservoirCapped: boolean,
  p99Ms: number,
): LatencyQuality {
  const reliable = {
    p50: observations >= P50_MIN_OBSERVATIONS,
    p75: observations >= P75_MIN_OBSERVATIONS,
    p95: observations >= P95_MIN_OBSERVATIONS,
    p99: observations >= P99_MIN_OBSERVATIONS,
  };
  const notes: string[] = [];
  if (!reliable.p99) {
    notes.push(
      `p99: ${p99Ms.toFixed(2)}ms — insufficient observations (${String(observations)} < ${String(P99_MIN_OBSERVATIONS)}) for a reliable tail-latency comparison.`,
    );
  }
  if (!reliable.p95) {
    notes.push(
      `p95 requires at least ${String(P95_MIN_OBSERVATIONS)} observations (observed ${String(observations)}).`,
    );
  }
  if (reservoirCapped) {
    notes.push('Latency sample buffer hit the bounded reservoir cap; percentiles reflect uniform reservoir sampling.');
  }
  return {
    method: 'linear-r7',
    observations,
    reservoirCapped,
    reliable,
    notes,
  };
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const val of values) {
    sum += val;
  }
  return sum / values.length;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return percentileR7(sorted, 0.5);
}

export function sampleVariance(values: readonly number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const avg = mean(values);
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const diff = (values[i] ?? 0) - avg;
    sumSq += diff * diff;
  }
  return sumSq / (n - 1);
}

export function stddev(values: readonly number[]): number {
  return Math.sqrt(Math.max(0, sampleVariance(values)));
}

export function cvPct(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const avg = mean(values);
  if (avg === 0) return 0;
  return (stddev(values) / Math.abs(avg)) * 100;
}

export function detectTukeyOutliers(values: readonly number[]): boolean[] {
  const flags = values.map(() => false);
  if (values.length < 5) return flags;
  const sorted = [...values].sort((a, b) => a - b);
  const q1 = percentileR7(sorted, 0.25);
  const q3 = percentileR7(sorted, 0.75);
  const iqr = q3 - q1;
  if (iqr <= 0) return flags;
  const lo = q1 - 1.5 * iqr;
  const hi = q3 + 1.5 * iqr;
  for (let i = 0; i < values.length; i++) {
    const v = values[i] ?? 0;
    if (v < lo || v > hi) flags[i] = true;
  }
  return flags;
}

const LANCZOS_COEFFS: readonly number[] = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const shifted = z - 1;
  let x = LANCZOS_COEFFS[0] ?? 1;
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    x += (LANCZOS_COEFFS[i] ?? 0) / (shifted + i);
  }
  const t = shifted + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (shifted + 0.5) * Math.log(t) - t + Math.log(x);
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const maxIter = 200;
  const eps = 3e-12;
  const fpMin = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < fpMin) d = fpMin;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < fpMin) d = fpMin;
    c = 1 + aa / c;
    if (Math.abs(c) < fpMin) c = fpMin;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < eps) break;
  }
  return h;
}

function regularizedIncompleteBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (bt * betaContinuedFraction(b, a, 1 - x)) / b;
}

export function studentTCdf(t: number, df: number): number {
  if (!Number.isFinite(t) || !Number.isFinite(df) || df <= 0) return Number.NaN;
  if (t === 0) return 0.5;
  const x = df / (df + t * t);
  const ib = regularizedIncompleteBeta(df / 2, 0.5, x);
  return t > 0 ? 1 - 0.5 * ib : 0.5 * ib;
}

export function studentTCriticalTwoTailed(df: number, alpha = 0.05): number {
  if (!Number.isFinite(df) || df <= 0) return 1.959963984540054;
  if (df > 1e5) return 1.959963984540054;
  const target = 1 - alpha / 2;
  let lo = 0;
  let hi = 1;
  while (studentTCdf(hi, df) < target && hi < 1e6) {
    hi *= 2;
  }
  for (let i = 0; i < 64; i++) {
    const mid = (lo + hi) / 2;
    if (studentTCdf(mid, df) < target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2;
}

export interface WelchTestResult {
  readonly meanA: number;
  readonly meanB: number;
  readonly deltaPct: number;
  readonly pValue: number;
  readonly df: number;
  readonly ci95: readonly [number, number];
}

export function welchTTest(a: readonly number[], b: readonly number[], alpha = 0.05): WelchTestResult {
  const nA = a.length;
  const nB = b.length;
  if (nA < 2 || nB < 2) {
    return {
      meanA: mean(a),
      meanB: mean(b),
      deltaPct: Number.NaN,
      pValue: 1,
      df: 0,
      ci95: [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY],
    };
  }
  let maxAbs = 0;
  for (let i = 0; i < nA; i++) {
    const v = a[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      return { meanA: Number.NaN, meanB: mean(b), deltaPct: Number.NaN, pValue: 1, df: 0, ci95: [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY] };
    }
    const av = Math.abs(v);
    if (av > maxAbs) maxAbs = av;
  }
  for (let i = 0; i < nB; i++) {
    const v = b[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      return { meanA: mean(a), meanB: Number.NaN, deltaPct: Number.NaN, pValue: 1, df: 0, ci95: [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY] };
    }
    const av = Math.abs(v);
    if (av > maxAbs) maxAbs = av;
  }

  const scale = maxAbs > 1e100 || (maxAbs > 0 && maxAbs < 1e-100) ? maxAbs : 1;
  const sA = scale === 1 ? a : a.map((v) => v / scale);
  const sB = scale === 1 ? b : b.map((v) => v / scale);
  const sMeanA = mean(sA);
  const sMeanB = mean(sB);
  const meanA = scale === 1 ? sMeanA : sMeanA * scale;
  const meanB = scale === 1 ? sMeanB : sMeanB * scale;

  const deltaPct =
    sMeanA === 0
      ? sMeanB === 0
        ? 0
        : sMeanB > 0
          ? Number.POSITIVE_INFINITY
          : Number.NEGATIVE_INFINITY
      : ((sMeanB - sMeanA) / Math.abs(sMeanA)) * 100;

  const varA = sampleVariance(sA);
  const varB = sampleVariance(sB);
  if (varA === 0 && varB === 0) {
    const df = nA + nB - 2;
    if (sMeanA === sMeanB) {
      return { meanA, meanB, deltaPct: 0, pValue: 1, df, ci95: [0, 0] };
    }
    return {
      meanA,
      meanB,
      deltaPct,
      pValue: 0,
      df,
      ci95: [deltaPct, deltaPct],
    };
  }

  const seA = varA / nA;
  const seB = varB / nB;
  const seSq = seA + seB;
  const se = Math.sqrt(seSq);
  const tStat = (sMeanB - sMeanA) / se;
  const dfDenom = (seA * seA) / (nA - 1) + (seB * seB) / (nB - 1);
  const rawDf = dfDenom > 0 ? (seSq * seSq) / dfDenom : Math.max(1, nA + nB - 2);
  const df = Number.isFinite(rawDf) && rawDf > 0 ? rawDf : Math.max(1, nA + nB - 2);
  const cdf = studentTCdf(Math.abs(tStat), df);
  const pValue = Number.isFinite(cdf) ? Math.min(1, Math.max(0, 2 * (1 - cdf))) : 1;
  const tCrit = studentTCriticalTwoTailed(df, alpha);
  const marginPct = sMeanA === 0 ? Number.POSITIVE_INFINITY : ((tCrit * se) / Math.abs(sMeanA)) * 100;

  return {
    meanA,
    meanB,
    deltaPct,
    pValue,
    df,
    ci95: [deltaPct - marginPct, deltaPct + marginPct],
  };
}
