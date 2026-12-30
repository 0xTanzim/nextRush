/// <reference types="node" />

import { readFile, readdir, access } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';

const REPO_ROOT = process.cwd();

interface PackageManifest {
  readonly name: string;
  readonly version: string;
  readonly dependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly private?: boolean;
}

interface WorkspacePackage {
  readonly manifest: PackageManifest;
  readonly manifestPath: string;
}

interface ChangesetConfig {
  readonly fixed?: readonly (readonly string[])[];
  readonly ignore?: readonly string[];
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

export const PRIVATE_FIXTURE_PREFIXES = Object.freeze([
  'packages/adapters/conformance/deploy-verification',
]);

export async function discoverWorkspacePackages(repoRoot = REPO_ROOT): Promise<WorkspacePackage[]> {
  const globs = [
    'packages',
    'packages/identity',
    'packages/middleware',
    'packages/extensions',
    'packages/adapters',
    'packages/interop',
    'packages/adapters/conformance/deploy-verification',
    'apps',
    'examples',
  ];
  const found: WorkspacePackage[] = [];

  for (const glob of globs) {
    const dir = path.join(repoRoot, glob);
    if (!(await pathExists(dir))) continue;
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === 'node_modules') continue;
      const relDir = `${glob}/${entry.name}`.replaceAll('\\', '/');
      const manifestPath = path.join(dir, entry.name, 'package.json');
      if (!(await pathExists(manifestPath))) continue;
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as PackageManifest;
      if (PRIVATE_FIXTURE_PREFIXES.some((prefix) => relDir === prefix || relDir.startsWith(`${prefix}/`))) {
        if (manifest.private !== true) {
          throw new Error(`Private fixture package ${manifestPath} must declare "private": true`);
        }
        continue;
      }
      found.push({ manifest, manifestPath });
    }
  }
  return found;
}

async function readChangesetConfig(): Promise<ChangesetConfig> {
  const configPath = path.join(REPO_ROOT, '.changeset', 'config.json');
  return JSON.parse(await readFile(configPath, 'utf8')) as ChangesetConfig;
}

export type PublishCheckResult =
  | { readonly status: 'published' }
  | { readonly status: 'not-found' }
  | { readonly status: 'indeterminate'; readonly reason: string };

export function classifyNpmViewError(err: unknown): Exclude<PublishCheckResult, { status: 'published' }> {
  const e = err as { readonly stderr?: unknown; readonly stdout?: unknown; readonly message?: unknown; readonly code?: unknown; readonly killed?: unknown } | null;
  const text = [e?.stderr, e?.stdout, e?.message].filter((v): v is string => typeof v === 'string').join('\n');
  if (/\bE404\b|404 Not Found|is not in this registry/i.test(text)) {
    return { status: 'not-found' };
  }
  const code = typeof e?.code === 'string' || typeof e?.code === 'number' ? String(e.code) : '';
  const reason = e?.killed
    ? 'npm view timed out'
    : text.trim().split('\n')[0] || code || 'unknown npm registry error';
  return { status: 'indeterminate', reason };
}

async function checkPublishedHistory(packageName: string): Promise<PublishCheckResult> {
  const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'HEAD',
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return { status: 'published' };
      if (res.status === 404) return { status: 'not-found' };
      if (attempt === 0 && res.status >= 500) continue;
      return { status: 'indeterminate', reason: `HTTP ${String(res.status)}` };
    } catch (err: unknown) {
      if (attempt === 0) continue;
      return classifyNpmViewError(err);
    }
  }
  return { status: 'indeterminate', reason: 'npm registry check failed' };
}

function looksInflatedForFirstRelease(version: string): boolean {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  return major >= 2;
}

export async function checkFixedGroupConsistency(
  packages: WorkspacePackage[],
  config: ChangesetConfig
): Promise<string[]> {
  const problems: string[] = [];
  const byName = new Map(packages.map((p) => [p.manifest.name, p]));

  for (const group of config.fixed ?? []) {
    const versions = new Map<string, string[]>();
    for (const name of group) {
      const pkg = byName.get(name);
      if (!pkg) {
        problems.push(`Fixed group lists "${name}" but no workspace package.json with that name was found.`);
        continue;
      }
      const bucket = versions.get(pkg.manifest.version) ?? [];
      bucket.push(name);
      versions.set(pkg.manifest.version, bucket);
    }
    if (versions.size > 1) {
      const breakdown = [...versions.entries()].map(([v, names]) => `${v} (${names.join(', ')})`).join(' vs. ');
      problems.push(
        `Fixed group is out of sync — every package in one "fixed" array must carry the identical ` +
          `version right now. Found: ${breakdown}. This is already a bug in the working tree, not a ` +
          `future risk — fix the mismatched package.json before doing anything else.`
      );
    }
  }
  return problems;
}

