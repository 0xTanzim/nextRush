import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findFiles } from './fs-walk.js';

export interface PackageEntry {
  name: string;
  dir: string;
  entryFile: string;
}

export function resolveWorkspacePackages(packagesRoot: string): PackageEntry[] {
  const packageJsonPaths = findFiles(packagesRoot, 'package.json').filter(
    (p) => !p.includes('node_modules') && !p.includes('/dist/')
  );

  const entries: PackageEntry[] = [];

  for (const pkgJsonPath of packageJsonPaths) {
    let pkg: { name?: string };
    try {
      pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf-8'));
    } catch {
      continue;
    }
    if (!pkg.name) continue;

    const dir = pkgJsonPath.replace(/\/package\.json$/, '');
    const indexTs = join(dir, 'src/index.ts');
    if (existsSync(indexTs)) {
      entries.push({ name: pkg.name, dir, entryFile: indexTs });
    }
  }

  return entries;
}

export function resolveNextrushClassSubpathEntry(packagesRoot: string): PackageEntry | null {
  const dir = join(packagesRoot, 'nextrush');
  const entryFile = join(dir, 'src/class.ts');
  return existsSync(entryFile) ? { name: 'nextrush/class', dir, entryFile } : null;
}
