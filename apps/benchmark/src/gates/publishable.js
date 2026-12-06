import { MAX_CLIENT_CPU_BUSY_PCT } from '../measure/cpu-busy.js';
import { parseDuration } from '../core/time.js';
import { driverCapabilities, publishableDriverIds } from '../drivers/index.js';

const MIN_RUNS = 3;
const MIN_CONCURRENCY_LEVELS = 2;
const MIN_DURATION_SECONDS = 10;
const MIN_WARMUP_SECONDS = 1;
export const MAX_HOST_LOAD_AVG_AT_START = 1.0;

const fail = (reason) => ({ publishable: false, reason });

function durationSeconds(value) {
  try {
    return parseDuration(value);
  } catch {
    return null;
  }
}

function countSocketTimeouts(results) {
  let total = 0;
  for (const framework of Object.values(results)) {
    for (const scenario of Object.values(framework.scenarios ?? {})) {
      for (const cell of Object.values(scenario.concurrencyResults ?? {})) {
        for (const run of cell.runs ?? []) {
          total += run.errors?.timeout ?? 0;
        }
      }
    }
  }
  return total;
}

function findClientCpuProblem(results) {
  const unrecorded = [];
  const saturated = [];
  for (const [frameworkId, framework] of Object.entries(results)) {
    for (const [scenarioId, scenario] of Object.entries(framework.scenarios ?? {})) {
      for (const [connections, cell] of Object.entries(scenario.concurrencyResults ?? {})) {
        for (const run of cell.runs ?? []) {
          const where = `${frameworkId}/${scenarioId}@${connections}`;
          const busyPct = run.clientCpu?.busyPct;
          if (typeof busyPct !== 'number') unrecorded.push(where);
          else if (busyPct > MAX_CLIENT_CPU_BUSY_PCT) saturated.push(`${where} (${busyPct}%)`);
        }
      }
    }
  }
  if (saturated.length > 0) {
    return `client CPU exceeded ${MAX_CLIENT_CPU_BUSY_PCT}% of its pinned cores in ${saturated.length} run(s), e.g. ${saturated[0]} — the load generator may have been the bottleneck`;
  }
  if (unrecorded.length > 0) {
    return `client CPU was not recorded for ${unrecorded.length} run(s) of a pinned client, e.g. ${unrecorded[0]} — saturation cannot be ruled out`;
  }
  return null;
}

function countMeasuredFrameworks(results) {
  return Object.values(results).filter((framework) => !framework.error).length;
}

function checkRecordedEvidence(config, measuredFrameworks) {
  if (config.profilePublishable !== true) {
    return config.profile
      ? fail(`the "${config.profile}" profile is not publishable — use --profile full or modern for numbers that leave the repo`)
      : fail('no profile recorded — a publishable run must record the profile it ran under');
  }

  if (typeof config.tool !== 'string' || config.tool === '') {
    return fail('no load-generator tool recorded — a publishable run must record which tool measured it');
  }
  if (!driverCapabilities(config.tool).publishable) {
    const alternatives = publishableDriverIds().join(', ');
    return fail(`${config.tool} is a fallback load generator and cannot back a publishable run — use one of: ${alternatives}`);
  }

  if (measuredFrameworks > 1) {
    const parity = config.parity;
    if (!parity || parity.validated !== true || parity.passed !== true) {
      const why = parity?.skippedReason ?? (parity ? 'it did not pass' : 'it was not recorded');
      return fail(`a cross-framework ranking requires a passing parity pre-flight, but ${why}`);
    }
  }

  const freshness = config.buildFreshness;
  if (!freshness || freshness.checked !== true) {
    return fail('build freshness was not checked — a publishable run must prove dist/ matches source');
  }
  if (freshness.staleCount > 0) {
    return fail(
      `${freshness.staleCount} package build(s) older than their source (${(freshness.stale ?? []).join(', ')}) — run pnpm build`
    );
  }

  return null;
}

