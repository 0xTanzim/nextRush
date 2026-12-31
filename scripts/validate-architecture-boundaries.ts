/// <reference types="node" />

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export type ArchitectureRule =
  | 'types-purity'
  | 'no-unused-workspace-deps'
  | 'no-duplicate-helpers'
  | 'layer-direction'
  | 'no-workspace-cycles'
  | 'no-pinned-workspace-star'
  | 'test-typing-ledger'
  | 'apps-undeclared-workspace-import'
  | 'apps-relative-dist-import'
  | 'apps-relative-internal-import'
  | 'loc-budget';

export interface ArchitectureViolation {
  readonly rule: ArchitectureRule;
  readonly file: string;
  readonly detail: string;
}

interface TestTypingLedgerEntry {
  readonly name: string;
  readonly dir: string;
  readonly hasTsconfig: boolean;
  readonly excludesTestsInTsconfig: boolean;
  readonly hasTestTsconfig: boolean;
  readonly status: 'typechecked-with-src' | 'excluded-in-tsconfig' | 'js-only';
}

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.turbo',
  '.git',
  'coverage',
  '.next',
  'out',
  'results',
  'vendor',
  'deploy-verification',
]);

const SOURCE_EXT = /\.(?:[cm]?[jt]sx?)$/;

const TYPES_TOKEN_ALLOWLIST = new Set<string>();

const LOC_BUDGETS: readonly { readonly dir: string; readonly maxLines: number }[] = [
  // Raised for 8-family SSOT consolidation (Wave 0).
  { dir: 'packages/http-codec/src', maxLines: 1600 },
  { dir: 'packages/schema/src', maxLines: 250 },
];

const DUPLICATE_HELPER_NAMES = [
  'describeThrown',
  'toError',
  'escapeHtml',
  'hasCtlChar',
  'isForbiddenProtoKey',
  'hasForbiddenProtoKeyDeep',
  'ensureBootSetupAls',
  'ensureObserveAls',
  'getDecoder',
  'STATUS_TEXT',
  'safeDecodeSegmentAlias',
  'isWildcardShadowing',
  'normalizeExplainPath',
  'serializeCookie',
  'readDataProperty',
  'readOwnOrProtoDataProperty',
  'readCanonicalAuthPolicy',
  'readRouteAuthPolicy',
  'readVerifiedAuthPolicy',
  'isStandardSchemaObject',
  'normalizeRoutePattern',
  'normalizeParityPattern',
  'routeIdentityKey',
  'normalizeRouteParityKey',
  'isMutatingMethod',
  'isMutationMethod',
  'markSkipOnBodyless',
] as const;

const BANNED_HELPER_OWNERS: Readonly<Record<string, string>> = {
  ensureBootSetupAls: '@nextrush/http-codec/als (createLazyAls)',
  ensureObserveAls: '@nextrush/http-codec/als (createLazyAls)',
  getDecoder: '@nextrush/http-codec/text (getCachedDecoder)',
  STATUS_TEXT: '@nextrush/errors (HTTP_STATUS_MESSAGES)',
  safeDecodeSegmentAlias: '@nextrush/http-codec/text (safeDecodeSegment)',
};

const DUPLICATE_HELPER_ALLOWLIST = new Set<string>([
  // Express-compat serializer intentionally diverges (signed-cookie API surface).
  'packages/interop/express-bridge/src/cookie-serialize.ts::serializeCookie',
  // Template compiler also escapes backtick for JS/template contexts.
  'packages/middleware/template/src/compiler.ts::escapeHtml',
]);

function isTestPath(relPath: string): boolean {
  return (
    relPath.includes('/__tests__/') ||
    relPath.startsWith('__tests__/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(relPath)
  );
}

function walkFiles(absDir: string, relBase: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(abs, rel, out);
      continue;
    }
    if (!SOURCE_EXT.test(entry.name)) continue;
    out.push(rel.replaceAll('\\', '/'));
  }
}

function findWorkspacePackages(repoRoot: string): Array<{ dir: string; name: string; pkg: Record<string, unknown> }> {
  const packagesRoot = path.join(repoRoot, 'packages');
  const dirs: string[] = [];
  walkPackageDirs(packagesRoot, 'packages', dirs);
  dirs.sort();
  const out: Array<{ dir: string; name: string; pkg: Record<string, unknown> }> = [];
  for (const dir of dirs) {
    const pkgPath = path.join(repoRoot, dir, 'package.json');
    if (!existsSync(pkgPath)) continue;
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
    const name = typeof pkg.name === 'string' ? pkg.name : dir;
    out.push({ dir, name, pkg });
  }
  return out;
}

function hasTestTsconfig(repoRoot: string, dir: string): boolean {
  const packageDir = path.join(repoRoot, dir);
  let entries;
  try {
    entries = readdirSync(packageDir, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.some(
    (entry) =>
      entry.isFile() && /^tsconfig\.(?:test|tests|spec)(?:\.[^.]+)?\.json$/.test(entry.name),
  );
}

const TS_TEST_FILE_RE = /\.(?:test|spec)\.[cm]?tsx?$/;
const TS_SOURCE_EXT_RE = /\.[cm]?tsx?$/;
const TEST_EXCLUDE_PATTERN_RE = /(?:__tests__|\*?\/?(?:\*\.)?(?:test|spec)\.[cm]?[jt]sx?|\.test\.|\.spec\.|(?:^|\/)tests?(?:\/|$))/i;
const TYPECHECK_PROJECT_FLAG_RE = /(?:-p|--project)(?:=|\s+)(?:'([^']*)'|"([^"]*)"|(\S+))/g;
const TYPECHECK_RUNNER_RE = /\b(?:bun\s+check|tsc|tsgo)\b/;
const LINT_IGNORE_PATTERN_RE = /--ignore-pattern(?:=|\s+)(?:'([^']*)'|"([^"]*)"|(\S+))/g;
const LINT_IGNORE_PATH_RE = /(?:^|\s)--ignore-path(?:=|\s|$)/;
const LINT_IGNORE_TEST_RE = /(?:__tests__|test\.[cm]?[jt]sx?|spec\.[cm]?[jt]sx?|\.test\.|\.spec\.|(?:^|\/)tests?(?:\/|$))/i;

interface TsconfigPatternEntry {
  readonly baseDir: string;
  readonly pattern: string;
}

interface EffectiveTsconfig {
  readonly include: TsconfigPatternEntry[] | null;
  readonly exclude: TsconfigPatternEntry[] | null;
  readonly files: TsconfigPatternEntry[] | null;
}

function stripJsonc(input: string): string {
  let out = '';
  let inString = false;
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    const next = input[i + 1];
    if (inString) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    out += ch;
    i += 1;
  }

  let cleaned = '';
  inString = false;
  for (let j = 0; j < out.length; j += 1) {
    const ch = out[j]!;
    if (inString) {
      cleaned += ch;
      if (ch === '\\' && j + 1 < out.length) {
        cleaned += out[j + 1]!;
        j += 1;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k]!)) k += 1;
      if (out[k] === '}' || out[k] === ']') continue;
    }
    cleaned += ch;
  }
  return cleaned;
}

function resolveTsconfigExtends(fromDir: string, specifier: string): string | null {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return null;
  const candidate = path.resolve(fromDir, specifier);
  const attempts = candidate.endsWith('.json')
    ? [candidate]
    : [candidate, `${candidate}.json`, path.join(candidate, 'tsconfig.json')];
  for (const attempt of attempts) {
    if (existsSync(attempt)) return attempt;
  }
  return null;
}

function toStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === 'string');
}

function loadEffectiveTsconfig(
  tsconfigPath: string,
  visited = new Set<string>(),
): EffectiveTsconfig | null {
  const resolved = path.resolve(tsconfigPath);
  if (visited.has(resolved) || !existsSync(resolved)) return null;
  visited.add(resolved);

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(stripJsonc(readFileSync(resolved, 'utf8'))) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object') return null;

  const configDir = path.dirname(resolved);
  let include: TsconfigPatternEntry[] | null = null;
  let exclude: TsconfigPatternEntry[] | null = null;
  let files: TsconfigPatternEntry[] | null = null;

  const extendsValue = parsed.extends;
  const extendsList =
    typeof extendsValue === 'string'
      ? [extendsValue]
      : Array.isArray(extendsValue)
        ? extendsValue.filter((item): item is string => typeof item === 'string')
        : [];
  for (const spec of extendsList) {
    const parentPath = resolveTsconfigExtends(configDir, spec);
    if (!parentPath) return null;
    const parent = loadEffectiveTsconfig(parentPath, visited);
    if (!parent) return null;
    if (parent.include !== null) include = parent.include;
    if (parent.exclude !== null) exclude = parent.exclude;
    if (parent.files !== null) files = parent.files;
  }

  const ownInclude = toStringArray(parsed.include);
  if (ownInclude !== null) {
    include = ownInclude.map((pattern) => ({ baseDir: configDir, pattern }));
  }
  const ownExclude = toStringArray(parsed.exclude);
  if (ownExclude !== null) {
    exclude = ownExclude.map((pattern) => ({ baseDir: configDir, pattern }));
  }
  const ownFiles = toStringArray(parsed.files);
  if (ownFiles !== null) {
    files = ownFiles.map((pattern) => ({ baseDir: configDir, pattern }));
  }

  visited.delete(resolved);
  return { include, exclude, files };
}

