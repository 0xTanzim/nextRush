import {
  ADAPTER_PACKAGE_NAMES,
  getAdapterPackages,
  getMiddlewarePackages,
  MIDDLEWARE_PACKAGE_NAMES,
  MIN_NODE_MAJOR,
} from '../constants.js';
import {
  dependencyManifest,
  getManifestPackageNames,
  type ManifestEntry,
} from '../dependency-manifest.js';
import { getPackageRange } from '../version-store.js';
import type { DependencySet, MiddlewarePreset, PackageManager, ProjectOptions, Runtime } from '../types.js';

export function getAllPossiblePackageNames(): string[] {
  const names = new Set<string>(getManifestPackageNames());
  for (const [pkgName, entry] of Object.entries(dependencyManifest)) {
    if (entry.resolve !== 'latest-compatible') {
      names.delete(pkgName);
    }
  }
  for (const preset of Object.keys(MIDDLEWARE_PACKAGE_NAMES) as MiddlewarePreset[]) {
    for (const pkgName of MIDDLEWARE_PACKAGE_NAMES[preset]) {
      names.add(pkgName);
    }
  }
  for (const pkgName of Object.values(ADAPTER_PACKAGE_NAMES)) {
    if (pkgName) names.add(pkgName);
  }
  return [...names];
}

function resolveManifestRange(pkgName: string, entry: ManifestEntry): string {
  switch (entry.resolve) {
    case 'latest-compatible':
      return getPackageRange(pkgName);
    case 'toolchain':
      return getToolchainRange(pkgName as 'typescript' | 'vitest' | 'dotenv' | '@types/node' | 'oxlint');
    default:
      return entry.resolve;
  }
}

function manifestEntryApplies(entry: ManifestEntry, options: ProjectOptions): boolean {
  if (entry.runtimes && !entry.runtimes.includes(options.runtime)) return false;
  if (entry.templates && !entry.templates.includes(options.style)) return false;
  return true;
}

export function getDependencies(options: ProjectOptions): DependencySet {
  const dependencies: Record<string, string> = {};
  const devDependencies: Record<string, string> = {};

  for (const [pkgName, entry] of Object.entries(dependencyManifest)) {
    if (!manifestEntryApplies(entry, options)) continue;
    const range = resolveManifestRange(pkgName, entry);
    if (entry.scope === 'dependency') {
      dependencies[pkgName] = range;
    } else {
      devDependencies[pkgName] = range;
    }
  }

  const middlewareDeps = getMiddlewarePackages()[options.middleware];
  Object.assign(dependencies, middlewareDeps);

  const adapterDeps = getAdapterPackages()[options.runtime];
  Object.assign(dependencies, adapterDeps);

  return { dependencies, devDependencies };
}

declare const __VITEST_RANGE__: string;
declare const __OXLINT_RANGE__: string;

declare const __TYPESCRIPT_RANGE__: string;
declare const __TYPES_NODE_RANGE__: string;
declare const __DOTENV_RANGE__: string;

function getToolchainRange(pkg: 'typescript' | 'vitest' | 'dotenv' | '@types/node' | 'oxlint'): string {
  if (pkg === 'typescript') {
    return typeof __TYPESCRIPT_RANGE__ !== 'undefined' ? __TYPESCRIPT_RANGE__ : '^7.1.2';
  }
  if (pkg === 'oxlint') {
    return typeof __OXLINT_RANGE__ !== 'undefined' ? __OXLINT_RANGE__ : '1.98.0';
  }
  if (pkg === 'vitest') {
    return typeof __VITEST_RANGE__ !== 'undefined' ? __VITEST_RANGE__ : '^5.1.2';
  }
  if (pkg === 'dotenv') {
    return typeof __DOTENV_RANGE__ !== 'undefined' ? __DOTENV_RANGE__ : '^18.0.10';
  }

  const rawRange = typeof __TYPES_NODE_RANGE__ !== 'undefined' ? __TYPES_NODE_RANGE__ : `^${MIN_NODE_MAJOR.toString()}.0.0`;
  const major = Number(/(\d+)/.exec(rawRange)?.[1]);
  if (Number.isFinite(major) && major > MIN_NODE_MAJOR) {
    return `^${MIN_NODE_MAJOR.toString()}.0.0`;
  }
  return rawRange;
}

export function getPackageMetadata(
  packageManager: PackageManager,
  runtime: Runtime
): {
  engines?: { node: string };
  packageManager?: string;
} {
  const metadata: { engines?: { node: string }; packageManager?: string } = {};

  // capability-exempt: scaffolder emits runtime-specific project files from user choice
  if (runtime !== 'deno') {
    metadata.engines = { node: `>=${MIN_NODE_MAJOR.toString()}.0.0` };
  }

  const pmVersion = getPackageManagerPinnedVersion(packageManager);
  if (pmVersion) {
    metadata.packageManager = `${packageManager}@${pmVersion}`;
  }

  return metadata;
}

function getPackageManagerPinnedVersion(pm: PackageManager): string | undefined {
  switch (pm) {
    case 'pnpm':
      return '12.30.1';
    case 'npm':
    case 'yarn':
    case 'bun':
      return undefined;
  }
}

export function getRuntimeScripts(runtime: Runtime): {
  readonly dev: string;
  readonly build: string;
  readonly start: string;
  readonly test: string;
  readonly lint: string;
} {
  const test = 'vitest run';
  const lint = 'oxlint --deny-warnings';

  switch (runtime) {
    case 'bun':
      return {
        dev: 'bun nextrush dev',
        build: 'bun nextrush build',
        start: 'bun dist/index.js',
        test,
        lint,
      };
    case 'deno':
      return {
        dev: 'deno run --allow-net --allow-read --allow-write --allow-env --allow-run --allow-sys --unstable-sloppy-imports npm:nextrush dev',
        build: 'deno run --allow-net --allow-read --allow-write --allow-env --allow-run --allow-sys --unstable-sloppy-imports npm:nextrush build',
        start: 'deno run --allow-net --allow-read --allow-env --env-file=.env dist/index.js',
        test,
        lint,
      };
    case 'node':
      return {
        dev: 'nextrush dev',
        build: 'nextrush build',
        start: 'node dist/index.js',
        test,
        lint,
      };
  }
}
