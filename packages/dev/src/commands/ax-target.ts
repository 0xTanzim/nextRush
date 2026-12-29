import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bootstrapModuleClass } from '../app-entry/bootstrap-module.js';
import { importFromEntry } from '../app-entry/import-from-entry.js';
import { loadAppEntry, type LoadedAppEntry } from '../app-entry/load-app-entry.js';
import { cliError, toCliErrorEnvelope, type CliErrorEnvelope } from '../output/cli-output.js';
import { captureStdoutLines, type CapturedRun } from '../output/stdout-capture.js';
import { fail, type AxOutcome } from './ax-result.js';
import { isRecord } from '../utils/guards.js';

export const DEFAULT_ENTRY = 'src/index.ts';

const DEFAULT_ENTRY_CANDIDATES = ['src/app.ts', 'src/index.ts', 'src/app.js', 'src/index.js'] as const;

export function resolveDefaultEntry(cwd: string): string {
  for (const candidate of DEFAULT_ENTRY_CANDIDATES) {
    if (existsSync(resolve(cwd, candidate))) return candidate;
  }
  return DEFAULT_ENTRY;
}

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
  readonly inspectCompiledIR?: AxFunction;
  readonly inspectCompiledIRReport?: AxFunction;
  readonly benchmark?: AxFunction;
  readonly compareBenchmarks?: AxFunction;
  readonly validateBenchmarkReport?: AxFunction;
  readonly aggregateProcessRuns?: AxFunction;
  readonly CAPABILITIES: unknown;
}

export type ApplicationOrigin = 'application' | 'registered' | 'module' | 'factory';

export interface InspectableApplication {
  readonly inspect: () => unknown;
}

export interface AxTarget {
  readonly absEntry: string;
  readonly app: unknown;
  readonly origin: ApplicationOrigin;
  readonly inspectable?: InspectableApplication;
  readonly ax: CoreAx;
  readonly loaded: LoadedAppEntry;
  readonly dispose: () => Promise<void>;
}

interface ResolvedApplication {
  readonly app: unknown;
  readonly origin: ApplicationOrigin;
  readonly inspectable?: InspectableApplication;
  readonly dispose: () => Promise<unknown>;
}

interface RegisteredLike {
  readonly application: unknown;
  readonly inspect?: () => unknown;
  readonly shutdown: () => Promise<unknown>;
}

const noop = (): Promise<void> => Promise.resolve();

function isInspectableApplication(value: unknown): value is InspectableApplication {
  return isRecord(value) && typeof value.inspect === 'function';
}

function isRegisteredApplication(value: unknown): value is RegisteredLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'application' in value &&
    'graph' in value &&
    'compiled' in value &&
    'shutdown' in value &&
    typeof value.shutdown === 'function' &&
    isCoreApplication(value.application)
  );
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

function pickDirectApplication(loaded: LoadedAppEntry): unknown {
  const direct = [loaded.captured, loaded.exports.app, loaded.exports.default].find(isCoreApplication);
  if (direct !== undefined) return direct;
  const named = Object.values(loaded.exports).filter(isCoreApplication);
  return named.length === 1 ? named[0] : undefined;
}

