export const WORKLOAD_BUDGETS_VERSION = 1;

export const WORKLOAD_BUDGETS = Object.freeze({
  'hello-world': Object.freeze({
    primaryMetric: 'rps',
    higherIsBetter: true,
    secondaryMetrics: Object.freeze(['cyclesPerReq', 'instructionsPerReq', 'p99Ms']),
    guardrailMetrics: Object.freeze(['p99Ms', 'rssKb', 'errorRatePct']),
    maxAllowedRegressionPct: Object.freeze({ rps: 5, p99Ms: 10, rssKb: 15, cyclesPerReq: 5, errorRatePct: 0.1 }),
    minPracticalImprovementPct: 2.0,
    mandatoryCells: Object.freeze(['hello-world@64']),
    multipleComparisonPolicy: 'holm-bonferroni_for_multi_candidate_sweeps',
  }),
  'realistic-api': Object.freeze({
    primaryMetric: 'p99Ms',
    higherIsBetter: false,
    secondaryMetrics: Object.freeze(['p999Ms', 'goodputRps', 'cyclesPerReq']),
    guardrailMetrics: Object.freeze(['rps', 'rssKb', 'errorRatePct']),
    maxAllowedRegressionPct: Object.freeze({ rps: 5, p99Ms: 8, p999Ms: 12, rssKb: 15, cyclesPerReq: 5, errorRatePct: 0.1 }),
    minPracticalImprovementPct: 2.0,
    mandatoryCells: Object.freeze(['realistic-api@64']),
    multipleComparisonPolicy: 'holm-bonferroni_for_multi_candidate_sweeps',
  }),
  'post-json': Object.freeze({
    primaryMetric: 'p99Ms',
    higherIsBetter: false,
    secondaryMetrics: Object.freeze(['rps', 'bytesAllocatedPerReq']),
    guardrailMetrics: Object.freeze(['rps', 'rssKb', 'errorRatePct']),
    maxAllowedRegressionPct: Object.freeze({ rps: 5, p99Ms: 10, rssKb: 15, errorRatePct: 0.1 }),
    minPracticalImprovementPct: 2.0,
    mandatoryCells: Object.freeze(['post-json@64']),
    multipleComparisonPolicy: 'holm-bonferroni_for_multi_candidate_sweeps',
  }),
  'json-serialize': Object.freeze({
    primaryMetric: 'rps',
    higherIsBetter: true,
    secondaryMetrics: Object.freeze(['p99Ms', 'cyclesPerReq']),
    guardrailMetrics: Object.freeze(['p99Ms', 'rssKb', 'errorRatePct']),
    maxAllowedRegressionPct: Object.freeze({ rps: 5, p99Ms: 10, rssKb: 15, errorRatePct: 0.1 }),
    minPracticalImprovementPct: 2.0,
    mandatoryCells: Object.freeze(['json-serialize@64']),
    multipleComparisonPolicy: 'holm-bonferroni_for_multi_candidate_sweeps',
  }),
  'route-params': Object.freeze({
    primaryMetric: 'rps',
    higherIsBetter: true,
    secondaryMetrics: Object.freeze(['p99Ms', 'cyclesPerReq']),
    guardrailMetrics: Object.freeze(['p99Ms', 'rssKb', 'errorRatePct']),
    maxAllowedRegressionPct: Object.freeze({ rps: 5, p99Ms: 10, rssKb: 15, errorRatePct: 0.1 }),
    minPracticalImprovementPct: 2.0,
    mandatoryCells: Object.freeze(['route-params@64']),
    multipleComparisonPolicy: 'holm-bonferroni_for_multi_candidate_sweeps',
  }),
  'middleware-stack': Object.freeze({
    primaryMetric: 'p99Ms',
    higherIsBetter: false,
    secondaryMetrics: Object.freeze(['rps', 'cyclesPerReq']),
    guardrailMetrics: Object.freeze(['rps', 'rssKb', 'errorRatePct']),
    maxAllowedRegressionPct: Object.freeze({ rps: 5, p99Ms: 10, rssKb: 15, errorRatePct: 0.1 }),
    minPracticalImprovementPct: 2.0,
    mandatoryCells: Object.freeze(['middleware-stack@64']),
    multipleComparisonPolicy: 'holm-bonferroni_for_multi_candidate_sweeps',
  }),
});

const HIGHER_IS_BETTER_METRICS = new Set(['rps', 'goodputRps', 'ipc']);

export function evaluateMandatoryCellCoverage(presentCellKeys, mandatoryCellKeys) {
  const present = new Set(presentCellKeys ?? []);
  const required = [...new Set(mandatoryCellKeys ?? [])];
  const missingCells = required.filter((key) => !present.has(key));
  return {
    verdict: missingCells.length === 0 ? 'COMPLETE' : 'INCONCLUSIVE',
    requiredCount: required.length,
    presentCount: required.length - missingCells.length,
    missingCells,
  };
}

