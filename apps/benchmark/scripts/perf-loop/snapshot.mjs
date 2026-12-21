import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { REPO_ROOT } from '../../src/core/paths.js';

export function snapshotFiles(ownedPaths, snapDir) {
  rmSync(snapDir, { recursive: true, force: true });
  mkdirSync(snapDir, { recursive: true });
  const manifest = [];
  for (const rel of ownedPaths) {
    const abs = resolve(REPO_ROOT, rel);
    const dst = join(snapDir, rel);
    mkdirSync(dirname(dst), { recursive: true });
    if (existsSync(abs)) {
      copyFileSync(abs, dst);
      manifest.push({ path: rel, existed: true });
    } else {
      manifest.push({ path: rel, existed: false });
    }
  }
  writeFileSync(join(snapDir, '.snapshot-manifest.json'), JSON.stringify(manifest, null, 2));
}

export function restoreSnapshot(snapDir) {
  const manifestPath = join(snapDir, '.snapshot-manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`Missing snapshot manifest at ${manifestPath}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const item of manifest) {
    const abs = resolve(REPO_ROOT, item.path);
    const src = join(snapDir, item.path);
    if (item.existed && existsSync(src)) {
      mkdirSync(dirname(abs), { recursive: true });
      copyFileSync(src, abs);
    } else if (!item.existed && existsSync(abs)) {
      rmSync(abs, { force: true });
    }
  }
}

export function hashOwnedPaths(ownedPaths) {
  const hash = createHash('sha256');
  for (const rel of [...ownedPaths].sort()) {
    const abs = resolve(REPO_ROOT, rel);
    hash.update(rel);
    hash.update('\0');
    hash.update(existsSync(abs) ? readFileSync(abs) : '<missing>');
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function snapshotsAreIdentical(ownedPaths, snapA, snapB) {
  for (const rel of ownedPaths) {
    const fileA = join(snapA, rel);
    const fileB = join(snapB, rel);
    const existsA = existsSync(fileA);
    const existsB = existsSync(fileB);
    if (existsA !== existsB) return false;
    if (existsA && readFileSync(fileA).compare(readFileSync(fileB)) !== 0) return false;
  }
  return true;
}