function isClassConstructor(value: unknown): boolean {
  return typeof value === 'function' && /^class[\s{]/.test(Function.prototype.toString.call(value));
}

function isZeroArgFactory(value: unknown): value is () => unknown {
  return typeof value === 'function' && !isClassConstructor(value) && value.length === 0;
}

function registeredTarget(candidate: RegisteredLike): ResolvedApplication {
  return {
    app: candidate.application,
    origin: 'registered',
    ...(isInspectableApplication(candidate) ? { inspectable: candidate } : {}),
    dispose: () => candidate.shutdown(),
  };
}

async function resolveApplication(absEntry: string, loaded: LoadedAppEntry): Promise<ResolvedApplication | undefined> {
  const direct = pickDirectApplication(loaded);
  if (direct !== undefined) return { app: direct, origin: 'application', dispose: noop };

  for (const candidate of Object.values(loaded.exports)) {
    if (isRegisteredApplication(candidate)) {
      return registeredTarget(candidate);
    }
  }

  for (const candidate of Object.values(loaded.exports)) {
    if (!isClassConstructor(candidate)) continue;
    const booted = await bootstrapModuleClass(absEntry, candidate);
    if (booted !== undefined) {
      return {
        app: booted.app,
        origin: 'module',
        ...(isInspectableApplication(booted.registered) ? { inspectable: booted.registered } : {}),
        dispose: booted.shutdown,
      };
    }
  }

  for (const candidate of [loaded.exports.default, loaded.exports.app]) {
    if (!isZeroArgFactory(candidate)) continue;
    const made: unknown = await candidate();
    if (isCoreApplication(made)) return { app: made, origin: 'factory', dispose: noop };
    if (isRegisteredApplication(made)) return registeredTarget(made);
  }
  return undefined;
}

function shutdownErrorMessages(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((err: unknown) => toCliErrorEnvelope(err).message);
}

async function disposeCaptured(dispose: () => Promise<unknown>): Promise<void> {
  const { value, lines } = await captureStdoutLines(dispose);
  for (const line of lines) {
    process.stderr.write(`${line}\n`);
  }
  for (const message of shutdownErrorMessages(value)) {
    process.stderr.write(`shutdown error: ${message}\n`);
  }
}

const CORE_AX_SPECIFIERS = ['@nextrush/ax', 'nextrush/ax'] as const;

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
    return cliError('NR_CORE_AX_UNAVAILABLE', toCliErrorEnvelope(loaded.error).message, {
      status: 500,
      fix: 'Install `@nextrush/ax` (or `nextrush` with the optional `@nextrush/ax` peer) in the project that owns the entry file.',
    });
  }
  const ax = loaded.value;
  if (!isCoreAx(ax)) {
    return cliError('NR_CORE_AX_UNAVAILABLE', '@nextrush/ax does not expose the AX contract', {
      status: 500,
      fix: 'Upgrade `@nextrush/ax` so it exports the AX query and runtime functions.',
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
    return cliError('NR_ENTRY_LOAD_FAILED', toCliErrorEnvelope(err).message, {
      status: 500,
      fix: 'Fix the import-time error in the entry file. The entry must be importable without binding a port.',
    });
  }

  let bootstrap: CapturedRun<ResolvedApplication | undefined>;
  try {
    bootstrap = await captureStdoutLines(() => resolveApplication(absEntry, loaded));
  } catch (err) {
    return cliError('NR_ENTRY_LOAD_FAILED', toCliErrorEnvelope(err).message, {
      status: 500,
      fix: 'Fix the bootstrap error in the entry or its module providers. Static inspection must not need live services.',
    });
  }
  const resolved = bootstrap.value;
  if (resolved === undefined) {
    return cliError('NR_ENTRY_NOT_APPLICATION', `Entry "${entry}" does not export an Application`, {
      status: 422,
      fix: 'Export a functional app (`export const app = createApp()`), a @Module class, or a zero-arg factory returning an app.',
    });
  }

  const ax = await loadCoreAx(absEntry);
  if (isCliError(ax)) {
    await disposeCaptured(resolved.dispose);
    return ax;
  }
  return {
    absEntry,
    app: resolved.app,
    origin: resolved.origin,
    ...(resolved.inspectable === undefined ? {} : { inspectable: resolved.inspectable }),
    ax,
    loaded: { ...loaded, logs: [...loaded.logs, ...bootstrap.lines] },
    dispose: () => disposeCaptured(resolved.dispose),
  };
}

export async function withAxTarget(
  command: string,
  entry: string,
  cwd: string,
  use: (target: AxTarget) => Promise<AxOutcome>,
): Promise<AxOutcome> {
  const target = await loadAxTarget(entry, cwd);
  if (isCliError(target)) return fail(command, target);
  try {
    return await use(target);
  } finally {
    await target.dispose();
  }
}

export function workspaceAnchor(cwd: string): string {
  return join(cwd, 'index.ts');
}
