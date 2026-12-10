import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { importFromEntry } from '../app-entry/import-from-entry.js';
import { loadAppEntry, type LoadedAppEntry } from '../app-entry/load-app-entry.js';
import { cliError, toErrorEnvelope, type CliErrorEnvelope } from '../output/cli-output.js';

export const DEFAULT_ENTRY = 'src/index.ts';

export type AxFunction = (...args: unknown[]) => unknown;

export interface CoreAx {
  readonly tree: AxFunction;
  readonly middleware: AxFunction;
  readonly explain: AxFunction;
  readonly context: AxFunction;
  readonly doctor: AxFunction;
  readonly inspect: AxFunction;
  readonly snapshot: AxFunction;
  readonly trace: AxFunction;
  readonly batch: AxFunction;
  readonly createReceipt: AxFunction;
  readonly CAPABILITIES: unknown;
}

export interface AxTarget {
  readonly absEntry: string;
  readonly app: unknown;
  readonly ax: CoreAx;
  readonly loaded: LoadedAppEntry;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function isAxFunction(value: unknown): value is AxFunction {
  return typeof value === 'function';
}

export function isCoreAx(value: unknown): value is CoreAx {
  return (
    isRecord(value) &&
    isAxFunction(value.tree) &&
    isAxFunction(value.middleware) &&
    isAxFunction(value.explain) &&
    isAxFunction(value.context) &&
    isAxFunction(value.doctor) &&
    isAxFunction(value.inspect) &&
    isAxFunction(value.snapshot) &&
    isAxFunction(value.trace) &&
    isAxFunction(value.batch) &&
    isAxFunction(value.createReceipt) &&
    Array.isArray(value.CAPABILITIES)
  );
}

export function isCoreApplication(value: unknown): boolean {
  return isRecord(value) && typeof value.use === 'function' && typeof value.callback === 'function';
}

export function pickApplication(loaded: LoadedAppEntry): unknown {
  const candidates = [loaded.captured, loaded.exports.app, loaded.exports.default];
  return candidates.find(isCoreApplication);
}

const CORE_AX_SPECIFIERS = ['nextrush/ax', '@nextrush/core/ax'] as const;

type FirstImport = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown };

async function importFirstAvailable(fromFile: string, specifiers: readonly string[]): Promise<FirstImport> {
  let error: unknown = new Error('no AX specifier was attempted');
  for (const specifier of specifiers) {
    try {
      return { ok: true, value: await importFromEntry<unknown>(fromFile, specifier) };
    } catch (err) {
      error = err;
    }
  }
  return { ok: false, error };
}

export async function loadCoreAx(fromFile: string): Promise<CoreAx | CliErrorEnvelope> {
  const loaded = await importFirstAvailable(fromFile, CORE_AX_SPECIFIERS);
  if (!loaded.ok) {
    return cliError('NR_CORE_AX_UNAVAILABLE', toErrorEnvelope(loaded.error).message, {
      status: 500,
      fix: 'Install nextrush (or @nextrush/core) in the project that owns the entry file.',
    });
  }
  const ax = loaded.value;
  if (!isCoreAx(ax)) {
    return cliError('NR_CORE_AX_UNAVAILABLE', '@nextrush/core/ax does not expose the AX contract', {
      status: 500,
      fix: 'Upgrade @nextrush/core so that @nextrush/core/ax exports the AX query and runtime functions.',
    });
  }
  return ax;
}

export function isCliError(value: unknown): value is CliErrorEnvelope {
  return isRecord(value) && value.schema === 'nextrush.error.v1';
}

export async function loadAxTarget(entry: string, cwd: string): Promise<AxTarget | CliErrorEnvelope> {
  const absEntry = resolve(cwd, entry);
  if (!existsSync(absEntry)) {
    return cliError('NR_ENTRY_NOT_FOUND', `Entry not found: ${entry}`, {
      status: 404,
      fix: 'Pass the app entry path, or create src/index.ts that exports `app`.',
    });
  }

  let loaded: LoadedAppEntry;
  try {
    loaded = await loadAppEntry(absEntry);
  } catch (err) {
    return cliError('NR_ENTRY_LOAD_FAILED', toErrorEnvelope(err).message, {
      status: 500,
      fix: 'Fix the import-time error in the entry file. The entry must be importable without binding a port.',
    });
  }

  const app = pickApplication(loaded);
  if (app === undefined) {
    return cliError('NR_ENTRY_NOT_APPLICATION', `Entry "${entry}" does not export an Application`, {
      status: 422,
      fix: 'Export a functional app: `export const app = createApp()`, or call serve(app) at top level.',
    });
  }

  const ax = await loadCoreAx(absEntry);
  if (isCliError(ax)) return ax;
  return { absEntry, app, ax, loaded };
}

export function workspaceAnchor(cwd: string): string {
  return join(cwd, 'index.ts');
}