function globToRegExp(rawPattern: string): RegExp {
  const normalized = rawPattern.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
  const hasGlob = /[*?]/.test(normalized);
  const looksLikeFile = TS_SOURCE_EXT_RE.test(path.posix.basename(normalized));
  const pattern =
    normalized === '' || normalized === '.'
      ? '**/*'
      : !hasGlob && !looksLikeFile
        ? `${normalized}/**/*`
        : normalized;

  let regex = '^';
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i]!;
    if (ch === '*') {
      const next = pattern[i + 1];
      if (next === '*') {
        if (pattern[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 3;
          continue;
        }
        regex += '.*';
        i += 2;
        continue;
      }
      regex += '[^/]*';
      i += 1;
      continue;
    }
    if (ch === '?') {
      regex += '[^/]';
      i += 1;
      continue;
    }
    if (ch === '/' && pattern[i + 1] === '*' && pattern[i + 2] === '*' && i + 3 === pattern.length) {
      regex += '(?:/.*)?';
      i += 3;
      continue;
    }
    regex += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    i += 1;
  }
  regex += '$';
  return new RegExp(regex);
}

function matchesTsconfigEntry(absFile: string, entry: TsconfigPatternEntry): boolean {
  const rel = path.relative(entry.baseDir, absFile).replaceAll('\\', '/');
  if (rel.startsWith('..')) return false;
  return globToRegExp(entry.pattern).test(rel);
}

function findPackageTsTestFiles(packageDir: string): string[] {
  const found: string[] = [];
  const walk = (absDir: string): void => {
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const abs = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      const rel = path.relative(packageDir, abs).replaceAll(path.sep, '/');
      if (TS_TEST_FILE_RE.test(entry.name) || (TS_SOURCE_EXT_RE.test(entry.name) && /(?:^|\/)__tests__\//.test(rel))) {
        found.push(abs);
      }
    }
  };
  walk(packageDir);
  return found;
}

function tsconfigFileExcludesTests(tsconfigPath: string, testFiles: readonly string[]): boolean {
  const config = loadEffectiveTsconfig(tsconfigPath);
  if (config === null) return true;

  const excludePatterns = config.exclude ?? [];
  if (testFiles.length === 0) {
    return excludePatterns.some((entry) => TEST_EXCLUDE_PATTERN_RE.test(entry.pattern));
  }

  const hasScopeRestriction = config.include !== null || config.files !== null;
  for (const absTestFile of testFiles) {
    const includedByFiles =
      config.files !== null && config.files.some((entry) => matchesTsconfigEntry(absTestFile, entry));
    if (includedByFiles) continue;
    if (excludePatterns.some((entry) => matchesTsconfigEntry(absTestFile, entry))) {
      return true;
    }
    if (!hasScopeRestriction) continue;
    const includedByInclude =
      config.include !== null && config.include.some((entry) => matchesTsconfigEntry(absTestFile, entry));
    if (!includedByInclude) {
      return true;
    }
  }
  return false;
}

function excludesTestsInTsconfig(repoRoot: string, dir: string, hasTsconfig: boolean): boolean {
  if (!hasTsconfig) return false;
  const packageDir = path.join(repoRoot, dir);
  const tsconfigPath = path.join(packageDir, 'tsconfig.json');
  return tsconfigFileExcludesTests(tsconfigPath, findPackageTsTestFiles(packageDir));
}

function tokenizeShellArgs(command: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

const OXLINT_VALUE_FLAGS = new Set([
  '-c',
  '--config',
  '--tsconfig',
  '--ignore-pattern',
  '--ignore-path',
  '-f',
  '--format',
  '--max-warnings',
  '--threads',
  '-A',
  '--allow',
  '-W',
  '--warn',
  '-D',
  '--deny',
]);

function extractOxlintTargets(lintScript: string): { readonly invokesOxlint: boolean; readonly targets: string[] } {
  const tokens = tokenizeShellArgs(lintScript);
  const oxlintIdx = tokens.findIndex((t) => t === 'oxlint' || t.endsWith('/oxlint'));
  if (oxlintIdx === -1) return { invokesOxlint: false, targets: [] };

  const targets: string[] = [];
  for (let i = oxlintIdx + 1; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token === '&&' || token === '||' || token === ';') break;
    if (token.startsWith('-')) {
      if (!token.includes('=') && OXLINT_VALUE_FLAGS.has(token)) {
        i += 1;
      }
      continue;
    }
    targets.push(token.replace(/^\.\//, '').replace(/\/+$/, ''));
  }
  return { invokesOxlint: true, targets };
}

function lintTargetCoversTestFile(target: string, relTestPath: string): boolean {
  if (target === '' || target === '.') return true;
  if (relTestPath === target) return true;
  if (relTestPath.startsWith(`${target}/`)) return true;
  if (target.includes('*')) return globToRegExp(target).test(relTestPath);
  return false;
}

function testTypingStatus(
  hasTsconfig: boolean,
  excludesTests: boolean,
  hasTestTsconfig: boolean,
): TestTypingLedgerEntry['status'] {
  if (hasTestTsconfig) return 'typechecked-with-src';
  if (!hasTsconfig) return 'js-only';
  if (excludesTests) return 'excluded-in-tsconfig';
  return 'typechecked-with-src';
}

function findTestTypingPackages(
  repoRoot: string,
): Array<{ readonly dir: string; readonly name: string }> {
  const packagesRoot = path.join(repoRoot, 'packages');
  const ignoredDirs = new Set([
    'node_modules',
    'dist',
    '.turbo',
    '.git',
    'coverage',
    '.next',
    'out',
    'results',
    'vendor',
  ]);
  const fixtureRoot = 'packages/adapters/conformance/deploy-verification';
  const found: Array<{ readonly dir: string; readonly name: string }> = [];
  const walk = (absoluteDir: string, relativeDir: string): void => {
    for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
      const dir = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (ignoredDirs.has(entry.name) || dir === fixtureRoot || dir.startsWith(`${fixtureRoot}/`)) continue;
        walk(path.join(absoluteDir, entry.name), dir);
        continue;
      }
      if (entry.name !== 'package.json') continue;
      const packageJson = JSON.parse(
        readFileSync(path.join(absoluteDir, entry.name), 'utf8'),
      ) as Record<string, unknown>;
      const name = typeof packageJson.name === 'string' ? packageJson.name : relativeDir;
      found.push({ dir: relativeDir, name });
    }
  };
  walk(packagesRoot, 'packages');
  found.sort((a, b) => a.dir.localeCompare(b.dir));
  return found;
}

export function checkTestTypingLedger(repoRoot: string): ArchitectureViolation[] {
  const ledgerPath = path.join(repoRoot, 'scripts/package-test-typing-ledger.json');
  if (!existsSync(ledgerPath)) {
    return [
      {
        rule: 'test-typing-ledger',
        file: 'scripts/package-test-typing-ledger.json',
        detail: 'Missing package test-typing ledger; classify every workspace package manifest under packages/',
      },
    ];
  }

  let ledger: { readonly version?: unknown; readonly packages?: unknown };
  try {
    ledger = JSON.parse(readFileSync(ledgerPath, 'utf8')) as {
      readonly version?: unknown;
      readonly packages?: unknown;
    };
  } catch {
    return [
      {
        rule: 'test-typing-ledger',
        file: 'scripts/package-test-typing-ledger.json',
        detail: 'Ledger must contain valid JSON',
      },
    ];
  }
  if (ledger.version !== 1) {
    return [
      {
        rule: 'test-typing-ledger',
        file: 'scripts/package-test-typing-ledger.json',
        detail: 'Ledger version must be 1',
      },
    ];
  }
  if (!Array.isArray(ledger.packages)) {
    return [
      {
        rule: 'test-typing-ledger',
        file: 'scripts/package-test-typing-ledger.json',
        detail: 'Ledger must contain a packages array',
      },
    ];
  }

  const violations: ArchitectureViolation[] = [];
  const entries = ledger.packages as TestTypingLedgerEntry[];
  const ledgerByDir = new Map<string, TestTypingLedgerEntry>();
  for (const entry of entries) {
    if (
      entry === null ||
      typeof entry !== 'object' ||
      typeof entry.dir !== 'string' ||
      typeof entry.name !== 'string' ||
      typeof entry.hasTsconfig !== 'boolean' ||
      typeof entry.excludesTestsInTsconfig !== 'boolean' ||
      typeof entry.hasTestTsconfig !== 'boolean' ||
      !['typechecked-with-src', 'excluded-in-tsconfig', 'js-only'].includes(entry.status)
    ) {
      violations.push({
        rule: 'test-typing-ledger',
        file: 'scripts/package-test-typing-ledger.json',
        detail: `Invalid ledger entry: ${JSON.stringify(entry)}`,
      });
      continue;
    }
    if (ledgerByDir.has(entry.dir)) {
      violations.push({
        rule: 'test-typing-ledger',
        file: 'scripts/package-test-typing-ledger.json',
        detail: `Duplicate ledger classification for ${entry.dir}`,
      });
      continue;
    }
    ledgerByDir.set(entry.dir, entry);
  }

  let manifests: Array<{ readonly dir: string; readonly name: string }>;
  try {
    manifests = findTestTypingPackages(repoRoot);
  } catch {
    return [
      {
        rule: 'test-typing-ledger',
        file: 'packages/',
        detail: 'Unable to enumerate package manifests; test-typing ledger validation failed closed',
      },
    ];
  }
  const manifestDirs = new Set<string>();
  for (const manifest of manifests) {
    manifestDirs.add(manifest.dir);
    const entry = ledgerByDir.get(manifest.dir);
    if (!entry) {
      violations.push({
        rule: 'test-typing-ledger',
        file: `${manifest.dir}/package.json`,
        detail: `Workspace manifest ${manifest.name} is not classified in scripts/package-test-typing-ledger.json`,
      });
      continue;
    }

    const hasTsconfig = existsSync(path.join(repoRoot, manifest.dir, 'tsconfig.json'));
    const excludesTests = excludesTestsInTsconfig(repoRoot, manifest.dir, hasTsconfig);
    const hasTestConfig = hasTestTsconfig(repoRoot, manifest.dir);
    const status = testTypingStatus(hasTsconfig, excludesTests, hasTestConfig);
    if (
      entry.name !== manifest.name ||
      entry.hasTsconfig !== hasTsconfig ||
      entry.excludesTestsInTsconfig !== excludesTests ||
      entry.hasTestTsconfig !== hasTestConfig ||
      entry.status !== status
    ) {
      violations.push({
        rule: 'test-typing-ledger',
        file: 'scripts/package-test-typing-ledger.json',
        detail: `${manifest.dir} classification is stale or incorrect; expected ${JSON.stringify({ name: manifest.name, dir: manifest.dir, hasTsconfig, excludesTestsInTsconfig: excludesTests, hasTestTsconfig: hasTestConfig, status })}`,
      });
    }
  }

  for (const entry of ledgerByDir.values()) {
    if (!manifestDirs.has(entry.dir)) {
      violations.push({
        rule: 'test-typing-ledger',
        file: 'scripts/package-test-typing-ledger.json',
        detail: `Ledger classification ${entry.dir} does not match a workspace package manifest`,
      });
    }
  }
  return violations;
}

