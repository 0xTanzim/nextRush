import type {
  BenchmarkComparabilityKey,
  BenchmarkDiffReport,
  BenchmarkReport,
  BenchmarkRouteDiff,
  BenchmarkRouteResult,
  BenchmarkVerdict,
} from '@nextrush/types';
import { cvPct, mean, P99_MIN_OBSERVATIONS, welchTTest } from './benchmark-stats';
import { clampFinite, isFiniteNumber, validateBenchmarkReport } from './benchmark-validate';

const DEFAULT_SAMPLES = 5;
const DEFAULT_MAX_CV_PCT = 20;
const DEFAULT_THRESHOLD_PCT = 10;
const DEFAULT_ALPHA = 0.05;
const DEFAULT_MAX_ERROR_RATE = 0;

export interface BenchmarkCompareOptions {
  readonly thresholdPct?: number;
  readonly alpha?: number;
  readonly maxCvPct?: number;
  readonly maxErrorRate?: number;
  readonly forceCompare?: boolean;
}

function checkComparability(
  before: BenchmarkReport,
  after: BenchmarkReport,
): { readonly mismatches: string[]; readonly warnings: string[] } {
  const mismatches: string[] = [];
  const warnings: string[] = [];
  const a = before.environment.comparabilityKey;
  const b = after.environment.comparabilityKey;
  const requiredFields: (keyof BenchmarkComparabilityKey)[] = [
    'executionMode',
    'runtime',
    'runtimeMajor',
    'platform',
    'arch',
    'connections',
    'durationMs',
    'samples',
    'processRepetitions',
  ];
  for (const field of requiredFields) {
    if (a[field] !== b[field]) {
      mismatches.push(`${field}: baseline=${String(a[field])} vs current=${String(b[field])}`);
    }
  }
  if (before.environment.cpuModel !== after.environment.cpuModel) {
    warnings.push(`CPU model differs: ${String(before.environment.cpuModel)} vs ${String(after.environment.cpuModel)}`);
  }
  if (before.environment.cpuCount !== after.environment.cpuCount) {
    warnings.push(`CPU count differs: ${String(before.environment.cpuCount)} vs ${String(after.environment.cpuCount)}`);
  }
  if (before.environment.osRelease !== after.environment.osRelease) {
    warnings.push(`OS release differs: ${String(before.environment.osRelease)} vs ${String(after.environment.osRelease)}`);
  }
  if (before.environment.nodeEnv !== after.environment.nodeEnv) {
    warnings.push(`NODE_ENV differs: ${String(before.environment.nodeEnv)} vs ${String(after.environment.nodeEnv)}`);
  }
  if (before.environment.runtimeVersion !== after.environment.runtimeVersion) {
    warnings.push(`Runtime version differs: ${before.environment.runtimeVersion} vs ${after.environment.runtimeVersion}`);
  }
  return { mismatches, warnings };
}

function isStatusRegression(
  before: BenchmarkRouteResult,
  after: BenchmarkRouteResult,
  maxErrorRate: number,
): boolean {
  if (before.errorRate <= maxErrorRate && after.errorRate > maxErrorRate) return true;
  const had2xx = Object.keys(before.statusCodes).some((c) => {
    const code = Number(c);
    return code >= 200 && code < 300 && (before.statusCodes[c] ?? 0) > 0;
  });
  const afterHas5xxOrTimeout =
    after.timeouts > 0 ||
    Object.keys(after.statusCodes).some((c) => Number(c) >= 500 && (after.statusCodes[c] ?? 0) > 0);
  const beforeHas5xxOrTimeout =
    before.timeouts > 0 ||
    Object.keys(before.statusCodes).some((c) => Number(c) >= 500 && (before.statusCodes[c] ?? 0) > 0);
  return had2xx && !beforeHas5xxOrTimeout && afterHas5xxOrTimeout;
}

function selectInferenceSamples(
  before: BenchmarkRouteResult,
  after: BenchmarkRouteResult,
): {
  readonly unit: 'process-runs' | 'sample-windows';
  readonly beforeValues: readonly number[];
  readonly afterValues: readonly number[];
  readonly minUnitCount: number;
} {
  if (before.processRuns.length >= 3 && after.processRuns.length >= 3) {
    return {
      unit: 'process-runs',
      beforeValues: before.processRuns.map((r) => r.medianRps),
      afterValues: after.processRuns.map((r) => r.medianRps),
      minUnitCount: 3,
    };
  }
  return {
    unit: 'sample-windows',
    beforeValues: before.samples.map((s) => s.rps),
    afterValues: after.samples.map((s) => s.rps),
    minUnitCount: DEFAULT_SAMPLES,
  };
}

function recomputeRouteWithinCv(route: BenchmarkRouteResult): number {
  if (route.processRuns.length > 0) {
    const perRunCvs: number[] = [];
    for (const pr of route.processRuns) {
      if (pr.samples.length >= 2) {
        perRunCvs.push(cvPct(pr.samples.map((s) => s.rps)));
      }
    }
    if (perRunCvs.length > 0) return mean(perRunCvs);
  }
  return route.samples.length >= 2 ? cvPct(route.samples.map((s) => s.rps)) : 0;
}

