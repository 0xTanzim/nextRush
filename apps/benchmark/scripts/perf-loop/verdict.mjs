import {
  MAX_CLIENT_CPU_BUSY_PCT,
  MAX_CLIENT_SIBLING_NOISE_PCT,
  VERDICT_MIN_DURATION_SEC,
  VERDICT_MIN_WARMUP_SEC,
  maxHostLoadForCpus,
} from '../../src/gates/evidence-contract.js';

export function evaluateEnvironmentHealth({
  mode = 'dev',
  saturatedTrials = [],
  noisyTrials = [],
  staleCount = 0,
  loadNow = null,
  logicalCpus = null,
} = {}) {
  const isDev = mode === 'dev';
  const loadCap = maxHostLoadForCpus(logicalCpus);
  const hasLoad = typeof loadNow === 'number' && Number.isFinite(loadNow);
  const loadOverCap = hasLoad && loadNow > loadCap;
  const hardReasons = [];
  const warnings = [];

  if (!isDev && !hasLoad) {
    hardReasons.push('missing host load telemetry in CI mode');
  }

  if (saturatedTrials.length > 0) {
    hardReasons.push(`client CPU saturated (${saturatedTrials.join(',')}; limit <${MAX_CLIENT_CPU_BUSY_PCT}%)`);
  }
  if (staleCount > 0) {
    hardReasons.push(`stale dist/ build (${staleCount} package(s))`);
  }
  if (noisyTrials.length > 0) {
    const msg = `client HT-sibling interference (${noisyTrials.join(',')}; limit <${MAX_CLIENT_SIBLING_NOISE_PCT}%)`;
    if (isDev) warnings.push(msg);
    else hardReasons.push(msg);
  }
  if (loadOverCap) {
    const msg = `host load ${loadNow} > ${loadCap}`;
    if (isDev) warnings.push(msg);
    else hardReasons.push(msg);
  }
  return { envInvalid: hardReasons.length > 0, loadCap, loadOverCap, warnings, reason: hardReasons.join('; ') };
}

export function decideVerdict({
  oraclePassed,
  oracleMetaValid,
  durSec,
  warmSec,
  ciLowPct,
  ciHighPct,
  medianDiffPct,
  thresholdPct = 2.0,
  higherIsBetter = true,
  guardrailRegressed = false,
  wilcoxonPValue = null,
  pairCount = null,
  requireFormalWilcoxon = false,
  experimentInvalid = false,
  mode = 'ci',
}) {
  const isDev = mode === 'dev';
  if (experimentInvalid) return 'INVALID_EXPERIMENT';
  if (!oraclePassed || !oracleMetaValid) return 'REJECT_CORRECTNESS';
  if (!Number.isFinite(durSec) || !Number.isFinite(warmSec) || durSec < VERDICT_MIN_DURATION_SEC || warmSec < VERDICT_MIN_WARMUP_SEC) {
    return 'SMOKE_ONLY';
  }
  if (guardrailRegressed) return 'REJECT_REGRESSION';
  if (ciLowPct <= 0 && ciHighPct >= 0) return 'NO_DETECTED_EFFECT';

  const improved = higherIsBetter
    ? medianDiffPct >= thresholdPct && ciLowPct > 0
    : medianDiffPct <= -thresholdPct && ciHighPct < 0;
  const regressed = higherIsBetter ? ciHighPct < 0 : ciLowPct > 0;
  if (regressed) return 'REJECT_REGRESSION';
  if (improved) {
    if (
      requireFormalWilcoxon &&
      (typeof pairCount !== 'number' ||
        !Number.isFinite(pairCount) ||
        pairCount < 8 ||
        typeof wilcoxonPValue !== 'number' ||
        !Number.isFinite(wilcoxonPValue) ||
        wilcoxonPValue >= 0.05)
    ) {
      return 'INCONCLUSIVE';
    }
    return isDev ? 'DIRECTIONAL_WIN' : 'ACCEPT';
  }
  return 'NO_DETECTED_EFFECT';
}