export function checkUniversalTestTypingAndLint(repoRoot: string): ArchitectureViolation[] {
  const violations: ArchitectureViolation[] = [];

  const ledgerPath = path.join(repoRoot, 'scripts/package-test-typing-ledger.json');
  if (existsSync(ledgerPath)) {
    try {
      const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8')) as {
        readonly packages?: unknown;
      };
      if (Array.isArray(ledger.packages)) {
        for (const rawEntry of ledger.packages) {
          if (rawEntry === null || typeof rawEntry !== 'object') continue;
          const entry = rawEntry as Partial<TestTypingLedgerEntry>;
          if (entry.excludesTestsInTsconfig === true) {
            violations.push({
              rule: 'test-typing-ledger',
              file: 'scripts/package-test-typing-ledger.json',
              detail: `${entry.dir ?? entry.name ?? 'unknown'} must not claim excludesTestsInTsconfig: true`,
            });
          }
          if (entry.status === 'excluded-in-tsconfig') {
            violations.push({
              rule: 'test-typing-ledger',
              file: 'scripts/package-test-typing-ledger.json',
              detail: `${entry.dir ?? entry.name ?? 'unknown'} must not use status "excluded-in-tsconfig"`,
            });
          }
        }
      }
    } catch (err) {
      violations.push({
        rule: 'test-typing-ledger',
        file: 'scripts/package-test-typing-ledger.json',
        detail: `Failed to parse package test-typing ledger JSON: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  let manifests: Array<{ readonly dir: string; readonly name: string }>;
  try {
    manifests = findTestTypingPackages(repoRoot);
  } catch (err) {
    violations.push({
      rule: 'test-typing-ledger',
      file: 'packages',
      detail: `failed to enumerate workspace packages for universal test typing/linting check: ${err instanceof Error ? err.message : String(err)}`,
    });
    return violations;
  }

  for (const manifest of manifests) {
    const packageDir = path.join(repoRoot, manifest.dir);
    const tsconfigPath = path.join(packageDir, 'tsconfig.json');
    const hasTsconfig = existsSync(tsconfigPath);
    const testFiles = findPackageTsTestFiles(packageDir);
    const pkgPath = path.join(packageDir, 'package.json');

    if (existsSync(pkgPath) && (hasTsconfig || testFiles.length > 0)) {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
        readonly scripts?: Readonly<Record<string, unknown>>;
      };
      const typecheckScript =
        typeof pkg.scripts?.typecheck === 'string' ? pkg.scripts.typecheck.trim() : '';
      if (hasTsconfig) {
        if (typecheckScript.length === 0 || !TYPECHECK_RUNNER_RE.test(typecheckScript)) {
          violations.push({
            rule: 'test-typing-ledger',
            file: `${manifest.dir}/package.json`,
            detail: `${manifest.name} scripts.typecheck must run bun check, tsc, or tsgo (found "${typecheckScript}")`,
          });
        } else {
          TYPECHECK_PROJECT_FLAG_RE.lastIndex = 0;
          let projMatch: RegExpExecArray | null;
          while ((projMatch = TYPECHECK_PROJECT_FLAG_RE.exec(typecheckScript)) !== null) {
            const targetConfig = projMatch[1] ?? projMatch[2] ?? projMatch[3] ?? '';
            const resolvedTarget = path.resolve(packageDir, targetConfig);
            if (
              path.basename(targetConfig) === 'tsconfig.build.json' ||
              !existsSync(resolvedTarget) ||
              tsconfigFileExcludesTests(resolvedTarget, testFiles)
            ) {
              violations.push({
                rule: 'test-typing-ledger',
                file: `${manifest.dir}/package.json`,
                detail: `${manifest.name} scripts.typecheck targets "${targetConfig}" which excludes tests ("${typecheckScript}")`,
              });
            }
          }
        }
      }

      const lintScript = typeof pkg.scripts?.lint === 'string' ? pkg.scripts.lint.trim() : '';
      const parsedLint = extractOxlintTargets(lintScript);
      if (!parsedLint.invokesOxlint) {
        violations.push({
          rule: 'test-typing-ledger',
          file: `${manifest.dir}/package.json`,
          detail: `${manifest.name} scripts.lint must invoke oxlint (found "${lintScript}")`,
        });
      } else {
        if (LINT_IGNORE_PATH_RE.test(lintScript)) {
          violations.push({
            rule: 'test-typing-ledger',
            file: `${manifest.dir}/package.json`,
            detail: `${manifest.name} scripts.lint must not use --ignore-path ("${lintScript}")`,
          });
        }

        LINT_IGNORE_PATTERN_RE.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = LINT_IGNORE_PATTERN_RE.exec(lintScript)) !== null) {
          const pattern = match[1] ?? match[2] ?? match[3] ?? '';
          if (LINT_IGNORE_TEST_RE.test(pattern)) {
            violations.push({
              rule: 'test-typing-ledger',
              file: `${manifest.dir}/package.json`,
              detail: `${manifest.name} scripts.lint must not exclude tests via --ignore-pattern "${pattern}"`,
            });
          }
        }

        const lintTargets = parsedLint.targets.length > 0 ? parsedLint.targets : ['.'];
        const uncoveredDirs = new Set<string>();
        for (const absTestFile of testFiles) {
          const relTestPath = path.relative(packageDir, absTestFile).replaceAll(path.sep, '/');
          if (!lintTargets.some((target) => lintTargetCoversTestFile(target, relTestPath))) {
            uncoveredDirs.add(path.posix.dirname(relTestPath));
          }
        }
        if (uncoveredDirs.size > 0) {
          violations.push({
            rule: 'test-typing-ledger',
            file: `${manifest.dir}/package.json`,
            detail: `${manifest.name} scripts.lint ("${lintScript}") omits test directories: ${[...uncoveredDirs].sort().join(', ')}`,
          });
        }
      }
    }

    if (hasTsconfig) {
      const effective = loadEffectiveTsconfig(tsconfigPath);
      const excludedPatterns = (effective?.exclude ?? []).filter((entry) =>
        TEST_EXCLUDE_PATTERN_RE.test(entry.pattern),
      );
      if (excludedPatterns.length > 0) {
        violations.push({
          rule: 'test-typing-ledger',
          file: `${manifest.dir}/tsconfig.json`,
          detail: `${manifest.name} tsconfig.json must not exclude tests: ${excludedPatterns.map((e) => e.pattern).join(', ')}`,
        });
      } else if (tsconfigFileExcludesTests(tsconfigPath, testFiles)) {
        violations.push({
          rule: 'test-typing-ledger',
          file: `${manifest.dir}/tsconfig.json`,
          detail: `${manifest.name} tsconfig.json excludes one or more test files from typechecking`,
        });
      }
    }
  }

  return violations;
}

function walkPackageDirs(absDir: string, relBase: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  const hasPkg = existsSync(path.join(absDir, 'package.json'));
  if (hasPkg && relBase !== 'packages') {
    out.push(relBase.replaceAll('\\', '/'));
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
    walkPackageDirs(path.join(absDir, entry.name), `${relBase}/${entry.name}`, out);
  }
}

interface SourceToken {
  readonly kind: 'ident' | 'string' | 'punct';
  readonly value: string;
}

const REGEX_PREFIX_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'default',
  'delete',
  'void',
  'typeof',
  'yield',
  'await',
  'in',
  'instanceof',
  'new',
  'of',
]);

const REGEX_PREFIX_PUNCT = new Set([
  '(',
  '[',
  '{',
  ',',
  ';',
  ':',
  '=',
  '!',
  '&',
  '|',
  '?',
  '+',
  '-',
  '*',
  '%',
  '^',
  '~',
  '<',
  '>',
]);

function readQuotedString(source: string, start: number, quote: string): { value: string; next: number } {
  let i = start + 1;
  let value = '';
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '\\') {
      value += source[i + 1] ?? '';
      i += 2;
      continue;
    }
    if (ch === quote) return { value, next: i + 1 };
    value += ch;
    i += 1;
  }
  return { value, next: i };
}

function tokenizeImportSyntax(source: string): SourceToken[] {
  const tokens: SourceToken[] = [];
  const templateBraceStack: number[] = [];
  let braceDepth = 0;
  let i = 0;

  const canStartRegex = (): boolean => {
    const prev = tokens[tokens.length - 1];
    if (!prev) return true;
    if (prev.kind === 'punct') return REGEX_PREFIX_PUNCT.has(prev.value);
    if (prev.kind === 'ident') return REGEX_PREFIX_KEYWORDS.has(prev.value);
    return false;
  };

  const skipTemplateBody = (): void => {
    while (i < source.length) {
      const ch = source[i]!;
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        i += 1;
        return;
      }
      if (ch === '$' && source[i + 1] === '{') {
        i += 2;
        braceDepth += 1;
        templateBraceStack.push(braceDepth);
        tokens.push({ kind: 'punct', value: '{' });
        return;
      }
      i += 1;
    }
  };

  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const parsed = readQuotedString(source, i, ch);
      tokens.push({ kind: 'string', value: parsed.value });
      i = parsed.next;
      continue;
    }
    if (ch === '`') {
      i += 1;
      const start = i;
      let hasExpr = false;
      while (i < source.length) {
        const tc = source[i]!;
        if (tc === '\\') {
          i += 2;
          continue;
        }
        if (tc === '`') {
          tokens.push({ kind: 'string', value: hasExpr ? '' : source.slice(start, i) });
          i += 1;
          break;
        }
        if (tc === '$' && source[i + 1] === '{') {
          hasExpr = true;
          tokens.push({ kind: 'string', value: '' });
          i += 2;
          braceDepth += 1;
          templateBraceStack.push(braceDepth);
          tokens.push({ kind: 'punct', value: '{' });
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '/' && canStartRegex()) {
      i += 1;
      let inClass = false;
      while (i < source.length) {
        const rc = source[i]!;
        if (rc === '\\') {
          i += 2;
          continue;
        }
        if (rc === '[') inClass = true;
        else if (rc === ']') inClass = false;
        else if (rc === '/' && !inClass) {
          i += 1;
          while (i < source.length && /[a-z]/i.test(source[i]!)) i += 1;
          break;
        } else if (rc === '\n') {
          break;
        }
        i += 1;
      }
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < source.length && /[\w$]/.test(source[end]!)) end += 1;
      tokens.push({ kind: 'ident', value: source.slice(i, end) });
      i = end;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      tokens.push({ kind: 'punct', value: ch });
      i += 1;
      continue;
    }
    if (ch === '}') {
      tokens.push({ kind: 'punct', value: ch });
      i += 1;
      if (
        templateBraceStack.length > 0 &&
        templateBraceStack[templateBraceStack.length - 1] === braceDepth
      ) {
        templateBraceStack.pop();
        braceDepth -= 1;
        skipTemplateBody();
        continue;
      }
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    tokens.push({ kind: 'punct', value: ch });
    i += 1;
  }

  return tokens;
}

export function collectRealImportSpecifiers(source: string): Set<string> {
  const specs = new Set<string>();
  const tokens = tokenizeImportSyntax(source);

  const isMemberAccess = (index: number): boolean =>
    index > 0 && tokens[index - 1]?.kind === 'punct' && tokens[index - 1]?.value === '.';

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.kind !== 'ident') continue;

    if (tok.value === 'require' && !isMemberAccess(i)) {
      const next = tokens[i + 1];
      if (
        next?.kind === 'punct' &&
        next.value === '(' &&
        tokens[i + 2]?.kind === 'string' &&
        tokens[i + 2]?.value
      ) {
        specs.add(tokens[i + 2]!.value);
        continue;
      }
      if (
        next?.kind === 'punct' &&
        next.value === '.' &&
        tokens[i + 2]?.kind === 'ident' &&
        tokens[i + 2]?.value === 'resolve' &&
        tokens[i + 3]?.kind === 'punct' &&
        tokens[i + 3]?.value === '(' &&
        tokens[i + 4]?.kind === 'string' &&
        tokens[i + 4]?.value
      ) {
        specs.add(tokens[i + 4]!.value);
        continue;
      }
    }

    if (tok.value === 'import' && !isMemberAccess(i)) {
      const next = tokens[i + 1];
      if (!next) continue;
      if (next.kind === 'punct' && (next.value === '.' || next.value === ':')) continue;
      if (next.kind === 'string' && next.value) {
        specs.add(next.value);
        continue;
      }
      if (next.kind === 'punct' && next.value === '(') {
        if (tokens[i + 2]?.kind === 'string' && tokens[i + 2]?.value) {
          specs.add(tokens[i + 2]!.value);
        }
        continue;
      }
      let depth = 0;
      for (let j = i + 1; j < tokens.length; j += 1) {
        const cur = tokens[j]!;
        if (cur.kind === 'punct') {
          if (cur.value === '{' || cur.value === '(' || cur.value === '[') depth += 1;
          else if (cur.value === '}' || cur.value === ')' || cur.value === ']') depth = Math.max(0, depth - 1);
          else if (cur.value === ';' && depth === 0) break;
        } else if (cur.kind === 'ident' && cur.value === 'from' && depth === 0) {
          const specTok = tokens[j + 1];
          if (specTok?.kind === 'string' && specTok.value) {
            specs.add(specTok.value);
          }
          i = j + 1;
          break;
        }
      }
      continue;
    }

    if (tok.value === 'export' && !isMemberAccess(i)) {
      const next = tokens[i + 1];
      if (!next) continue;
      let j = i + 1;
      if (next.kind === 'ident' && next.value === 'type') j += 1;
      const head = tokens[j];
      if (!head) continue;
      if (head.kind === 'punct' && head.value === '*') {
        let k = j + 1;
        if (tokens[k]?.kind === 'ident' && tokens[k]?.value === 'as') k += 2;
        if (tokens[k]?.kind === 'ident' && tokens[k]?.value === 'from' && tokens[k + 1]?.kind === 'string') {
          const value = tokens[k + 1]!.value;
          if (value) specs.add(value);
          i = k + 1;
        }
        continue;
      }
      if (head.kind === 'punct' && head.value === '{') {
        let depth = 1;
        for (let k = j + 1; k < tokens.length; k += 1) {
          const cur = tokens[k]!;
          if (cur.kind === 'punct') {
            if (cur.value === '{') depth += 1;
            else if (cur.value === '}') {
              depth -= 1;
              if (depth === 0) {
                if (
                  tokens[k + 1]?.kind === 'ident' &&
                  tokens[k + 1]?.value === 'from' &&
                  tokens[k + 2]?.kind === 'string'
                ) {
                  const value = tokens[k + 2]!.value;
                  if (value) specs.add(value);
                  i = k + 2;
                }
                break;
              }
            }
          }
        }
      }
    }
  }

  return specs;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
}

function collectImportSpecifiers(source: string): Set<string> {
  const specs = new Set<string>();
  const cleaned = stripComments(source);
  const re =
    /import\s+['"]([^'"]+)['"]|(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleaned)) !== null) {
    const spec = match[1] ?? match[2] ?? match[3];
    if (spec) specs.add(spec);
  }
  return specs;
}