function metricRegressionPct(metric, baseVal, candVal) {
  if (typeof baseVal !== 'number' || typeof candVal !== 'number' || !Number.isFinite(baseVal) || !Number.isFinite(candVal)) {
    return null;
  }
  if (metric === 'errorRatePct') {
    return Math.round((candVal - baseVal) * 1000) / 1000;
  }
  if (baseVal <= 0) return null;
  const pct = HIGHER_IS_BETTER_METRICS.has(metric)
    ? ((baseVal - candVal) / baseVal) * 100
    : ((candVal - baseVal) / baseVal) * 100;
  return Math.round(pct * 100) / 100;
}

export function holmBonferroniAdjust(pValues, alpha = 0.05) {
  const m = pValues.length;
  if (m === 0) return [];
  const indexed = pValues.map((p, idx) => {
    const valid = typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 1;
    return { p: valid ? p : 1, invalid: !valid, idx };
  });
  indexed.sort((a, b) => a.p - b.p);
  const results = new Array(m);
  let runningMax = 0;
  let rejectedSoFar = true;
  for (let i = 0; i < m; i++) {
    const rawAdj = indexed[i].p * (m - i);
    const adjustedP = Math.min(1, Math.max(runningMax, rawAdj));
    runningMax = adjustedP;
    const reject = rejectedSoFar && !indexed[i].invalid && indexed[i].p <= alpha / (m - i);
    if (!reject) rejectedSoFar = false;
    results[indexed[i].idx] = {
      originalP: indexed[i].p,
      adjustedP: Math.round(adjustedP * 1000000) / 1000000,
      rank: i + 1,
      threshold: Math.round((alpha / (m - i)) * 1000000) / 1000000,
      significant: reject,
      ...(indexed[i].invalid ? { invalidPValue: true } : {}),
    };
  }
  return results;
}

export function evaluateWorkloadBudget(scenarioId, { baseline = {}, candidate = {} } = {}) {
  const budget = Object.hasOwn(WORKLOAD_BUDGETS, scenarioId) ? WORKLOAD_BUDGETS[scenarioId] : null;
  if (!budget) {
    return {
      budgetVersion: WORKLOAD_BUDGETS_VERSION,
      scenarioId,
      primaryMetric: null,
      primaryRegressionPct: null,
      guardrailViolations: [],
      missingMetrics: [],
      verdict: 'INCONCLUSIVE',
      reason: 'unknown_workload_budget',
    };
  }
  const missingMetrics = [];
  if (typeof baseline[budget.primaryMetric] !== 'number' || typeof candidate[budget.primaryMetric] !== 'number') {
    missingMetrics.push(budget.primaryMetric);
  }
  const optionalSet = new Set(budget.optionalMetrics ?? []);
  const guardrailViolations = [];
  for (const metric of budget.guardrailMetrics) {
    const baseVal = baseline[metric];
    const candVal = candidate[metric];
    const missing =
      typeof baseVal !== 'number' ||
      typeof candVal !== 'number' ||
      !Number.isFinite(baseVal) ||
      !Number.isFinite(candVal);
    if (missing) {
      if (!optionalSet.has(metric)) missingMetrics.push(metric);
      continue;
    }
    if (!HIGHER_IS_BETTER_METRICS.has(metric) && baseVal === 0 && candVal > 0) {
      const cap = budget.maxAllowedRegressionPct[metric] ?? 10;
      if (metric === 'errorRatePct' && candVal <= cap) {
        continue;
      }
      guardrailViolations.push({
        metric,
        baseline: baseVal,
        candidate: candVal,
        regressionPct: null,
        maxAllowedPct: cap,
        reason: 'increased_from_zero_baseline',
      });
      continue;
    }
    const regPct = metricRegressionPct(metric, baseVal, candVal);
    const cap = budget.maxAllowedRegressionPct[metric] ?? 10;
    if (regPct !== null && regPct > cap) {
      guardrailViolations.push({
        metric,
        baseline: baseVal,
        candidate: candVal,
        regressionPct: regPct,
        maxAllowedPct: cap,
      });
    }
  }

  const primaryRegPct = metricRegressionPct(
    budget.primaryMetric,
    baseline[budget.primaryMetric],
    candidate[budget.primaryMetric]
  );
  const primaryCap = budget.maxAllowedRegressionPct[budget.primaryMetric] ?? 5;
  const primaryRegressed = primaryRegPct !== null && primaryRegPct > primaryCap;
  const improvementPct = primaryRegPct !== null ? -primaryRegPct : null;
  const meetsPracticalImprovement =
    improvementPct !== null && improvementPct >= budget.minPracticalImprovementPct;

  let verdict = 'PASS';
  if (primaryRegressed || guardrailViolations.length > 0) {
    verdict = 'REJECT_REGRESSION';
  } else if (missingMetrics.length > 0 || primaryRegPct === null) {
    verdict = 'INCONCLUSIVE';
  }

  return {
    budgetVersion: WORKLOAD_BUDGETS_VERSION,
    scenarioId,
    primaryMetric: budget.primaryMetric,
    primaryRegressionPct: primaryRegPct,
    minPracticalImprovementPct: budget.minPracticalImprovementPct,
    meetsPracticalImprovement,
    guardrailViolations,
    missingMetrics: [...new Set(missingMetrics)],
    verdict,
  };
}
