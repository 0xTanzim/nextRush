import {
  EVIDENCE_POLICY,
  MAX_CLIENT_CPU_BUSY_PCT,
  MAX_CLIENT_SIBLING_NOISE_PCT,
  MAX_HOST_LOAD_AVG,
  MAX_HOST_LOAD_PER_CPU,
  MAX_SERVER_SIBLING_NOISE_PCT,
  MIN_PMU_MUX_PCT,
  PUBLISHABLE_MIN_PAIRS,
  VERDICT_MIN_DURATION_SEC,
  VERDICT_MIN_PAIRS,
  VERDICT_MIN_WARMUP_SEC,
  isClientCpuSaturated,
  maxHostLoadForCpus,
} from '../core/evidence-policy.js';
import { DEFAULT_POLICY_CONFIG } from '../core/policy.js';

export {
  EVIDENCE_POLICY,
  MAX_CLIENT_CPU_BUSY_PCT,
  MAX_CLIENT_SIBLING_NOISE_PCT,
  MAX_HOST_LOAD_AVG,
  MAX_HOST_LOAD_PER_CPU,
  MAX_SERVER_SIBLING_NOISE_PCT,
  MIN_PMU_MUX_PCT,
  PUBLISHABLE_MIN_PAIRS,
  VERDICT_MIN_DURATION_SEC,
  VERDICT_MIN_PAIRS,
  VERDICT_MIN_WARMUP_SEC,
  maxHostLoadForCpus,
};