function walkAppFiles(absDir: string, relBase: string, appRootAbs: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      if (abs !== appRootAbs && existsSync(path.join(abs, 'package.json'))) continue;
      walkAppFiles(abs, rel, appRootAbs, out);
      continue;
    }
    if (!SOURCE_EXT.test(entry.name)) continue;
    out.push(rel.replaceAll('\\', '/'));
  }
}

function workspacePackageRoot(specifier: string): string | null {
  if (specifier === 'nextrush' || specifier.startsWith('nextrush/')) return 'nextrush';
  if (specifier.startsWith('@nextrush/')) {
    const parts = specifier.split('/');
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : null;
  }
  return null;
}

export function checkAppsBoundaries(repoRoot: string): ArchitectureViolation[] {
  const appsRoot = path.join(repoRoot, 'apps');
  if (!existsSync(appsRoot)) return [];
  let appEntries;
  try {
    appEntries = readdirSync(appsRoot, { withFileTypes: true });
  } catch {
    return [];
  }

  const violations: ArchitectureViolation[] = [];
  for (const entry of appEntries) {
    if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
    const appDirRel = `apps/${entry.name}`;
    const appDirAbs = path.join(repoRoot, appDirRel);
    const pkgPath = path.join(appDirAbs, 'package.json');
    if (!existsSync(pkgPath)) continue;

    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
    const declared = new Set<string>();
    for (const field of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ] as const) {
      const block = pkg[field];
      if (block === null || typeof block !== 'object') continue;
      for (const name of Object.keys(block as Record<string, unknown>)) {
        declared.add(name);
      }
    }

    const files: string[] = [];
    walkAppFiles(appDirAbs, appDirRel, appDirAbs, files);
    for (const rel of files) {
      const abs = path.join(repoRoot, rel);
      const source = readFileSync(abs, 'utf8');
      for (const spec of collectRealImportSpecifiers(source)) {
        const wsRoot = workspacePackageRoot(spec);
        if (wsRoot !== null) {
          if (!declared.has(wsRoot)) {
            violations.push({
              rule: 'apps-undeclared-workspace-import',
              file: rel,
              detail: `Imports undeclared workspace package "${wsRoot}" (specifier "${spec}"); declare it in ${appDirRel}/package.json`,
            });
          }
          continue;
        }
        if (spec.startsWith('./') || spec.startsWith('../')) {
          const resolvedRel = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
          if (/^packages\/(?:.+\/)?dist(?:\/|$)/.test(resolvedRel)) {
            violations.push({
              rule: 'apps-relative-dist-import',
              file: rel,
              detail: `Relative import "${spec}" bypasses workspace resolution into "${resolvedRel}"; import the workspace package specifier instead`,
            });
          } else if (/^packages\//.test(resolvedRel) || /^scripts\//.test(resolvedRel)) {
            violations.push({
              rule: 'apps-relative-internal-import',
              file: rel,
              detail: `Relative import "${spec}" bypasses workspace boundaries into "${resolvedRel}"; use a declared package export or an app-local implementation`,
            });
          }
        }
      }
    }
  }

  return violations;
}

