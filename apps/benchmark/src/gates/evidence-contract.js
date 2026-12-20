import { MIN_PMU_MUX_PCT } from '../measure/perf-stat.js';
export { MIN_PMU_MUX_PCT };

export const MAX_HOST_LOAD_AVG = 1.0;
export const MAX_CLIENT_CPU_BUSY_PCT = 70;
export const MAX_CLIENT_SIBLING_NOISE_PCT = 15;
export const VERDICT_MIN_DURATION_SEC = 30;
export const VERDICT_MIN_WARMUP_SEC = 15;
export const VERDICT_MIN_PAIRS = 5;

export function classifyEvidenceTier({
  passesRun = [],
  durationSec = 0,
  warmupSec = 0,
  pairs = null,
  buildFreshness = null,
  hostLoadAvg = null,
  clientCpuPeaks = [],
  clientSiblingNoisePeaks = [],
  minMuxPct = null,
  publishable = false,
} = {}) {
  const invalidReasons = [];
  const diagnosticReasons = [];
  const smokeReasons = [];

  if (buildFreshness?.checked === true && buildFreshness.staleCount > 0) {
    invalidReasons.push(`stale dist/ build (${buildFreshness.staleCount} package(s))`);
  }

  const maxClient = clientCpuPeaks.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (maxClient.length > 0 && Math.max(...maxClient) >= MAX_CLIENT_CPU_BUSY_PCT) {
    invalidReasons.push(`client CPU saturated (${Math.max(...maxClient)}% >= ${MAX_CLIENT_CPU_BUSY_PCT}%)`);
  }

  const maxSibling = clientSiblingNoisePeaks.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (maxSibling.length > 0 && Math.max(...maxSibling) >= MAX_CLIENT_SIBLING_NOISE_PCT) {
    invalidReasons.push(`client HT-sibling interference (${Math.max(...maxSibling)}% >= ${MAX_CLIENT_SIBLING_NOISE_PCT}%)`);
  }

  if (invalidReasons.length > 0) {
    return { tier: 'INVALID', reasons: invalidReasons };
  }

  if (durationSec < VERDICT_MIN_DURATION_SEC) {
    smokeReasons.push(`steady duration ${durationSec}s < ${VERDICT_MIN_DURATION_SEC}s`);
  }
  if (warmupSec < VERDICT_MIN_WARMUP_SEC) {
    smokeReasons.push(`warmup ${warmupSec}s < ${VERDICT_MIN_WARMUP_SEC}s`);
  }
  if (smokeReasons.length > 0) {
    return { tier: 'SMOKE_ONLY', reasons: smokeReasons };
  }

  const ranWire = passesRun.includes('wire') || passesRun.includes(1);
  if (!ranWire) {
    diagnosticReasons.push('Pass 1 wire was not run');
  }
  if (pairs !== null && pairs < VERDICT_MIN_PAIRS) {
    diagnosticReasons.push(`paired trials ${pairs} < ${VERDICT_MIN_PAIRS}`);
  }
  if (typeof hostLoadAvg === 'number' && Number.isFinite(hostLoadAvg) && hostLoadAvg > MAX_HOST_LOAD_AVG) {
    diagnosticReasons.push(`host load ${hostLoadAvg} > ${MAX_HOST_LOAD_AVG}`);
  }
  if (typeof minMuxPct === 'number' && Number.isFinite(minMuxPct) && minMuxPct < MIN_PMU_MUX_PCT) {
    diagnosticReasons.push(`PMU mux ${minMuxPct}% < ${MIN_PMU_MUX_PCT}%`);
  }

  if (diagnosticReasons.length > 0) {
    return { tier: 'DIAGNOSTIC_ONLY', reasons: diagnosticReasons };
  }

  return { tier: publishable ? 'PUBLISHABLE' : 'VERDICT_ELIGIBLE', reasons: [] };
}