export function classifyEvidenceTier({
  passesRun = [],
  durationSec = 0,
  warmupSec = 0,
  pairs = null,
  buildFreshness = null,
  hostLoadAvg = null,
  logicalCpus = null,
  clientCpuPeaks = [],
  clientForeignCpuCoresPeaks = [],
  serverForeignCpuCoresPeaks = [],
  clientSiblingNoisePeaks = [],
  serverSiblingNoisePeaks = [],
  suspendCrossed = false,
  powerTransition = null,
  minMuxPct = null,
  pmuMuxValidity = null,
  wireResponseIssues = [],
  requestedPassStatuses = null,
  publishable = false,
  mode = 'ci',
} = {}) {
  const isDev = mode === 'dev';
  const invalidReasons = [];
  const diagnosticReasons = [];
  const smokeReasons = [];
  const warnings = [];

  if (buildFreshness?.checked === true && buildFreshness.staleCount > 0) {
    invalidReasons.push(`stale dist/ build (${buildFreshness.staleCount} package(s))`);
  }

  const maxClient = clientCpuPeaks.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (maxClient.length > 0 && isClientCpuSaturated(Math.max(...maxClient))) {
    invalidReasons.push(`client CPU saturated (${Math.max(...maxClient)}% >= ${MAX_CLIENT_CPU_BUSY_PCT}%)`);
  }

  const maxSibling = clientSiblingNoisePeaks.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (maxSibling.length > 0 && Math.max(...maxSibling) >= MAX_CLIENT_SIBLING_NOISE_PCT) {
    const msg = `client HT-sibling interference (${Math.max(...maxSibling)}% >= ${MAX_CLIENT_SIBLING_NOISE_PCT}%)`;
    if (isDev) {
      diagnosticReasons.push(msg);
      warnings.push(msg);
    } else {
      invalidReasons.push(msg);
    }
  }

  if (suspendCrossed === true) {
    invalidReasons.push('suspend/resume crossed measured interval (SUSPEND_RESUME_CROSSED)');
  }
  if (powerTransition === 'ac_to_battery' && !isDev) {
    invalidReasons.push('power transition AC->battery during controlled run (POWER_AC_TO_BATTERY)');
  }

  const maxClientForeign = clientForeignCpuCoresPeaks.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const clientForeignLimit = DEFAULT_POLICY_CONFIG.controlled.invalidate.clientForeignCpuCores.limit;
  if (maxClientForeign.length > 0 && Math.max(...maxClientForeign) > clientForeignLimit) {
    const msg = `client foreign CPU contention (${Math.max(...maxClientForeign)} cores > ${clientForeignLimit} cores)`;
    if (isDev) {
      diagnosticReasons.push(msg);
      warnings.push(msg);
    } else {
      invalidReasons.push(msg);
    }
  }

  const maxServerForeign = serverForeignCpuCoresPeaks.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const serverForeignLimit = DEFAULT_POLICY_CONFIG.controlled.invalidate.serverForeignCpuCores.limit;
  if (maxServerForeign.length > 0 && Math.max(...maxServerForeign) > serverForeignLimit) {
    const msg = `server foreign CPU contention (${Math.max(...maxServerForeign)} cores > ${serverForeignLimit} cores)`;
    if (isDev) {
      diagnosticReasons.push(msg);
      warnings.push(msg);
    } else {
      invalidReasons.push(msg);
    }
  }

  const maxServerSibling = serverSiblingNoisePeaks.filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (maxServerSibling.length > 0 && Math.max(...maxServerSibling) >= MAX_SERVER_SIBLING_NOISE_PCT) {
    const msg = `server HT-sibling interference (${Math.max(...maxServerSibling)}% >= ${MAX_SERVER_SIBLING_NOISE_PCT}%)`;
    warnings.push(msg);
    if (isDev) diagnosticReasons.push(msg);
    else invalidReasons.push(msg);
  }

  if (Array.isArray(wireResponseIssues) && wireResponseIssues.length > 0) {
    for (const issue of wireResponseIssues) invalidReasons.push(issue);
  }

  if (invalidReasons.length > 0) {
    return { tier: 'INVALID', reasons: invalidReasons, warnings };
  }

  if (!Number.isFinite(durationSec) || durationSec < VERDICT_MIN_DURATION_SEC) {
    smokeReasons.push(`steady duration ${Number.isFinite(durationSec) ? durationSec : 'invalid'}s < ${VERDICT_MIN_DURATION_SEC}s`);
  }
  if (!Number.isFinite(warmupSec) || warmupSec < VERDICT_MIN_WARMUP_SEC) {
    smokeReasons.push(`warmup ${Number.isFinite(warmupSec) ? warmupSec : 'invalid'}s < ${VERDICT_MIN_WARMUP_SEC}s`);
  }
  if (smokeReasons.length > 0) {
    return { tier: 'SMOKE_ONLY', reasons: smokeReasons, warnings };
  }

  const ranWire = passesRun.includes('wire') || passesRun.includes(1);
  const ranPmu = passesRun.includes('pmu') || passesRun.includes(2);
  if (!ranWire) {
    diagnosticReasons.push('Pass 1 wire was not run');
  }
  if (!isDev && ranWire && maxClient.length === 0) {
    diagnosticReasons.push('missing client CPU telemetry');
  }
  if (pairs !== null && (!Number.isFinite(pairs) || pairs < VERDICT_MIN_PAIRS)) {
    diagnosticReasons.push(`paired trials ${pairs} < ${VERDICT_MIN_PAIRS}`);
  }
  const loadCap = maxHostLoadForCpus(logicalCpus);
  if (!isDev && (typeof hostLoadAvg !== 'number' || !Number.isFinite(hostLoadAvg))) {
    diagnosticReasons.push('missing host load telemetry');
  } else if (typeof hostLoadAvg === 'number' && Number.isFinite(hostLoadAvg) && hostLoadAvg > loadCap) {
    const loadLabel =
      typeof logicalCpus === 'number' && logicalCpus > 0
        ? `host load ${hostLoadAvg} > ${loadCap} (${logicalCpus} CPUs x ${MAX_HOST_LOAD_PER_CPU})`
        : `host load ${hostLoadAvg} > ${loadCap}`;
    diagnosticReasons.push(loadLabel);
    warnings.push(loadLabel);
  }
  if (ranPmu && (!pmuMuxValidity || typeof pmuMuxValidity !== 'object' || !pmuMuxValidity.core)) {
    diagnosticReasons.push('PMU CORE validity missing for requested Pass 2');
  }
  if (pmuMuxValidity && typeof pmuMuxValidity === 'object') {
    const entries = [
      pmuMuxValidity.core,
      pmuMuxValidity.cache?.partA,
      pmuMuxValidity.cache?.partB,
      pmuMuxValidity.tma?.partA,
      pmuMuxValidity.tma?.partB,
      pmuMuxValidity.frontend?.partA,
      pmuMuxValidity.frontend?.partB,
    ].filter(Boolean);
    for (const entry of entries) {
      if (entry.valid !== true) {
        let detail;
        if (entry.missingEvents?.length > 0) {
          detail = `missing [${entry.missingEvents.join(',')}]`;
        } else if (entry.invalidCounterEvents?.length > 0) {
          detail = `invalid counters [${entry.invalidCounterEvents.join(',')}]`;
        } else if (entry.malformedMuxEvents?.length > 0) {
          detail = `malformed mux [${entry.malformedMuxEvents.join(',')}]`;
        } else if (entry.missingMuxEvents?.length > 0) {
          detail = `missing mux [${entry.missingMuxEvents.join(',')}]`;
        } else {
          detail = `mux ${entry.minMuxPct ?? 'n/a'}% < ${entry.thresholdPct}%`;
        }
        diagnosticReasons.push(`PMU group ${entry.group} invalid (${detail})`);
      }
    }
  } else if (typeof minMuxPct === 'number' && Number.isFinite(minMuxPct) && minMuxPct < MIN_PMU_MUX_PCT) {
    diagnosticReasons.push(`PMU mux ${minMuxPct}% < ${MIN_PMU_MUX_PCT}%`);
  }

  if (requestedPassStatuses && typeof requestedPassStatuses === 'object') {
    for (const [passName, entry] of Object.entries(requestedPassStatuses)) {
      if (!entry || entry.requested !== true) continue;
      if (entry.complete !== true) {
        diagnosticReasons.push(`requested pass "${passName}" incomplete (${entry.status ?? 'unknown'})`);
      }
    }
  }

  if (diagnosticReasons.length > 0) {
    return { tier: 'DIAGNOSTIC_ONLY', reasons: diagnosticReasons, warnings };
  }

  if (publishable && pairs !== null && pairs < PUBLISHABLE_MIN_PAIRS) {
    warnings.push(`paired trials ${pairs} < ${PUBLISHABLE_MIN_PAIRS} required for PUBLISHABLE`);
    return { tier: 'VERDICT_ELIGIBLE', reasons: [], warnings };
  }

  return { tier: publishable ? 'PUBLISHABLE' : 'VERDICT_ELIGIBLE', reasons: [], warnings };
}
