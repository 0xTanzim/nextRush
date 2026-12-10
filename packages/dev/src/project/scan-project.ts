import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';

export type ProjectPackageManager = 'pnpm' | 'npm' | 'yarn' | 'bun' | 'unknown';

export interface ProjectCheck {
  readonly id: string;
  readonly code: string;
  readonly severity: 'error' | 'warning' | 'info';
  readonly target: string;
  readonly message: string;
  readonly fix: string;
  readonly retryable: boolean;
}

export interface InstalledNextrushPackage {
  readonly name: string;
  readonly version: string;
  readonly duplicateVersions?: readonly string[];
}

export interface ProjectTypeScriptSettings {
  readonly configPath?: string;
  readonly experimentalDecorators?: boolean;
  readonly emitDecoratorMetadata?: boolean;
  readonly strict?: boolean;
}

export interface ProjectModel {
  readonly schema: 'nextrush.project.v1';
  readonly rootDir: string;
  readonly packageManager: ProjectPackageManager;
  readonly isEsmModule: boolean;
  readonly lockfileHash?: string;
  readonly entrypoints: readonly string[];
  readonly installedPackages: readonly InstalledNextrushPackage[];
  readonly typescript?: ProjectTypeScriptSettings;
  readonly checks: readonly ProjectCheck[];
}

export interface ProjectScanOptions {
  readonly runtimeNodeVersion?: string;
}

export class ProjectScanError extends Error {
  readonly code: string;
  readonly status: number;
  readonly fix: string;

  constructor(code: string, message: string, status: number, fix: string) {
    super(message);
    this.name = 'ProjectScanError';
    this.code = code;
    this.status = status;
    this.fix = fix;
  }
}

const LOCKFILES: readonly { readonly file: string; readonly manager: ProjectPackageManager }[] = [
  { file: 'pnpm-lock.yaml', manager: 'pnpm' },
  { file: 'package-lock.json', manager: 'npm' },
  { file: 'yarn.lock', manager: 'yarn' },
  { file: 'bun.lock', manager: 'bun' },
  { file: 'bun.lockb', manager: 'bun' },
];

const DEDUPE_COMMAND: Readonly<Record<ProjectPackageManager, string>> = {
  pnpm: 'pnpm dedupe',
  npm: 'npm dedupe',
  yarn: 'yarn dedupe',
  bun: 'bun install',
  unknown: 'your package manager dedupe command',
};

type JsonObject = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function minimumNodeMajor(range: string): number | undefined {
  const majors = range
    .split('||')
    .map((alt) => /^\s*(?:>=|\^|~|>|=|v)?\s*(\d+)/.exec(alt))
    .flatMap((match) => (match?.[1] === undefined ? [] : [Number(match[1])]));
  return majors.length === 0 ? undefined : Math.min(...majors);
}

