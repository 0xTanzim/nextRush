import { DEFAULT_PERF_EVENTS } from '../scripts/lib/perf-stat.js';
import { connectionsForScenario } from '../scripts/lib/scenario-connections.js';
import { normalizeDurationArg, parseDuration, validateDriverDuration } from '../scripts/lib/time.js';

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
      scenarios.length * scWarmSec +
      trailingPauses +
      cellCountPerPass * durSec +
      cooldownSec;
    return (passSec * frameworkCount * runs) / 60;
  }
  const perFrameworkSec =
    fwWarmSec +
    scenarios.length * scWarmSec +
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

export function describeBenchmarkSchema({ profiles, scenarios, coreScenarios, frameworks, drivers }) {
  return {
    schemaVersion: 'nextrush-benchmark/v2',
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
    suites: {
      all: scenarios.map((s) => s.id),
      core: coreScenarios,
    },
    targets: Object.fromEntries(
      Object.entries(frameworks).map(([id, f]) => [
        id,
        { name: f.name, runtime: f.runtime ?? 'node', file: f.file, description: f.description },
      ])
    ),
    drivers,
    cliFlags: {
      '--profile': 'quick | modern | standard | full | stress | verify',
      '--suite': 'core | all',
      '--scenario': 'Single scenario id from suites.all',
      '--rt': 'node | bun | binary',
      '--frameworks': 'Comma-separated target ids from targets',
      '--tool': 'wrk | oha | k6 | autocannon',
      '--time': 'Override per-cell duration (e.g. 5s, 10)',
      '--warmup': 'Override framework warmup (e.g. 2s)',
      '--scenario-warmup': 'Override per-scenario warmup (e.g. 1s)',
      '--cooldown': 'Override cooldown between frameworks (ms)',
      '--pause': 'Override pause between scenarios (ms)',
      '--runs': 'Override repeat count per framework',
      '--connections': 'Comma-separated concurrency levels (e.g. 64,256)',
      '--rotate': 'Counterbalance measurement order across repeats',
      '--perf': 'Attach Linux perf stat (cycles, instructions, IPC, cache/branch misses) during load',
      '--perf-events': 'Comma-separated perf stat event list',
      '--pin / --client-pin / --no-pin': 'CPU pinning (auto SMT-disjoint on Linux by default)',
      '--describe': 'Print this machine-readable JSON capability schema and exit 0',
      '--json': 'Emit machine-readable run summary JSON to stdout upon completion',
    },
  };
}
