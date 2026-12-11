import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { captureStdoutLines } from '../output/stdout-capture.js';

const AX_CAPTURE = Symbol.for('nextrush.ax.capture');
const TS_HOOKS_INSTALLED = Symbol.for('nextrush.dev.tsEntryHooksInstalled');
const TS_ENTRY_EXT = /\.(?:ts|tsx|mts|cts)$/i;

export interface LoadedAppEntry {
  readonly exports: Readonly<Record<string, unknown>>;
  readonly captured: unknown;
  readonly logs: readonly string[];
}

type CaptureSlots = Record<symbol, unknown>;

type RegisterHooksFn = (hooks: { resolve: unknown; load: unknown }) => void;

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

async function ensureTsEntryHooks(absPath: string): Promise<void> {
  if (!TS_ENTRY_EXT.test(absPath)) return;
  if ('Deno' in globalThis || 'Bun' in globalThis) return;
  const slots = globalThis as unknown as CaptureSlots;
  if (slots[TS_HOOKS_INSTALLED] === true) return;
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
    slots[TS_HOOKS_INSTALLED] = true;
  }
}

function serverStub(): { close: () => Promise<void> } {
  return { close: () => Promise.resolve() };
}

export async function loadAppEntry(absPath: string): Promise<LoadedAppEntry> {
  await ensureTsEntryHooks(absPath);

  const slots = globalThis as unknown as CaptureSlots;
  const hadPrevious = Object.prototype.hasOwnProperty.call(slots, AX_CAPTURE);
  const previous = slots[AX_CAPTURE];

  const capture: { target: unknown; hit: boolean } = { target: undefined, hit: false };
  slots[AX_CAPTURE] = (target: unknown) => {
    if (!capture.hit) {
      capture.target = target;
      capture.hit = true;
    }
    return serverStub();
  };

  try {
    const run = await captureStdoutLines(
      (): Promise<Readonly<Record<string, unknown>>> => import(pathToFileURL(absPath).href),
    );
    return {
      exports: run.value,
      captured: capture.hit ? capture.target : undefined,
      logs: run.lines,
    };
  } finally {
    if (hadPrevious) {
      slots[AX_CAPTURE] = previous;
    } else {
      Reflect.deleteProperty(slots, AX_CAPTURE);
    }
  }
}
