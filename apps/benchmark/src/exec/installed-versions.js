/**
 * Read which framework versions are installed right now.
 *
 * Split from the pure `report/versions.js` so the resolution logic stays
 * unit-testable and callers stay explicit about provenance: a run records this at
 * measurement time, while report regeneration reads it later and must label it as
 * such — the two are not the same claim.
 */

import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { ROOT_DIR } from '../core/paths.js';
import { resolveFrameworkVersions } from '../report/versions.js';

function readJson(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf-8'));
  } catch {
    return null;
  }
}

function readInstalledPkgVersion(pkgName) {
  const candidates = [
    join(ROOT_DIR, 'node_modules', pkgName, 'package.json'),
    resolve(ROOT_DIR, '..', '..', 'node_modules', pkgName, 'package.json'),
  ];
  for (const p of candidates) {
    const pkg = readJson(p);
    if (pkg?.version) return pkg.version;
  }
  return null;
}

function readBunVersion() {
  try {
    return execSync('bun --version', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

export function readInstalledFrameworkVersions() {
  const benchmarkPackage = readJson(join(ROOT_DIR, 'package.json')) || {};
  const corePackage = readJson(resolve(ROOT_DIR, '..', '..', 'packages', 'core', 'package.json'));
  const installedVersions = {};
  for (const pkgName of ['fastify', 'hono', 'koa', 'express', 'elysia']) {
    const v = readInstalledPkgVersion(pkgName);
    if (v) installedVersions[pkgName] = v;
  }

  return resolveFrameworkVersions({
    devDependencies: benchmarkPackage.devDependencies || {},
    installedVersions,
    nodeVersion: process.version,
    bunVersion: readBunVersion(),
    nextrushVersion: corePackage?.version || null,
  });
}
