#!/usr/bin/env node

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { packageRegistry } from '../src/lib/package-registry.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../../..');

const PACKAGE_GLOB_ROOTS = [
  'packages',
  'packages/identity',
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

function collectDocumentedPackages(refDir: string): Set<string> {
  const documented = new Set<string>();
  const stack = [refDir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.mdx')) {
        let raw: string;
        try {
          raw = readFileSync(fullPath, 'utf8');
        } catch {
          continue;
        }
        const match = /^---[\s\S]*?^package:\s*['"]?([^\n'"]+)['"]?\s*$[\s\S]*?^---/m.exec(raw);
        if (match?.[1]) documented.add(match[1].trim());
      }
    }
  }
  return documented;
}

function main(): void {
  const realPackages = discoverRealPackages();
  const realNames = new Set(realPackages.map((pkg) => pkg.name));
  const registryNames = new Set(packageRegistry.map((entry) => entry.name));

  const missingFromRegistry = [...realNames].filter((name) => !registryNames.has(name));
  const extraInRegistry = [...registryNames].filter((name) => !realNames.has(name));
  const missingReadme = realPackages
    .filter((pkg) => !existsSync(join(REPO_ROOT, pkg.relativePath, 'README.md')))
    .map((pkg) => pkg.relativePath);
  const missingArch = realPackages
    .filter((pkg) => !existsSync(join(REPO_ROOT, pkg.relativePath, 'ARCHITECTURE.md')))
    .map((pkg) => pkg.relativePath);

  const documentedPackages = collectDocumentedPackages(
    join(REPO_ROOT, 'apps/website/content/docs'),
  );
  const missingRefPage = [...realNames]
    .filter((name) => !documentedPackages.has(name))
    .toSorted();

  console.log(`Discovered ${realNames.size} real publishable package(s) under packages/**.`);
  console.log(`Registry declares ${registryNames.size} package(s).`);
  console.log(
    `Package docs: ${realPackages.length - missingReadme.length}/${realPackages.length} README.md, ${realPackages.length - missingArch.length}/${realPackages.length} ARCHITECTURE.md.`,
  );
  console.log(
    `Reference MDX frontmatter covers ${realNames.size - missingRefPage.length}/${realNames.size} package(s).`,
  );

  if (missingRefPage.length > 0) {
    console.log(
      `\nPackages without a dedicated reference MDX \`package:\` header (${missingRefPage.length}):`,
    );
    console.log(formatList(missingRefPage));
  }

  if (
    missingFromRegistry.length === 0 &&
    extraInRegistry.length === 0 &&
    missingReadme.length === 0 &&
    missingArch.length === 0
  ) {
    console.log('\n✅ Registry & package-doc parity OK.');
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

  if (missingReadme.length > 0) {
    console.error(`Packages missing README.md (${missingReadme.length}):`);
    console.error(formatList(missingReadme));
    console.error('');
  }

  if (missingArch.length > 0) {
    console.error(`Packages missing ARCHITECTURE.md (${missingArch.length}):`);
    console.error(formatList(missingArch));
    console.error('');
  }

  process.exitCode = 1;
}

main();