function packageImportsWorkspaceDep(
  repoRoot: string,
  pkgDir: string,
  depName: string,
  options: { readonly includeTests?: boolean } = {}
): boolean {
  const scanRoots =
    options.includeTests === true
      ? [
          { abs: path.join(repoRoot, pkgDir, 'src'), rel: `${pkgDir}/src` },
          { abs: path.join(repoRoot, pkgDir, 'bench'), rel: `${pkgDir}/bench` },
          { abs: path.join(repoRoot, pkgDir, 'scripts'), rel: `${pkgDir}/scripts` },
        ]
      : [{ abs: path.join(repoRoot, pkgDir, 'src'), rel: `${pkgDir}/src` }];

  for (const root of scanRoots) {
    if (!existsSync(root.abs)) continue;
    const files: string[] = [];
    walkFiles(root.abs, root.rel, files);
    for (const rel of files) {
      if (options.includeTests !== true && isTestPath(rel)) continue;
      const content = readFileSync(path.join(repoRoot, rel), 'utf8');
      for (const spec of collectImportSpecifiers(content)) {
        if (spec === depName || spec.startsWith(`${depName}/`)) return true;
      }
    }
  }
  return false;
}

function isTypesSpecifier(specifier: string): boolean {
  return specifier === '@nextrush/types' || specifier.startsWith('@nextrush/types/');
}

function splitBraceSpecifiers(
  tokens: readonly SourceToken[],
  openIdx: number,
  closeIdx: number
): SourceToken[][] {
  const parts: SourceToken[][] = [];
  let current: SourceToken[] = [];
  for (let i = openIdx + 1; i < closeIdx; i += 1) {
    const tok = tokens[i]!;
    if (tok.kind === 'punct' && tok.value === ',') {
      if (current.length > 0) parts.push(current);
      current = [];
      continue;
    }
    current.push(tok);
  }
  if (current.length > 0) parts.push(current);
  return parts;
}

function isTypeOnlyBraceSpecifier(spec: readonly SourceToken[]): boolean {
  return (
    spec.length >= 2 &&
    spec[0]?.kind === 'ident' &&
    spec[0].value === 'type' &&
    !(spec[1]?.kind === 'ident' && spec[1].value === 'as' && spec.length <= 3)
  );
}

