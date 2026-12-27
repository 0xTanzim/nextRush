import { execFileSync } from 'node:child_process';

import * as p from '@clack/prompts';

import { CliInputError, parseArgs, printHelp } from './cli.js';
import { MIN_NODE_MAJOR, NEXTRUSH_VERSION } from './constants.js';
import { preflightRuntimeBinary, validatePackageManager } from './installer.js';
import { resolveVersions } from './npm-version.js';
import { runPrompts } from './prompts.js';
import { resolveScaffoldPlan } from './plan.js';
import { createSuccessResult, renderInputError, renderSuccess, requestedJsonOutput } from './result.js';
import type { ScaffoldPostOutcome, ScaffoldStepOutcome } from './result.js';
import { getAllPossiblePackageNames } from './templates/index.js';
import type { PackageManagerSource } from './utils.js';
import {
  getInstallArgv,
  getInstallCommandLabel,
  getRunCommand,
  getStartCommand,
  isDirectoryEmpty,
  resolvePackageManagerWithSource,
  writeFiles,
} from './utils.js';
import type { ParsedArgs, Runtime } from './types.js';
import { setVersionMap } from './version-store.js';

function resolvePackageManagerSource(args: ParsedArgs, runtime: Runtime): PackageManagerSource {
  return resolvePackageManagerWithSource(runtime, args.packageManager).source;
}

function assertSupportedNodeVersion(): void {
  const [majorStr] = process.versions.node.split('.');
  const major = Number(majorStr);
  if (Number.isNaN(major) || major < MIN_NODE_MAJOR) {
    console.error(
      `create-nextrush requires Node.js >= ${MIN_NODE_MAJOR.toString()}.0.0, but this environment is running Node.js ${process.versions.node}.\n` +
        `Upgrade Node.js (e.g. via https://nodejs.org or a version manager like nvm/fnm) and try again.`
    );
    process.exit(1);
  }
}

interface CapturedResult {
  readonly ok: boolean;
  readonly error?: string;
}

