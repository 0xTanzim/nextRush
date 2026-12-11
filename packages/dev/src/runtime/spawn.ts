/* eslint-disable nextrush/no-runtime-identity-capability -- dev CLI runtime-specific process spawning (node/bun/deno binaries); platform optimization */
import { DevError, describeThrown } from '../errors.js';
import { detectRuntime, type Runtime } from './detect.js';
import { getCwd } from './fs.js';
import { getSwcNodeRegisterPath, getNodeChildProcess } from './node-modules.js';
import { getBunGlobal, getDenoGlobal } from './runtime-globals.js';

const memoizedRuntime: Runtime = detectRuntime();

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string>;
  stdio?: 'inherit' | 'pipe' | 'ignore';
}

export interface SpawnResult {
  kill: (signal?: string) => void;
  onExit: (callback: (code: number | null) => void) => void;
  onError: (callback: (error: Error) => void) => void;
}

export async function spawn(
  command: string,
  args: string[],
  options: SpawnOptions = {}
): Promise<SpawnResult> {
  switch (memoizedRuntime) {
    case 'bun':
      return spawnBun(command, args, options);
    case 'deno':
      return spawnDeno(command, args, options);
    case 'node':
    default:
      return spawnNode(command, args, options);
  }
}

async function spawnNode(
  command: string,
  args: string[],
  options: SpawnOptions
): Promise<SpawnResult> {
  const { spawn: nodeSpawn } = await getNodeChildProcess();

  const actualCommand = command === 'node' ? process.execPath : command;

  const child = nodeSpawn(actualCommand, args, {
    cwd: options.cwd ?? getCwd(),
    env: {
      ...(process.env as Record<string, string>),
      ...options.env,
    },
    stdio: options.stdio ?? 'inherit',
  });

  const exitCallbacks: ((code: number | null) => void)[] = [];
  const errorCallbacks: ((error: Error) => void)[] = [];

  child.on('exit', (code: number | null) => {
    exitCallbacks.forEach((cb) => { cb(code); });
  });

  child.on('error', (error: Error) => {
    errorCallbacks.forEach((cb) => { cb(error); });
  });

  return {
    kill: (signal = 'SIGTERM') => {
      child.kill(signal as NodeJS.Signals);
    },
    onExit: (callback) => {
      exitCallbacks.push(callback);
    },
    onError: (callback) => {
      errorCallbacks.push(callback);
    },
  };
}

function spawnBun(
  command: string,
  args: string[],
  options: SpawnOptions
): SpawnResult {
  const Bun = getBunGlobal();

  const proc = Bun.spawn([command, ...args], {
    cwd: options.cwd ?? getCwd(),
    env: {
      ...process.env,
      ...options.env,
    },
    stdio: [options.stdio ?? 'inherit', options.stdio ?? 'inherit', options.stdio ?? 'inherit'],
  });

  const exitCallbacks: ((code: number | null) => void)[] = [];
  const errorCallbacks: ((error: Error) => void)[] = [];

  proc.exited
    .then((code: number) => {
      exitCallbacks.forEach((cb) => {
        cb(code);
      });
    })
    .catch((error: unknown) => {
      const err = error instanceof Error ? error : new DevError('DEV_SPAWN_FAILED', describeThrown(error));
      errorCallbacks.forEach((cb) => {
        cb(err);
      });
    });

  return {
    kill: (signal = 'SIGTERM') => {
      proc.kill(signal === 'SIGTERM' ? 15 : 9);
    },
    onExit: (callback) => {
      exitCallbacks.push(callback);
    },
    onError: (callback) => {
      errorCallbacks.push(callback);
    },
  };
}

export function toDenoStdio(stdio: SpawnOptions['stdio']): 'inherit' | 'piped' | 'null' {
  switch (stdio) {
    case 'pipe':
      return 'piped';
    case 'ignore':
      return 'null';
    case 'inherit':
    default:
      return 'inherit';
  }
}

function spawnDeno(
  command: string,
  args: string[],
  options: SpawnOptions
): SpawnResult {
  const Deno = getDenoGlobal();
  const stdio = toDenoStdio(options.stdio);

  const proc = new Deno.Command(command, {
    args,
    cwd: options.cwd ?? Deno.cwd(),
    env: {
      ...Deno.env.toObject(),
      ...options.env,
    },
    stdin: stdio,
    stdout: stdio,
    stderr: stdio,
  }).spawn();

  const exitCallbacks: ((code: number | null) => void)[] = [];
  const errorCallbacks: ((error: Error) => void)[] = [];

  proc.status
    .then((status) => {
      exitCallbacks.forEach((cb) => {
        cb(status.code);
      });
    })
    .catch((error: unknown) => {
      const err = error instanceof Error ? error : new DevError('DEV_SPAWN_FAILED', describeThrown(error));
      errorCallbacks.forEach((cb) => {
        cb(err);
      });
    });

  return {
    kill: (signal = 'SIGTERM') => {
      proc.kill(signal);
    },
    onExit: (callback) => {
      exitCallbacks.push(callback);
    },
    onError: (callback) => {
      errorCallbacks.push(callback);
    },
  };
}

const DEFAULT_DENO_PERMISSIONS = ['--allow-net', '--allow-read', '--allow-env'];

export function validateDenoPermissions(permissions: string[]): void {
  for (const permission of permissions) {
    if (!permission.startsWith('--allow-') && !permission.startsWith('--deny-')) {
      throw new DevError(
        'DEV_INVALID_DENO_PERMISSION',
        `Invalid Deno permission "${permission}": must begin with "--allow-" or "--deny-".`,
        { status: 400 },
      );
    }
  }
}

function mergeDenoPermissions(configured: string[] | undefined): string[] {
  if (!configured || configured.length === 0) {
    return [...DEFAULT_DENO_PERMISSIONS];
  }
  return [...new Set([...DEFAULT_DENO_PERMISSIONS, ...configured])];
}

export function buildDevArgs(
  runtime: Runtime,
  entry: string,
  watchPaths: string[],
  inspect?: boolean,
  inspectPort?: number,
  denoPermissions?: string[],
  onWarnUnsupported?: () => void,
  denoEnvFile?: string
): { command: string; args: string[] } {
  switch (runtime) {
    case 'bun': {
      if (watchPaths.length > 0 && onWarnUnsupported) {
        onWarnUnsupported();
      }
      return {
        command: 'bun',
        args: ['--watch', ...(inspect ? [`--inspect=${String(inspectPort ?? 9229)}`] : []), entry],
      };
    }

    case 'deno': {
      const permissions = mergeDenoPermissions(denoPermissions);
      const watchArg = watchPaths.length > 0 ? `--watch=${watchPaths.join(',')}` : '--watch';
      return {
        command: 'deno',
        args: [
          'run',
          watchArg,
          '--unstable-sloppy-imports',
          ...permissions,
          ...(denoEnvFile ? [`--env-file=${denoEnvFile}`] : []),
          ...(inspect ? [`--inspect=${String(inspectPort ?? 9229)}`] : []),
          entry,
        ],
      };
    }

    case 'node':
    default: {
      const swcLoaderPath = getSwcNodeRegisterPath();
      const watchArgs =
        watchPaths.length > 0 ? watchPaths.map((p) => `--watch-path=${p}`) : ['--watch'];
      return {
        command: 'node',
        args: [
          '--import',
          swcLoaderPath,
          ...watchArgs,
          ...(inspect ? [`--inspect=${String(inspectPort ?? 9229)}`] : []),
          entry,
        ],
      };
    }
  }
}