function stripJsonComments(text: string): string {
  let out = '';
  let inString = false;
  let i = 0;
  while (i < text.length) {
    const ch = text.charAt(i);
    const next = text.charAt(i + 1);
    if (inString) {
      out += ch;
      if (ch === '\\') {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i++;
    } else if (ch === '"') {
      inString = true;
      out += ch;
      i++;
    } else if (ch === '/' && next === '/') {
      while (i < text.length && text.charAt(i) !== '\n') i++;
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end === -1 ? text.length : end + 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

function stripTrailingCommas(text: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (inString) {
      out += ch;
      if (ch === '\\') {
        out += text.charAt(i + 1);
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',' && /^\s*[}\]]/.test(text.slice(i + 1))) continue;
    out += ch;
  }
  return out;
}

function parseJsonc(text: string): unknown {
  return JSON.parse(stripTrailingCommas(stripJsonComments(text))) as unknown;
}

function readJsonFile(path: string): unknown {
  return parseJsonc(readFileSync(path, 'utf8'));
}

function booleanOrUndefined(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

const CONVENTIONAL_ENTRYPOINTS = ['src/app.ts', 'src/index.ts', 'src/main.ts', 'src/server.ts', 'src/app.js', 'src/index.js'] as const;

function entrypointsOf(pkg: JsonObject, root: string): string[] {
  const values: unknown[] = [pkg.main, pkg.module];
  if (typeof pkg.bin === 'string') values.push(pkg.bin);
  if (isObject(pkg.bin)) values.push(...Object.values(pkg.bin));
  const declared = [...new Set(values.filter((v): v is string => typeof v === 'string'))];
  if (declared.length > 0) return declared;
  return CONVENTIONAL_ENTRYPOINTS.filter((candidate) => existsSync(join(root, candidate)));
}

export interface WorkspaceLockfile {
  readonly file: string;
  readonly manager: ProjectPackageManager;
  readonly hash: string;
  readonly dir: string;
}

export function findLockfile(root: string): WorkspaceLockfile | undefined {
  let current = resolve(root);
  for (;;) {
    for (const candidate of LOCKFILES) {
      const path = join(current, candidate.file);
      if (existsSync(path)) {
        return {
          file: candidate.file,
          manager: candidate.manager,
          hash: createHash('sha256').update(readFileSync(path)).digest('hex'),
          dir: current,
        };
      }
    }
    if (existsSync(join(current, '.git'))) return undefined;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

function readTypeScriptSettings(root: string): {
  settings?: ProjectTypeScriptSettings;
  invalid: boolean;
} {
  const configPath = join(root, 'tsconfig.json');
  if (!existsSync(configPath)) return { invalid: false };
  let parsed: unknown;
  try {
    parsed = readJsonFile(configPath);
  } catch {
    return { invalid: true };
  }
  const options = isObject(parsed) && isObject(parsed.compilerOptions) ? parsed.compilerOptions : {};
  return {
    invalid: false,
    settings: {
      configPath,
      experimentalDecorators: booleanOrUndefined(options.experimentalDecorators),
      emitDecoratorMetadata: booleanOrUndefined(options.emitDecoratorMetadata),
      strict: booleanOrUndefined(options.strict),
    },
  };
}

interface Copy {
  readonly version: string;
  readonly topLevel: boolean;
}

function addCopiesFromScope(scopeDir: string, copies: Map<string, Copy[]>, topLevel: boolean): void {
  if (!existsSync(scopeDir)) return;
  for (const entry of readdirSync(scopeDir)) {
    const manifest = join(scopeDir, entry, 'package.json');
    if (!existsSync(manifest)) continue;
    let parsed: unknown;
    try {
      parsed = readJsonFile(manifest);
    } catch {
      continue;
    }
    if (!isObject(parsed) || typeof parsed.name !== 'string' || !parsed.name.startsWith('@nextrush/')) continue;
    if (typeof parsed.version !== 'string') continue;
    const list = copies.get(parsed.name) ?? [];
    list.push({ version: parsed.version, topLevel });
    copies.set(parsed.name, list);
  }
}

function collectNextrushCopies(root: string): Map<string, Copy[]> {
  const copies = new Map<string, Copy[]>();
  const nodeModules = join(root, 'node_modules');
  if (!existsSync(nodeModules)) return copies;

  addCopiesFromScope(join(nodeModules, '@nextrush'), copies, true);
  for (const entry of readdirSync(nodeModules)) {
    if (entry.startsWith('.')) continue;
    if (entry.startsWith('@')) {
      for (const child of readdirSync(join(nodeModules, entry))) {
        addCopiesFromScope(join(nodeModules, entry, child, 'node_modules', '@nextrush'), copies, false);
      }
    } else {
      addCopiesFromScope(join(nodeModules, entry, 'node_modules', '@nextrush'), copies, false);
    }
  }
  return copies;
}

const PARAMETER_DECORATOR_PATTERN = /@(?:Param|Query|Body|Header|Ctx|Validated)\b/;
const SOURCE_EXTENSIONS: ReadonlySet<string> = new Set(['.ts', '.mts', '.cts', '.tsx']);
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['node_modules', 'dist', 'build', 'coverage']);
const MAX_SCANNED_SOURCE_FILES = 2000;
const MAX_SCAN_DEPTH = 8;

export interface ParameterDecoratorScan {
  readonly files: readonly string[];
  readonly truncated: boolean;
}

export function findParameterDecoratorFiles(root: string): ParameterDecoratorScan {
  const files: string[] = [];
  let scanned = 0;
  let truncated = false;
  const walk = (dir: string, depth: number): void => {
    if (depth > MAX_SCAN_DEPTH) {
      truncated = true;
      return;
    }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || SKIPPED_DIRECTORIES.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name))) {
        if (scanned >= MAX_SCANNED_SOURCE_FILES) {
          truncated = true;
          continue;
        }
        scanned++;
        if (PARAMETER_DECORATOR_PATTERN.test(readFileSync(full, 'utf8'))) {
          files.push(relative(root, full).split(sep).join('/'));
        }
      }
    }
  };
  walk(root, 0);
  return { files: files.sort(), truncated };
}

