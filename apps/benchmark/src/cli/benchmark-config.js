import {
  CELL_STATUS,
  EVIDENCE_TIERS,
  OBSERVER_OVERHEAD_BUDGET,
  PLACEMENT_STRENGTH,
  POLICY_VERSION,
  RUN_MODES,
} from '../core/policy.js';
import { STORED_REPORT_SCHEMA_V2 } from '../core/environment-fingerprint.js';
import { CORE_PERF_EVENTS } from '../measure/perf-stat.js';
import { connectionsForScenario } from '../measure/scenario-connections.js';
import { runtimeOf } from '../exec/runtimes.js';
import { normalizeDurationArg, parseDuration, validateDriverDuration } from '../core/time.js';

function resolveDuration({ cli, cliFlag, env, envName, fallback, allowZero = false }) {
  if (cli !== undefined) return validateDriverDuration(normalizeDurationArg(cli), { flag: cliFlag, allowZero, shown: cli });
  if (env) return validateDriverDuration(normalizeDurationArg(env), { flag: envName, allowZero, shown: env });
  return fallback;
}

export function resolveTimingOverrides(profile, args = {}, env = process.env) {
  const duration = resolveDuration({
    cli: args.duration,
    cliFlag: '--duration',
    env: env.NR_BENCH_TIME,
    envName: 'NR_BENCH_TIME',
    fallback: profile.duration,
  });

  const warmupDuration = resolveDuration({
    cli: args.warmup,
    cliFlag: '--warmup',
    env: env.NR_BENCH_WARMUP,
    envName: 'NR_BENCH_WARMUP',
    fallback: profile.warmupDuration,
    allowZero: true,
  });

  const scenarioWarmupDuration = resolveDuration({
    cli: args['scenario-warmup'],
    cliFlag: '--scenario-warmup',
    env: env.NR_BENCH_SCENARIO_WARMUP,
    envName: 'NR_BENCH_SCENARIO_WARMUP',
    fallback: profile.scenarioWarmupDuration,
    allowZero: true,
  });

  const cooldownMs =
    args.cooldown !== undefined
      ? Number(args.cooldown)
      : env.NR_BENCH_COOLDOWN_MS !== undefined
        ? Number(env.NR_BENCH_COOLDOWN_MS)
        : profile.cooldownMs;

  const pauseBetweenTestsMs =
    args.pause !== undefined
      ? Number(args.pause)
      : env.NR_BENCH_PAUSE_MS !== undefined
        ? Number(env.NR_BENCH_PAUSE_MS)
        : profile.pauseBetweenTestsMs;

  return {
    ...profile,
    duration,
    warmupDuration,
    scenarioWarmupDuration,
    cooldownMs: Number.isFinite(cooldownMs) && cooldownMs >= 0 ? cooldownMs : profile.cooldownMs,
    pauseBetweenTestsMs:
      Number.isFinite(pauseBetweenTestsMs) && pauseBetweenTestsMs >= 0
        ? pauseBetweenTestsMs
        : profile.pauseBetweenTestsMs,
  };
}

export const ESTIMATE_OVERHEAD_SEC = Object.freeze({
  perServerPass: 0.9,
  perCell: 0.2,
  perParityFramework: 0.23,
});

