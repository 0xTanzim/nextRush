import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerAxCaptureProvider, type AxCaptureFn } from '@nextrush/runtime/core';
import { captureStdoutLines } from '../output/stdout-capture.js';

const TS_ENTRY_EXT = /\.(?:ts|tsx|mts|cts)$/i;

export type { AxCaptureFn };

export interface LoadAppEntryOptions {
  readonly capture?: AxCaptureFn;
}

export interface LoadedAppEntry {
  readonly exports: Readonly<Record<string, unknown>>;
  readonly captured: unknown;
  readonly logs: readonly string[];
}

type RegisterHooksFn = (hooks: { resolve: unknown; load: unknown }) => void;

const axCaptureStorage = new AsyncLocalStorage<AxCaptureFn>();
registerAxCaptureProvider(() => axCaptureStorage.getStore());
let tsHooksPromise: Promise<void> | undefined;

export function getActiveAxCapture(): AxCaptureFn | undefined {
  return axCaptureStorage.getStore();
}

function resolveSwcHooksPath(): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, 'loaders/swc-hooks.mjs'),
    resolve(here, '../loaders/swc-hooks.mjs'),
    resolve(here, '../../dist/loaders/swc-hooks.mjs'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

async function installTsEntryHooks(): Promise<void> {
  const nodeModule = (await import('node:module')) as { registerHooks?: RegisterHooksFn };
  if (typeof nodeModule.registerHooks !== 'function') return;
  const hooksPath = resolveSwcHooksPath();
  if (hooksPath === undefined) return;
  const hooks = (await import(pathToFileURL(hooksPath).href)) as {
    readonly resolveSync?: unknown;
    readonly loadSync?: unknown;
  };
  if (typeof hooks.resolveSync === 'function' && typeof hooks.loadSync === 'function') {
    nodeModule.registerHooks({ resolve: hooks.resolveSync, load: hooks.loadSync });
  }
}

async function ensureTsEntryHooks(absPath: string): Promise<void> {
  if (!TS_ENTRY_EXT.test(absPath)) return;
  if ('Deno' in globalThis || 'Bun' in globalThis) return;
  // Single-flight promise assigned synchronously before awaiting; cleared on rejection so transient errors can retry.
  tsHooksPromise ??= installTsEntryHooks().catch((err: unknown) => {
    tsHooksPromise = undefined;
    throw err;
  });
  await tsHooksPromise;
}

function serverStub(): { close: () => Promise<void> } {
  return { close: () => Promise.resolve() };
}

export async function loadAppEntry(
  absPath: string,
  options?: LoadAppEntryOptions,
): Promise<LoadedAppEntry> {
  await ensureTsEntryHooks(absPath);

  const capture: { target: unknown; hit: boolean } = { target: undefined, hit: false };
  const captureFn: AxCaptureFn = (target: unknown) => {
    if (!capture.hit) {
      capture.target = target;
      capture.hit = true;
    }
    if (options?.capture !== undefined) {
      return options.capture(target) ?? serverStub();
    }
    return serverStub();
  };

  const run = await axCaptureStorage.run(captureFn, () =>
    captureStdoutLines(
      (): Promise<Readonly<Record<string, unknown>>> => import(pathToFileURL(absPath).href),
    ),
  );
  return {
    exports: run.value,
    captured: capture.hit ? capture.target : undefined,
    logs: run.lines,
  };
}
