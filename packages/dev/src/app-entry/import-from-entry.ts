import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

type JsonRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function splitSpecifier(specifier: string): { readonly name: string; readonly subpath: string } {
  const segments = specifier.split('/');
  const nameSegments = specifier.startsWith('@') ? 2 : 1;
  const rest = segments.slice(nameSegments);
  return {
    name: segments.slice(0, nameSegments).join('/'),
    subpath: rest.length === 0 ? '.' : `./${rest.join('/')}`,
  };
}

function findPackageDir(fromFile: string, name: string): string | undefined {
  let dir = dirname(fromFile);
  for (;;) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function conditionTarget(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (!isRecord(value)) return undefined;
  for (const key of ['import', 'node', 'default']) {
    const target = conditionTarget(value[key]);
    if (target !== undefined) return target;
  }
  return undefined;
}

function exportTarget(exportsField: unknown, subpath: string): string | undefined {
  if (!isRecord(exportsField)) return subpath === '.' ? conditionTarget(exportsField) : undefined;
  const isSubpathMap = Object.keys(exportsField).some((key) => key.startsWith('.'));
  if (!isSubpathMap) return subpath === '.' ? conditionTarget(exportsField) : undefined;
  return conditionTarget(exportsField[subpath]);
}

function readPackageJson(path: string): JsonRecord | undefined {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  return isRecord(parsed) ? parsed : undefined;
}

function locateFromEntry(absEntry: string, specifier: string): string | undefined {
  const { name, subpath } = splitSpecifier(specifier);
  const packageDir = findPackageDir(absEntry, name);
  if (packageDir === undefined) return undefined;
  const manifest = readPackageJson(join(packageDir, 'package.json'));
  if (manifest === undefined) return undefined;
  if (manifest.exports === undefined) {
    if (subpath !== '.') return join(packageDir, subpath);
    const main = typeof manifest.main === 'string' ? manifest.main : 'index.js';
    return join(packageDir, main);
  }
  const target = exportTarget(manifest.exports, subpath);
  return target === undefined ? undefined : join(packageDir, target);
}

export async function importFromEntry<T>(absEntry: string, specifier: string): Promise<T> {
  const located = locateFromEntry(absEntry, specifier);
  if (located === undefined || !existsSync(located)) return (await import(specifier)) as T;
  return (await import(pathToFileURL(realpathSync(located)).href)) as T;
}
