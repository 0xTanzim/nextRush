/// <reference types="node" />

import { access, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  assembleReleaseBody,
  deriveProductVersion,
  extractChangelogSection,
  extractMeaningfulBullets,
  parsePublishedPackages,
} from './release-notes.js';

const execFileAsync = promisify(execFile);
const REPO = process.env.GITHUB_REPOSITORY ?? '0xTanzim/nextrush';
const REPO_ROOT = process.cwd();

const WORKSPACE_PACKAGE_DIRS = [
  'packages',
  'packages/identity',
  'packages/middleware',
  'packages/extensions',
  'packages/adapters',
  'packages/interop',
];

// eslint-disable-next-line no-console
const log = (message: string): void => {
  console.log(message);
};
// eslint-disable-next-line no-console
const error = (message: string): void => {
  console.error(message);
};

interface ExecError extends Error {
  readonly stderr?: string;
  readonly stdout?: string;
}

const MAX_ERROR_DETAIL = 4000;

function cap(text: string): string {
  return text.length > MAX_ERROR_DETAIL ? `${text.slice(0, MAX_ERROR_DETAIL)}…` : text;
}

function describeExecFailure(err: unknown, command: readonly string[]): string {
  const head = `${command[0]} ${command[1] ?? ''} failed`.trim();
  if (err instanceof Error) {
    const execErr = err as ExecError;
    const detail = [execErr.stderr, execErr.stdout]
      .map((stream) => stream?.trim() ?? '')
      .filter(Boolean)
      .join('\n');
    return `${head}: ${cap(detail || execErr.message)}`;
  }
  return `${head}: ${cap(String(err))}`;
}

async function runGh(args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync('gh', args, { maxBuffer: 16 * 1024 * 1024 });
    return stdout.trim();
  } catch (err) {
    throw new Error(describeExecFailure(err, ['gh', ...args]));
  }
}

async function runGit(args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', args, { maxBuffer: 16 * 1024 * 1024 });
    return stdout.trim();
  } catch (err) {
    throw new Error(describeExecFailure(err, ['git', ...args]));
  }
}

async function resolveTargetCommit(): Promise<string> {
  try {
    return await runGit(['rev-parse', 'HEAD']);
  } catch {
    const sha = process.env.GITHUB_SHA;
    if (sha) return sha;
    throw new Error('Unable to resolve target commit (git rev-parse HEAD and GITHUB_SHA both unavailable).');
  }
}

export async function findChangelogPath(packageName: string): Promise<string | null> {
  for (const glob of WORKSPACE_PACKAGE_DIRS) {
    const dir = path.join(REPO_ROOT, glob);
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === 'node_modules') continue;
      const manifestPath = path.join(dir, entry.name, 'package.json');
      try {
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { name?: string };
        if (manifest.name !== packageName) continue;
        const changelogPath = path.join(dir, entry.name, 'CHANGELOG.md');
        try {
          await access(changelogPath, fsConstants.F_OK);
          return changelogPath;
        } catch {
          return null;
        }
      } catch {
        // Ignore unreadable or non-JSON directory entries while scanning workspace dirs.
      }
    }
  }
  return null;
}

async function tagExists(tag: string): Promise<boolean> {
  try {
    await runGh(['api', `repos/${REPO}/git/ref/tags/${encodeURIComponent(tag)}`, '--jq', '.ref']);
    return true;
  } catch {
    return false;
  }
}

async function releaseExists(tag: string): Promise<boolean> {
  try {
    await runGh(['api', `repos/${REPO}/releases/tags/${encodeURIComponent(tag)}`, '--jq', '.id']);
    return true;
  } catch {
    return false;
  }
}

export interface ReleaseCreationDecision {
  readonly action: 'create' | 'skip';
  readonly ghArgs: readonly string[];
  readonly reason: string;
}

export function planReleaseCreation(input: {
  tag: string;
  title: string;
  repo: string;
  notesPath: string;
  releaseExists: boolean;
  tagExists: boolean;
  targetCommit: string;
}): ReleaseCreationDecision {
  const {
    tag,
    title,
    repo,
    notesPath,
    releaseExists: hasRelease,
    tagExists: hasTag,
    targetCommit,
  } = input;

  if (hasRelease) {
    return { action: 'skip', ghArgs: [], reason: `Release ${tag} already exists — nothing to do.` };
  }

  const isPrerelease = /^v?\d+\.\d+\.\d+-/.test(tag);
  const base = [
    'release',
    'create',
    tag,
    '--repo',
    repo,
    '--title',
    title,
    '--notes-file',
    notesPath,
    ...(isPrerelease ? ['--prerelease'] : []),
  ];

  if (hasTag) {
    return {
      action: 'create',
      ghArgs: base,
      reason: `Tag ${tag} exists with no release — attaching the release to the existing tag ${targetCommit}.`,
    };
  }

  return {
    action: 'create',
    ghArgs: [...base, '--target', targetCommit],
    reason: `Creating ${tag} at ${targetCommit}.`,
  };
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run') || process.env.DRY_RUN === 'true';
  const rawPublished = process.env.PUBLISHED_PACKAGES ?? '';
  const published = parsePublishedPackages(rawPublished);

  if (published.length === 0) {
    log('No published packages (PUBLISHED_PACKAGES empty) — nothing to do.');
    return;
  }

  const productVersion = deriveProductVersion(published);
  if (!productVersion) {
    log(
      '`nextrush` was not among the published packages — no canonical GitHub Release for this cycle '
    );
    log(
      `  (package-only wave). npm versions, changelogs, and @<pkg>@<version> git tags still exist for: ` +
        published.map((pkg) => `${pkg.name}@${pkg.version}`).join(', ')
    );
    return;
  }

  const changes = new Map<string, string>();
  for (const pkg of published) {
    const changelogPath = await findChangelogPath(pkg.name);
    const changelog = changelogPath ? await readFile(changelogPath, 'utf8') : '';
    const section = extractChangelogSection(changelog, pkg.version);
    changes.set(pkg.name, section ?? '');
  }

  const highlights = extractMeaningfulBullets(changes.get('nextrush') ?? '');
  const body = assembleReleaseBody({ productVersion, packages: published, changes, highlights });
  const tag = `v${productVersion}`;
  const title = `NextRush v${productVersion}`;

  log(`Prepared canonical release: ${title} (tag ${tag})`);
  log('');
  if (dryRun) {
    log('DRY RUN — no GitHub API calls made. Assembled body:');
    log('----------------------------------------------');
    process.stdout.write(body);
    log('----------------------------------------------');
    return;
  }

  const tmpDir = await mkdtemp(path.join(tmpdir(), 'nr-release-'));
  const notesPath = path.join(tmpDir, 'release-notes.md');
  await writeFile(notesPath, body, 'utf8');
  try {
    const [hadRelease, hadTag] = await Promise.all([releaseExists(tag), tagExists(tag)]);
    const decision = planReleaseCreation({
      tag,
      title,
      repo: REPO,
      notesPath,
      releaseExists: hadRelease,
      tagExists: hadTag,
      targetCommit: await resolveTargetCommit(),
    });
    log(decision.reason);
    if (decision.action === 'skip') return;
    const created = await runGh([...decision.ghArgs]);
    log(created);
    log(`✅ Created ${title}`);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

const isMainModule = process.argv[1]?.endsWith('create-github-release.ts');
if (isMainModule) {
  main().catch((err: unknown) => {
    error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
