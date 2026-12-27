/// <reference types="node" />

import { execFile } from 'node:child_process';
import { access, readFile, readdir } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const REPO_LINK =
  /^https?:\/\/github\.com\/0xTanzim\/nextRush\/(?:blob|tree|raw)\/(?:main|master)\/(.*?)(?:#.*)?$/i;
const MARKDOWN_LINK = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const HTML_HREF = /href="(\/[^"#?]+)"/g;
const FENCED_CODE = /```[\s\S]*?```/g;
const INLINE_CODE = /`[^`\n]*`/g;
const SITE_ROUTE_PREFIXES = ['/docs/', '/blog/', '/packages'];

type Problem = { readonly file: string; readonly target: string; readonly reason: string };

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function collectTrackedPaths(repoRoot: string): Promise<{
  readonly docs: string[];
  readonly files: Set<string>;
  readonly dirs: Set<string>;
}> {
  const { stdout } = await execFileAsync('git', ['ls-files'], { cwd: repoRoot });
  const files = new Set<string>();
  const dirs = new Set<string>();
  const docs: string[] = [];
  for (const raw of stdout.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    files.add(line);
    if (line.endsWith('.md') || line.endsWith('.mdx')) docs.push(line);
    let slash = line.lastIndexOf('/');
    while (slash !== -1) {
      const dir = line.slice(0, slash);
      if (dirs.has(dir)) break;
      dirs.add(dir);
      slash = dir.lastIndexOf('/');
    }
  }
  return { docs, files, dirs };
}

function isTrackedRepoPath(
  repoPath: string,
  trackedFiles: ReadonlySet<string>,
  trackedDirs: ReadonlySet<string>,
): boolean {
  const normalized = repoPath.replace(/\\/g, '/').replace(/\/$/, '');
  return trackedFiles.has(normalized) || trackedDirs.has(normalized);
}

async function collectSiteRoutes(repoRoot: string): Promise<Set<string>> {
  const routes = new Set<string>(['/']);

  const contentRoot = path.join(repoRoot, 'apps/website/content');
  const appRoot = path.join(repoRoot, 'apps/website/src/app');

  const stripGroups = (segments: string[]): string[] =>
    segments.filter((segment) => !(segment.startsWith('(') && segment.endsWith(')')));

  const walk = async (dir: string): Promise<string[]> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const files: string[] = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) files.push(...(await walk(full)));
      else files.push(full);
    }
    return files;
  };

  for (const file of await walk(contentRoot)) {
    if (!file.endsWith('.mdx')) continue;
    const relative = path.relative(contentRoot, file).replace(/\.mdx$/, '');
    const raw = stripGroups(relative.split(path.sep));
    if (raw.length === 0) continue;
    if (raw[raw.length - 1] === 'index') raw.pop();
    routes.add('/' + raw.join('/'));
  }

  for (const file of await walk(appRoot)) {
    if (!/(?:^|\/)(?:page|route)\.(?:tsx|ts|mdx)$/.test(file)) continue;
    const relative = path.relative(appRoot, path.dirname(file));
    const raw = stripGroups(relative.split(path.sep).filter((segment) => segment !== '.'));
    routes.add('/' + raw.join('/'));
  }

  return routes;
}

function isLocalTarget(target: string): boolean {
  return !(
    target.startsWith('http://') ||
    target.startsWith('https://') ||
    target.startsWith('mailto:') ||
    target.startsWith('data:') ||
    target.startsWith('#') ||
    target.startsWith('/')
  );
}

async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const { docs, files: trackedFiles, dirs: trackedDirs } = await collectTrackedPaths(repoRoot);
  const siteRoutes = await collectSiteRoutes(repoRoot);
  const problems: Problem[] = [];
  let checked = 0;

  for (const file of docs) {
    const absolute = path.join(repoRoot, file);
    if (!(await exists(absolute))) continue;

    const raw = await readFile(absolute, 'utf8');
    const text = raw.replace(FENCED_CODE, '').replace(INLINE_CODE, '');
    const siteFile = file.startsWith('apps/website/content/');
    for (const match of text.matchAll(MARKDOWN_LINK)) {
      const target = match[1]?.trim();
      if (!target) continue;
      checked += 1;

      if (target.startsWith('file:')) {
        problems.push({ file, target, reason: 'file:// link is not portable; use a repository-relative path' });
        continue;
      }

      if (target.startsWith('/')) {
        if (!siteFile || target.includes('{{')) continue;
        const route = target.split('#')[0]?.split('?')[0]?.replace(/\/$/, '') || '/';
        if (SITE_ROUTE_PREFIXES.some((prefix) => route.startsWith(prefix)) && !siteRoutes.has(route)) {
          problems.push({ file, target, reason: `no docs-site route for ${route}` });
        }
        continue;
      }

      if (target.startsWith('http://') || target.startsWith('https://')) {
        const self = REPO_LINK.exec(target);
        if (!self) continue;
        const repoPath = decodeURIComponent(self[1] ?? '').replace(/\/$/, '');
        if (!repoPath) continue;
        if (!(await exists(path.join(repoRoot, repoPath)))) {
          problems.push({ file, target, reason: `repository path does not exist: ${repoPath}` });
        } else if (!isTrackedRepoPath(repoPath, trackedFiles, trackedDirs)) {
          problems.push({
            file,
            target,
            reason: `target is untracked/gitignored and will break in CI: ${repoPath} (use an inline code path or track the file with git add)`,
          });
        }
        continue;
      }

      if (!isLocalTarget(target)) continue;
      if (target.startsWith('{{') || target === '...' || target.startsWith('...')) continue;

      const withoutAnchor = target.split('#')[0]?.split('?')[0]?.trim();
      if (!withoutAnchor) continue;

      const resolved = path.resolve(path.dirname(absolute), decodeURIComponent(withoutAnchor));
      const relResolved = path.relative(repoRoot, resolved);
      if (!(await exists(resolved))) {
        const reason = `relative target does not exist: ${relResolved}`;
        problems.push({ file, target, reason });
      } else if (!relResolved.startsWith('..') && !isTrackedRepoPath(relResolved, trackedFiles, trackedDirs)) {
        const reason = `target is untracked/gitignored and will break in CI: ${relResolved} (use an inline code path or track the file with git add)`;
        problems.push({ file, target, reason });
      }
    }

    if (siteFile) {
      for (const match of text.matchAll(HTML_HREF)) {
        const route = (match[1] ?? '').replace(/\/$/, '');
        if (!route || route.includes('{{')) continue;
        checked += 1;
        if (SITE_ROUTE_PREFIXES.some((prefix) => route.startsWith(prefix)) && !siteRoutes.has(route)) {
          problems.push({ file, target: route, reason: `no docs-site route for ${route}` });
        }
      }
    }
  }

  if (problems.length > 0) {
    // eslint-disable-next-line no-console
    console.error(
      `❌ Documentation link check failed (${problems.length} broken of ${checked} checked):\n` +
        problems.map((p) => `- ${p.file}\n    ${p.target}\n    ${p.reason}`).join('\n')
    );
    process.exitCode = 1;
    return;
  }

  // eslint-disable-next-line no-console
  console.log(`✅ Documentation link check passed (${checked} links across ${docs.length} Markdown files)`);
}

main().catch((err: unknown) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exitCode = 1;
});
