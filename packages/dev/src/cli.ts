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
import { exitProcess, getRuntimeInfo } from './runtime/index.js';
import { getDenoGlobal } from './runtime/runtime-globals.js';
import { error } from './utils/logger.js';

declare const __VERSION__: string;
const VERSION: string = typeof __VERSION__ !== 'undefined' ? __VERSION__ : '0.0.0';

function getCliArgs(): string[] {
  if ('Deno' in globalThis) {
    return [...getDenoGlobal().args];
  }

  return process.argv.slice(2);
}

export async function cli(argv?: readonly string[]): Promise<void> {
  const args = argv !== undefined ? [...argv] : getCliArgs();
  const command = args[0];

  if (!command || command === '--help' || command === '-h') {
    printHelp();
    return;
  }

  if (command === '--version' || command === '-V') {
    printVersion();
    return;
  }

  const commandArgs = args.slice(1);

  switch (command) {
    case 'dev':
      if (commandArgs.includes('--help') || commandArgs.includes('-h')) {
        devHelp();
      } else {
        await devCli(commandArgs);
      }
      break;

    case 'build':
      if (commandArgs.includes('--help') || commandArgs.includes('-h')) {
        buildHelp();
      } else {
        await buildCli(commandArgs);
      }
      break;

    case 'generate':
    case 'g':
      if (commandArgs.includes('--help') || commandArgs.includes('-h')) {
        generateHelp();
      } else {
        await generateCli(commandArgs);
      }
      break;

    case 'codemod':
      if (commandArgs.includes('--help') || commandArgs.includes('-h')) {
        codemodHelp();
      } else {
        await codemodCli(commandArgs);
      }
      break;

    case 'inspect':
      if (commandArgs.includes('--help') || commandArgs.includes('-h')) {
        inspectHelp();
      } else {
        await axCli('inspect', commandArgs);
      }
      break;

    case 'doctor':
      if (commandArgs.includes('--help') || commandArgs.includes('-h')) {
        doctorHelp();
      } else {
        await doctorCli(commandArgs);
      }
      break;

    default:
      if (isAxCommand(command)) {
        if (commandArgs.includes('--help') || commandArgs.includes('-h')) {
          axHelp(command);
        } else {
          await axCli(command, commandArgs);
        }
        break;
      }
      error(`Unknown command: ${command}`);
      error('Run "nextrush --help" for available commands.');
      exitProcess(1);
  }
}

function printHelp(): void {
  const runtimeInfo = getRuntimeInfo();

  console.log(`
\x1b[36m⚡ NextRush CLI\x1b[0m v${VERSION}
\x1b[90mRuntime: ${runtimeInfo.runtime} v${runtimeInfo.version}\x1b[0m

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
  snapshot     Print the model and doctor snapshot (JSON)
  diff         Guard the lockfile against a git ref (JSON)
  check        Strict doctor plus lockfile guard as a receipt gate (JSON)
  docs         Print capability contracts (JSON)
  search       Search capabilities and routes (JSON)
  schema       List emitted schema identifiers (JSON)
  agent-init   Print the agent workflow manifest (JSON)

Global Options:
  --help, -h       Show help
  --version, -V    Show version

Examples:
  nextrush dev                    Start dev server
  nextrush dev ./src/app.ts       Start with custom entry
  nextrush dev --port 4000        Start on port 4000

  nextrush build                  Build for production
  nextrush build --minify         Build with minification
  nextrush build --outDir dist    Build to custom directory

  nextrush generate controller user
  nextrush g s user-profile

  nextrush codemod consolidate-imports src/**/*.ts

Run "nextrush <command> --help" for command-specific help.

Documentation: https://github.com/0xTanzim/nextRush/blob/main/apps/website/content/docs/guides/dev-tools.mdx
`);
}

function printVersion(): void {
  const runtimeInfo = getRuntimeInfo();
  console.log(`nextrush v${VERSION}`);
  console.log(`runtime: ${runtimeInfo.runtime} v${runtimeInfo.version}`);
}

export { devCli as legacyDevCli };
