import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { REPO_ROOT } from '../../src/core/paths.js';

function resolveWithinRepo(rel) {
  if (typeof rel !== 'string' || !rel || isAbsolute(rel)) {
    throw new Error(`Invalid snapshot path (must be relative within repo): ${JSON.stringify(rel)}`);
  }
  const realRoot = realpathSync(REPO_ROOT);
  const abs = resolve(REPO_ROOT, rel);
  const relBack = relative(REPO_ROOT, abs);
  if (!relBack || relBack.startsWith('..') || isAbsolute(relBack)) {
    throw new Error(`Snapshot path escapes repository root: ${rel}`);
  }
  const parts = relBack.split(sep).filter(Boolean);
  let cursor = REPO_ROOT;
  for (const part of parts) {
    cursor = join(cursor, part);
    try {
      if (lstatSync(cursor).isSymbolicLink()) {
        throw new Error(`Refusing to snapshot/restore symlink component: ${cursor}`);
      }
    } catch (err) {
      if (err?.code === 'ENOENT') break;
      throw err;
    }
  }
  let checkDir = abs;
  while (!existsSync(checkDir)) {
    const parent = dirname(checkDir);
    if (parent === checkDir) break;
    checkDir = parent;
  }
  const realExisting = realpathSync(checkDir);
  if (realExisting !== realRoot && !realExisting.startsWith(realRoot + sep)) {
    throw new Error(`Snapshot real path escapes repository root: ${rel}`);
  }
  return abs;
}

export function snapshotFiles(ownedPaths, snapDir) {
  const staging = `${snapDir}.staging.${process.pid}.${Date.now()}`;
  const backup = `${snapDir}.old.${process.pid}.${Date.now()}`;
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  const manifest = [];
  try {
    for (const rel of ownedPaths) {
      const abs = resolveWithinRepo(rel);
      const dst = join(staging, rel);
      mkdirSync(dirname(dst), { recursive: true });
      if (existsSync(abs)) {
        copyFileSync(abs, dst);
        manifest.push({ path: rel, existed: true });
      } else {
        manifest.push({ path: rel, existed: false });
      }
    }
    writeFileSync(join(staging, '.snapshot-manifest.json'), JSON.stringify(manifest, null, 2));
    if (existsSync(snapDir)) renameSync(snapDir, backup);
    renameSync(staging, snapDir);
    rmSync(backup, { recursive: true, force: true });
  } catch (err) {
    rmSync(staging, { recursive: true, force: true });
    if (!existsSync(snapDir) && existsSync(backup)) renameSync(backup, snapDir);
    throw err;
  }
}

export function restoreSnapshot(snapDir) {
  const manifestPath = join(snapDir, '.snapshot-manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`Missing snapshot manifest at ${manifestPath}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const validated = manifest.map((item) => {
    const abs = resolveWithinRepo(item.path);
    const src = join(snapDir, item.path);
    if (item.existed && !existsSync(src)) {
      throw new Error(`Snapshot artifact missing for "${item.path}" at ${src}`);
    }
    return { item, abs, src };
  });
  for (const { item, abs, src } of validated) {
    if (item.existed) {
      mkdirSync(dirname(abs), { recursive: true });
      copyFileSync(src, abs);
    } else if (existsSync(abs)) {
      rmSync(abs, { force: true });
    }
  }
}

export function hashOwnedPaths(ownedPaths) {
  const hash = createHash('sha256');
  for (const rel of [...ownedPaths].sort()) {
    const abs = resolveWithinRepo(rel);
    hash.update(rel);
    hash.update('\0');
    hash.update(existsSync(abs) ? readFileSync(abs) : '<missing>');
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function snapshotsAreIdentical(ownedPaths, snapA, snapB) {
  for (const rel of ownedPaths) {
    resolveWithinRepo(rel);
    const fileA = join(snapA, rel);
    const fileB = join(snapB, rel);
    const existsA = existsSync(fileA);
    const existsB = existsSync(fileB);
    if (existsA !== existsB) return false;
    if (existsA && readFileSync(fileA).compare(readFileSync(fileB)) !== 0) return false;
  }
  return true;
}
