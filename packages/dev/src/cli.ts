import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  axCli,
  axHelp,
  buildCli,
  buildHelp,
  codemodCli,
  codemodHelp,
  devCli,
  devHelp,
  doctorCli,
  doctorHelp,
  inspectHelp,
  isAxCommand,
} from './commands/index.js';
import { generateCli, generateHelp } from './generators/index.js';
import {
  cliError,
  extractOutputMode,
  failureEnvelope,
  renderCliOutput,
} from './output/cli-output.js';
import { getCwd, getRuntimeInfo } from './runtime/index.js';
import { getDenoGlobal } from './runtime/runtime-globals.js';

declare const __VERSION__: string;
const DEV_VERSION: string = typeof __VERSION__ !== 'undefined' ? __VERSION__ : '0.0.0';

export interface CliInvocationOptions {
  readonly packageVersion?: string;
  readonly cwd?: string;
}

interface ResolvedCliVersion {
  readonly label: string;
  readonly version: string;
  readonly devVersion: string;
}

function readPackageVersion(manifestPath: string): string | undefined {
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as { version?: unknown };
    return typeof parsed.version === 'string' && parsed.version.length > 0 ? parsed.version : undefined;
  } catch {
    return undefined;
  }
}

function findInstalledNextrushVersion(startDir: string): string | undefined {
  let current = resolve(startDir);
  for (;;) {
    const candidate = join(current, 'node_modules', 'nextrush', 'package.json');
    if (existsSync(candidate)) {
      const version = readPackageVersion(candidate);
      if (version !== undefined) return version;
    }
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

function resolveCliVersion(options?: CliInvocationOptions): ResolvedCliVersion {
  const explicit = options?.packageVersion ?? process.env.NEXTRUSH_FRAMEWORK_VERSION;
  if (explicit !== undefined && explicit.length > 0) {
    return {
      label: `nextrush v${explicit} (@nextrush/dev v${DEV_VERSION})`,
      version: explicit,
      devVersion: DEV_VERSION,
    };
  }
  const installed = findInstalledNextrushVersion(options?.cwd ?? getCwd());
  if (installed !== undefined) {
    return {
      label: `nextrush v${installed} (@nextrush/dev v${DEV_VERSION})`,
      version: installed,
      devVersion: DEV_VERSION,
    };
  }
  return {
    label: `@nextrush/dev v${DEV_VERSION}`,
    version: DEV_VERSION,
    devVersion: DEV_VERSION,
  };
}

function getCliArgs(): string[] {
  if ('Deno' in globalThis) {
    return [...getDenoGlobal().args];
  }

  return process.argv.slice(2);
}

const VALUE_FLAGS = new Set([
  '--body',
  '-b',
  '--header',
  '-H',
  '--entry',
  '-e',
  '--base',
  '--baseline',
  '--save',
  '--runtime',
  '--runs',
  '--port',
  '-p',
  '--host',
  '--out',
  '-o',
  '--output',
  '--filter',
  '--format',
  '--cwd',
  '--batch',
  '--bench',
  '--config',
  '--timeout',
  '--warmup',
  '--iterations',
  '--concurrency',
  '--method',
  '--path',
  '--query',
  '--cookie',
  '--max-steps',
  '--threshold',
  '--target',
  '--dir',
]);

function wantsHelpFlag(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') return false;
    if (arg === '--help' || arg === '-h') return true;
    if (VALUE_FLAGS.has(arg)) {
      i += 1;
    }
  }
  return false;
}

export { devCli } from './commands/dev-cli.js';

export async function cli(argv?: readonly string[], options?: CliInvocationOptions): Promise<number> {
  process.exitCode = 0;
  const args = argv !== undefined ? [...argv] : getCliArgs();
  const command = args[0];

  if (!command || command === '--help' || command === '-h') {
    printHelp(options);
    return 0;
  }

  if (command === '--version' || command === '-V') {
    printVersion(options);
    return 0;
  }

  const commandArgs = args.slice(1);
  const showHelp = wantsHelpFlag(commandArgs);

  switch (command) {
    case 'dev':
      if (showHelp) {
        devHelp();
      } else {
        await devCli(commandArgs);
      }
      break;

    case 'build':
      if (showHelp) {
        buildHelp();
      } else {
        await buildCli(commandArgs);
      }
      break;

    case 'generate':
    case 'g':
      if (showHelp) {
        generateHelp();
      } else {
        await generateCli(commandArgs);
      }
      break;

    case 'codemod':
      if (showHelp) {
        codemodHelp();
      } else {
        await codemodCli(commandArgs);
      }
      break;

    case 'inspect':
      if (showHelp) {
        inspectHelp();
      } else {
        await axCli('inspect', commandArgs);
      }
      break;

    case 'doctor':
      if (showHelp) {
        doctorHelp();
      } else {
        await doctorCli(commandArgs);
      }
      break;

    case 'bench':
      if (showHelp) {
        axHelp('benchmark');
      } else {
        await axCli('benchmark', commandArgs);
      }
      break;

    default: {
      if (isAxCommand(command)) {
        if (showHelp) {
          axHelp(command);
        } else {
          await axCli(command, commandArgs);
        }
        break;
      }
      const { plain } = extractOutputMode(commandArgs);
      const envelope = failureEnvelope(
        command,
        cliError('CLI_UNKNOWN_COMMAND', `Unknown command: ${command}`, {
          status: 400,
          fix: 'Run "nextrush --help" to list all available commands.',
        }),
      );
      const rendered = renderCliOutput(envelope, { plain });
      if (plain) {
        process.stderr.write(rendered);
      } else {
        process.stdout.write(rendered);
      }
      process.exitCode = 1;
      return 1;
    }
  }

  return typeof process.exitCode === 'number' ? process.exitCode : 0;
}

function printHelp(options?: CliInvocationOptions): void {
  const runtimeInfo = getRuntimeInfo();
  const ver = resolveCliVersion(options);
  const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
  const title = useColor ? '\x1b[36m⚡ NextRush CLI\x1b[0m' : '⚡ NextRush CLI';
  const runtimeLine = useColor
    ? `\x1b[90mRuntime: ${runtimeInfo.runtime} v${runtimeInfo.version}\x1b[0m`
    : `Runtime: ${runtimeInfo.runtime} v${runtimeInfo.version}`;

  console.log(`
${title} v${ver.version} (@nextrush/dev v${ver.devVersion})
${runtimeLine}

Usage: nextrush <command> [options]

Commands:
  dev          Start development server with auto-restart on file change
  build        Build for production with decorator metadata
  generate, g  Generate controller, service, middleware, guard, or route
  codemod      Run automated code transformations
  inspect      Inspect DI graph, route allocation plans, and boot checks
  doctor       Diagnose the app entry, or the workspace with --env
  tree         Print the app route and mount tree (JSON)
  routes       Print the app route list (JSON)
  middleware   Print the app middleware chain (JSON)
  explain      Explain how a METHOD and PATH resolve (JSON)
  context      Print the agent context report (JSON)
  request      Run a request through the app and trace it (JSON)
  batch        Run a steps file of expectations (JSON)
  snapshot     Print model/doctor snapshot or safe --jsonl probes (JSON)
  diff         Live working-tree diff against a git --base ref or two snapshots (JSON)
  check        Unified doctor, lockfile, --batch, and --bench receipt gate (JSON)
  benchmark    Statistical route benchmarking (--wire, --runs, --base, --baseline, --runtime)
  docs         Print capability contracts (JSON)
  search       Search capabilities and routes (JSON)
  schema       List emitted schema identifiers (JSON)
  agent-init   Print the agent workflow manifest (JSON)

Global Options:
  --help, -h       Show help
  --version, -V    Show version
  --plain          Render aligned human-readable tables instead of JSON

Quick Start & Agent Cheat Sheet:
  nextrush routes --plain                                   List all routes
  nextrush request /health --trace                          Trace a request in-memory
  nextrush snapshot --probe-get --jsonl | nextrush batch -  Auto-verify safe GET probes
  nextrush diff --base HEAD --plain                         Compare live working tree vs HEAD
  nextrush benchmark --runs 3 --save base.json --plain      Capture 3-process baseline
  nextrush benchmark --base HEAD --plain                    Statistical regression check vs HEAD
  nextrush check --base HEAD --bench --strict               Full pre-merge verification receipt

Examples:
  nextrush dev                    Start dev server
  nextrush build                  Build for production
  nextrush generate controller user
  nextrush codemod consolidate-imports src/**/*.ts

Run "nextrush <command> --help" for command-specific help.

Documentation: https://github.com/0xTanzim/nextRush/blob/main/apps/website/content/docs/guides/api-development/dev-tools.mdx
`);
}

function printVersion(options?: CliInvocationOptions): void {
  const runtimeInfo = getRuntimeInfo();
  const ver = resolveCliVersion(options);
  console.log(ver.label);
  console.log(`runtime: ${runtimeInfo.runtime} v${runtimeInfo.version}`);
}
