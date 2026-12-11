/* eslint-disable nextrush/no-runtime-identity-capability -- dev CLI runtime-specific filesystem APIs (Deno/Bun/Node differ); platform optimization, not a request-path capability decision */
import { DevError } from '../errors.js';
import { detectRuntime, type Runtime } from './detect.js';
import { getDenoGlobal } from './runtime-globals.js';
import { NODE_PATH, getNodeFsPromises, getNodeModule, getNodePath } from './node-modules.js';

const runtime: Runtime = detectRuntime();

let cachedFs: typeof import('node:fs') | null = null;

let cachedPath: typeof import('node:path') | null = null;

function initPathSync(): void {
  if (cachedPath || runtime === 'deno') return;

  if (runtime === 'bun' && typeof require === 'function') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- see comment above
      cachedPath = require(NODE_PATH) as typeof import('node:path');
    } catch (err) {
      void err;
    }
  }
}

function getFsSync(): typeof import('node:fs') {
  if (cachedFs) return cachedFs;

  if (runtime === 'bun' && typeof require === 'function') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- see initPathSync's comment
    cachedFs = require('node:fs') as typeof import('node:fs');
    return cachedFs;
  }

  throw new DevError(
    'DEV_FS_NOT_INITIALIZED',
    'Sync fs operations require initialization. Call initFsSync() first or use async methods.',
  );
}

export async function initFsSync(): Promise<void> {
  cachedPath ??= await getNodePath();

 // Deno uses Deno.* for fs; only node:path is needed above.

  cachedFs ??= await (async (): Promise<typeof import('node:fs')> => {
    const nodeModule = await getNodeModule();
    const require = nodeModule.createRequire(import.meta.url);
    return require('node:fs') as typeof import('node:fs');
  })();
}

initPathSync();

export async function exists(path: string): Promise<boolean> {
  if (runtime === 'deno') {
    return getDenoGlobal()
      .stat(path)
      .then(() => true)
      .catch(() => false);
  }

  const fs = await getNodeFsPromises();
  return fs
    .access(path)
    .then(() => true)
    .catch(() => false);
}

export function existsSync(path: string): boolean {
  if (runtime === 'deno') {
    try {
      getDenoGlobal().statSync(path);
      return true;
    } catch {
      return false;
    }
  }

  try {
    const fs = getFsSync();
    fs.accessSync(path);
    return true;
  } catch {
    return false;
  }
}

export async function readFile(path: string): Promise<string> {
  if (runtime === 'deno') {
    return getDenoGlobal().readTextFile(path);
  }

  const fs = await getNodeFsPromises();
  return fs.readFile(path, 'utf-8');
}

export function readFileSync(path: string): string {
  if (runtime === 'deno') {
    return getDenoGlobal().readTextFileSync(path);
  }

  const fs = getFsSync();
  return fs.readFileSync(path, 'utf-8');
}

export function getCwd(): string {
  if (runtime === 'deno') {
    return getDenoGlobal().cwd();
  }

  return process.cwd();
}

export async function writeFile(path: string, content: string): Promise<void> {
  if (runtime === 'deno') {
    await getDenoGlobal().writeTextFile(path, content);
    return;
  }

  const fs = await getNodeFsPromises();
  await fs.writeFile(path, content, 'utf-8');
}

export async function mkdir(path: string): Promise<void> {
  if (runtime === 'deno') {
    await getDenoGlobal().mkdir(path, { recursive: true });
    return;
  }

  const fs = await getNodeFsPromises();
  await fs.mkdir(path, { recursive: true });
}

export function resolvePath(...paths: string[]): string {
  if (cachedPath) {
    return cachedPath.resolve(...paths);
  }

  const base = getCwd();
  const segments = [base, ...paths];
  return segments.map((segment) => segment.replace(/\\/g, '/')).join('/').replace(/\/+/g, '/');
}

export function joinPath(...paths: string[]): string {
  if (cachedPath) {
    return cachedPath.join(...paths);
  }

  return paths.join('/').replace(/\/+/g, '/');
}