function isTypeAliasEquals(tokens: readonly SourceToken[], eqIdx: number): boolean {
  for (let k = eqIdx - 1; k >= 0; k -= 1) {
    const cur = tokens[k]!;
    if (cur.kind === 'punct' && (cur.value === ';' || cur.value === '{' || cur.value === '}')) {
      return false;
    }
    if (cur.kind === 'ident') {
      if (cur.value === 'const' || cur.value === 'let' || cur.value === 'var' || cur.value === 'function' || cur.value === 'class') {
        return false;
      }
      if (cur.value === 'type') {
        const before = tokens[k - 1];
        if (
          before === undefined ||
          (before.kind === 'punct' && (before.value === ';' || before.value === '{' || before.value === '}')) ||
          (before.kind === 'ident' && (before.value === 'export' || before.value === 'declare'))
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

function isTypeAnnotationColon(tokens: readonly SourceToken[], colonIdx: number): boolean {
  const prev = tokens[colonIdx - 1];
  if (prev === undefined) return false;
  if (prev.kind === 'punct' && (prev.value === ')' || prev.value === '?')) return true;
  if (prev.kind === 'ident') {
    const beforeId = tokens[colonIdx - 2];
    if (
      beforeId?.kind === 'ident' &&
      (beforeId.value === 'const' ||
        beforeId.value === 'let' ||
        beforeId.value === 'var' ||
        beforeId.value === 'readonly' ||
        beforeId.value === 'public' ||
        beforeId.value === 'private' ||
        beforeId.value === 'protected' ||
        beforeId.value === 'override')
    ) {
      return true;
    }
  }
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = colonIdx - 1; i >= 0; i -= 1) {
    const t = tokens[i]!;
    if (t.kind === 'punct') {
      if (t.value === '}') {
        braceDepth += 1;
        continue;
      }
      if (t.value === '{') {
        if (braceDepth > 0) {
          braceDepth -= 1;
          continue;
        }
        const beforeBrace = tokens[i - 1];
        if (beforeBrace === undefined) return false;
        if (beforeBrace.kind === 'punct') {
          if (beforeBrace.value === '=') return isTypeAliasEquals(tokens, i - 1);
          if (beforeBrace.value === ':') return isTypeAnnotationColon(tokens, i - 1);
          return false;
        }
        if (beforeBrace.kind === 'ident') {
          if (beforeBrace.value === 'return') return false;
          for (let k = i - 1; k >= 0; k -= 1) {
            const bt = tokens[k]!;
            if (bt.kind === 'punct' && (bt.value === ';' || bt.value === '{' || bt.value === '}')) break;
            if (bt.kind === 'ident' && (bt.value === 'interface' || bt.value === 'type' || bt.value === 'class')) {
              return true;
            }
          }
        }
        return false;
      }
      if (t.value === ')') {
        parenDepth += 1;
        continue;
      }
      if (t.value === '(') {
        if (parenDepth > 0) {
          parenDepth -= 1;
          continue;
        }
        return true;
      }
      if (t.value === ']') {
        bracketDepth += 1;
        continue;
      }
      if (t.value === '[') {
        if (bracketDepth > 0) {
          bracketDepth -= 1;
          continue;
        }
        return false;
      }
      if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) {
        if (t.value === '?') {
          const next = tokens[i + 1];
          if (next?.kind === 'punct' && next.value === ':') continue;
          return false;
        }
        if (t.value === ';') break;
      }
    }
  }
  return true;
}

function isTypePositionBeforeImport(tokens: readonly SourceToken[], importIdx: number): boolean {
  const prev = tokens[importIdx - 1];
  if (prev === undefined) return false;
  if (prev.kind === 'punct') {
    if (prev.value === ':') return isTypeAnnotationColon(tokens, importIdx - 1);
    if (prev.value === '|' || prev.value === '&' || prev.value === '<') {
      return true;
    }
    return false;
  }
  if (prev.kind !== 'ident') return false;
  if (
    prev.value === 'as' ||
    prev.value === 'satisfies' ||
    prev.value === 'readonly' ||
    prev.value === 'extends' ||
    prev.value === 'implements'
  ) {
    return true;
  }
  if (prev.value !== 'typeof') return false;
  const beforeTypeof = tokens[importIdx - 2];
  if (beforeTypeof === undefined) return false;
  if (beforeTypeof.kind === 'punct') {
    if (beforeTypeof.value === ':') return isTypeAnnotationColon(tokens, importIdx - 2);
    if (beforeTypeof.value === '|' || beforeTypeof.value === '&' || beforeTypeof.value === '<') {
      return true;
    }
    if (beforeTypeof.value === '=') {
      return isTypeAliasEquals(tokens, importIdx - 2);
    }
    return false;
  }
  return (
    beforeTypeof.kind === 'ident' &&
    (beforeTypeof.value === 'as' ||
      beforeTypeof.value === 'satisfies' ||
      beforeTypeof.value === 'readonly' ||
      beforeTypeof.value === 'extends' ||
      beforeTypeof.value === 'implements' ||
      beforeTypeof.value === 'keyof' ||
      beforeTypeof.value === 'infer' ||
      beforeTypeof.value === 'is' ||
      beforeTypeof.value === 'in')
  );
}

function findRuntimeExportsInTypesDistJs(source: string): string[] {
  const tokens = tokenizeImportSyntax(source);
  const flagged: string[] = [];
  let braceDepth = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.kind === 'punct') {
      if (tok.value === '{') braceDepth += 1;
      else if (tok.value === '}') braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (braceDepth !== 0 || tok.kind !== 'ident') continue;
    if (i > 0 && tokens[i - 1]?.kind === 'punct' && tokens[i - 1]?.value === '.') continue;

    if (
      tok.value === 'module' &&
      tokens[i + 1]?.kind === 'punct' &&
      tokens[i + 1]?.value === '.' &&
      tokens[i + 2]?.kind === 'ident' &&
      tokens[i + 2]?.value === 'exports'
    ) {
      flagged.push('module.exports');
      continue;
    }

    if (
      tok.value === 'exports' &&
      tokens[i + 1]?.kind === 'punct' &&
      tokens[i + 1]?.value === '.' &&
      tokens[i + 2]?.kind === 'ident'
    ) {
      flagged.push(`exports.${tokens[i + 2]!.value}`);
      continue;
    }

    if (tok.value !== 'export') continue;
    const next = tokens[i + 1];
    if (!next) continue;
    if (
      next.kind === 'punct' &&
      next.value === '{' &&
      tokens[i + 2]?.kind === 'punct' &&
      tokens[i + 2]?.value === '}' &&
      tokens[i + 3]?.value !== 'from'
    ) {
      i += 2;
      continue;
    }
    flagged.push(next.value);
  }

  return flagged;
}

function findRuntimeExportNamesInTypesFile(source: string): string[] {
  const tokens = tokenizeImportSyntax(source);
  const flagged: string[] = [];
  let braceDepth = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.kind === 'punct') {
      if (tok.value === '{') braceDepth += 1;
      else if (tok.value === '}') braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (braceDepth !== 0 || tok.kind !== 'ident' || tok.value !== 'export') continue;
    if (i > 0 && tokens[i - 1]?.kind === 'punct' && tokens[i - 1]?.value === '.') continue;

    const next = tokens[i + 1];
    if (!next) continue;

    if (next.kind === 'ident' && (next.value === 'type' || next.value === 'interface')) {
      continue;
    }

    if (next.kind === 'ident' && next.value === 'declare') {
      const decl = tokens[i + 2];
      if (
        decl?.kind === 'ident' &&
        decl.value === 'const' &&
        tokens[i + 3]?.kind === 'ident' &&
        tokens[i + 4]?.kind === 'punct' &&
        tokens[i + 4]?.value === ':' &&
        tokens[i + 5]?.kind === 'ident' &&
        tokens[i + 5]?.value === 'unique' &&
        tokens[i + 6]?.kind === 'ident' &&
        tokens[i + 6]?.value === 'symbol' &&
        tokens[i + 7]?.value !== '='
      ) {
        continue;
      }
      if (decl?.kind === 'ident' && (decl.value === 'type' || decl.value === 'interface')) {
        continue;
      }
      const nameTok =
        decl?.kind === 'ident' && (decl.value === 'const' || decl.value === 'let' || decl.value === 'var' || decl.value === 'function' || decl.value === 'class' || decl.value === 'enum')
          ? tokens[i + 3]
          : decl;
      flagged.push(nameTok?.value ?? 'declare');
      continue;
    }

    if (next.kind === 'punct' && next.value === '{') {
      let closeIdx = -1;
      let depth = 1;
      for (let k = i + 2; k < tokens.length; k += 1) {
        const cur = tokens[k]!;
        if (cur.kind === 'punct' && cur.value === '{') depth += 1;
        else if (cur.kind === 'punct' && cur.value === '}') {
          depth -= 1;
          if (depth === 0) {
            closeIdx = k;
            break;
          }
        }
      }
      if (closeIdx === -1) continue;
      const specifiers = splitBraceSpecifiers(tokens, i + 1, closeIdx);
      if (specifiers.length === 0) {
        flagged.push('{}');
      } else {
        for (const spec of specifiers) {
          if (!isTypeOnlyBraceSpecifier(spec)) flagged.push(spec[0]?.value ?? 'export');
        }
      }
      i = closeIdx;
      continue;
    }

    if (next.kind === 'punct' && next.value === '*') {
      let k = i + 2;
      if (tokens[k]?.kind === 'ident' && tokens[k]?.value === 'as') k += 2;
      if (tokens[k]?.kind === 'ident' && tokens[k]?.value === 'from' && tokens[k + 1]?.kind === 'string') {
        flagged.push(`* from '${tokens[k + 1]!.value}'`);
      } else {
        flagged.push('*');
      }
      continue;
    }

    if (next.kind === 'punct' && next.value === '=') {
      flagged.push('export =');
      continue;
    }

    if (next.kind === 'ident') {
      if (next.value === 'default') {
        const afterDefault = tokens[i + 2];
        if (afterDefault?.kind === 'ident' && afterDefault.value === 'interface') continue;
        flagged.push('default');
        continue;
      }
      if (next.value === 'async' && tokens[i + 2]?.kind === 'ident' && tokens[i + 2]?.value === 'function') {
        flagged.push(tokens[i + 3]?.value ?? 'async function');
        continue;
      }
      if (next.value === 'const' && tokens[i + 2]?.kind === 'ident' && tokens[i + 2]?.value === 'enum') {
        flagged.push(tokens[i + 3]?.value ?? 'enum');
        continue;
      }
      if (next.value === 'abstract' && tokens[i + 2]?.kind === 'ident' && tokens[i + 2]?.value === 'class') {
        flagged.push(tokens[i + 3]?.value ?? 'class');
        continue;
      }
      if (
        next.value === 'function' ||
        next.value === 'class' ||
        next.value === 'const' ||
        next.value === 'let' ||
        next.value === 'var' ||
        next.value === 'enum' ||
        next.value === 'namespace'
      ) {
        flagged.push(tokens[i + 2]?.value ?? next.value);
        continue;
      }
    }
  }

  return flagged;
}

function findRuntimeTypesImportsInSource(source: string): string[] {
  const tokens = tokenizeImportSyntax(source);
  const hits: string[] = [];

  const isMemberAccess = (index: number): boolean =>
    index > 0 && tokens[index - 1]?.kind === 'punct' && tokens[index - 1]?.value === '.';

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.kind !== 'ident' || isMemberAccess(i)) continue;

    if (tok.value === 'require') {
      const next = tokens[i + 1];
      if (
        next?.kind === 'punct' &&
        next.value === '(' &&
        tokens[i + 2]?.kind === 'string' &&
        isTypesSpecifier(tokens[i + 2]!.value)
      ) {
        hits.push(`require('${tokens[i + 2]!.value}')`);
        continue;
      }
      if (
        next?.kind === 'punct' &&
        next.value === '.' &&
        tokens[i + 2]?.kind === 'ident' &&
        tokens[i + 2]?.value === 'resolve' &&
        tokens[i + 3]?.kind === 'punct' &&
        tokens[i + 3]?.value === '(' &&
        tokens[i + 4]?.kind === 'string' &&
        isTypesSpecifier(tokens[i + 4]!.value)
      ) {
        hits.push(`require.resolve('${tokens[i + 4]!.value}')`);
        continue;
      }
    }

    if (tok.value === 'import') {
      const next = tokens[i + 1];
      if (!next) continue;
      if (next.kind === 'punct' && (next.value === '.' || next.value === ':')) continue;
      if (next.kind === 'string') {
        if (isTypesSpecifier(next.value)) hits.push(`import '${next.value}'`);
        continue;
      }
      if (next.kind === 'punct' && next.value === '(') {
        if (
          tokens[i + 2]?.kind === 'string' &&
          tokens[i + 3]?.kind === 'punct' &&
          (tokens[i + 3]?.value === ')' || tokens[i + 3]?.value === ',') &&
          isTypesSpecifier(tokens[i + 2]!.value)
        ) {
          const dot = tokens[i + 4];
          const member = tokens[i + 5];
          const afterMember = tokens[i + 6];
          const isPromiseMethod =
            member?.kind === 'ident' &&
            (member.value === 'then' || member.value === 'catch' || member.value === 'finally');
          const isTypeQuery =
            tokens[i + 3]?.value === ')' &&
            isTypePositionBeforeImport(tokens, i) &&
            dot?.kind === 'punct' &&
            dot.value === '.' &&
            member?.kind === 'ident' &&
            !isPromiseMethod &&
            !(afterMember?.kind === 'punct' && afterMember.value === '(');
          if (!isTypeQuery) {
            hits.push(`import('${tokens[i + 2]!.value}')`);
          }
        }
        continue;
      }
      if (
        next.kind === 'ident' &&
        next.value === 'type' &&
        tokens[i + 2]?.value !== 'from' &&
        tokens[i + 2]?.value !== ','
      ) continue;

      let depth = 0;
      let fromIdx = -1;
      for (let j = i + 1; j < tokens.length; j += 1) {
        const cur = tokens[j]!;
        if (cur.kind === 'punct') {
          if (cur.value === '{' || cur.value === '(' || cur.value === '[') depth += 1;
          else if (cur.value === '}' || cur.value === ')' || cur.value === ']') depth = Math.max(0, depth - 1);
          else if (cur.value === ';' && depth === 0) break;
        } else if (cur.kind === 'ident' && cur.value === 'from' && depth === 0) {
          fromIdx = j;
          break;
        }
      }
      if (fromIdx === -1) continue;
      const specTok = tokens[fromIdx + 1];
      if (specTok?.kind !== 'string' || !isTypesSpecifier(specTok.value)) {
        i = fromIdx + 1;
        continue;
      }
      const clauseOpen = tokens[i + 1];
      const clauseClose = tokens[fromIdx - 1];
      if (
        clauseOpen?.kind === 'punct' &&
        clauseOpen.value === '{' &&
        clauseClose?.kind === 'punct' &&
        clauseClose.value === '}'
      ) {
        const specifiers = splitBraceSpecifiers(tokens, i + 1, fromIdx - 1);
        const allTypeOnly = specifiers.length > 0 && specifiers.every(isTypeOnlyBraceSpecifier);
        if (!allTypeOnly) {
          hits.push(`import from '${specTok.value}'`);
        }
      } else {
        hits.push(`import from '${specTok.value}'`);
      }
      i = fromIdx + 1;
      continue;
    }

    if (tok.value === 'export') {
      const next = tokens[i + 1];
      if (!next) continue;
      if (next.kind === 'ident' && next.value === 'type') continue;
      if (next.kind === 'punct' && next.value === '*') {
        let k = i + 2;
        if (tokens[k]?.kind === 'ident' && tokens[k]?.value === 'as') k += 2;
        if (
          tokens[k]?.kind === 'ident' &&
          tokens[k]?.value === 'from' &&
          tokens[k + 1]?.kind === 'string' &&
          isTypesSpecifier(tokens[k + 1]!.value)
        ) {
          hits.push(`export * from '${tokens[k + 1]!.value}'`);
          i = k + 1;
        }
        continue;
      }
      if (next.kind === 'punct' && next.value === '{') {
        let depth = 1;
        let closeIdx = -1;
        for (let k = i + 2; k < tokens.length; k += 1) {
          const cur = tokens[k]!;
          if (cur.kind === 'punct' && cur.value === '{') depth += 1;
          else if (cur.kind === 'punct' && cur.value === '}') {
            depth -= 1;
            if (depth === 0) {
              closeIdx = k;
              break;
            }
          }
        }
        if (closeIdx === -1) continue;
        if (
          tokens[closeIdx + 1]?.kind === 'ident' &&
          tokens[closeIdx + 1]?.value === 'from' &&
          tokens[closeIdx + 2]?.kind === 'string' &&
          isTypesSpecifier(tokens[closeIdx + 2]!.value)
        ) {
          const specifiers = splitBraceSpecifiers(tokens, i + 1, closeIdx);
          const allTypeOnly = specifiers.length > 0 && specifiers.every(isTypeOnlyBraceSpecifier);
          if (!allTypeOnly) {
            hits.push(`export from '${tokens[closeIdx + 2]!.value}'`);
          }
          i = closeIdx + 2;
        }
      }
    }
  }

  return hits;
}