export function derivePublishable(config, results, options = {}) {
  if (options.diagnosticSaturation || config.diagnosticSaturation === true) {
    return fail('diagnostic-saturation run — never publishable by definition');
  }

  if (config.offeredRate) {
    return fail(
      `rate-limited run at ${config.offeredRate} requests/s measures latency at a fixed offered load, not throughput`
    );
  }

  const measuredFrameworks = countMeasuredFrameworks(results);
  const evidenceFailure = checkRecordedEvidence(config, measuredFrameworks);
  if (evidenceFailure) return evidenceFailure;

  if ((config.runs ?? 0) < MIN_RUNS) {
    return fail(
      `only ${config.runs ?? 0} run(s) recorded — a publishable run needs at least ${MIN_RUNS} to report variance`
    );
  }

  const levelCount = config.connections?.length ?? 0;
  if (levelCount < MIN_CONCURRENCY_LEVELS) {
    return fail(
      `only ${levelCount} concurrency level(s) recorded — a publishable run needs at least ${MIN_CONCURRENCY_LEVELS}`
    );
  }

  const measured = durationSeconds(config.duration);
  if (measured === null) {
    return fail(`duration ${JSON.stringify(config.duration)} is not a valid duration (expected <number><ms|s|m|h>)`);
  }
  if (measured < MIN_DURATION_SECONDS) {
    return fail(`duration ${config.duration} is below the ${MIN_DURATION_SECONDS}s minimum for a publishable run`);
  }

  for (const [field, label] of [
    ['warmupDuration', 'framework warmup'],
    ['scenarioWarmupDuration', 'scenario warmup'],
  ]) {
    if (config[field] === undefined) continue;
    const warmup = durationSeconds(config[field]);
    if (warmup === null || warmup < MIN_WARMUP_SECONDS) {
      return fail(`${label} ${config[field]} is below the ${MIN_WARMUP_SECONDS}s minimum for a publishable run`);
    }
  }

  if (measuredFrameworks > 1 && config.positionControl !== 'rotated') {
    return fail(
      `position control was "${config.positionControl ?? 'not recorded'}" — a cross-framework ` +
        'ranking requires rotation (see run.js --rotate)'
    );
  }

  if (measuredFrameworks > 1 && (config.runs ?? 0) % measuredFrameworks !== 0) {
    return fail(
      `${config.runs} run(s) across ${measuredFrameworks} frameworks does not balance measurement ` +
        `position (rotation is exact only when runs is a multiple of the framework count) — use ` +
        `--runs ${measuredFrameworks} or a multiple of it`
    );
  }

  const loadAvg = config.hostLoadAvgAtStart;
  if (typeof loadAvg !== 'number' || !Number.isFinite(loadAvg)) {
    return fail('host load average at run start was not recorded — a publishable run must prove the host was idle');
  }
  if (loadAvg > MAX_HOST_LOAD_AVG_AT_START) {
    return fail(
      `host 1-minute load average was ${loadAvg} at run start, above the ` +
        `${MAX_HOST_LOAD_AVG_AT_START} ceiling for a publishable run — competing work on the same ` +
        'cores inflates run-to-run variance beyond the differences being compared'
    );
  }

  const starved = Object.values(results).filter((framework) => framework?.sampleCoverage?.starved).length;
  if (starved > 0) {
    return fail(
      `metrics sampling was starved for ${starved} framework(s) — CPU/RSS aggregates describe ` +
        'idle gaps, not load (see analyzeSampleCoverage)'
    );
  }

  const timeouts = countSocketTimeouts(results);
  if (timeouts > 0) {
    return fail(`${timeouts} socket timeout(s) recorded across cells — a saturated run is not a fair comparison`);
  }

  if (typeof config.clientPinCores === 'string' && config.clientPinCores !== '') {
    const clientProblem = findClientCpuProblem(results);
    if (clientProblem) return fail(clientProblem);
  }

  return { publishable: true, reason: null };
}

export function withRecomputedPublishable(report) {
  if (!report.configuration || !report.results) return report;
  const configuration = {
    ...report.configuration,
    profile: report.configuration.profile ?? report.profile,
    tool: report.configuration.tool ?? report.tool,
  };
  const outcome = derivePublishable(configuration, report.results);
  return { ...report, publishable: outcome.publishable, publishableReason: outcome.reason };
}
