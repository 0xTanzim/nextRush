/* eslint-disable nextrush/no-runtime-identity-capability -- the dev CLI's own runtime detection helper; runtime identity is the subject here, not a capability gate */
/**
 * @nextrush/dev - Runtime Detection
 *
 * Detects the current JavaScript runtime environment.
 * Supports Node.js, Bun, and Deno.
 *
 * @packageDocumentation
 */

import { getDenoGlobal, getBunGlobal } from './runtime-globals.js';

export type Runtime = 'node' | 'bun' | 'deno';

export interface RuntimeInfo {
  runtime: Runtime;
  version: string;
  supportsTypeScript: boolean;
  supportsWatch: boolean;
  needsSwc: boolean;
}

/**
 * Detect the current JavaScript runtime
 *
 * Detection order:
 * 1. Bun (has `Bun` global)
 * 2. Deno (has `Deno` global)
 * 3. Node.js (default fallback)
 */
export function detectRuntime(): Runtime {
  if (typeof globalThis !== 'undefined' && 'Bun' in globalThis) {
    return 'bun';
  }

  if (typeof globalThis !== 'undefined' && 'Deno' in globalThis) {
    return 'deno';
  }

  return 'node';
}

/**
 * Get detailed runtime information
 */
export function getRuntimeInfo(): RuntimeInfo {
  const runtime = detectRuntime();

  switch (runtime) {
    case 'bun':
      return {
        runtime: 'bun',
        version: getBunVersion(),
        supportsTypeScript: true, // Bun has native TS support
        supportsWatch: true,
        needsSwc: false, // Bun handles decorators natively
      };

    case 'deno':
      return {
        runtime: 'deno',
        version: getDenoVersion(),
        supportsTypeScript: true, // Deno has native TS support
        supportsWatch: true,
        needsSwc: false, // Deno handles decorators with config
      };

    case 'node':
    default:
      return {
        runtime: 'node',
        version: getNodeVersion(),
        supportsTypeScript: false, // Node.js needs transpilation
        supportsWatch: true, // Node.js 22+ has --watch
        needsSwc: true, // Need SWC for decorator metadata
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

/**
 * Exit the process in a cross-runtime way
 */
export function exitProcess(code: number): never {
  const runtime = detectRuntime();

  if (runtime === 'deno') {
    getDenoGlobal().exit(code);
  }

  process.exit(code);
}

/**
 * Get an environment variable in a cross-runtime way
 */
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

/**
 * Register a process signal handler in a cross-runtime way
 */
export function onSignal(signal: string, handler: () => void): void {
  const runtime = detectRuntime();

  if (runtime === 'deno') {
    getDenoGlobal().addSignalListener(signal, handler);
    return;
  }

  process.on(signal, handler);
}
