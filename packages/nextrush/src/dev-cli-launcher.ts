import { describeThrown, NextRushError } from '@nextrush/errors';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface DevCliModule {
  readonly cli: (
    argv?: string[],
    options?: { readonly packageVersion?: string; readonly cwd?: string },
  ) => Promise<number | void | undefined> | number | void | undefined;
}

export type LauncherPackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export interface DevCliLauncherDeps {
  readonly importDevCli?: () => Promise<DevCliModule>;
  readonly detectPackageManager?: () => LauncherPackageManager | null;
  readonly writeError?: (message: string) => void;
  /**
   * Directory `@nextrush/dev` must resolve relative to — the CONSUMING app's own directory,
   * never this package's. Defaults to `process.cwd()` at the real call site. A bare
   * `import('@nextrush/dev')` from inside this file would resolve against `nextrush`'s own
   * `node_modules`, which deliberately never has `@nextrush/dev` linked (ADR-0013) — so every
   * consumer, regardless of what THEY have installed, would see "not installed." See ADR-0013
   * addendum and the regression test covering this.
   */
  readonly baseDir?: string;
}

const MISSING_DEV_TOOLKIT_PATTERN = /Cannot find (?:module|package) ['"]@nextrush\/dev['"]/;

export function isMissingDevToolkitError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : describeThrown(err);
  return MISSING_DEV_TOOLKIT_PATTERN.test(message);
}

export function installCommand(pm: LauncherPackageManager | null): string {
  switch (pm) {
    case 'pnpm':
      return 'pnpm add -D @nextrush/dev';
    case 'yarn':
      return 'yarn add -D @nextrush/dev';
    case 'bun':
      return 'bun add -d @nextrush/dev';
    case 'npm':
      return 'npm install -D @nextrush/dev';
    default:
      return 'install @nextrush/dev as a dev dependency (e.g. `npm install -D @nextrush/dev`)';
  }
}

function runHint(pm: LauncherPackageManager | null, attemptedArgv: readonly string[]): string {
  const prefix = pm === 'npm' ? 'npx' : (pm ?? '');
  return [prefix, 'nextrush', ...attemptedArgv].filter(Boolean).join(' ');
}

export function buildMissingToolkitMessage(
  pm: LauncherPackageManager | null,
  attemptedArgv: readonly string[] = []
): string {
  const lines = [
    'The NextRush Development Toolkit (@nextrush/dev) is not installed in this project.',
    '',
    'Install it:',
    `  ${installCommand(pm)}`,
    '',
    'It provides the hot-reload dev server, production builds, and code generators ' +
      '(nextrush dev / build / generate).',
  ];
  const hint = runHint(pm, attemptedArgv);
  if (attemptedArgv.length > 0) {
    lines.push('', 'Then run:', `  ${hint}`);
  }
  return lines.join('\n');
}

function detectPackageManagerFromEnv(): LauncherPackageManager | null {
  const userAgent = process.env.npm_config_user_agent ?? '';
  if (userAgent.startsWith('pnpm')) return 'pnpm';
  if (userAgent.startsWith('yarn')) return 'yarn';
  // capability-exempt: 'bun' here identifies a PACKAGE MANAGER (npm/pnpm/yarn/bun), not a NextRush
  // JS-runtime capability — this never branches on which runtime is executing (mirrors
  // create-nextrush's detectPackageManager()).
  if (userAgent.startsWith('bun')) return 'bun';
  if (userAgent.startsWith('npm')) return 'npm';
  return null;
}

async function importDevCliModule(baseDir: string): Promise<DevCliModule> {
  // Resolve relative to `baseDir` (the consuming app's own directory), never this file's own
  // location — a bare `import('@nextrush/dev')` here would resolve against `nextrush`'s own
  // node_modules, which never has `@nextrush/dev` linked by design (see DevCliLauncherDeps.baseDir).
  //
  // Neither `createRequire(baseDir).resolve()` (CJS-only — `@nextrush/dev`'s `exports` map has no
  // `require` condition, per the repo's ESM-only rule) nor `import.meta.resolve(specifier, parent)`
  // (the `parent` override is unreliable across Node versions — verified empirically: it silently
  // resolves against THIS file's own URL instead of `parent` on the Node version this was built
  // against) can do this correctly. Reading the target package's own `package.json` `exports` map
  // directly is the same information Node's resolver would use, without either broken path.
  const manifestPath = path.join(baseDir, 'node_modules', '@nextrush', 'dev', 'package.json');
  let manifestContents: string;
  try {
    manifestContents = await readFile(manifestPath, 'utf8');
  } catch {
    throw new NextRushError(`Cannot find package '@nextrush/dev' imported from ${baseDir}`, {
      code: 'DEV_TOOLKIT_NOT_FOUND',
      status: 500,
    });
  }

  const manifest = JSON.parse(manifestContents) as { exports?: { '.'?: { import?: string } } };
  const entryRelativePath = manifest.exports?.['.']?.import;
  if (!entryRelativePath) {
    throw new NextRushError(
      `@nextrush/dev's package.json at ${manifestPath} has no "exports['.'].import" entry`,
      { code: 'DEV_TOOLKIT_INVALID_MANIFEST', status: 500 }
    );
  }

  const packageDir = path.dirname(manifestPath);
  const entryAbsolutePath = path.join(packageDir, entryRelativePath);
  return (await import(pathToFileURL(entryAbsolutePath).href)) as DevCliModule;
}

function defaultWriteError(message: string): void {
  process.stderr.write(`${message}\n`);
}

async function readOwnPackageVersion(): Promise<string | undefined> {
  try {
    const raw = await readFile(new URL('../package.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === 'string' && parsed.version.length > 0 ? parsed.version : undefined;
  } catch {
    return undefined;
  }
}

export async function runDevCliLauncher(argv: string[], deps: DevCliLauncherDeps = {}): Promise<number> {
  const baseDir = deps.baseDir ?? process.cwd();
  const importDevCli = deps.importDevCli ?? (() => importDevCliModule(baseDir));
  const detectPm = deps.detectPackageManager ?? detectPackageManagerFromEnv;
  const writeError = deps.writeError ?? defaultWriteError;

  let devCli: DevCliModule;
  try {
    devCli = await importDevCli();
  } catch (err: unknown) {
    if (isMissingDevToolkitError(err)) {
      writeError(buildMissingToolkitMessage(detectPm(), argv));
      return 1;
    }
    throw err;
  }

  const packageVersion = await readOwnPackageVersion();
  const prevVersion = process.env.NEXTRUSH_FRAMEWORK_VERSION;
  if (packageVersion !== undefined) {
    process.env.NEXTRUSH_FRAMEWORK_VERSION = packageVersion;
  }
  try {
    const returned = await devCli.cli(argv);
    if (typeof returned === 'number') return returned;
    return typeof process.exitCode === 'number' ? process.exitCode : 0;
  } finally {
    if (prevVersion === undefined) {
      delete process.env.NEXTRUSH_FRAMEWORK_VERSION;
    } else {
      process.env.NEXTRUSH_FRAMEWORK_VERSION = prevVersion;
    }
  }
}
