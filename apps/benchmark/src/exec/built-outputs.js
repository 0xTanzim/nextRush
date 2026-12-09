import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const MAX_PACKAGE_DEPTH = 2;
const NON_SOURCE_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|\.md$/;
const NON_SOURCE_DIRS = new Set(['__tests__']);
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

const isBuiltPackage = (pkg) =>
  typeof pkg.main === 'string' && pkg.main.includes('dist') ||
  typeof pkg.module === 'string' && pkg.module.includes('dist') ||
  JSON.stringify(pkg.exports ?? '').includes('dist');

function findPackages(root) {
  const packages = [];

  function scan(dir, depth) {
    if (depth > MAX_PACKAGE_DEPTH) return;
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules') continue;
      const current = join(dir, entry);
      if (!statSync(current).isDirectory()) continue;
      const manifest = join(current, 'package.json');
      if (existsSync(manifest) && existsSync(join(current, 'src', 'index.ts'))) {
        const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
        if (typeof pkg.name === 'string' && isBuiltPackage(pkg)) {
          packages.push({ name: pkg.name, dir: current, output: join(current, 'dist', 'index.js'), manifest: pkg });
        }
      }
      scan(current, depth + 1);
    }
  }

  scan(join(root, 'packages'), 0);
  return packages.sort((a, b) => a.name.localeCompare(b.name));
}

function newestSource(dir) {
  let newest = { path: '', mtime: 0 };
  for (const entry of readdirSync(dir)) {
    if (NON_SOURCE_DIRS.has(entry) || NON_SOURCE_FILE.test(entry)) continue;
    const current = join(dir, entry);
    const stat = statSync(current);
    if (stat.isDirectory()) {
      const nested = newestSource(current);
      if (nested.mtime > newest.mtime) newest = nested;
    } else if (stat.mtimeMs > newest.mtime) {
      newest = { path: current, mtime: stat.mtimeMs };
    }
  }
  return newest;
}

export function findStaleOutputs(packages) {
  const stale = [];
  for (const pkg of packages) {
    const source = newestSource(join(pkg.dir, 'src'));
    if (source.mtime > statSync(pkg.output).mtimeMs) {
      stale.push({ name: pkg.name, output: pkg.output, source: source.path });
    }
  }
  return stale;
}

export function workspaceDependencyNames(manifestPath) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return DEPENDENCY_FIELDS.flatMap((field) =>
    Object.entries(manifest[field] ?? {})
      .filter(([, range]) => String(range).startsWith('workspace:'))
      .map(([name]) => name)
  );
}

export function workspaceClosure(root, entryNames) {
  const byName = new Map(findPackages(root).map((pkg) => [pkg.name, pkg]));
  const closure = new Set();
  const pending = [...entryNames];
  while (pending.length > 0) {
    const name = pending.pop();
    if (closure.has(name) || !byName.has(name)) continue;
    closure.add(name);
    const manifest = byName.get(name).manifest;
    for (const field of DEPENDENCY_FIELDS) {
      pending.push(...Object.keys(manifest[field] ?? {}));
    }
  }
  return closure;
}

export function assertBuiltOutputs(root, { only } = {}) {
  let packages = findPackages(root);
  if (only) {
    const wanted = new Set(only);
    const unknown = [...wanted].filter((name) => !packages.some((pkg) => pkg.name === name));
    if (unknown.length > 0) {
      throw new Error(`Unknown or unbuilt workspace package(s): ${unknown.join(', ')}`);
    }
    packages = packages.filter((pkg) => wanted.has(pkg.name));
  }
  if (packages.length === 0) {
    throw new Error(`No built workspace packages found under ${join(root, 'packages')}`);
  }

  const missing = packages.filter((pkg) => !existsSync(pkg.output));
  if (missing.length > 0) {
    const paths = missing.map((pkg) => `  ${pkg.output}`).join('\n');
    throw new Error(`Built output missing:\n${paths}\nRun \`pnpm build\` before \`check.mjs --built\`.`);
  }

  return { packages, stale: findStaleOutputs(packages) };
}

function hashDirectory(hash, dir, prefix) {
  for (const entry of readdirSync(dir).sort()) {
    const current = join(dir, entry);
    if (statSync(current).isDirectory()) hashDirectory(hash, current, `${prefix}${entry}/`);
    else hash.update(`${prefix}${entry}\0`).update(readFileSync(current)).update('\0');
  }
}

export function fingerprintOutputs(packages) {
  const hash = createHash('sha256');
  for (const pkg of [...packages].sort((a, b) => a.name.localeCompare(b.name))) {
    hash.update(`${pkg.name}\0`);
    hashDirectory(hash, join(pkg.dir, 'dist'), '');
  }
  return hash.digest('hex').slice(0, 12);
}

export function collectBuildFreshness(root, { entries } = {}) {
  try {
    const only = entries ? [...workspaceClosure(root, entries)] : undefined;
    const { packages, stale } = assertBuiltOutputs(root, { only });
    return {
      checked: true,
      packageCount: packages.length,
      staleCount: stale.length,
      stale: stale.map((pkg) => pkg.name),
      fingerprint: fingerprintOutputs(packages),
    };
  } catch (error) {
    return { checked: false, packageCount: 0, staleCount: 0, stale: [], fingerprint: null, error: error.message };
  }
}
