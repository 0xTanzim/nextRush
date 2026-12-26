import { EXIT } from './exit-codes.js';

export const MIN_PMU_MUX_PCT = 90;

export const EVIDENCE_POLICY = Object.freeze({
  version: '1.0.0',
  minDurationSec: 30,
  minWarmupSec: 15,
  minScenarioWarmupSec: 2,
  maxHostLoadPerCpu: 0.35,
  unknownCpuHostLoadAvg: 1.0,
  maxClientCpuBusyPct: 70,
  maxClientSiblingNoisePct: 15,
  maxServerSiblingNoisePct: 15,
  minRuns: 3,
  minConcurrencyLevels: 2,
  verdictMinPairs: 5,
  publishableMinPairs: 8,
  minPmuMuxPct: MIN_PMU_MUX_PCT,
  minSampleCoveragePct: 80,
});

export const MAX_HOST_LOAD_AVG = EVIDENCE_POLICY.unknownCpuHostLoadAvg;
export const MAX_HOST_LOAD_PER_CPU = EVIDENCE_POLICY.maxHostLoadPerCpu;
export const MAX_CLIENT_CPU_BUSY_PCT = EVIDENCE_POLICY.maxClientCpuBusyPct;
export const MAX_CLIENT_SIBLING_NOISE_PCT = EVIDENCE_POLICY.maxClientSiblingNoisePct;
export const MAX_SERVER_SIBLING_NOISE_PCT = EVIDENCE_POLICY.maxServerSiblingNoisePct;
export const VERDICT_MIN_DURATION_SEC = EVIDENCE_POLICY.minDurationSec;
export const VERDICT_MIN_WARMUP_SEC = EVIDENCE_POLICY.minWarmupSec;
export const VERDICT_MIN_SCENARIO_WARMUP_SEC = EVIDENCE_POLICY.minScenarioWarmupSec;
export const VERDICT_MIN_PAIRS = EVIDENCE_POLICY.verdictMinPairs;
export const PUBLISHABLE_MIN_PAIRS = EVIDENCE_POLICY.publishableMinPairs;
export const MIN_RUNS = EVIDENCE_POLICY.minRuns;
export const MIN_CONCURRENCY_LEVELS = EVIDENCE_POLICY.minConcurrencyLevels;

export function maxHostLoadForCpus(logicalCpus = null) {
  if (typeof logicalCpus !== 'number' || !Number.isFinite(logicalCpus) || logicalCpus <= 0) {
    return EVIDENCE_POLICY.unknownCpuHostLoadAvg;
  }
  return Number((logicalCpus * EVIDENCE_POLICY.maxHostLoadPerCpu).toFixed(2));
}

export function isClientCpuSaturated(busyPct) {
  return typeof busyPct === 'number' && Number.isFinite(busyPct) && busyPct >= EVIDENCE_POLICY.maxClientCpuBusyPct;
}

export function formatProfileList(names = []) {
  const list = Array.isArray(names) ? names.filter(Boolean) : [];
  if (list.length === 0) return 'none';
  if (list.length === 1) return list[0];
  return `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}`;
}

export function checkPublishProfile({ profile, publishableProfiles = [] }) {
  if (typeof profile === 'string' && publishableProfiles.includes(profile)) return null;
  const formatted = formatProfileList(publishableProfiles);
  const message = profile
    ? `the "${profile}" profile is not publishable — use --profile ${formatted} for numbers that leave the repo`
    : 'no profile recorded — a publishable run must record the profile it ran under';
  return {
    code: 'E_PUBLISH_PROFILE',
    message,
    fix: `Use --profile ${formatted}.`,
    exitCode: EXIT.USAGE,
  };
}

export function checkPublishTool({ toolName, isPublishableDriver, publishableDrivers = [] }) {
  if (typeof toolName !== 'string' || toolName === '') {
    return {
      code: 'E_PUBLISH_TOOL',
      message: 'no load-generator tool recorded — a publishable run must record which tool measured it',
      fix: publishableDrivers.length > 0 ? `Pass --tool ${publishableDrivers.join('|')} and re-run.` : 'Install a publishable load driver and re-run.',
      exitCode: EXIT.MISSING_TOOL,
    };
  }
  if (!isPublishableDriver) {
    const [preferred, ...others] = publishableDrivers;
    const alternatives = publishableDrivers.join(', ');
    return {
      code: 'E_PUBLISH_TOOL',
      message: `${toolName} is a fallback load generator and cannot back a publishable run — use one of: ${alternatives}`,
      fix: `Install ${preferred ?? 'a publishable driver'}${others.length > 0 ? ` (or pass --tool ${others.join('|')})` : ''} and re-run.`,
      exitCode: EXIT.MISSING_TOOL,
    };
  }
  return null;
}

export function checkBuildFreshness(buildFreshness) {
  if (!buildFreshness || buildFreshness.checked !== true) {
    return {
      code: 'E_PUBLISH_BUILD_UNVERIFIED',
      message: `build freshness could not be verified${buildFreshness?.error ? `: ${buildFreshness.error}` : ''} — a publishable run must prove dist/ matches source`,
      fix: 'Run `pnpm build`, then re-run.',
      exitCode: EXIT.ENVIRONMENT,
    };
  }
  if (buildFreshness.staleCount > 0) {
    const staleList = Array.isArray(buildFreshness.stale) ? buildFreshness.stale.join(', ') : '';
    return {
      code: 'E_PUBLISH_STALE_BUILD',
      message: `${buildFreshness.staleCount} package build(s) older than their source (${staleList}) — run pnpm build`,
      fix: 'Run `pnpm build`, then re-run.',
      exitCode: EXIT.ENVIRONMENT,
    };
  }
  return null;
}

export function checkHostLoad({ hostLoadAvg, hostLoadAvgEnd = null, logicalCpus = null }) {
  if (typeof hostLoadAvg !== 'number' || !Number.isFinite(hostLoadAvg)) {
    return {
      code: 'E_PUBLISH_HOST_LOAD',
      message: 'host load average at run start was not recorded — a publishable run must prove the host was idle',
      fix: 'Run on Linux/macOS where os.loadavg() is available.',
      exitCode: EXIT.ENVIRONMENT,
    };
  }
  const hasEnd = typeof hostLoadAvgEnd === 'number' && Number.isFinite(hostLoadAvgEnd);
  const worstLoad = hasEnd ? Math.max(hostLoadAvg, hostLoadAvgEnd) : hostLoadAvg;
  const loadCap = maxHostLoadForCpus(logicalCpus);
  if (worstLoad > loadCap) {
    const capLabel =
      typeof logicalCpus === 'number' && Number.isFinite(logicalCpus) && logicalCpus > 0
        ? `${loadCap} (${logicalCpus} CPUs x ${EVIDENCE_POLICY.maxHostLoadPerCpu})`
        : `${loadCap}`;
    const detail = hasEnd ? ` (start=${hostLoadAvg}, end=${hostLoadAvgEnd})` : '';
    return {
      code: 'E_PUBLISH_HOST_LOAD',
      message:
        `host 1-minute load average reached ${worstLoad}${detail}, above the ${capLabel} ceiling for a publishable run — ` +
        'competing work on the same cores inflates run-to-run variance beyond the differences being compared',
      fix: 'Stop competing work and wait for the load average to fall, then re-run.',
      exitCode: EXIT.ENVIRONMENT,
    };
  }
  return null;
}
