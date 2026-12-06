import { DEFAULT_PERF_EVENTS } from '../measure/perf-stat.js';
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
    cli: args.time ?? args.duration,
    cliFlag: args.time !== undefined ? '--time' : '--duration',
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

export function estimateRuntimeMinutes({
  effectiveProfile,
  scenarios,
  connections,
  frameworkCount,
  runs,
  rotated = false,
}) {
  const durSec = parseDuration(effectiveProfile.duration);
  const fwWarmSec = parseDuration(effectiveProfile.warmupDuration || '0s');
  const scWarmSec = parseDuration(effectiveProfile.scenarioWarmupDuration || '0s');
  const pauseSec = (effectiveProfile.pauseBetweenTestsMs || 0) / 1000;
  const cooldownSec = (effectiveProfile.cooldownMs || 0) / 1000;
  const cellCountPerPass = scenarios.reduce(
    (acc, s) => acc + connectionsForScenario(s, connections).length,
    0
  );
  const trailingPauses = Math.max(0, scenarios.length - 1) * pauseSec;
  if (rotated) {
    const passSec =
      fwWarmSec +
      cellCountPerPass * scWarmSec +
      trailingPauses +
      cellCountPerPass * durSec +
      cooldownSec;
    return (passSec * frameworkCount * runs) / 60;
  }
  const perFrameworkSec =
    fwWarmSec +
    cellCountPerPass * scWarmSec +
    trailingPauses +
    cellCountPerPass * durSec * runs +
    cooldownSec;
  return (perFrameworkSec * frameworkCount) / 60;
}

export function resolvePerfConfig(args = {}, env = process.env) {
  const enabled = args.perf === true || env.NR_BENCH_PERF === '1';
  const events =
    typeof args['perf-events'] === 'string'
      ? args['perf-events']
      : env.NR_BENCH_PERF_EVENTS || DEFAULT_PERF_EVENTS;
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
    schemaVersion: 'nextrush-benchmark/v3',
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