function runCaptured(
  argv: readonly [string, ...string[]],
  cwd: string,
  retryCommandLabel: string,
  failureContext: string,
  quiet = false
): CapturedResult {
  try {
    const [command, ...commandArgs] = argv;
    execFileSync(command, commandArgs, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
    return { ok: true };
  } catch (error) {
    const stderr =
      error && typeof error === 'object' && 'stderr' in error
        ? String((error as { stderr: Buffer | string }).stderr)
        : '';
    const detail = stderr.trim();
    if (!quiet) {
      console.error(`\n${failureContext} failed.`);
      if (detail) {
        console.error(detail);
      }
      console.error(`\nRetry manually with:\n  ${retryCommandLabel}\n`);
    }
    return {
      ok: false,
      error: detail ? `${failureContext} failed: ${detail}` : `${failureContext} failed.`,
    };
  }
}

async function main(): Promise<void> {
  assertSupportedNodeVersion();

  const args = parseArgs(process.argv);

  if (args.version) {
    console.log(`create-nextrush v${NEXTRUSH_VERSION}`);
    return;
  }

  if (args.help) {
    printHelp();
    return;
  }

  if (!args.json) p.intro('create-nextrush');

  const { versions, offline } = await resolveVersions(getAllPossiblePackageNames(), {
    offline: args.offline,
  });
  setVersionMap(versions);

  if (args.install) {
    const s = !args.json ? p.spinner() : undefined;
    s?.start('Checking latest versions...');
    s?.stop(`Using nextrush ${versions.get('nextrush') ?? NEXTRUSH_VERSION}`);
  }

  const options = await runPrompts(args);

  if (typeof options === 'symbol') {
    return;
  }

  const plan = resolveScaffoldPlan(options);

  if (args.dryRun) {
    renderSuccess(createSuccessResult(plan, true, offline), args.json);
    return;
  }

  await confirmNonEmptyTargetOrExit({
    directoryLabel: options.directory,
    targetDir: plan.targetDir,
    nonInteractive: args.yes || args.json || !process.stdin.isTTY,
    overwrite: args.overwrite,
    json: args.json,
  });

  const s = !args.json ? p.spinner() : undefined;
  s?.start('Scaffolding project...');
  const executionResult = createSuccessResult(plan, false, offline);
  writeFiles(plan.targetDir, plan.files);
  s?.stop('Project scaffolded.');

  const postScaffold = finishScaffold({
    targetDir: plan.targetDir,
    directory: options.directory,
    packageManager: options.packageManager,
    runtime: options.runtime,
    pmSource: resolvePackageManagerSource(args, options.runtime),
    skipRuntimeCheck: args.skipRuntimeCheck,
    git: options.git,
    install: options.install,
    verificationUrl: plan.verificationUrl,
    json: args.json,
  });

  if (args.json) {
    renderSuccess({ ...executionResult, postScaffold }, true);
  }
}

async function confirmNonEmptyTargetOrExit(input: {
  directoryLabel: string;
  targetDir: string;
  nonInteractive: boolean;
  overwrite: boolean;
  json: boolean;
}): Promise<void> {
  const { directoryLabel, targetDir, nonInteractive, overwrite, json } = input;
  if (isDirectoryEmpty(targetDir)) return;

  if (overwrite) {
    if (!json) p.log.warn(`Directory "${directoryLabel}" is not empty; generated files may be replaced.`);
    return;
  }

  if (nonInteractive) {
    throw new CliInputError({
      code: 'TARGET_DIRECTORY_NOT_EMPTY',
      message: `Target directory "${directoryLabel}" is not empty.`,
      remediation:
        'No files were changed. Choose an empty directory, or rerun with --overwrite after reviewing the planned files.',
    });
  }

  const shouldContinue = await p.confirm({
    message: `Directory "${directoryLabel}" is not empty. Continue anyway?`,
    initialValue: false,
  });

  if (p.isCancel(shouldContinue) || !shouldContinue) {
    p.cancel('Operation cancelled.');
    process.exit(0);
  }
}

function finishScaffold(input: {
  targetDir: string;
  directory: string;
  packageManager: Parameters<typeof getInstallArgv>[0];
  runtime: Runtime;
  pmSource: PackageManagerSource;
  skipRuntimeCheck: boolean;
  git: boolean;
  install: boolean;
  verificationUrl: string;
  json: boolean;
}): ScaffoldPostOutcome {
  const {
    targetDir,
    directory,
    packageManager,
    runtime,
    pmSource,
    skipRuntimeCheck,
    git,
    install,
    verificationUrl,
    json,
  } = input;
  const s = json ? undefined : p.spinner();

  if (!json) {
    console.log(`\nUsing ${packageManager} package manager (${pmSource}).\n`);
  }

  let gitOutcome: ScaffoldStepOutcome = { requested: git, ok: !git };
  if (git) {
    s?.start('Initializing git repository...');
    const initRes = runCaptured(['git', 'init'], targetDir, 'git init', 'Git initialization', json);
    const addRes = initRes.ok
      ? runCaptured(['git', 'add', '-A'], targetDir, 'git add -A', 'Git staging', json)
      : initRes;
    const commitRes = addRes.ok
      ? runCaptured(
          ['git', 'commit', '-m', 'chore: initial commit from create-nextrush'],
          targetDir,
          'git commit -m "chore: initial commit from create-nextrush"',
          'Git initial commit',
          json
        )
      : addRes;

    gitOutcome = commitRes.ok
      ? { requested: true, ok: true }
      : { requested: true, ok: false, ...(commitRes.error ? { error: commitRes.error } : {}) };

    s?.stop(
      commitRes.ok ? 'Git repository initialized.' : 'Git initialization incomplete — see the error above.'
    );
  }

  let installSkipped = false;
  let installOutcome: ScaffoldStepOutcome = { requested: install, ok: !install };
  if (install) {
    if (!skipRuntimeCheck) {
      const preflight = preflightRuntimeBinary(runtime);
      if (!preflight.ok && preflight.guidance) {
        installOutcome = { requested: true, ok: false, skipped: true, error: preflight.guidance };
        if (!json) {
          console.warn(`\n${preflight.guidance}\n`);
          p.cancel('Dependency installation aborted — install the runtime or skip the check.');
        }
        return { git: gitOutcome, install: installOutcome };
      }
    }

    const validation = validatePackageManager(packageManager);
    if (!validation.ok && validation.guidance) {
      installOutcome = { requested: true, ok: false, skipped: true, error: validation.guidance };
      if (!json) {
        console.error(`\n${validation.guidance}\n`);
        p.cancel('Dependency installation aborted — see guidance above.');
      }
      return { git: gitOutcome, install: installOutcome };
    }
    if (!json && validation.ok && validation.guidance) {
      console.warn(`\n${validation.guidance}\n`);
    }

    if (!validation.skipInstall) {
      const argv = getInstallArgv(packageManager);
      s?.start(`Installing dependencies via ${packageManager}...`);
      const installRes = runCaptured(
        argv,
        targetDir,
        getInstallCommandLabel(packageManager),
        'Dependency installation',
        json
      );
      installOutcome = installRes.ok
        ? { requested: true, ok: true }
        : { requested: true, ok: false, ...(installRes.error ? { error: installRes.error } : {}) };
      s?.stop(installRes.ok ? 'Dependencies installed.' : 'Dependency installation failed — see the error above.');
    } else {
      installSkipped = true;
      installOutcome = {
        requested: true,
        ok: true,
        skipped: true,
        ...(validation.guidance ? { error: validation.guidance } : {}),
      };
      s?.stop('Dependency installation skipped.');
    }
  }

  if (json) {
    return { git: gitOutcome, install: installOutcome };
  }

  const runCmd = getRunCommand(packageManager);
  const nextSteps = [];

  if (directory !== '.') {
    nextSteps.push(`cd ${directory}`);
  }
  if (!install || installSkipped) {
    nextSteps.push(getInstallCommandLabel(packageManager));
  }
  nextSteps.push(`${runCmd} dev`);
  nextSteps.push(`# then open ${verificationUrl}`);
  nextSteps.push('');
  nextSteps.push('Production validation:');
  nextSteps.push(`${runCmd} build && ${getStartCommand(packageManager)}`);
  nextSteps.push('# then open the health endpoint and check https://nextrush.dev/docs/production');

  p.note(nextSteps.join('\n'), 'Next steps');
  p.outro('Happy coding with NextRush!');
  return { git: gitOutcome, install: installOutcome };
}

main().catch((error: unknown) => {
  if (error instanceof CliInputError) {
    renderInputError(error.toPayload(), requestedJsonOutput(process.argv));
    process.exitCode = 1;
    return;
  }

  p.cancel('An unexpected error occurred.');
  if (error instanceof Error) {
    console.error(error.message);
  }
  process.exit(1);
});