function isReportActuallyGateEligible(report: BenchmarkReport): boolean {
  return (
    report.releaseGateEligible &&
    !report.quickMode &&
    report.environment.comparabilityKey.processRepetitions >= 3 &&
    report.routes.length > 0 &&
    report.routes.every((r) => r.quality.confidence !== 'insufficient' && r.processRuns.length >= 3)
  );
}

export function compareBenchmarks(
  rawBefore: unknown,
  rawAfter: unknown,
  opts: BenchmarkCompareOptions = {},
): BenchmarkDiffReport {
  const before = validateBenchmarkReport(rawBefore);
  const after = validateBenchmarkReport(rawAfter);
  const thresholdPct = clampFinite(opts.thresholdPct, DEFAULT_THRESHOLD_PCT, 0);
  const alpha = clampFinite(opts.alpha, DEFAULT_ALPHA, 1e-6, 0.5);
  const maxCvPct = clampFinite(opts.maxCvPct, DEFAULT_MAX_CV_PCT, 1);
  const maxErrorRate = clampFinite(opts.maxErrorRate, DEFAULT_MAX_ERROR_RATE, 0, 1);
  const forceCompare = opts.forceCompare === true;

  const { mismatches, warnings } = checkComparability(before, after);
  const comparable = mismatches.length === 0;
  const forcedComparison = !comparable && forceCompare;
  if (forcedComparison) {
    warnings.push('Forced comparison across incompatible environments: ineligible for release gates.');
  }
  if (before.quickMode || after.quickMode) {
    warnings.push('One or both reports were captured in quick mode: ineligible for release gates.');
  }

  const beforeMap = new Map<string, BenchmarkRouteResult>();
  for (const r of before.routes) beforeMap.set(`${r.method} ${r.path}`, r);
  const afterMap = new Map<string, BenchmarkRouteResult>();
  for (const r of after.routes) afterMap.set(`${r.method} ${r.path}`, r);

  const addedRoutes: string[] = [];
  const removedRoutes: string[] = [];
  for (const k of afterMap.keys()) {
    if (!beforeMap.has(k)) addedRoutes.push(k);
  }
  for (const k of beforeMap.keys()) {
    if (!afterMap.has(k)) removedRoutes.push(k);
  }

  const routeDiffs: BenchmarkRouteDiff[] = [];
  const counts = { improved: 0, unchanged: 0, noise: 0, regression: 0, insufficientData: 0 };

  for (const [key, bRoute] of beforeMap) {
    const aRoute = afterMap.get(key);
    if (aRoute === undefined) continue;

    const reasons: string[] = [];
    const statusReg = isStatusRegression(bRoute, aRoute, maxErrorRate);
    const { unit, beforeValues, afterValues, minUnitCount } = selectInferenceSamples(bRoute, aRoute);
    const tRes = welchTTest(beforeValues, afterValues, alpha);
    const effectiveBeforeCv = Math.max(bRoute.quality.cvPct, cvPct(beforeValues), recomputeRouteWithinCv(bRoute));
    const effectiveAfterCv = Math.max(aRoute.quality.cvPct, cvPct(afterValues), recomputeRouteWithinCv(aRoute));
    const combinedCv = Math.hypot(effectiveBeforeCv, effectiveAfterCv);
    const practicalThresholdPct = Math.max(thresholdPct, 2 * combinedCv);
    const p99Comparable =
      bRoute.latencyQuality.reliable.p99 &&
      aRoute.latencyQuality.reliable.p99 &&
      bRoute.latencyQuality.observations >= P99_MIN_OBSERVATIONS &&
      aRoute.latencyQuality.observations >= P99_MIN_OBSERVATIONS;
    const p99DeltaPct =
      p99Comparable && bRoute.latency.p99Ms > 0
        ? ((aRoute.latency.p99Ms - bRoute.latency.p99Ms) / bRoute.latency.p99Ms) * 100
        : undefined;
    if (!p99Comparable) {
      reasons.push(
        `p99 comparison suppressed: baseline obs=${String(bRoute.latencyQuality.observations)}, current obs=${String(aRoute.latencyQuality.observations)} (requires >= 1000 each).`,
      );
    }

    const lowQuality =
      bRoute.quality.confidence === 'insufficient' ||
      aRoute.quality.confidence === 'insufficient' ||
      effectiveBeforeCv > maxCvPct ||
      effectiveAfterCv > maxCvPct ||
      bRoute.totalRequests === 0 ||
      aRoute.totalRequests === 0 ||
      beforeValues.length < minUnitCount ||
      afterValues.length < minUnitCount ||
      !isFiniteNumber(tRes.deltaPct) ||
      !isFiniteNumber(tRes.pValue) ||
      !isFiniteNumber(tRes.ci95[0]) ||
      !isFiniteNumber(tRes.ci95[1]) ||
      bRoute.rps <= 0;

    let verdict: BenchmarkVerdict;
    if (statusReg) {
      verdict = 'REGRESSION';
      reasons.push(
        `Behavioral regression: errorRate went from ${(bRoute.errorRate * 100).toFixed(2)}% to ${(aRoute.errorRate * 100).toFixed(2)}%.`,
      );
    } else if ((!comparable && !forceCompare) || lowQuality) {
      verdict = 'INSUFFICIENT_DATA';
      if (!comparable && !forceCompare) {
        reasons.push(`Environments are not comparable (${mismatches.join('; ')}).`);
      }
      if (lowQuality) {
        reasons.push('Measurement quality or sample count requirements were not met.');
      }
    } else if (
      tRes.deltaPct < 0 &&
      tRes.pValue < alpha &&
      Math.abs(tRes.deltaPct) >= practicalThresholdPct &&
      tRes.ci95[1] < 0
    ) {
      verdict = 'REGRESSION';
      reasons.push(
        `Throughput dropped ${tRes.deltaPct.toFixed(2)}% (p=${tRes.pValue.toFixed(4)}, 95% CI [${tRes.ci95[0].toFixed(2)}%, ${tRes.ci95[1].toFixed(2)}%]).`,
      );
    } else if (
      tRes.deltaPct > 0 &&
      tRes.pValue < alpha &&
      tRes.deltaPct >= practicalThresholdPct &&
      tRes.ci95[0] > 0
    ) {
      verdict = 'IMPROVED';
      reasons.push(
        `Throughput improved +${tRes.deltaPct.toFixed(2)}% (p=${tRes.pValue.toFixed(4)}, 95% CI [${tRes.ci95[0].toFixed(2)}%, ${tRes.ci95[1].toFixed(2)}%]).`,
      );
    } else if (tRes.ci95[0] >= -thresholdPct && tRes.ci95[1] <= thresholdPct) {
      verdict = 'UNCHANGED';
      reasons.push(
        `Equivalent within ±${String(thresholdPct)}% tolerance (95% CI [${tRes.ci95[0].toFixed(2)}%, ${tRes.ci95[1].toFixed(2)}%]).`,
      );
    } else {
      verdict = 'NOISE';
      reasons.push(
        `Inconclusive change ${tRes.deltaPct.toFixed(2)}% (p=${tRes.pValue.toFixed(4)}, 95% CI [${tRes.ci95[0].toFixed(2)}%, ${tRes.ci95[1].toFixed(2)}%], practical threshold ${practicalThresholdPct.toFixed(2)}%).`,
      );
    }

    if (verdict === 'REGRESSION') counts.regression++;
    else if (verdict === 'INSUFFICIENT_DATA') counts.insufficientData++;
    else if (verdict === 'IMPROVED') counts.improved++;
    else if (verdict === 'UNCHANGED') counts.unchanged++;
    else counts.noise++;

    routeDiffs.push({
      method: bRoute.method,
      path: bRoute.path,
      verdict,
      statisticalUnit: unit,
      sampleCountBefore: beforeValues.length,
      sampleCountAfter: afterValues.length,
      beforeRps: bRoute.rps,
      afterRps: aRoute.rps,
      deltaPct: isFiniteNumber(tRes.deltaPct) ? tRes.deltaPct : 0,
      pValue: isFiniteNumber(tRes.pValue) ? tRes.pValue : 1,
      degreesOfFreedom: isFiniteNumber(tRes.df) ? tRes.df : 0,
      ci95: [
        isFiniteNumber(tRes.ci95[0]) ? tRes.ci95[0] : 0,
        isFiniteNumber(tRes.ci95[1]) ? tRes.ci95[1] : 0,
      ],
      practicalThresholdPct,
      combinedCvPct: combinedCv,
      statusRegression: statusReg,
      p99Comparable,
      ...(p99DeltaPct !== undefined ? { p99DeltaPct } : {}),
      beforeP99Ms: bRoute.latency.p99Ms,
      afterP99Ms: aRoute.latency.p99Ms,
      reasons,
    });
  }

  let overallVerdict: BenchmarkVerdict;
  if (counts.regression > 0) overallVerdict = 'REGRESSION';
  else if ((!comparable && !forceCompare) || counts.insufficientData > 0 || routeDiffs.length === 0) {
    overallVerdict = 'INSUFFICIENT_DATA';
  } else if (counts.noise > 0) overallVerdict = 'NOISE';
  else if (counts.improved > 0) overallVerdict = 'IMPROVED';
  else overallVerdict = 'UNCHANGED';

  const releaseGateEligible =
    comparable &&
    !forcedComparison &&
    isReportActuallyGateEligible(before) &&
    isReportActuallyGateEligible(after) &&
    counts.insufficientData === 0;

  return {
    schema: 'nextrush.benchmark-diff.v1',
    verdict: overallVerdict,
    comparable,
    forcedComparison,
    releaseGateEligible,
    thresholdPct,
    alpha,
    comparabilityMismatches: mismatches,
    environmentWarnings: warnings,
    routes: routeDiffs,
    addedRoutes,
    removedRoutes,
    summary: counts,
  };
}