function summarizeInstalled(copies: Map<string, Copy[]>): InstalledNextrushPackage[] {
  return [...copies.keys()].sort().map((name) => {
    const list = copies.get(name) ?? [];
    const versions = [...new Set(list.map((c) => c.version))].sort();
    const primary = list.find((c) => c.topLevel)?.version ?? versions[0] ?? '';
    return versions.length > 1
      ? { name, version: primary, duplicateVersions: versions }
      : { name, version: primary };
  });
}

function buildChecks(input: {
  readonly manager: ProjectPackageManager;
  readonly hasLockfile: boolean;
  readonly isEsm: boolean;
  readonly engines: string | undefined;
  readonly runtimeNodeVersion: string | undefined;
  readonly typescript: ProjectTypeScriptSettings | undefined;
  readonly tsconfigInvalid: boolean;
  readonly installed: readonly InstalledNextrushPackage[];
  readonly parameterDecorators: ParameterDecoratorScan;
}): ProjectCheck[] {
  const checks: ProjectCheck[] = [];
  const push = (check: Omit<ProjectCheck, 'id' | 'retryable'>): void => {
    checks.push({ id: check.code, retryable: false, ...check });
  };

  if (!input.isEsm) {
    push({
      code: 'NR_PROJECT_ESM_REQUIRED',
      severity: 'warning',
      target: 'package.json',
      message: 'package.json does not set "type": "module"; NextRush entry loading uses ES module imports.',
      fix: 'Add "type": "module" to package.json.',
    });
  }

  if (input.tsconfigInvalid) {
    push({
      code: 'NR_PROJECT_TSCONFIG_INVALID',
      severity: 'error',
      target: 'tsconfig.json',
      message: 'tsconfig.json could not be parsed as JSON with comments.',
      fix: 'Fix the syntax error in tsconfig.json.',
    });
  }

  if (input.typescript?.emitDecoratorMetadata === true && input.typescript.experimentalDecorators !== true) {
    push({
      code: 'NR_PROJECT_DECORATOR_CONFIG',
      severity: 'error',
      target: 'tsconfig.json',
      message: 'emitDecoratorMetadata is enabled without experimentalDecorators; decorator metadata will not be emitted.',
      fix: 'Set "experimentalDecorators": true in tsconfig.json compilerOptions.',
    });
  }

  const { files: decoratedFiles, truncated: decoratorScanTruncated } = input.parameterDecorators;
  if (decoratedFiles.length > 0 && input.typescript?.experimentalDecorators !== true) {
    const listed = decoratedFiles.slice(0, 3).join(', ');
    const more = decoratedFiles.length > 3 ? ` and ${String(decoratedFiles.length - 3)} more` : '';
    push({
      code: 'NR_PROJECT_DECORATOR_CONFIG',
      severity: 'error',
      target: 'tsconfig.json',
      message: `Parameter decorators (@Param/@Query/@Body/@Header/@Ctx/@Validated) are used in ${listed}${more}; TypeScript rejects them (TS1206) without experimentalDecorators.`,
      fix: 'Set "experimentalDecorators": true in tsconfig.json compilerOptions, or bind parameters with defineController().',
    });
  }

  if (decoratorScanTruncated) {
    push({
      code: 'NR_PROJECT_SCAN_TRUNCATED',
      severity: 'info',
      target: 'src',
      message: 'The decorator alignment scan stopped at its file or depth limit; some sources were not checked.',
      fix: 'Keep application sources under src/ and avoid deeply nested generated folders.',
    });
  }

  if (input.engines !== undefined && input.runtimeNodeVersion !== undefined) {
    const required = minimumNodeMajor(input.engines);
    const actual = Number(input.runtimeNodeVersion.split('.')[0]);
    if (required === undefined) {
      push({
        code: 'NR_PROJECT_ENGINE_UNPARSED',
        severity: 'info',
        target: 'engines.node',
        message: `engines.node range "${input.engines}" could not be parsed; compatibility was not checked.`,
        fix: 'Use a range such as ">=24.0.0".',
      });
    } else if (actual < required) {
      push({
        code: 'NR_PROJECT_ENGINE_MISMATCH',
        severity: 'error',
        target: 'engines.node',
        message: `Project requires Node ${input.engines} but the runtime is ${input.runtimeNodeVersion}.`,
        fix: `Run with Node ${String(required)} or newer, or relax engines.node.`,
      });
    }
  }

  for (const pkg of input.installed) {
    if (pkg.duplicateVersions === undefined) continue;
    push({
      code: 'NR_PROJECT_DUPLICATE_PACKAGE',
      severity: 'error',
      target: pkg.name,
      message: `${pkg.name} is installed in multiple versions (${pkg.duplicateVersions.join(', ')}); instances will not share state.`,
      fix: `Run "${DEDUPE_COMMAND[input.manager]}" and remove nested ${pkg.name} copies.`,
    });
  }

  if (!input.hasLockfile) {
    push({
      code: 'NR_PROJECT_NO_LOCKFILE',
      severity: 'warning',
      target: 'lockfile',
      message: 'No lockfile was found; dependency state cannot be pinned or diffed.',
      fix: 'Install dependencies with your package manager and commit the lockfile.',
    });
  }

  return checks;
}