export function estimateRuntime({
  effectiveProfile,
  scenarios,
  connections,
  frameworkCount,
  runs,
  rotated = false,
  parity = false,
  rateSweep = false,
  sweepRatesCount = 0,
  rateSweepStepSec = 15,
  gcPass = false,
  gcPassSec = 20,
}) {
  const durSec = parseDuration(effectiveProfile.duration);
  const fwWarmSec = parseDuration(effectiveProfile.warmupDuration || '0s');
  const scWarmSec = parseDuration(effectiveProfile.scenarioWarmupDuration || '0s');
  const pauseSec = (effectiveProfile.pauseBetweenTestsMs || 0) / 1000;
  const cooldownSec = (effectiveProfile.cooldownMs || 0) / 1000;
  const cellsPerPass = scenarios.reduce((acc, s) => acc + connectionsForScenario(s, connections).length, 0);
  const passes = rotated ? frameworkCount * runs : frameworkCount;
  const cellMeasurements = cellsPerPass * runs * frameworkCount;
  const scenarioWarmups = rotated ? cellsPerPass * passes : cellsPerPass * frameworkCount;

  const measureSec = cellMeasurements * durSec;
  const warmupSec = fwWarmSec * passes + scenarioWarmups * scWarmSec;
  const idleSec = (Math.max(0, scenarios.length - 1) * pauseSec + cooldownSec) * passes;
  const overheadSec =
    passes * ESTIMATE_OVERHEAD_SEC.perServerPass +
    cellMeasurements * ESTIMATE_OVERHEAD_SEC.perCell +
    (parity ? frameworkCount * ESTIMATE_OVERHEAD_SEC.perParityFramework : 0);
  const rateSweepSec =
    rateSweep && sweepRatesCount > 0
      ? frameworkCount *
        (scenarios.length * sweepRatesCount * (rateSweepStepSec + ESTIMATE_OVERHEAD_SEC.perCell) +
          fwWarmSec +
          ESTIMATE_OVERHEAD_SEC.perServerPass)
      : 0;
  const gcPassTotalSec = gcPass
    ? frameworkCount * (gcPassSec + fwWarmSec + ESTIMATE_OVERHEAD_SEC.perServerPass)
    : 0;

  return {
    passes,
    cellMeasurements,
    measureSec,
    warmupSec,
    idleSec,
    overheadSec,
    rateSweepSec,
    gcPassSec: gcPassTotalSec,
    totalSec: measureSec + warmupSec + idleSec + overheadSec + rateSweepSec + gcPassTotalSec,
  };
}

export function estimateRuntimeMinutes(input) {
  return estimateRuntime(input).totalSec / 60;
}

export function describeEstimate(estimate) {
  const minutes = (seconds) => Number((seconds / 60).toFixed(1));
  return {
    totalMinutes: minutes(estimate.totalSec),
    measureMinutes: minutes(estimate.measureSec),
    warmupMinutes: minutes(estimate.warmupSec),
    pauseAndCooldownMinutes: minutes(estimate.idleSec),
    harnessOverheadMinutes: minutes(estimate.overheadSec),
    ...(estimate.rateSweepSec > 0 ? { rateSweepMinutes: minutes(estimate.rateSweepSec) } : {}),
    ...(estimate.gcPassSec > 0 ? { gcPassMinutes: minutes(estimate.gcPassSec) } : {}),
    serverPasses: estimate.passes,
    cellMeasurements: estimate.cellMeasurements,
  };
}

export function resolvePerfConfig(args = {}, env = process.env) {
  const enabled = args.perf === true || env.NR_BENCH_PERF === '1';
  const events =
    typeof args['perf-events'] === 'string'
      ? args['perf-events']
      : env.NR_BENCH_PERF_EVENTS || CORE_PERF_EVENTS;
  return { enabled, events };
}

export function describeBenchmarkSchema({
  profiles,
  scenarios,
  coreScenarios,
  suites = null,
  frameworks,
  drivers,
  options,
  exitCodes,
  errorShape,
}) {
  return {
    schemaVersion: 'nextrush-benchmark/v4',
    reportSchema: STORED_REPORT_SCHEMA_V2,
    policyVersion: POLICY_VERSION,
    modes: Object.values(RUN_MODES),
    evidenceTiers: Object.values(EVIDENCE_TIERS),
    cellStatuses: Object.values(CELL_STATUS),
    placementStrengths: Object.values(PLACEMENT_STRENGTH),
    observerOverheadBudget: OBSERVER_OVERHEAD_BUDGET,
    recoveryGuidance: 'node scripts/run.js --recover',
    profiles: Object.fromEntries(
      Object.entries(profiles).map(([id, p]) => [
        id,
        {
          duration: p.duration,
          connections: p.connections,
          runs: p.runs,
          warmupDuration: p.warmupDuration,
          scenarioWarmupDuration: p.scenarioWarmupDuration,
          publishable: p.publishable,
          description: p.description,
        },
      ])
    ),
    suites: suites ?? {
      all: scenarios.map((s) => s.id),
      core: coreScenarios,
    },
    targets: Object.fromEntries(
      Object.entries(frameworks).map(([id, f]) => [
        id,
        { name: f.name, runtime: runtimeOf(f), file: f.file, description: f.description },
      ])
    ),
    drivers,
    options,
    exitCodes,
    errorShape,
  };
}