function countLines(content: string): number {
  if (content.length === 0) return 0;
  let lines = 0;
  for (let i = 0; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) lines += 1;
  }
  return content.charCodeAt(content.length - 1) === 10 ? lines : lines + 1;
}

export function checkLocBudgets(repoRoot: string): ArchitectureViolation[] {
  const violations: ArchitectureViolation[] = [];
  for (const budget of LOC_BUDGETS) {
    const absDir = path.join(repoRoot, budget.dir);
    if (!existsSync(absDir)) continue;
    const files: string[] = [];
    walkFiles(absDir, budget.dir, files);
    let totalLines = 0;
    for (const rel of files) {
      if (!SOURCE_EXT.test(rel) || isTestPath(rel)) continue;
      totalLines += countLines(readFileSync(path.join(repoRoot, rel), 'utf8'));
    }
    if (totalLines > budget.maxLines) {
      violations.push({
        rule: 'loc-budget',
        file: budget.dir,
        detail: `${budget.dir} exceeds LOC budget: ${totalLines} lines > ${budget.maxLines} max (excluding __tests__)`,
      });
    }
  }
  return violations;
}

function walkDistJsFiles(absDir: string, relBase: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      walkDistJsFiles(abs, rel, out);
      continue;
    }
    if (!/\.(?:[cm]?js)$/.test(entry.name)) continue;
    out.push(rel.replaceAll('\\', '/'));
  }
}

export function checkTypesPurity(repoRoot: string): ArchitectureViolation[] {
  const violations: ArchitectureViolation[] = [];
  const typesTsExt = /\.[cm]?tsx?$/;
  const typesSrc = path.join(repoRoot, 'packages/types/src');
  if (existsSync(typesSrc)) {
    const files: string[] = [];
    walkFiles(typesSrc, 'packages/types/src', files);
    for (const rel of files) {
      if (isTestPath(rel) || !typesTsExt.test(rel)) continue;
      const content = readFileSync(path.join(repoRoot, rel), 'utf8');
      for (const name of findRuntimeExportNamesInTypesFile(content)) {
        if (TYPES_TOKEN_ALLOWLIST.has(name)) continue;
        violations.push({
          rule: 'types-purity',
          file: rel,
          detail: `Runtime export "${name}" is forbidden in @nextrush/types (compile-time types and unique symbol declarations only)`,
        });
      }
    }
  }

  const typesDist = path.join(repoRoot, 'packages/types/dist');
  if (existsSync(typesDist)) {
    const forbiddenDistNames = new Set(['symbols.js', 'symbols.mjs', 'symbols.cjs', 'symbols.d.ts', 'symbols.d.mts', 'symbols.d.cts']);
    for (const forbidden of forbiddenDistNames) {
      const absForbidden = path.join(typesDist, forbidden);
      if (existsSync(absForbidden)) {
        violations.push({
          rule: 'types-purity',
          file: `packages/types/dist/${forbidden}`,
          detail: `Forbidden @nextrush/types dist artifact "${forbidden}" must not exist`,
        });
      }
    }
    const distFiles: string[] = [];
    walkDistJsFiles(typesDist, 'packages/types/dist', distFiles);
    for (const rel of distFiles) {
      const content = readFileSync(path.join(repoRoot, rel), 'utf8');
      for (const name of findRuntimeExportsInTypesDistJs(content)) {
        violations.push({
          rule: 'types-purity',
          file: rel,
          detail: `Runtime export "${name}" is forbidden in packages/types/dist (empty export {} only)`,
        });
      }
    }
  }

  const packages = findWorkspacePackages(repoRoot);
  for (const pkg of packages) {
    if (pkg.name === '@nextrush/types' || pkg.dir === 'packages/types') continue;
    const srcAbs = path.join(repoRoot, pkg.dir, 'src');
    if (existsSync(srcAbs)) {
      const srcFiles: string[] = [];
      walkFiles(srcAbs, `${pkg.dir}/src`, srcFiles);
      for (const rel of srcFiles) {
        if (isTestPath(rel) || !typesTsExt.test(rel)) continue;
        const content = readFileSync(path.join(repoRoot, rel), 'utf8');
        if (!content.includes('@nextrush/types')) continue;
        for (const hit of findRuntimeTypesImportsInSource(content)) {
          violations.push({
            rule: 'types-purity',
            file: rel,
            detail: `Runtime import "${hit}" from @nextrush/types is forbidden (use import type / export type only)`,
          });
        }
      }
    }

    const distAbs = path.join(repoRoot, pkg.dir, 'dist');
    if (existsSync(distAbs)) {
      const distFiles: string[] = [];
      walkDistJsFiles(distAbs, `${pkg.dir}/dist`, distFiles);
      for (const rel of distFiles) {
        const content = readFileSync(path.join(repoRoot, rel), 'utf8');
        if (!content.includes('@nextrush/types')) continue;
        for (const spec of collectRealImportSpecifiers(content)) {
          if (!isTypesSpecifier(spec)) continue;
          violations.push({
            rule: 'types-purity',
            file: rel,
            detail: `Runtime dist import "${spec}" from @nextrush/types is forbidden`,
          });
        }
      }
    }
  }

  const appsRoot = path.join(repoRoot, 'apps');
  if (existsSync(appsRoot)) {
    let appEntries;
    try {
      appEntries = readdirSync(appsRoot, { withFileTypes: true });
    } catch {
      appEntries = [];
    }
    for (const entry of appEntries) {
      if (!entry.isDirectory()) continue;
      const appSrcAbs = path.join(appsRoot, entry.name, 'src');
      if (!existsSync(appSrcAbs)) continue;
      const appSrcFiles: string[] = [];
      walkFiles(appSrcAbs, `apps/${entry.name}/src`, appSrcFiles);
      for (const rel of appSrcFiles) {
        if (isTestPath(rel) || !typesTsExt.test(rel)) continue;
        const content = readFileSync(path.join(repoRoot, rel), 'utf8');
        if (!content.includes('@nextrush/types')) continue;
        for (const hit of findRuntimeTypesImportsInSource(content)) {
          violations.push({
            rule: 'types-purity',
            file: rel,
            detail: `Runtime import "${hit}" from @nextrush/types is forbidden (use import type / export type only)`,
          });
        }
      }
    }
  }

  return violations;
}

export function checkUnusedWorkspaceDeps(repoRoot: string): ArchitectureViolation[] {
  const violations: ArchitectureViolation[] = [];
  for (const { dir, name, pkg } of findWorkspacePackages(repoRoot)) {
    if (dir.includes('/conformance/deploy-verification')) continue;
    const deps = {
      ...(pkg.dependencies as Record<string, string> | undefined),
      ...(pkg.peerDependencies as Record<string, string> | undefined),
    };
    for (const [depName, range] of Object.entries(deps)) {
      if (!String(range).includes('workspace:')) continue;
      if (!depName.startsWith('@nextrush/') && depName !== 'nextrush') continue;
      if (packageImportsWorkspaceDep(repoRoot, dir, depName)) continue;
      violations.push({
        rule: 'no-unused-workspace-deps',
        file: `${dir}/package.json`,
        detail: `${name} declares unused workspace dependency "${depName}" (0 non-test src imports)`,
      });
    }

    const devDeps = (pkg.devDependencies as Record<string, string> | undefined) ?? {};
    for (const [depName, range] of Object.entries(devDeps)) {
      if (!String(range).includes('workspace:')) continue;
      if (!depName.startsWith('@nextrush/') && depName !== 'nextrush') continue;
      if (packageImportsWorkspaceDep(repoRoot, dir, depName, { includeTests: true })) continue;
      violations.push({
        rule: 'no-unused-workspace-deps',
        file: `${dir}/package.json`,
        detail: `${name} declares unused workspace devDependency "${depName}" (0 src/test imports; inflates turbo ^build)`,
      });
    }
  }
  return violations;
}

function findHelperDefinitions(
  repoRoot: string,
  helperName: string
): string[] {
  const files: string[] = [];
  walkFiles(path.join(repoRoot, 'packages'), 'packages', files);
  const defRe = new RegExp(
    `(?:export\\s+)?(?:(?:async\\s+)?function\\s+${helperName}\\s*\\(|const\\s+${helperName}\\s*(?::[^=]+)?=)`
  );
  const hits: string[] = [];
  for (const rel of files) {
    if (isTestPath(rel)) continue;
    if (rel.includes('/dist/')) continue;
    const content = readFileSync(path.join(repoRoot, rel), 'utf8');
    if (defRe.test(content)) hits.push(rel);
  }
  return hits;
}

export function checkDuplicateHelpers(repoRoot: string): ArchitectureViolation[] {
  const violations: ArchitectureViolation[] = [];
  for (const name of DUPLICATE_HELPER_NAMES) {
    const defs = findHelperDefinitions(repoRoot, name).filter((file) => {
      return !DUPLICATE_HELPER_ALLOWLIST.has(`${file}::${name}`);
    });
    const bannedOwner = BANNED_HELPER_OWNERS[name];
    if (bannedOwner !== undefined && defs.length > 0) {
      violations.push({
        rule: 'no-duplicate-helpers',
        file: defs.join(', '),
        detail: `Helper "${name}" was consolidated into ${bannedOwner}; remove this local copy`,
      });
      continue;
    }
    if (defs.length < 2) continue;
    violations.push({
      rule: 'no-duplicate-helpers',
      file: defs.join(', '),
      detail: `Helper "${name}" is defined in ${defs.length} packages; keep one owner under @nextrush/http-codec, @nextrush/stage-meta, or @nextrush/stage (or an explicit allowlisted variant)`,
    });
  }
  return violations;
}

