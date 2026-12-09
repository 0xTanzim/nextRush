/* eslint-disable nextrush/no-runtime-identity-capability -- dev CLI runtime-specific dev-server spawn; platform optimization */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    buildDevArgs,
    detectRuntime,
    existsSync,
    exitProcess,
    getCwd,
    getRuntimeInfo,
    initFsSync,
    onSignal,
    resolvePath,
    spawn,
    type SpawnResult,
    validateDenoPermissions,
} from '../runtime/index.js';
import { findEntry, loadConfig, validateDecoratorConfig } from '../utils/config.js';
import { banner, clear, error, info, log, warn } from '../utils/logger.js';
import { detectProjectRuntime } from './dev-helpers.js';

export interface DevOptions {
  entry?: string;
  port?: number;
  inspect?: boolean;
  inspectPort?: number;
  env?: Record<string, string>;
  clearScreen?: boolean;
  watch?: string[];
  verbose?: boolean;
}

export async function dev(entry?: string, options: DevOptions = {}): Promise<SpawnResult> {
  await initFsSync();

  const resolvedEntry = entry ?? options.entry ?? findEntry();
  const port = options.port ?? (parseInt(process.env.PORT ?? '8080', 10) || 8080);
  const cwd = getCwd();

  if (options.clearScreen !== false) {
    clear();
  }

  const runtimeInfo = getRuntimeInfo();
  const cliRuntime = detectRuntime();

  const targetRuntime = detectProjectRuntime();

  banner('Dev Server');
  info('Runtime', `${runtimeInfo.runtime} v${runtimeInfo.version}`);
  info('Entry', resolvedEntry);
  info('Port', String(port));
  info('Local', `http://127.0.0.1:${String(port)}`);

  if (cliRuntime !== targetRuntime) {
    log(`ℹ Target runtime: ${targetRuntime} (detected from project adapter)`);
  }

  const entryPath = resolvePath(cwd, resolvedEntry);
  if (!existsSync(entryPath)) {
    error(`Entry file not found: ${resolvedEntry}`);
    error(`Looked in: ${entryPath}`);
    error('Hint: Create the file or set "main" in package.json to your entry point.');
    exitProcess(1);
  }

  const explicitWatchPaths = options.watch && options.watch.length > 0 ? options.watch : [];

  const watchDisplay =
    explicitWatchPaths.length > 0 ? explicitWatchPaths.join(', ') : 'imported files (auto)';
  info('Watching', watchDisplay);

  if (runtimeInfo.needsSwc) {
    log('Using SWC for TypeScript + decorator metadata support');

    const decoratorWarnings = validateDecoratorConfig();
    for (const w of decoratorWarnings) {
      error(w);
    }
  } else {
    log(`${runtimeInfo.runtime} has native TypeScript support`);
  }

  log('');

  const warnUnsupported =
    targetRuntime === 'bun' && explicitWatchPaths.length > 0
      ? () => {
          warn('Custom watch paths are not supported in Bun. Bun will watch all imported files instead.');
        }
      : undefined;

  const config = await loadConfig();
  const denoPermissions = config.dev?.deno?.permissions;
  if (denoPermissions && denoPermissions.length > 0) {
    try {
      validateDenoPermissions(denoPermissions);
    } catch (err) {
      error((err as Error).message);
      exitProcess(1);
    }
  }

  const env: Record<string, string> = {
    PORT: String(port),
    NODE_ENV: 'development',
    NODE_COMPILE_CACHE:
      process.env.NODE_COMPILE_CACHE ?? join(tmpdir(), 'nextrush-node-compile-cache'),
    ...options.env,
  };

  const nodeUsesWatchPath = targetRuntime === 'node' && explicitWatchPaths.length > 0;

  const denoEnvFile = targetRuntime === 'deno' && existsSync(resolvePath(cwd, '.env')) ? '.env' : undefined;

  const spawnWith = async (
    watchPathsForArgs: string[]
  ): Promise<{ child: SpawnResult; command: string }> => {
    const built = buildDevArgs(
      targetRuntime,
      resolvedEntry,
      watchPathsForArgs,
      options.inspect,
      options.inspectPort,
      denoPermissions,
      warnUnsupported,
      denoEnvFile
    );
    const spawned = await spawn(built.command, built.args, { cwd, env, stdio: 'inherit' });
    return { child: spawned, command: built.command };
  };

  const launchTime = Date.now();
  const first = await spawnWith(explicitWatchPaths);
  let child = first.child;
  const command = first.command;
  let watchPathFallbackDone = false;
  let shuttingDown = false;

  const wireHandlers = (c: SpawnResult): void => {
    c.onError((err) => {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        error(`Cannot start the dev server: "${command}" was not found on PATH.`);
        if (targetRuntime !== detectRuntime()) {
          error(
            `This project targets ${targetRuntime} (detected from its adapter dependency). ` +
              `Install ${targetRuntime}, or run the project under ${detectRuntime()}.`
          );
        }
        exitProcess(1);
      } else {
        error(`Process error: ${err.message}`);
      }
    });

    c.onExit((exitCode) => {
      if (shuttingDown) {
        exitProcess(0);
        return;
      }

      const diedFast = Date.now() - launchTime < 3000;
      if (nodeUsesWatchPath && !watchPathFallbackDone && diedFast && exitCode !== 0 && exitCode !== null) {
        watchPathFallbackDone = true;
        warn(
          '`--watch-path` appears unsupported on this platform/Node version; falling back to bare `--watch` (watching imported files).'
        );
        void spawnWith([]).then(({ child: retried }) => {
          child = retried;
          wireHandlers(retried);
        });
        return;
      }

      if (exitCode !== 0 && exitCode !== null) {
        error(`Dev process exited with code ${String(exitCode)}.`);
        exitProcess(exitCode);
      }
    });
  };

  wireHandlers(child);

  const cleanup = (): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    child.kill('SIGTERM');
    const force = setTimeout(() => {
      child.kill('SIGKILL');
      exitProcess(0);
    }, 3000);
    if (typeof (force as { unref?: () => void }).unref === 'function') {
      (force as { unref: () => void }).unref();
    }
  };

  onSignal('SIGINT', cleanup);
  onSignal('SIGTERM', cleanup);

  return child;
}
