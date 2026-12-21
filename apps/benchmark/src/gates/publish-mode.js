import { UsageError, CliError } from '../core/cli-error.js';
import { EXIT } from '../core/exit-codes.js';
import { driverCapabilities, publishableDriverIds } from '../drivers/index.js';
import { MAX_HOST_LOAD_AVG_AT_START } from './publishable.js';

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
  if (baseProfile?.publishable !== true) {
    blockers.push({
      code: 'E_PUBLISH_PROFILE',
      message: `--publish needs a publishable profile; "${profileName}" is not one`,
      fix: 'Use --profile modern, standard or full.',
      exitCode: EXIT.USAGE,
    });
  }
  return blockers;
}

export function assertPublishInvocation(args, context) {
  const [first] = invocationBlockers(args, context);
  if (first) throw new UsageError(first.message, { code: first.code, fix: first.fix });
}

export function publishBlockers({ toolName, buildFreshness, environmentStart }) {
  const blockers = [];

  if (!driverCapabilities(toolName).publishable) {
    const [preferred, ...others] = publishableDriverIds();
    blockers.push({
      code: 'E_PUBLISH_TOOL',
      message: `${toolName} is a fallback load driver and cannot back a published number`,
      fix: `Install ${preferred}${others.length > 0 ? ` (or pass --tool ${others.join('|')})` : ''} and re-run.`,
      exitCode: EXIT.MISSING_TOOL,
    });
  }

  if (!buildFreshness?.checked) {
    blockers.push({
      code: 'E_PUBLISH_BUILD_UNVERIFIED',
      message: `build freshness could not be verified${buildFreshness?.error ? `: ${buildFreshness.error}` : ''}`,
      fix: 'Run `pnpm build`, then re-run.',
      exitCode: EXIT.ENVIRONMENT,
    });
  } else if (buildFreshness.staleCount > 0) {
    blockers.push({
      code: 'E_PUBLISH_STALE_BUILD',
      message: `${buildFreshness.staleCount} package build(s) are older than their source: ${buildFreshness.stale.join(', ')}`,
      fix: 'Run `pnpm build`, then re-run.',
      exitCode: EXIT.ENVIRONMENT,
    });
  }

  const load = environmentStart?.hostLoadAvg;
  if (typeof load !== 'number' || !Number.isFinite(load)) {
    blockers.push({
      code: 'E_PUBLISH_HOST_LOAD',
      message: 'host load average was not recorded, so a quiet host cannot be shown',
      fix: 'Run on Linux/macOS where os.loadavg() is available.',
      exitCode: EXIT.ENVIRONMENT,
    });
  } else if (load > MAX_HOST_LOAD_AVG_AT_START) {
    blockers.push({
      code: 'E_PUBLISH_HOST_LOAD',
      message: `host 1-minute load average is ${load}, above the ${MAX_HOST_LOAD_AVG_AT_START} ceiling for a publishable run`,
      fix: 'Stop competing work and wait for the load average to fall, then re-run.',
      exitCode: EXIT.ENVIRONMENT,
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
