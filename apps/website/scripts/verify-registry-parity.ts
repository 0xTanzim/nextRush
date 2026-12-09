#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { packageRegistry } from '../src/lib/package-registry.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');

const PACKAGE_GLOB_ROOTS = [
  'packages',
  'packages/middleware',
  'packages/extensions',
  'packages/adapters',
  'packages/interop',
] as const;

interface DiscoveredPackage {
  readonly name: string;
  readonly relativePath: string;
  readonly version: string;
}

function listPackageDirs(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }

  return entries
    .map((entry) => join(dir, entry))
    .filter((fullPath) => {
      try {
        return statSync(fullPath).isDirectory();
      } catch {
        return false;
      }
    });
}

function readPackageJson(packageJsonPath: string): {
  name?: string;
  version?: string;
  private?: boolean;
} {
  const raw = readFileSync(packageJsonPath, 'utf8');
  try {
    return JSON.parse(raw) as { name?: string; version?: string; private?: boolean };
  } catch (cause) {
    throw new Error(`Failed to parse ${packageJsonPath} as JSON`, { cause });
  }
}

function discoverRealPackages(): DiscoveredPackage[] {
  const discovered: DiscoveredPackage[] = [];
  const seenDirs = new Set<string>();

  for (const globRoot of PACKAGE_GLOB_ROOTS) {
    const absoluteRoot = join(REPO_ROOT, globRoot);
    for (const pkgDir of listPackageDirs(absoluteRoot)) {
      if (seenDirs.has(pkgDir)) continue;
      seenDirs.add(pkgDir);

      const packageJsonPath = join(pkgDir, 'package.json');
      let pkg: { name?: string; version?: string; private?: boolean };
      try {
        pkg = readPackageJson(packageJsonPath);
      } catch {

        continue;
      }

      if (pkg.private) continue;
      if (!pkg.name || !pkg.version) {
        throw new Error(`${packageJsonPath} is missing a "name" or "version" field`);
      }

      discovered.push({
        name: pkg.name,
        relativePath: pkgDir.replace(`${REPO_ROOT}/`, ''),
        version: pkg.version,
      });
    }
  }

  return discovered;
}

function formatList(names: readonly string[]): string {
  return names.length > 0 ? names.map((name) => `  - ${name}`).join('\n') : '  (none)';
}

function main(): void {
  const realPackages = discoverRealPackages();
  const realNames = new Set(realPackages.map((pkg) => pkg.name));
  const registryNames = new Set(packageRegistry.map((entry) => entry.name));

  const missingFromRegistry = [...realNames].filter((name) => !registryNames.has(name));
  const extraInRegistry = [...registryNames].filter((name) => !realNames.has(name));

  console.log(`Discovered ${realNames.size} real publishable package(s) under packages/**.`);
  console.log(`Registry declares ${registryNames.size} package(s).`);

  if (missingFromRegistry.length === 0 && extraInRegistry.length === 0) {
    console.log('\n✅ Registry parity OK — every real package is registered, and every');
    console.log('   registry entry corresponds to a real package.');
    return;
  }

  console.error('\n❌ Registry parity FAILED.\n');

  if (missingFromRegistry.length > 0) {
    console.error(
      `Real packages missing from apps/website/src/lib/package-registry.ts (${missingFromRegistry.length}):`,
    );
    console.error(formatList(missingFromRegistry));
    console.error('');
  }

  if (extraInRegistry.length > 0) {
    console.error(
      `Registry entries with no matching real, publishable package (${extraInRegistry.length}):`,
    );
    console.error(formatList(extraInRegistry));
    console.error('');
  }

  process.exitCode = 1;
}

main();
