import { MAX_CLIENT_CPU_BUSY_PCT } from '../measure/cpu-busy.js';
import { MAX_HOST_LOAD_AVG } from './evidence-contract.js';
import { parseDuration } from '../core/time.js';
import { driverCapabilities, publishableDriverIds } from '../drivers/index.js';
import { FRAMEWORKS } from '../../catalog/frameworks.js';
import { getScenario } from '../../catalog/scenarios.js';
import { connectionsForScenario } from '../measure/scenario-connections.js';
import { CELL_STATUS, RUN_MODES } from '../core/policy.js';
import { STORED_REPORT_SCHEMA } from '../report/report-validation.js';

const HARD_INVALID_REASON_CODES = new Set([
  'SUSPEND_RESUME_CROSSED',
  'REMOTE_AGENT_RESTARTED',
  'REMOTE_SERVER_CONTAMINATED',
]);

const MIN_RUNS = 3;
const FORMAL_WILCOXON_MIN_PAIRS = 8;
const MIN_CONCURRENCY_LEVELS = 2;
const MIN_DURATION_SECONDS = 10;
const MIN_WARMUP_SECONDS = 1;
const ERROR_COUNT_KEYS = ['total', 'timeout', 'nonOk', 'connect', 'read', 'write'];
export const MAX_HOST_LOAD_AVG_AT_START = MAX_HOST_LOAD_AVG;

const fail = (reason, extra = {}) => ({ publishable: false, reason, ...extra });

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNonNegative = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isNonNegativeInt = (value) => typeof value === 'number' && Number.isInteger(value) && value >= 0;

export function analyzePositionBalance({ positionLog = null, plannedPositionLog = null, frameworkIds = [], runs = 0 } = {}) {
  const uniqueIds = Array.isArray(frameworkIds) ? [...new Set(frameworkIds.filter(Boolean))] : [];
  const log = Array.isArray(positionLog) ? positionLog : [];
  const logIds = new Set();
  for (const entry of log) {
    for (const id of entry?.order ?? []) {
      if (id) logIds.add(id);
    }
  }
  const trackedIds = uniqueIds.length > 0 ? uniqueIds : [...logIds];
  const trackedSet = new Set(trackedIds);
  const frameworkCount = trackedIds.length;

  if (frameworkCount <= 1) {
    return {
      balanced: true,
      frameworkCount,
      runs: Number.isInteger(runs) ? runs : 0,
      expectedRunsPerSlot: Number.isInteger(runs) ? runs : 0,
      spread: 0,
      slotCounts: {},
      matchesPlan: true,
      reason: null,
    };
  }

  const effectiveRuns = Number.isInteger(runs) && runs > 0 ? runs : log.length;
  const modOk = effectiveRuns > 0 && effectiveRuns % frameworkCount === 0;
  const expectedRunsPerSlot = modOk ? effectiveRuns / frameworkCount : null;

  if (log.length === 0) {
    return {
      balanced: modOk,
      frameworkCount,
      runs: effectiveRuns,
      expectedRunsPerSlot,
      spread: modOk ? 0 : null,
      slotCounts: {},
      matchesPlan: null,
      reason: modOk
        ? null
        : `${effectiveRuns} run(s) across ${frameworkCount} frameworks is not balanced (runs must be a positive multiple of ${frameworkCount})`,
    };
  }

  const slotCounts = {};
  const means = [];
  for (const id of trackedIds) {
    slotCounts[id] = Array(frameworkCount).fill(0);
  }
  let scheduleDefect = null;
  for (let passIdx = 0; passIdx < log.length; passIdx += 1) {
    const order = log[passIdx]?.order;
    if (!Array.isArray(order) || order.length !== frameworkCount) {
      scheduleDefect = `rotation pass #${passIdx + 1} has ${Array.isArray(order) ? order.length : 0} participant(s), expected ${frameworkCount}`;
      break;
    }
    const seenInPass = new Set(order);
    if (seenInPass.size !== frameworkCount) {
      scheduleDefect = `rotation pass #${passIdx + 1} contains duplicated participant(s)`;
      break;
    }
    const unknown = order.find((id) => !trackedSet.has(id));
    if (unknown !== undefined) {
      scheduleDefect = `rotation pass #${passIdx + 1} contains unexpected participant "${unknown}"`;
      break;
    }
    order.forEach((id, idx) => {
      slotCounts[id][idx] += 1;
    });
  }

  let matchesPlan = null;
  if (Array.isArray(plannedPositionLog) && plannedPositionLog.length > 0) {
    matchesPlan =
      plannedPositionLog.length === log.length &&
      plannedPositionLog.every((planned, idx) => {
        const pOrder = planned?.order ?? [];
        const aOrder = log[idx]?.order ?? [];
        return pOrder.length === aOrder.length && pOrder.every((id, i) => id === aOrder[i]);
      });
    if (!matchesPlan && !scheduleDefect) {
      scheduleDefect = 'observed execution order does not match planned rotation schedule';
    }
  }

  let exactBalance = scheduleDefect === null && modOk && log.length === effectiveRuns;
  for (const id of trackedIds) {
    const counts = slotCounts[id];
    const total = counts.reduce((a, b) => a + b, 0);
    if (total === 0) {
      exactBalance = false;
      continue;
    }
    const weightedSum = counts.reduce((sum, count, slot) => sum + count * slot, 0);
    means.push(weightedSum / total);
    if (exactBalance && counts.some((count) => count !== expectedRunsPerSlot)) {
      exactBalance = false;
    }
  }

  const spread = means.length > 0 ? Math.round((Math.max(...means) - Math.min(...means)) * 10) / 10 : null;
  return {
    balanced: exactBalance,
    frameworkCount,
    runs: effectiveRuns,
    expectedRunsPerSlot,
    spread,
    slotCounts,
    matchesPlan,
    reason: exactBalance
      ? null
      : scheduleDefect ??
        `${effectiveRuns} run(s) across ${frameworkCount} frameworks is not position-balanced` +
          `${spread !== null ? ` (mean position spread ${spread} slots)` : ''}` +
          ` — every framework must occupy every measurement position equally`,
  };
}