function currentNodeVersion(): string | undefined {
  return typeof process === 'undefined' ? undefined : process.versions.node;
}

export function scanProject(rootDir: string, options: ProjectScanOptions = {}): ProjectModel {
  const root = resolve(rootDir);
  const manifestPath = join(root, 'package.json');
  if (!existsSync(manifestPath)) {
    throw new ProjectScanError(
      'NR_PROJECT_NOT_FOUND',
      `No package.json found at ${root}.`,
      404,
      'Run the command from the project root or pass the project directory.',
    );
  }
  let manifest: unknown;
  try {
    manifest = readJsonFile(manifestPath);
  } catch {
    throw new ProjectScanError(
      'NR_PROJECT_INVALID_PACKAGE_JSON',
      `${manifestPath} could not be parsed as JSON.`,
      422,
      'Fix the syntax error in package.json.',
    );
  }
  if (!isObject(manifest)) {
    throw new ProjectScanError(
      'NR_PROJECT_INVALID_PACKAGE_JSON',
      `${manifestPath} does not contain a JSON object.`,
      422,
      'Fix package.json so it contains a JSON object.',
    );
  }

  const lockfile = findLockfile(root);
  const manager = lockfile?.manager ?? 'unknown';
  const tsconfig = readTypeScriptSettings(root);
  const installed = summarizeInstalled(collectNextrushCopies(root));
  const engines = isObject(manifest.engines) && typeof manifest.engines.node === 'string' ? manifest.engines.node : undefined;
  const runtimeNodeVersion = options.runtimeNodeVersion ?? currentNodeVersion();
  const isEsm = manifest.type === 'module';

  return {
    schema: 'nextrush.project.v1',
    rootDir: root,
    packageManager: manager,
    isEsmModule: isEsm,
    ...(lockfile === undefined ? {} : { lockfileHash: lockfile.hash }),
    entrypoints: entrypointsOf(manifest, root),
    installedPackages: installed,
    ...(tsconfig.settings === undefined ? {} : { typescript: tsconfig.settings }),
    checks: buildChecks({
      manager,
      hasLockfile: lockfile !== undefined,
      isEsm,
      engines,
      runtimeNodeVersion,
      typescript: tsconfig.settings,
      tsconfigInvalid: tsconfig.invalid,
      installed,
      parameterDecorators: findParameterDecoratorFiles(root),
    }),
  };
}
