import { UsageError, CliError } from '../core/cli-error.js';
import {
  PUBLISHABLE_MIN_PAIRS,
  checkBuildFreshness,
  checkHostLoad,
  checkPublishProfile,
  checkPublishTool,
} from '../core/evidence-policy.js';
import { EXIT } from '../core/exit-codes.js';
import { PUBLISHABLE_PROFILE_NAMES } from '../../catalog/profiles.js';
import { driverCapabilities, publishableDriverIds } from '../drivers/index.js';

export function publishForbiddenFlags(options) {
  return options.filter((option) => option.publishSafe !== true).map((option) => option.name);
}

export const PUBLISH_DEFAULT_PROFILE = 'modern';

const PUBLISH_FORBIDDEN_ENV = Object.freeze([
  'NR_BENCH_TIME',
  'NR_BENCH_WARMUP',
  'NR_BENCH_SCENARIO_WARMUP',
  'NR_BENCH_COOLDOWN_MS',
  'NR_BENCH_PAUSE_MS',
  'NR_BENCH_PERF',
  'NR_BENCH_PERF_EVENTS',
  'NODE_OPTIONS',
  'BUN_OPTIONS',
]);

export function invocationBlockers(args, { profileName, baseProfile, options, env = process.env }) {
  const blockers = [];
  const offending = publishForbiddenFlags(options).filter((flag) => args[flag] !== undefined);
  const offendingEnv = PUBLISH_FORBIDDEN_ENV.filter((key) => Object.hasOwn(env ?? {}, key) && env[key] !== undefined);
  if (offending.length > 0 || offendingEnv.length > 0) {
    const parts = [
      ...offending.map((flag) => `--${flag}`),
      ...offendingEnv,
    ].join(', ');
    blockers.push({
      code: 'E_PUBLISH_OVERRIDE',
      message: `--publish does not accept ${parts}: they change what the run measures`,
      fix: `Remove ${parts}, or drop --publish for an exploratory run.`,
      exitCode: EXIT.USAGE,
    });
  }
  const profileBlocker = checkPublishProfile({
    profile: profileName,
    profilePublishable: baseProfile?.publishable,
    publishableProfiles: PUBLISHABLE_PROFILE_NAMES,
  });
  if (profileBlocker) {
    blockers.push(profileBlocker);
  } else if (baseProfile && (baseProfile.runs ?? 0) < PUBLISHABLE_MIN_PAIRS) {
    blockers.push({
      code: 'E_PUBLISH_RUNS',
      message: `profile "${profileName}" defines ${baseProfile.runs ?? 0} run(s), below the ${PUBLISHABLE_MIN_PAIRS}-run floor for publishable evidence`,
      fix: `Update catalog/profiles.js so "${profileName}" runs at least ${PUBLISHABLE_MIN_PAIRS} paired runs (and balances across the framework set).`,
      exitCode: EXIT.USAGE,
    });
  }
  return blockers;
}

export function assertPublishInvocation(args, context) {
  const [first] = invocationBlockers(args, context);
  if (first) throw new UsageError(first.message, { code: first.code, fix: first.fix });
}

export function publishBlockers({
  toolName,
  buildFreshness,
  environmentStart,
  topology = 'single-machine',
  clientPinCores = null,
  sampleAllClientCpus = false,
}) {
  const blockers = [];

  const toolBlocker = checkPublishTool({
    toolName,
    isPublishableDriver: typeof toolName === 'string' && toolName !== '' && driverCapabilities(toolName).publishable,
    publishableDrivers: publishableDriverIds(),
  });
  if (toolBlocker) blockers.push(toolBlocker);

  const freshnessBlocker = checkBuildFreshness(buildFreshness);
  if (freshnessBlocker) blockers.push(freshnessBlocker);

  const loadBlocker = checkHostLoad({
    hostLoadAvg: environmentStart?.hostLoadAvg,
    logicalCpus: environmentStart?.logicalCpus ?? null,
  });
  if (loadBlocker) blockers.push(loadBlocker);

  if (topology === 'two-machine' && !clientPinCores && sampleAllClientCpus !== true) {
    blockers.push({
      code: 'E_PUBLISH_CLIENT_CPU_UNMONITORED',
      message: 'two-machine publish run has no client CPU monitoring enabled — saturation cannot be ruled out',
      fix: 'Set REMOTE_AGENT_URL (enables whole-host client CPU sampling) or pass --client-pin <cores>.',
      exitCode: EXIT.USAGE,
    });
  }

  return blockers;
}

export function publishBlockedError(blockers) {
  const [first] = blockers;
  return new CliError({
    code: first.code,
    message: blockers.map((blocker) => blocker.message).join('; '),
    fix: first.fix,
    exitCode: first.exitCode,
    details: { blockers },
  });
}