function durationSeconds(value) {
  try {
    return parseDuration(value);
  } catch {
    return null;
  }
}

function countSocketTimeoutsByRole(results) {
  let targetOrBaseline = 0;
  let competitor = 0;
  const competitorIds = [];
  for (const [fwId, framework] of Object.entries(results)) {
    let fwTimeouts = 0;
    for (const scenario of Object.values(framework.scenarios ?? {})) {
      for (const cell of Object.values(scenario.concurrencyResults ?? {})) {
        for (const run of cell.runs ?? []) {
          fwTimeouts += run.errors?.timeout ?? 0;
        }
      }
    }
    if (fwTimeouts === 0) continue;
    const meta = FRAMEWORKS[fwId];
    if (!meta || meta.isTarget === true || meta.isBaseline === true) {
      targetOrBaseline += fwTimeouts;
    } else {
      competitor += fwTimeouts;
      competitorIds.push(`${fwId}(${fwTimeouts})`);
    }
  }
  return { targetOrBaseline, competitor, competitorIds };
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

function hasValidMeasurement(framework) {
  if (!framework || typeof framework !== 'object' || framework.error) return false;
  const scenarios = framework.scenarios;
  if (!scenarios || typeof scenarios !== 'object') return false;
  for (const scenario of Object.values(scenarios)) {
    for (const cell of Object.values(scenario?.concurrencyResults ?? {})) {
      if (
        cell &&
        cell.allInvalid !== true &&
        Array.isArray(cell.runs) &&
        cell.runs.length > 0 &&
        Number.isInteger(cell.validRuns) &&
        cell.validRuns > 0 &&
        isFiniteNonNegative(cell.stats?.mean)
      ) {
        return true;
      }
    }
  }
  return false;
}

function countMeasuredFrameworks(results) {
  return Object.values(results).filter(hasValidMeasurement).length;
}

function checkEvidenceValidity(evidence, where) {
  if (!isPlainObject(evidence)) return null;
  if (evidence.timing?.suspendCrossed === true) {
    return `hard contamination in ${where}: SUSPEND_RESUME_CROSSED`;
  }
  const validity = evidence.validity;
  if (!isPlainObject(validity)) return null;
  const reasonCodes = Array.isArray(validity.reasonCodes) ? validity.reasonCodes : [];
  if (validity.status === CELL_STATUS.INVALID_CONTAMINATED) {
    const suffix = reasonCodes.length > 0 ? ` (${reasonCodes.join(', ')})` : '';
    return `contaminated cell evidence in ${where}: status=${validity.status}${suffix}`;
  }
  const hardReason = reasonCodes.find((code) => HARD_INVALID_REASON_CODES.has(code));
  if (hardReason) {
    return `hard contamination in ${where}: ${hardReason}`;
  }
  return null;
}

function validateCellEvidence(cell, where, minRuns) {
  if (!cell || typeof cell !== 'object') {
    return `missing required cell ${where}`;
  }
  if (cell.allInvalid === true) {
    return `all runs invalid for ${where} — a failed participant cannot back a publishable ranking`;
  }
  if (cell.invalid === true) {
    return `invalid run(s) recorded for ${where} — a publishable run requires clean valid cells`;
  }
  if (cell.warmup?.failed === true) {
    return `warmup failed for ${where} — a publishable run requires clean warmup`;
  }
  const cellEvidenceErr = checkEvidenceValidity(cell.evidence, where);
  if (cellEvidenceErr) return cellEvidenceErr;
  if (!Array.isArray(cell.runs) || cell.runs.length < minRuns) {
    const count = Array.isArray(cell.runs) ? cell.runs.length : 0;
    return `missing raw runs evidence for ${where} (${count}/${minRuns} run(s) recorded)`;
  }
  if (!Number.isInteger(cell.validRuns)) {
    return `missing integer validRuns for ${where}`;
  }
  if (cell.validRuns < minRuns || cell.validRuns > cell.runs.length) {
    return `only ${cell.validRuns}/${minRuns} valid run(s) achieved for ${where} (total runs=${cell.runs.length})`;
  }
  if (!isFiniteNonNegative(cell.stats?.mean)) {
    return `missing valid non-negative stats.mean for ${where}`;
  }
  for (const statKey of ['stddev', 'min', 'max', 'cv']) {
    if (cell.stats?.[statKey] !== undefined && !isFiniteNonNegative(cell.stats[statKey])) {
      return `invalid stats.${statKey} (${cell.stats[statKey]}) for ${where}`;
    }
  }
  const rawRpsValues = [];
  for (let i = 0; i < cell.runs.length; i += 1) {
    const run = cell.runs[i];
    if (!isPlainObject(run)) {
      return `missing run entry #${i + 1} for ${where}`;
    }
    if (!isFiniteNonNegative(run.rps)) {
      return `invalid or missing run #${i + 1} rps (${run.rps}) for ${where}`;
    }
    rawRpsValues.push(run.rps);
    if (run.requests !== undefined && !isNonNegativeInt(run.requests)) {
      return `invalid run #${i + 1} requests (${run.requests}) for ${where}`;
    }
    if (run.errors !== undefined) {
      if (!isPlainObject(run.errors)) {
        return `invalid run #${i + 1} errors object for ${where}`;
      }
      for (const errKey of ERROR_COUNT_KEYS) {
        if (run.errors[errKey] !== undefined && !isNonNegativeInt(run.errors[errKey])) {
          return `invalid run #${i + 1} errors.${errKey} (${run.errors[errKey]}) for ${where}`;
        }
      }
    }
    if (run.latency !== undefined && !isPlainObject(run.latency)) {
      return `invalid run #${i + 1} latency object for ${where}`;
    }
    const meta = run.resources?.samplerMeta;
    if (meta && (meta.pidReused === true || meta.status === 'failed' || meta.status === 'invalid')) {
      return `metrics sampler failed/invalid for ${where} run #${i + 1}`;
    }
    const runEvidenceErr = checkEvidenceValidity(run.evidence, `${where} run #${i + 1}`);
    if (runEvidenceErr) return runEvidenceErr;
  }
  const rawMean = rawRpsValues.reduce((sum, v) => sum + v, 0) / rawRpsValues.length;
  const meanTol = Math.max(0.05, rawMean * 0.005);
  if (Math.abs(cell.stats.mean - rawMean) > meanTol) {
    return `stats.mean (${cell.stats.mean}) does not match raw runs mean (${Math.round(rawMean * 100) / 100}) for ${where}`;
  }
  return null;
}

function findCellValidityProblem(results, config) {
  const minRuns = config.runs ?? MIN_RUNS;
  const expectedFrameworks = Array.isArray(config.frameworks) && config.frameworks.length > 0 ? config.frameworks : null;
  const expectedScenarios = Array.isArray(config.scenarios) && config.scenarios.length > 0 ? config.scenarios : null;
  const expectedConnections = Array.isArray(config.connections) && config.connections.length > 0 ? config.connections : null;

  if (expectedFrameworks) {
    for (const fwId of expectedFrameworks) {
      if (!Object.hasOwn(results, fwId) || !results[fwId]) {
        return `missing required framework "${fwId}" from results`;
      }
      if (results[fwId].error) {
        return `requested framework "${fwId}" failed: ${results[fwId].error}`;
      }
    }
  }

  for (const [fwId, framework] of Object.entries(results)) {
    if (!framework || typeof framework !== 'object') {
      return `invalid result entry for framework "${fwId}"`;
    }
    if (framework.error) {
      return `framework "${fwId}" failed: ${framework.error} — a partial comparison cannot be publishable`;
    }
    if (expectedScenarios && expectedConnections) {
      for (const scenarioId of expectedScenarios) {
        const scObj = framework.scenarios?.[scenarioId];
        if (!scObj) {
          return `missing required scenario "${scenarioId}" for framework "${fwId}"`;
        }
        const scenarioMeta = getScenario(scenarioId) ?? { id: scenarioId };
        const reqConns = connectionsForScenario(scenarioMeta, expectedConnections);
        for (const conn of reqConns) {
          const cell = scObj.concurrencyResults?.[conn];
          const err = validateCellEvidence(cell, `${fwId}/${scenarioId}@${conn}`, minRuns);
          if (err) return err;
        }
      }
    }
    for (const [scenarioId, scenario] of Object.entries(framework.scenarios ?? {})) {
      for (const [conn, cell] of Object.entries(scenario?.concurrencyResults ?? {})) {
        const err = validateCellEvidence(cell, `${fwId}/${scenarioId}@${conn}`, minRuns);
        if (err) return err;
      }
    }
  }
  return null;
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

  if (config.mode === RUN_MODES.DEVELOPER) {
    return fail('developer mode run — never publishable by default (use --publish / --mode controlled)');
  }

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

  if (measuredFrameworks <= 0) {
    return fail('no frameworks completed measurement — zero measured frameworks cannot back a publishable run');
  }

  const positionBalance = analyzePositionBalance({
    positionLog: config.positionLog ?? null,
    plannedPositionLog: config.plannedPositionLog ?? null,
    frameworkIds: Array.isArray(config.frameworks) && config.frameworks.length > 0 ? config.frameworks : Object.keys(results ?? {}),
    runs: config.runs ?? 0,
  });

  if (measuredFrameworks > 1 && config.positionControl !== 'rotated') {
    return fail(
      `position control was "${config.positionControl ?? 'not recorded'}" — a cross-framework ` +
        'ranking requires rotation (see run.js --rotate)',
      { positionBalance }
    );
  }
  if (measuredFrameworks > 1 && !positionBalance.balanced) {
    return fail(positionBalance.reason, { positionBalance });
  }

  const loadAvg = config.hostLoadAvgAtStart;
  if (typeof loadAvg !== 'number' || !Number.isFinite(loadAvg)) {
    return fail('host load average at run start was not recorded — a publishable run must prove the host was idle');
  }
  const loadEnd = config.environmentEnd?.hostLoadAvg ?? config.hostLoadAvgAtEnd;
  const worstLoad = typeof loadEnd === 'number' && Number.isFinite(loadEnd) ? Math.max(loadAvg, loadEnd) : loadAvg;
  if (worstLoad > MAX_HOST_LOAD_AVG_AT_START) {
    return fail(
      `host 1-minute load average reached ${worstLoad} (start=${loadAvg}${typeof loadEnd === 'number' ? `, end=${loadEnd}` : ''}), above the ` +
        `${MAX_HOST_LOAD_AVG_AT_START} ceiling for a publishable run — competing work on the same ` +
        'cores inflates run-to-run variance beyond the differences being compared'
    );
  }

  const cellProblem = findCellValidityProblem(results, config);
  if (cellProblem) return fail(cellProblem, { positionBalance });

  const starved = Object.values(results).filter((framework) => framework?.sampleCoverage?.starved).length;
  if (starved > 0) {
    return fail(
      `metrics sampling was starved for ${starved} framework(s) — CPU/RSS aggregates describe ` +
        'idle gaps, not load (see analyzeSampleCoverage)',
      { positionBalance }
    );
  }

  const timeouts = countSocketTimeoutsByRole(results);
  if (timeouts.targetOrBaseline > 0) {
    return fail(
      `${timeouts.targetOrBaseline} socket timeout(s) recorded on target/baseline framework(s) — a saturated target run is not a fair comparison`,
      { positionBalance }
    );
  }

  if (config.mode === 'controlled' || (typeof config.clientPinCores === 'string' && config.clientPinCores !== '')) {
    const clientProblem = findClientCpuProblem(results);
    if (clientProblem) return fail(clientProblem, { positionBalance });
  }

  const effectiveRuns = config.runs ?? 0;
  return {
    publishable: true,
    reason: null,
    positionBalance,
    evidenceStrength: effectiveRuns >= FORMAL_WILCOXON_MIN_PAIRS ? 'confirmatory' : 'descriptive',
    statisticalThreshold: FORMAL_WILCOXON_MIN_PAIRS,
    ...(timeouts.competitor > 0
      ? {
          competitorTimeouts: {
            total: timeouts.competitor,
            frameworks: timeouts.competitorIds,
          },
        }
      : {}),
  };
}

export function withRecomputedPublishable(report) {
  if (!isPlainObject(report)) {
    return { publishable: false, publishableReason: 'malformed report: not an object' };
  }
  if (!isPlainObject(report.configuration) || !isPlainObject(report.results)) {
    return {
      ...report,
      publishable: false,
      publishableReason: 'malformed report: missing configuration or results',
    };
  }
  if (report.schemaVersion !== STORED_REPORT_SCHEMA) {
    return {
      ...report,
      publishable: false,
      publishableReason: `malformed report schema: unsupported or missing schemaVersion ${JSON.stringify(report.schemaVersion)} (expected ${STORED_REPORT_SCHEMA})`,
    };
  }
  for (const [id, entry] of Object.entries(report.results)) {
    if (!isPlainObject(entry) || (!entry.error && !isPlainObject(entry.scenarios))) {
      return {
        ...report,
        publishable: false,
        publishableReason: `malformed report schema: invalid results entry for "${id}"`,
      };
    }
  }
  const configuration = {
    ...report.configuration,
    profile: report.configuration.profile ?? report.profile,
    tool: report.configuration.tool ?? report.tool,
  };
  const outcome = derivePublishable(configuration, report.results);
  return {
    ...report,
    publishable: outcome.publishable,
    publishableReason: outcome.reason,
    ...(outcome.positionBalance ? { positionBalance: outcome.positionBalance } : {}),
    ...(outcome.evidenceStrength ? { evidenceStrength: outcome.evidenceStrength } : {}),
    ...(outcome.statisticalThreshold ? { statisticalThreshold: outcome.statisticalThreshold } : {}),
    ...(outcome.competitorTimeouts ? { competitorTimeouts: outcome.competitorTimeouts } : {}),
  };
}
