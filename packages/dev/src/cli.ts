/**
 * @nextrush/dev - CLI Entry Point
 *
 * Unified CLI for NextRush development and build tools.
 *
 * Commands:
 * - nextrush dev      - Start development server
 * - nextrush build    - Build for production
 * - nextrush generate - Generate controllers, services, middleware, guards, routes
 *
 * @packageDocumentation
 */

import {
  buildCli,
  buildHelp,
  codemodCli,
  codemodHelp,
  devCli,
  devHelp,
  inspectCli,
  inspectHelp,
} from './commands/index.js';
import { generateCli, generateHelp } from './generators/index.js';
import { exitProcess, getRuntimeInfo } from './runtime/index.js';
import { getDenoGlobal } from './runtime/runtime-globals.js';
import { error } from './utils/logger.js';

// Version injected at build time via tsdown define
declare const __VERSION__: string;
const VERSION: string = typeof __VERSION__ !== 'undefined' ? __VERSION__ : '0.0.0';

/**
 * Get CLI arguments in a cross-runtime way
 */
function getCliArgs(): string[] {
  if ('Deno' in globalThis) {
    return [...getDenoGlobal().args];
  }

  // Node.js and Bun both use process.argv
  return process.argv.slice(2);
}

/**
 * Main CLI entry point
 *
 * Async: the returned promise settles once the routed command's async work has
 * completed (dev server exited, build/generate/codemod finished), so the bin
 * wrapper and the `nextrush` launcher never exit over in-flight work (issue #40).
 */
export async function cli(): Promise<void> {
  const args = getCliArgs();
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
        await inspectCli(commandArgs);
      }
      break;

    default:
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

// Legacy CLI support (for nextrush-dev command)
export { devCli as legacyDevCli };
