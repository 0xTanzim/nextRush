import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createGitWorktree,
  getRepoRegistryDir,
  listStaleWorktrees,
  resolveGitCommit,
  sweepStaleWorktrees,
  withGitWorktree,
} from '../commands/git-worktree.js';
import { runDoctorEnv } from '../project/doctor-env.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initGitRepo(dir: string): void {
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'wt-demo', type: 'module' }));
  writeFileSync(join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
  writeFileSync(join(dir, 'index.ts'), 'export const v = 1;\n');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@nextrush.dev'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'NextRush Test'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe('PID-reuse-safe, race-safe Git worktree lifecycle', () => {
  it('rejects invalid and flag-like git refs with NR_GIT_INVALID_REF', () => {
    const repo = makeTempDir('nr-wt-ref-');
    initGitRepo(repo);

    const missing = resolveGitCommit(repo, 'refs/heads/does-not-exist');
    expect(typeof missing).toBe('object');
    if (typeof missing === 'object') {
      expect(missing.code).toBe('NR_GIT_INVALID_REF');
    }

    const flagLike = resolveGitCommit(repo, '--upload-pack=evil');
    expect(typeof flagLike).toBe('object');
    if (typeof flagLike === 'object') {
      expect(flagLike.code).toBe('NR_GIT_INVALID_REF');
    }
  });

  it('supports concurrent invocations without removing active sibling worktrees', async () => {
    const repo = makeTempDir('nr-wt-conc-');
    const registryBaseDir = makeTempDir('nr-wt-reg-');
    initGitRepo(repo);

    const [a, b] = await Promise.all([
      withGitWorktree(
        repo,
        'HEAD',
        async (wt) => {
          expect(existsSync(join(wt.path, 'index.ts'))).toBe(true);
          const sweep = sweepStaleWorktrees(repo, { registryBaseDir });
          expect(sweep.skippedActive).toContain(wt.invocationId);
          await new Promise((r) => setTimeout(r, 40));
          return wt.path;
        },
        { registryBaseDir },
      ),
      withGitWorktree(
        repo,
        'HEAD',
        async (wt) => {
          expect(existsSync(join(wt.path, 'index.ts'))).toBe(true);
          await new Promise((r) => setTimeout(r, 40));
          return wt.path;
        },
        { registryBaseDir },
      ),
    ]);

    expect(typeof a).toBe('string');
    expect(typeof b).toBe('string');
    expect(a).not.toBe(b);
    if (typeof a === 'string') expect(existsSync(a)).toBe(false);
    if (typeof b === 'string') expect(existsSync(b)).toBe(false);
  });

  it('detects and cleans PID-reused stale worktrees via processStartTime mismatch', () => {
    const repo = makeTempDir('nr-wt-pidreuse-');
    const registryBaseDir = makeTempDir('nr-wt-reg-');
    initGitRepo(repo);

    const created = createGitWorktree(repo, 'HEAD', {
      registryBaseDir,
      currentPid: 999999,
      getStartTime: () => 'linux:11111',
      isPidAlive: () => true,
    });
    expect('schema' in created).toBe(false);
    if ('schema' in created) return;
    expect(existsSync(created.path)).toBe(true);

    const staleBeforeReuse = listStaleWorktrees(repo, {
      registryBaseDir,
      isPidAlive: () => true,
      getStartTime: () => 'linux:11111',
    });
    expect(staleBeforeReuse.length).toBe(0);

    const staleAfterPidReuse = listStaleWorktrees(repo, {
      registryBaseDir,
      isPidAlive: () => true,
      getStartTime: () => 'linux:99999',
    });
    expect(staleAfterPidReuse.length).toBe(1);
    expect(staleAfterPidReuse[0]?.kind).toBe('stale');

    const swept = sweepStaleWorktrees(repo, {
      registryBaseDir,
      isPidAlive: () => true,
      getStartTime: () => 'linux:99999',
    });
    expect(swept.cleaned).toContain(created.invocationId);
    expect(existsSync(created.path)).toBe(false);
  });

  it('quarantines corrupt and path-escaping manifests without deleting external targets', () => {
    const repo = makeTempDir('nr-wt-corrupt-');
    const registryBaseDir = makeTempDir('nr-wt-reg-');
    const preciousExternal = makeTempDir('nr-wt-precious-');
    writeFileSync(join(preciousExternal, 'keep.txt'), 'do not delete');
    initGitRepo(repo);

    const repoDir = getRepoRegistryDir(repo, { registryBaseDir });
    const evilEntry = join(repoDir, 'evil-inv');
    const badJsonEntry = join(repoDir, 'bad-json');
    mkdirSync(evilEntry, { recursive: true });
    mkdirSync(badJsonEntry, { recursive: true });

    writeFileSync(
      join(evilEntry, 'worktree.json'),
      JSON.stringify({
        invocationId: 'evil-inv',
        pid: 1,
        createdAt: new Date().toISOString(),
        repoRoot: repo,
        ref: 'HEAD',
        commit: 'deadbeef',
        path: preciousExternal,
      }),
    );
    writeFileSync(join(badJsonEntry, 'worktree.json'), '{not-valid-json');

    const sweep = sweepStaleWorktrees(repo, { registryBaseDir });
    expect(sweep.quarantined.length).toBe(2);
    expect(sweep.errors.every((e) => e.code === 'NR_WORKTREE_CORRUPT_MANIFEST')).toBe(true);
    expect(existsSync(join(preciousExternal, 'keep.txt'))).toBe(true);
  });

  it('surfaces stale worktree warnings in doctor --env', () => {
    const repo = makeTempDir('nr-wt-doc-');
    initGitRepo(repo);

    const created = createGitWorktree(repo, 'HEAD', {
      currentPid: 999998,
      getStartTime: () => 'linux:1234',
      isPidAlive: () => false,
    });
    expect('schema' in created).toBe(false);
    if ('schema' in created) return;

    try {
      const doctorRes = runDoctorEnv({ rootDir: repo });
      expect(doctorRes.envelope.ok).toBe(true);
      if (doctorRes.envelope.ok) {
        const staleCheck = doctorRes.envelope.data.checks.find((c) => c.code === 'NR_WORKTREE_STALE');
        expect(staleCheck).toBeDefined();
      }
    } finally {
      created.cleanup();
    }
  });

  it('AUD-08: detects quarantined .corrupt-* dirs, crash-before-manifest orphans, dangling symlinks, and clears via doctor --env --clean-worktrees', () => {
    const repo = makeTempDir('nr-wt-aud08-');
    const registryBaseDir = makeTempDir('nr-wt-reg08-');
    initGitRepo(repo);

    const repoDir = getRepoRegistryDir(repo, { registryBaseDir });
    const corruptEntry = join(repoDir, 'corrupt-one');
    mkdirSync(corruptEntry, { recursive: true });
    writeFileSync(join(corruptEntry, 'worktree.json'), '{bad');

    const crashBeforeManifest = join(repoDir, 'crash-no-manifest');
    mkdirSync(crashBeforeManifest, { recursive: true });
    writeFileSync(join(crashBeforeManifest, 'owner.lock'), JSON.stringify({ pid: 9999997, processStartTime: 'linux:1' }));

    const beforeSweep = listStaleWorktrees(repo, { registryBaseDir, isPidAlive: () => false });
    expect(beforeSweep.some((e) => e.dir === crashBeforeManifest)).toBe(true);
    expect(beforeSweep.some((e) => e.dir === corruptEntry)).toBe(true);

    const sweep = sweepStaleWorktrees(repo, { registryBaseDir, isPidAlive: () => false });
    expect(sweep.quarantined.length).toBe(1);
    expect(existsSync(crashBeforeManifest)).toBe(false);

    const afterSweep = listStaleWorktrees(repo, { registryBaseDir, isPidAlive: () => false });
    expect(afterSweep.some((e) => e.kind === 'corrupt' && e.dir.includes('.corrupt-'))).toBe(true);

    const defaultRepoDir = getRepoRegistryDir(repo);
    const defaultOrphan = join(defaultRepoDir, 'orphan-default');
    mkdirSync(join(defaultOrphan, 'wt'), { recursive: true });
    writeFileSync(
      join(defaultOrphan, 'worktree.json'),
      JSON.stringify({
        invocationId: 'orphan-default',
        pid: 9999996,
        processStartTime: 'linux:1',
        createdAt: new Date().toISOString(),
        repoRoot: repo,
        ref: 'HEAD',
        commit: 'deadbeef',
        path: join(defaultOrphan, 'wt'),
      }),
    );

    const docBefore = runDoctorEnv({ rootDir: repo });
    expect(docBefore.envelope.next?.[0]?.argv).not.toEqual(['git', 'worktree', 'prune']);
    expect(docBefore.envelope.next?.[0]?.argv).toContain('--clean-worktrees');

    const docCleaned = runDoctorEnv({ rootDir: repo, cleanWorktrees: true });
    expect(docCleaned.exitCode).toBe(0);
    if (docCleaned.envelope.ok) {
      expect(docCleaned.envelope.data.checks.filter((c) => c.id.startsWith('worktree:'))).toEqual([]);
    }
    expect(existsSync(defaultOrphan)).toBe(false);
  });

  it('tightens pre-existing permissive 0o777 registry directory permissions before writing worktree locks', () => {
    const repo = makeTempDir('nr-wt-perm-');
    const registryBaseDir = makeTempDir('nr-wt-reg-perm-');
    initGitRepo(repo);

    const repoDir = getRepoRegistryDir(repo, { registryBaseDir });
    mkdirSync(repoDir, { recursive: true, mode: 0o777 });
    chmodSync(repoDir, 0o777);

    const created = createGitWorktree(repo, 'HEAD', { registryBaseDir });
    expect('error' in created).toBe(false);
    try {
      if (process.platform !== 'win32') {
        expect(statSync(repoDir).mode & 0o077).toBe(0);
      }
    } finally {
      if (!('error' in created)) created.cleanup();
    }
  });
});
