import {
    detectRuntime,
    exitProcess,
    getCwd,
    getEnv,
    readFileSync,
    resolvePath,
    type Runtime,
} from '../runtime/index.js';
import { error } from '../utils/logger.js';

export const DEFAULT_DEV_PORT = 8080;

export function parsePositiveInteger(value: string | undefined, flag: string): number {
  const parsed = Number(value);

  if (!value || !Number.isInteger(parsed) || parsed <= 0) {
    error(`${flag} expects a positive integer.`);
    exitProcess(1);
  }

  return parsed;
}

export function resolveDevPort(explicitPort: number | undefined): number {
  if (explicitPort !== undefined) {
    return explicitPort;
  }

  const envPort = getEnv('PORT');
  if (!envPort) {
    return DEFAULT_DEV_PORT;
  }

  const parsed = Number(envPort);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_DEV_PORT;
}

export function detectProjectRuntime(cwd: string = getCwd()): Runtime {
  try {
    const pkgPath = resolvePath(cwd, 'package.json');
    const content = readFileSync(pkgPath);
    const pkg = JSON.parse(content) as Record<string, unknown>;
    const deps: Record<string, string> = {
      ...((pkg.dependencies as Record<string, string> | undefined) ?? {}),
      ...((pkg.devDependencies as Record<string, string> | undefined) ?? {}),
    };
    if (deps['@nextrush/adapter-bun']) return 'bun';
    if (deps['@nextrush/adapter-deno']) return 'deno';
  } catch (err) {
    void err;
  }
  return detectRuntime();
}