export async function checkNeverPublishedVersionSanity(
  packages: WorkspacePackage[],
  checkHistory: (packageName: string) => Promise<PublishCheckResult> = checkPublishedHistory
): Promise<string[]> {
  const candidates = packages.filter(
    ({ manifest }) => !manifest.private && looksInflatedForFirstRelease(manifest.version)
  );
  const results = await Promise.all(
    candidates.map(async (pkg) => ({ pkg, result: await checkHistory(pkg.manifest.name) }))
  );
  const problems: string[] = [];
  for (const { pkg: { manifest, manifestPath }, result } of results) {
    if (result.status === 'not-found') {
      const relPath = path.relative(REPO_ROOT, manifestPath);
      problems.push(
        `${manifest.name} (${relPath}): current version "${manifest.version}" has never been published ` +
          `to npm, but looks like it was computed from a prior major/minor release that never happened. ` +
          `A genuine first release should be "1.0.0" (optionally prerelease-tagged, e.g. "1.0.0-beta.0"). ` +
          `This is the exact class of mistake found in @nextrush/class on 2026-07-24 — fix the version by hand.`
      );
    } else if (result.status === 'indeterminate') {
      const relPath = path.relative(REPO_ROOT, manifestPath);
      problems.push(
        `${manifest.name} (${relPath}): npm registry check was indeterminate (${result.reason}). ` +
          `Do NOT downgrade package.json version — retry \`bun scripts/verify-release-state.ts\` once connectivity recovers.`
      );
    }
  }
  return problems;
}

export async function checkIgnoreVsDependencyGraph(
  packages: WorkspacePackage[],
  config: ChangesetConfig
): Promise<string[]> {
  const problems: string[] = [];
  const ignored = new Set(config.ignore ?? []);
  if (ignored.size === 0) return problems;

  for (const { manifest } of packages) {
    if (manifest.private) continue;
    if (ignored.has(manifest.name)) continue;
    const allDeps = {
      ...manifest.dependencies,
      ...manifest.peerDependencies,
      ...(manifest as { optionalDependencies?: Record<string, string> }).optionalDependencies,
    };
    for (const depName of Object.keys(allDeps)) {
      if (ignored.has(depName)) {
        problems.push(
          `"${manifest.name}" depends on "${depName}", which is in the "ignore" list, but "${manifest.name}" ` +
            `is not. Changesets will refuse this at "pre exit" / "version" time with the same rule — catching ` +
            `it here means fixing it before running either command, not after. Either add "${manifest.name}" ` +
            `to "ignore" too (only viable if it's not in the "fixed" group, or if the WHOLE fixed group can be ` +
            `held back), or remove "${depName}" from "ignore" and let it publish its real first release ` +
            `alongside "${manifest.name}" this cycle.`
        );
      }
    }
  }
  return problems;
}

export async function checkStalePreJson(
  packages: WorkspacePackage[],
  repoRoot = REPO_ROOT
): Promise<string[]> {
  const preJsonPath = path.join(repoRoot, '.changeset', 'pre.json');
  if (!(await pathExists(preJsonPath))) return [];

  const preJson = JSON.parse(await readFile(preJsonPath, 'utf8')) as {
    readonly initialVersions?: Record<string, string>;
  };
  const initialVersions = preJson.initialVersions ?? {};
  const byName = new Map(packages.map((p) => [p.manifest.name, p.manifest.version]));

  const drifted: string[] = [];
  for (const [name, snapshotVersion] of Object.entries(initialVersions)) {
    const current = byName.get(name);
    if (current && !current.includes('-') && current !== snapshotVersion) {
      drifted.push(`${name}: pre.json snapshot says "${snapshotVersion}", current package.json says "${current}"`);
    }
  }

  if (drifted.length > 0) {
    return [
      `.changeset/pre.json already exists and its "initialVersions" snapshot disagrees with the current ` +
        `working tree for ${String(drifted.length)} package(s):\n    ${drifted.join('\n    ')}\n  ` +
        `Running "changeset pre enter <tag>" again will NOT refresh this snapshot — it's a no-op if ` +
        `pre.json already exists. If you corrected versions by hand while already inside a prerelease ` +
        `window, run "pnpm changeset pre exit" first, THEN "pnpm changeset pre enter <tag>" again to ` +
        `re-snapshot from the corrected package.json values. See the Release Handbook's stale-pre.json ` +
        `edge case for the full recovery procedure.`,
    ];
  }
  return [];
}

async function main(): Promise<void> {
  const packages = await discoverWorkspacePackages();
  const config = await readChangesetConfig();

  const results = await Promise.all([
    checkFixedGroupConsistency(packages, config),
    checkNeverPublishedVersionSanity(packages),
    checkIgnoreVsDependencyGraph(packages, config),
    checkStalePreJson(packages),
  ]);

  const [fixedGroupProblems, versionSanityProblems, ignoreGraphProblems, prejsonProblems] = results;
  const allProblems = [...fixedGroupProblems, ...versionSanityProblems, ...ignoreGraphProblems, ...prejsonProblems];

  if (allProblems.length > 0) {
    // eslint-disable-next-line no-console
    console.error(
      `❌ Release-state guard failed (${String(allProblems.length)} problem(s)):\n\n` +
        allProblems.map((p, i) => `${String(i + 1)}. ${p}`).join('\n\n')
    );
    process.exitCode = 1;
    return;
  }

  // eslint-disable-next-line no-console
  console.log(
    `✅ Release-state guard passed — ${String(packages.length)} workspace package(s) checked: fixed-group ` +
      `consistency, never-published version sanity, ignore-list/dependency-graph agreement, and ` +
      `pre.json freshness all clean.`
  );
}

if (import.meta.main) {
  main().catch((err: unknown) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exitCode = 1;
  });
}
