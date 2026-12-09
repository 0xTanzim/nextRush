/* eslint-disable nextrush/no-runtime-identity-capability -- the dev CLI's own runtime detection helper; runtime identity is the subject here, not a capability gate */
import { getDenoGlobal, getBunGlobal } from './runtime-globals.js';

export type Runtime = 'node' | 'bun' | 'deno';

export interface RuntimeInfo {
  runtime: Runtime;
  version: string;
  supportsTypeScript: boolean;
  supportsWatch: boolean;
  needsSwc: boolean;
}

export function detectRuntime(): Runtime {
  if (typeof globalThis !== 'undefined' && 'Bun' in globalThis) {
    return 'bun';
  }

  if (typeof globalThis !== 'undefined' && 'Deno' in globalThis) {
    return 'deno';
  }

  return 'node';
}

export function getRuntimeInfo(): RuntimeInfo {
  const runtime = detectRuntime();

  switch (runtime) {
    case 'bun':
      return {
        runtime: 'bun',
        version: getBunVersion(),
        supportsTypeScript: true,
        supportsWatch: true,
        needsSwc: false,
      };

    case 'deno':
      return {
        runtime: 'deno',
        version: getDenoVersion(),
        supportsTypeScript: true,
        supportsWatch: true,
        needsSwc: false,
      };

    case 'node':
    default:
      return {
        runtime: 'node',
        version: getNodeVersion(),
        supportsTypeScript: false,
        supportsWatch: true,
        needsSwc: true,
      };
  }
}

export function isNode(): boolean {
  return detectRuntime() === 'node';
}

export function isBun(): boolean {
  return detectRuntime() === 'bun';
}

export function isDeno(): boolean {
  return detectRuntime() === 'deno';
}

export function getRuntimeExecutable(): string {
  const runtime = detectRuntime();

  switch (runtime) {
    case 'bun':
      return 'bun';
    case 'deno':
      return 'deno';
    case 'node':
    default:
      return 'node';
  }
}

function getNodeVersion(): string {
  try {
    return process.version.replace('v', '');
  } catch {
    return 'unknown';
  }
}

function getBunVersion(): string {
  try {
    return getBunGlobal().version;
  } catch {
    return 'unknown';
  }
}

function getDenoVersion(): string {
  try {
    return getDenoGlobal().version.deno;
  } catch {
    return 'unknown';
  }
}

export function exitProcess(code: number): never {
  const runtime = detectRuntime();

  if (runtime === 'deno') {
    getDenoGlobal().exit(code);
  }

  process.exit(code);
}

export function getEnv(name: string): string | undefined {
  const runtime = detectRuntime();

  if (runtime === 'deno') {
    try {
      return getDenoGlobal().env.get(name);
    } catch {
      return undefined;
    }
  }

  return process.env[name];
}

export function onSignal(signal: string, handler: () => void): void {
  const runtime = detectRuntime();

  if (runtime === 'deno') {
    getDenoGlobal().addSignalListener(signal, handler);
    return;
  }

  process.on(signal, handler);
}