function readWorkspaceDepNames(pkg: Record<string, unknown>): string[] {
  const names: string[] = [];
  for (const field of WORKSPACE_DEP_FIELDS) {
    const block = pkg[field] as Record<string, unknown> | undefined;
    if (!block || typeof block !== 'object') continue;
    for (const [name, range] of Object.entries(block)) {
      if (String(range).includes('workspace:')) names.push(name);
    }
  }
  return names;
}

const CANONICAL_PACKAGE_LAYERS: Readonly<Record<string, number>> = {
  '@nextrush/types': 1,
  '@nextrush/http-codec': 1,
  '@nextrush/schema': 1,
  '@nextrush/stage-meta': 1,
  '@nextrush/errors': 1,
  '@nextrush/stage': 1,
  '@nextrush/di': 2,
  '@nextrush/cls': 2,
  '@nextrush/stream': 2,
  '@nextrush/router': 2,
  '@nextrush/runtime': 2,
  '@nextrush/core': 2,
  '@nextrush/auth': 3,
  '@nextrush/tenancy': 3,
  '@nextrush/class': 3,
  '@nextrush/config': 3,
  '@nextrush/telemetry': 3,
  '@nextrush/profiler': 3,
  '@nextrush/otel': 3,
  '@nextrush/observe': 3,
  '@nextrush/ax': 3,
  '@nextrush/testing': 3,
  nextrush: 5,
  '@nextrush/dev': 5,
  'create-nextrush': 5,
};

const WORKSPACE_DEP_FIELDS = [
  'dependencies',
  'peerDependencies',
  'optionalDependencies',
  'devDependencies',
] as const;

const PUBLISHED_DEP_FIELDS = [
  'dependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

function resolveCanonicalLayer(name: string, dir: string): number | null {
  const explicit = CANONICAL_PACKAGE_LAYERS[name];
  if (explicit !== undefined) return explicit;
  if (
    dir.startsWith('packages/middleware/') ||
    dir.startsWith('packages/extensions/') ||
    dir.startsWith('packages/interop/') ||
    dir.startsWith('packages/identity/')
  ) {
    return 3;
  }
  if (dir.startsWith('packages/adapters/')) {
    return 4;
  }
  return null;
}

export function checkLayerDirection(repoRoot: string): ArchitectureViolation[] {
  const violations: ArchitectureViolation[] = [];
  const packages = findWorkspacePackages(repoRoot);
  const byName = new Map(packages.map((p) => [p.name, p]));

  const types = byName.get('@nextrush/types');
  if (types) {
    const ws = readWorkspaceDepNames(types.pkg);
    if (ws.length > 0) {
      violations.push({
        rule: 'layer-direction',
        file: `${types.dir}/package.json`,
        detail: `@nextrush/types must have 0 workspace deps; found: ${ws.join(', ')}`,
      });
    }
  }

  for (const pkg of packages) {
    if (pkg.name === '@nextrush/shared') {
      violations.push({
        rule: 'layer-direction',
        file: `${pkg.dir}/package.json`,
        detail: 'Workspace package @nextrush/shared is forbidden (use @nextrush/http-codec, @nextrush/stage-meta, @nextrush/schema, or @nextrush/stage)',
      });
    }
    for (const field of WORKSPACE_DEP_FIELDS) {
      const block = pkg.pkg[field] as Record<string, string> | undefined;
      if (!block || typeof block !== 'object') continue;
      if (Object.hasOwn(block, '@nextrush/shared')) {
        violations.push({
          rule: 'layer-direction',
          file: `${pkg.dir}/package.json`,
          detail: `${pkg.name} must not declare ${field} edge to forbidden package @nextrush/shared`,
        });
      }
    }

    const isPrivate = pkg.pkg.private === true;
    const pkgLayer = isPrivate ? null : resolveCanonicalLayer(pkg.name, pkg.dir);

    if (!isPrivate && pkgLayer === null) {
      violations.push({
        rule: 'layer-direction',
        file: `${pkg.dir}/package.json`,
        detail: `Non-private package ${pkg.name} is missing from the canonical layer map`,
      });
    }

    if (!isPrivate) {
      for (const field of WORKSPACE_DEP_FIELDS) {
        const block = pkg.pkg[field] as Record<string, string> | undefined;
        if (!block || typeof block !== 'object') continue;
        for (const depName of Object.keys(block)) {
          const target = byName.get(depName);
          if (!target) continue;
          if (target.pkg.private === true) {
            violations.push({
              rule: 'layer-direction',
              file: `${pkg.dir}/package.json`,
              detail: `Non-private package ${pkg.name} must not declare ${field} edge to private package ${depName}`,
            });
            continue;
          }
          if (pkgLayer !== null) {
            const targetLayer = resolveCanonicalLayer(target.name, target.dir);
            if (targetLayer !== null && targetLayer > pkgLayer) {
              violations.push({
                rule: 'layer-direction',
                file: `${pkg.dir}/package.json`,
                detail: `${pkg.name} (L${pkgLayer}) must not declare upward ${field} edge to ${depName} (L${targetLayer})`,
              });
            }
          }
        }
      }
    }

    if (pkg.dir.startsWith('packages/middleware/')) {
      const allDeps = new Set<string>();
      for (const field of WORKSPACE_DEP_FIELDS) {
        const block = pkg.pkg[field] as Record<string, string> | undefined;
        if (!block) continue;
        for (const depName of Object.keys(block)) {
          allDeps.add(depName);
        }
      }
      if (allDeps.has('@nextrush/runtime')) {
        violations.push({
          rule: 'layer-direction',
          file: `${pkg.dir}/package.json`,
          detail: `${pkg.name} (middleware layer) must not depend on @nextrush/runtime`,
        });
      }
      if (allDeps.has('@nextrush/stage')) {
        violations.push({
          rule: 'layer-direction',
          file: `${pkg.dir}/package.json`,
          detail: `${pkg.name} (middleware layer) must not depend on @nextrush/stage (use @nextrush/stage-meta)`,
        });
      }
    }
  }

  return violations;
}

export function checkWorkspaceCycles(repoRoot: string): ArchitectureViolation[] {
  const packages = findWorkspacePackages(repoRoot);
  const byName = new Map(packages.map((p) => [p.name, p]));
  const adj = new Map<string, string[]>();

  for (const p of packages) {
    const deps = new Set<string>();
    for (const field of [
      'dependencies',
      'devDependencies',
      'optionalDependencies',
      'peerDependencies',
    ] as const) {
      const block = p.pkg[field];
      if (block === null || typeof block !== 'object') continue;
      for (const name of Object.keys(block as Record<string, unknown>)) {
        if (byName.has(name)) deps.add(name);
      }
    }
    adj.set(p.name, [...deps]);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];
  const violations: ArchitectureViolation[] = [];
  const reported = new Set<string>();

  const dfs = (node: string): void => {
    if (visited.has(node)) return;
    if (visiting.has(node)) {
      const start = stack.indexOf(node);
      const cycle = start >= 0 ? [...stack.slice(start), node] : [node, node];
      const key = cycle.slice(0, -1).sort().join('>');
      if (!reported.has(key)) {
        reported.add(key);
        const pkg = byName.get(node);
        violations.push({
          rule: 'no-workspace-cycles',
          file: pkg !== undefined ? `${pkg.dir}/package.json` : 'packages/',
          detail: `Workspace dependency cycle (deps+devDeps+peers): ${cycle.join(' -> ')}`,
        });
      }
      return;
    }
    visiting.add(node);
    stack.push(node);
    for (const next of adj.get(node) ?? []) {
      dfs(next);
    }
    stack.pop();
    visiting.delete(node);
    visited.add(node);
  };

  for (const name of adj.keys()) {
    dfs(name);
  }
  return violations;
}

export function checkPinnedWorkspaceStar(repoRoot: string): ArchitectureViolation[] {
  const violations: ArchitectureViolation[] = [];
  const packages = findWorkspacePackages(repoRoot);
  for (const pkg of packages) {
    if (pkg.pkg.private === true) continue;
    for (const field of PUBLISHED_DEP_FIELDS) {
      const block = pkg.pkg[field] as Record<string, string> | undefined;
      if (!block || typeof block !== 'object') continue;
      for (const [depName, range] of Object.entries(block)) {
        if (range.trim() === 'workspace:*') {
          violations.push({
            rule: 'no-pinned-workspace-star',
            file: `${pkg.dir}/package.json`,
            detail: `${pkg.name} declares exact-pin "${depName}": "workspace:*" in ${field}; use "workspace:^" so patch/prerelease bumps do not cascade across dependents or break peer resolution`,
          });
        }
      }
    }
  }
  return violations;
}

export function validateArchitectureBoundaries(repoRoot: string): ArchitectureViolation[] {
  return [
    ...checkTypesPurity(repoRoot),
    ...checkUnusedWorkspaceDeps(repoRoot),
    ...checkDuplicateHelpers(repoRoot),
    ...checkLayerDirection(repoRoot),
    ...checkWorkspaceCycles(repoRoot),
    ...checkPinnedWorkspaceStar(repoRoot),
    ...checkLocBudgets(repoRoot),
    ...checkTestTypingLedger(repoRoot),
    ...checkUniversalTestTypingAndLint(repoRoot),
    ...checkAppsBoundaries(repoRoot),
  ];
}

function main(): void {
  const repoRoot = path.resolve(import.meta.dirname, '..');
  const violations = validateArchitectureBoundaries(repoRoot);
  if (violations.length === 0) {
    console.log(
      'architecture boundaries OK (types purity, unused deps, duplicates, layer direction, cycles, workspace:^ ranges, LOC budgets, apps boundaries).',
    );
    return;
  }
  for (const v of violations) {
    console.error(`[${v.rule}] ${v.file}: ${v.detail}`);
  }
  console.error(`\n${violations.length} architecture boundary violation(s).`);
  process.exit(1);
}

const isEntry =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) {
  main();
}
