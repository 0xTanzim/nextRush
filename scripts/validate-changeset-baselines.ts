/// <reference types="node" />

import { readFile, readdir } from 'node:fs/promises';
import { access } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ChangesetFrontmatter {
  readonly packageName: string;
  readonly bumpType: 'patch' | 'minor' | 'major';
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export function parseChangesetFrontmatter(
  contents: string,
  filePath: string
): ChangesetFrontmatter[] {
  const lines = contents.split('\n');
  const firstDelimiter = lines.indexOf('---');
  if (firstDelimiter === -1) return [];
  const secondDelimiter = lines.indexOf('---', firstDelimiter + 1);
  if (secondDelimiter === -1) {
    throw new Error(`${filePath}: malformed frontmatter (no closing "---")`);
  }

  const entries: ChangesetFrontmatter[] = [];
  for (const line of lines.slice(firstDelimiter + 1, secondDelimiter)) {
    const match = /^(.+?):\s*(patch|minor|major)\s*$/.exec(line.trim());
    if (!match) continue;
    const rawName = match[1].trim();
    const packageName = /^(['"]).*\1$/.test(rawName) ? rawName.slice(1, -1) : rawName;
    entries.push({
      packageName,
      bumpType: match[2] as ChangesetFrontmatter['bumpType'],
    });
  }
  return entries;
}

async function listChangesetFiles(rootDir: string): Promise<string[]> {
  const changesetDir = path.join(rootDir, '.changeset');
  if (!(await pathExists(changesetDir))) return [];

  const entries = await readdir(changesetDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.endsWith('.md') && e.name !== 'README.md')
    .map((e) => path.join(changesetDir, e.name));
}

async function hasPublishedHistory(packageName: string): Promise<boolean> {
  const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'HEAD',
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return true;
      if (res.status === 404) return false;
      if (attempt === 0 && res.status >= 500) continue;
      return false;
    } catch {
      if (attempt === 0) continue;
      return false;
    }
  }
  return false;
}

async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const changesetFiles = await listChangesetFiles(repoRoot);

  if (changesetFiles.length === 0) {
    // eslint-disable-next-line no-console
    console.log('✅ No pending changesets to validate.');
    return;
  }

  const packageBumps = new Map<
    string,
    { bumpType: ChangesetFrontmatter['bumpType']; files: string[] }
  >();
  for (const file of changesetFiles) {
    const contents = await readFile(file, 'utf8');
    for (const { packageName, bumpType } of parseChangesetFrontmatter(contents, file)) {
      const existing = packageBumps.get(packageName);
      if (existing) {
        existing.files.push(file);
        const severity = { patch: 0, minor: 1, major: 2 } as const;
        if (severity[bumpType] > severity[existing.bumpType]) {
          existing.bumpType = bumpType;
        }
      } else {
        packageBumps.set(packageName, { bumpType, files: [file] });
      }
    }
  }

  const entries = [...packageBumps.entries()];
  const checks = await Promise.all(
    entries.map(async ([packageName, info]) => ({
      packageName,
      info,
      published: await hasPublishedHistory(packageName),
    }))
  );
  const problems: string[] = [];
  for (const { packageName, info: { bumpType, files }, published } of checks) {
    if (!published) {
      const fileList = files.map((f) => path.relative(repoRoot, f)).join(', ');
      problems.push(
        `${packageName}: changeset(s) [${fileList}] declare a "${bumpType}" bump, but this package ` +
          `has never been published to npm. A bump type is only meaningful relative to a real prior ` +
          `release — computing "${bumpType}" on top of an unpublished baseline produces a version that ` +
          `falsely implies release history that never existed (e.g. a major bump on an unpublished 1.0.0 ` +
          `computes 2.0.0, as if a 1.x line had shipped). Remove this package from the changeset's ` +
          `frontmatter; its package.json version already IS its correct first release, prerelease-tagged ` +
          `if the repo is currently in prerelease mode.`
      );
    }
  }

  if (problems.length > 0) {
    // eslint-disable-next-line no-console
    console.error(
      '❌ Changeset baseline check failed — bump type declared against a never-published package:\n\n' +
        problems.map((p) => `- ${p}`).join('\n\n')
    );
    process.exitCode = 1;
    return;
  }

  // eslint-disable-next-line no-console
  console.log(
    `✅ Changeset baseline check passed (${String(packageBumps.size)} package(s) across ${String(changesetFiles.length)} changeset file(s) — every bump type is declared against a package with real npm history).`
  );
}

const isDirectExecution = path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main().catch((err: unknown) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exitCode = 1;
  });
}
