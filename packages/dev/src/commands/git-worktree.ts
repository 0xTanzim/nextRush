import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { cliError, toCliErrorEnvelope, type CliErrorEnvelope } from '../output/cli-output.js';
import { ensureSafePrivateDir, readRegularFileBounded } from '../utils/regular-file.js';

const MAX_MANIFEST_BYTES = 1_048_576;

function readManifestText(manifestPath: string): string | undefined {
  try {
    const result = readRegularFileBounded(manifestPath, { maxBytes: MAX_MANIFEST_BYTES, followSymlinks: false });
    return result.ok ? result.text : undefined;
  } catch {
    return undefined;
  }
}

export interface WorktreeManifest {
  readonly invocationId: string;
  readonly pid: number;
  readonly processStartTime?: string;
  readonly createdAt: string;
  readonly repoRoot: string;
  readonly ref: string;
  readonly commit: string;
  readonly path: string;
  readonly linkedNodeModules?: readonly string[];
}

export interface StaleWorktreeEntry {
  readonly kind: 'stale' | 'corrupt' | 'orphan';
  readonly dir: string;
  readonly manifestPath: string;
  readonly reason: string;
  readonly quarantined?: boolean;
  readonly manifest?: WorktreeManifest;
}

export interface WorktreeSweepResult {
  readonly cleaned: readonly string[];
  readonly skippedActive: readonly string[];
  readonly quarantined: readonly string[];
  readonly errors: readonly CliErrorEnvelope[];
  readonly lockContended?: boolean;
}

export interface WorktreeRegistryOptions {
  readonly registryBaseDir?: string;
  readonly currentPid?: number;
  readonly getStartTime?: (pid: number) => string | undefined;
  readonly isPidAlive?: (pid: number) => boolean;
  readonly includeQuarantined?: boolean;
  readonly orphanGraceMs?: number;
}

export interface ActiveWorktree {
  readonly invocationId: string;
  readonly repoRoot: string;
  readonly ref: string;
  readonly commit: string;
  readonly path: string;
  readonly manifestPath: string;
  readonly cleanup: () => CliErrorEnvelope | undefined;
}

const xdgState = process.env.XDG_STATE_HOME;
const DEFAULT_BASE_DIR = join(
  xdgState !== undefined && xdgState.length > 0 ? xdgState : join(homedir(), '.local', 'state'),
  'nextrush',
  'worktrees'
);
const JANITOR_LOCK_STALE_MS = 60_000;
const DEFAULT_ORPHAN_GRACE_MS = 5_000;

export function getProcessStartTime(pid: number): string | undefined {
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  if (process.platform === 'linux') {
    try {
      const stat = readFileSync(`/proc/${String(pid)}/stat`, 'utf8');
      const closeParen = stat.lastIndexOf(')');
      if (closeParen !== -1) {
        const fields = stat.slice(closeParen + 2).trim().split(/\s+/);
        const startTicks = fields[19];
        if (startTicks !== undefined && startTicks.length > 0) return `linux:${startTicks}`;
      }
    } catch {
      return undefined;
    }
  }
  try {
    const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
    }).trim();
    return out.length > 0 ? `ps:${out}` : undefined;
  } catch {
    return undefined;
  }
}

export function defaultIsPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

function isProcessSameInstance(
  pid: number,
  recordedStartTime: string | undefined,
  isPidAlive: (p: number) => boolean,
  getStartTime: (p: number) => string | undefined,
): boolean {
  if (!isPidAlive(pid)) return false;
  if (recordedStartTime === undefined) return true;
  const currentStartTime = getStartTime(pid);
  if (currentStartTime === undefined) return false;
  return currentStartTime === recordedStartTime;
}

function repoHash(repoRoot: string): string {
  return createHash('sha256').update(resolve(repoRoot)).digest('hex').slice(0, 16);
}

export function getRepoRegistryDir(repoRoot: string, opts?: WorktreeRegistryOptions): string {
  const base = opts?.registryBaseDir ?? DEFAULT_BASE_DIR;
  return join(base, repoHash(repoRoot));
}

function isPathStrictlyInside(parentDir: string, candidatePath: string): boolean {
  const resolvedParent = existsSync(parentDir) ? realpathSync(parentDir) : resolve(parentDir);
  const resolvedCandidate = existsSync(candidatePath) ? realpathSync(candidatePath) : resolve(candidatePath);
  const rel = relative(resolvedParent, resolvedCandidate);
  return (
    rel.length > 0 &&
    !isAbsolute(rel) &&
    rel !== '..' &&
    !rel.startsWith(`..${sep}`) &&
    !rel.startsWith('../') &&
    !rel.startsWith('..\\')
  );
}

function writeFileAtomic(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.${randomUUID()}.tmp`;
  writeFileSync(tmpPath, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  try {
    renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      ignoreCleanupError();
    }
    throw err;
  }
}

function parseManifest(raw: string): WorktreeManifest | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const rec = parsed as Record<string, unknown>;
    if (
      typeof rec.invocationId !== 'string' ||
      typeof rec.pid !== 'number' ||
      !Number.isInteger(rec.pid) ||
      typeof rec.createdAt !== 'string' ||
      typeof rec.repoRoot !== 'string' ||
      typeof rec.ref !== 'string' ||
      typeof rec.commit !== 'string' ||
      typeof rec.path !== 'string'
    ) {
      return undefined;
    }
    return {
      invocationId: rec.invocationId,
      pid: rec.pid,
      ...(typeof rec.processStartTime === 'string' ? { processStartTime: rec.processStartTime } : {}),
      createdAt: rec.createdAt,
      repoRoot: rec.repoRoot,
      ref: rec.ref,
      commit: rec.commit,
      path: rec.path,
      ...(Array.isArray(rec.linkedNodeModules) && rec.linkedNodeModules.every((p): p is string => typeof p === 'string')
        ? { linkedNodeModules: rec.linkedNodeModules }
        : {}),
    };
  } catch {
    return undefined;
  }
}

function readOwnerLock(lockPath: string): { readonly pid: number; readonly processStartTime?: string } | undefined {
  try {
    const res = readRegularFileBounded(lockPath, { maxBytes: 4096, followSymlinks: false });
    if (!res.ok) return undefined;
    const parsed = JSON.parse(res.text) as Record<string, unknown>;
    if (typeof parsed.pid === 'number' && Number.isInteger(parsed.pid)) {
      return {
        pid: parsed.pid,
        ...(typeof parsed.processStartTime === 'string' ? { processStartTime: parsed.processStartTime } : {}),
      };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function acquireExclusiveLock(lockPath: string, payload: string): boolean {
  try {
    const fd = openSync(lockPath, 'wx', 0o600);
    try {
      writeFileSync(fd, payload, 'utf8');
    } finally {
      closeSync(fd);
    }
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
}

function ignoreCleanupError(): void {
  return;
}

function acquireJanitorLock(
  repoDir: string,
  pid: number,
  startTime: string | undefined,
  isPidAlive: (p: number) => boolean,
  getStartTime: (p: number) => string | undefined,
): (() => void) | undefined {
  if (!ensureSafePrivateDir(repoDir)) return undefined;
  const lockPath = join(repoDir, '.janitor.lock');
  const payload = JSON.stringify({ pid, ...(startTime !== undefined ? { processStartTime: startTime } : {}), createdAt: new Date().toISOString() });
  if (acquireExclusiveLock(lockPath, payload)) {
    return () => {
      try {
        unlinkSync(lockPath);
      } catch {
        ignoreCleanupError();
      }
    };
  }
  const existing = readOwnerLock(lockPath);
  let stale = false;
  if (existing !== undefined) {
    stale = !isProcessSameInstance(existing.pid, existing.processStartTime, isPidAlive, getStartTime);
  } else {
    try {
      const mtimeMs = statSync(lockPath).mtimeMs;
      stale = Date.now() - mtimeMs > JANITOR_LOCK_STALE_MS;
    } catch {
      stale = true;
    }
  }
  if (stale) {
    const reclaimedPath = join(repoDir, `.janitor.reclaimed.${randomUUID()}`);
    try {
      renameSync(lockPath, reclaimedPath);
    } catch {
      return undefined;
    }
    try {
      unlinkSync(reclaimedPath);
    } catch {
      ignoreCleanupError();
    }
    if (acquireExclusiveLock(lockPath, payload)) {
      return () => {
        try {
          unlinkSync(lockPath);
        } catch {
          ignoreCleanupError();
        }
      };
    }
  }
  return undefined;
}

function isOwnerActive(
  entryDir: string,
  manifest: WorktreeManifest,
  isPidAlive: (p: number) => boolean,
  getStartTime: (p: number) => string | undefined,
): boolean {
  const lockPath = join(entryDir, 'owner.lock');
  const lockInfo = readOwnerLock(lockPath);
  if (lockInfo !== undefined) {
    return isProcessSameInstance(lockInfo.pid, lockInfo.processStartTime, isPidAlive, getStartTime);
  }
  return isProcessSameInstance(manifest.pid, manifest.processStartTime, isPidAlive, getStartTime);
}

function gitRun(cwd: string, args: readonly string[]): { readonly ok: true; readonly stdout: string } | { readonly ok: false; readonly message: string } {
  try {
    const stdout = execFileSync('git', [...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
    }).trim();
    return { ok: true, stdout };
  } catch (err) {
    const stderr = (err as { stderr?: string | Buffer }).stderr;
    const msg =
      typeof stderr === 'string' && stderr.trim().length > 0
        ? stderr.trim()
        : Buffer.isBuffer(stderr) && stderr.length > 0
          ? stderr.toString('utf8').trim()
          : toCliErrorEnvelope(err).message;
    return { ok: false, message: msg };
  }
}

export function resolveGitRoot(cwd: string): string | undefined {
  const res = gitRun(cwd, ['rev-parse', '--show-toplevel']);
  return res.ok && res.stdout.length > 0 ? res.stdout : undefined;
}

export function resolveGitCommit(repoRoot: string, ref: string): string | CliErrorEnvelope {
  if (ref.trim().length === 0 || ref.startsWith('-')) {
    return cliError('NR_GIT_INVALID_REF', `Invalid git ref "${ref}"`, {
      status: 400,
      fix: 'Pass a valid git commit, branch, or tag with `--base <ref>` (for example `--base HEAD`).',
    });
  }
  const verified = gitRun(repoRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (!verified.ok || verified.stdout.length === 0) {
    return cliError('NR_GIT_INVALID_REF', `Cannot resolve git commit for ref "${ref}"`, {
      status: 422,
      fix: 'Check `git rev-parse --verify <ref>^{commit}` and pass a valid commit-ish reference.',
    });
  }
  return verified.stdout;
}

function isOrphanDirectoryActive(
  entryDir: string,
  isPidAlive: (p: number) => boolean,
  getStartTime: (p: number) => string | undefined,
  graceMs: number,
): boolean {
  const lockInfo = readOwnerLock(join(entryDir, 'owner.lock'));
  if (lockInfo !== undefined) {
    return isProcessSameInstance(lockInfo.pid, lockInfo.processStartTime, isPidAlive, getStartTime);
  }
  try {
    const ageMs = Date.now() - statSync(entryDir).mtimeMs;
    return ageMs < graceMs;
  } catch {
    return false;
  }
}

export function listStaleWorktrees(repoRoot: string, opts?: WorktreeRegistryOptions): StaleWorktreeEntry[] {
  const repoDir = getRepoRegistryDir(repoRoot, opts);
  if (!existsSync(repoDir)) return [];
  const isPidAlive = opts?.isPidAlive ?? defaultIsPidAlive;
  const getStartTime = opts?.getStartTime ?? getProcessStartTime;
  const orphanGraceMs = opts?.orphanGraceMs ?? DEFAULT_ORPHAN_GRACE_MS;
  const entries: StaleWorktreeEntry[] = [];
  const resolvedRepoRoot = existsSync(repoRoot) ? realpathSync(repoRoot) : resolve(repoRoot);

  for (const name of readdirSync(repoDir)) {
    const entryDir = join(repoDir, name);
    try {
      const st = lstatSync(entryDir);
      if (st.isSymbolicLink() || !st.isDirectory()) continue;
    } catch {
      continue;
    }
    if (name.startsWith('.corrupt-')) {
      entries.push({
        kind: 'corrupt',
        quarantined: true,
        dir: entryDir,
        manifestPath: join(entryDir, 'worktree.json'),
        reason: 'Previously quarantined corrupt worktree directory still present on disk',
      });
      continue;
    }
    if (name.startsWith('.')) continue;

    const manifestPath = join(entryDir, 'worktree.json');
    if (!existsSync(manifestPath)) {
      if (!isOrphanDirectoryActive(entryDir, isPidAlive, getStartTime, orphanGraceMs)) {
        entries.push({
          kind: 'orphan',
          dir: entryDir,
          manifestPath,
          reason: 'Temporary worktree directory missing worktree.json (interrupted during creation)',
        });
      }
      continue;
    }
    const rawManifest = readManifestText(manifestPath);
    const manifest = rawManifest !== undefined ? parseManifest(rawManifest) : undefined;
    if (manifest === undefined) {
      entries.push({ kind: 'corrupt', dir: entryDir, manifestPath, reason: 'Manifest JSON is malformed or incomplete' });
      continue;
    }
    const manifestRepo = existsSync(manifest.repoRoot) ? realpathSync(manifest.repoRoot) : resolve(manifest.repoRoot);
    if (manifestRepo !== resolvedRepoRoot || !isPathStrictlyInside(repoDir, manifest.path)) {
      entries.push({
        kind: 'corrupt',
        dir: entryDir,
        manifestPath,
        reason: 'Manifest path escapes repo worktree registry or belongs to a different repository',
        manifest,
      });
      continue;
    }
    if (!isOwnerActive(entryDir, manifest, isPidAlive, getStartTime)) {
      entries.push({
        kind: 'stale',
        dir: entryDir,
        manifestPath,
        reason: `Owning process ${String(manifest.pid)} is no longer running (or PID was reused)`,
        manifest,
      });
    }
  }
  return entries;
}

function unlinkSymlinkIfPresent(target: string): void {
  try {
    if (lstatSync(target).isSymbolicLink()) {
      unlinkSync(target);
    }
  } catch {
    ignoreCleanupError();
  }
}

function removeWorktreeDirectory(
  repoRoot: string,
  wtPath: string,
  entryDir: string,
  extraSymlinks: readonly string[] = [],
): CliErrorEnvelope | undefined {
  for (const link of extraSymlinks) unlinkSymlinkIfPresent(link);
  unlinkSymlinkIfPresent(join(wtPath, 'node_modules'));
  if (existsSync(wtPath)) {
    const removed = gitRun(repoRoot, ['worktree', 'remove', '--force', wtPath]);
    if (!removed.ok && existsSync(wtPath)) {
      try {
        rmSync(wtPath, { recursive: true, force: true });
        gitRun(repoRoot, ['worktree', 'prune']);
      } catch {
        return cliError('NR_WORKTREE_CLEANUP_FAILED', `Failed to remove git worktree at ${wtPath}: ${removed.message}`, {
          status: 500,
          fix: `Run manually: git worktree remove --force "${wtPath}" && git worktree prune`,
          details: { path: wtPath, repoRoot },
        });
      }
    }
  }
  try {
    rmSync(entryDir, { recursive: true, force: true });
  } catch (err) {
    return cliError(
      'NR_WORKTREE_CLEANUP_FAILED',
      `Failed to remove worktree metadata directory ${entryDir}: ${toCliErrorEnvelope(err).message}`,
      {
        status: 500,
        fix: `Run manually: rm -rf "${entryDir}" && git worktree prune`,
        details: { entryDir, repoRoot },
      },
    );
  }
  return undefined;
}

export function sweepStaleWorktrees(repoRoot: string, opts?: WorktreeRegistryOptions): WorktreeSweepResult {
  const repoDir = getRepoRegistryDir(repoRoot, opts);
  if (!existsSync(repoDir)) {
    return { cleaned: [], skippedActive: [], quarantined: [], errors: [] };
  }
  const pid = opts?.currentPid ?? process.pid;
  const isPidAlive = opts?.isPidAlive ?? defaultIsPidAlive;
  const getStartTime = opts?.getStartTime ?? getProcessStartTime;
  const startTime = getStartTime(pid);

  const releaseLock = acquireJanitorLock(repoDir, pid, startTime, isPidAlive, getStartTime);
  if (releaseLock === undefined) {
    return { cleaned: [], skippedActive: [], quarantined: [], errors: [], lockContended: true };
  }

  const cleaned: string[] = [];
  const skippedActive: string[] = [];
  const quarantined: string[] = [];
  const errors: CliErrorEnvelope[] = [];
  const resolvedRepoRoot = existsSync(repoRoot) ? realpathSync(repoRoot) : resolve(repoRoot);

  const orphanGraceMs = opts?.orphanGraceMs ?? DEFAULT_ORPHAN_GRACE_MS;
  const includeQuarantined = opts?.includeQuarantined === true;

  try {
    for (const name of readdirSync(repoDir)) {
      const entryDir = join(repoDir, name);
      try {
        const st = lstatSync(entryDir);
        if (st.isSymbolicLink() || !st.isDirectory()) continue;
      } catch {
        continue;
      }

      if (name.startsWith('.corrupt-')) {
        if (includeQuarantined && isPathStrictlyInside(repoDir, entryDir)) {
          try {
            rmSync(entryDir, { recursive: true, force: true });
            cleaned.push(name);
          } catch (err) {
            errors.push(
              cliError('NR_WORKTREE_CLEANUP_FAILED', `Failed to remove quarantined directory ${entryDir}: ${toCliErrorEnvelope(err).message}`, {
                status: 500,
                fix: `Remove ${entryDir} manually.`,
              }),
            );
          }
        }
        continue;
      }
      if (name.startsWith('.')) continue;

      const manifestPath = join(entryDir, 'worktree.json');
      if (!existsSync(manifestPath)) {
        if (isOrphanDirectoryActive(entryDir, isPidAlive, getStartTime, orphanGraceMs)) {
          skippedActive.push(name);
          continue;
        }
        const wtCandidate = join(entryDir, 'wt');
        const cleanupErr = removeWorktreeDirectory(repoRoot, wtCandidate, entryDir);
        if (cleanupErr !== undefined) {
          errors.push(cleanupErr);
        } else {
          cleaned.push(name);
        }
        continue;
      }

      const rawManifest = readManifestText(manifestPath);
      const manifest = rawManifest !== undefined ? parseManifest(rawManifest) : undefined;
      const invalidManifest =
        manifest === undefined ||
        (existsSync(manifest.repoRoot) ? realpathSync(manifest.repoRoot) : resolve(manifest.repoRoot)) !== resolvedRepoRoot ||
        !isPathStrictlyInside(repoDir, manifest.path);

      if (invalidManifest) {
        const quarantinePath = join(repoDir, `.corrupt-${name}-${String(Date.now())}`);
        try {
          renameSync(entryDir, quarantinePath);
          quarantined.push(quarantinePath);
          errors.push(
            cliError('NR_WORKTREE_CORRUPT_MANIFEST', `Quarantined invalid or escaping worktree manifest in ${entryDir}`, {
              status: 500,
              fix: `Inspect ${quarantinePath} or run \`nextrush doctor --env --clean-worktrees\`.`,
              details: { entryDir, quarantinePath },
            }),
          );
        } catch {
          ignoreCleanupError();
        }
        continue;
      }

      if (isOwnerActive(entryDir, manifest, isPidAlive, getStartTime)) {
        skippedActive.push(manifest.invocationId);
        continue;
      }

      const safeSymlinks = (manifest.linkedNodeModules ?? []).filter((link) => isPathStrictlyInside(repoDir, link));
      const cleanupErr = removeWorktreeDirectory(repoRoot, manifest.path, entryDir, safeSymlinks);
      if (cleanupErr !== undefined) {
        errors.push(cleanupErr);
      } else {
        cleaned.push(manifest.invocationId);
      }
    }
    gitRun(repoRoot, ['worktree', 'prune']);
  } finally {
    releaseLock();
  }

  return { cleaned, skippedActive, quarantined, errors };
}

export function createGitWorktree(
  cwd: string,
  ref: string,
  opts?: WorktreeRegistryOptions,
): ActiveWorktree | CliErrorEnvelope {
  const repoRoot = resolveGitRoot(cwd);
  if (repoRoot === undefined) {
    return cliError('NR_GIT_UNAVAILABLE', 'Current workspace is not inside a Git repository', {
      status: 422,
      fix: 'Run inside a Git repository or pass explicit file paths instead of `--base`.',
    });
  }
  const commit = resolveGitCommit(repoRoot, ref);
  if (typeof commit !== 'string') return commit;

  sweepStaleWorktrees(repoRoot, opts);

  const repoDir = getRepoRegistryDir(repoRoot, opts);
  if (!ensureSafePrivateDir(repoDir)) {
    return cliError('NR_STATE_DIR_UNSAFE', `Refusing unsafe worktree state directory "${repoDir}"`, {
      status: 500,
      fix: 'Ensure the state directory is owned by the current user, not a symlink, and mode 0700.',
    });
  }
  const invocationId = randomUUID();
  const entryDir = join(repoDir, invocationId);
  const wtPath = join(entryDir, 'wt');
  const manifestPath = join(entryDir, 'worktree.json');
  const ownerLockPath = join(entryDir, 'owner.lock');
  const pid = opts?.currentPid ?? process.pid;
  const getStartTime = opts?.getStartTime ?? getProcessStartTime;
  const processStartTime = getStartTime(pid);

  if (!ensureSafePrivateDir(entryDir)) {
    return cliError('NR_STATE_DIR_UNSAFE', `Refusing unsafe worktree entry directory "${entryDir}"`, {
      status: 500,
      fix: 'Ensure the worktree entry directory is owned by the current user, not a symlink, and mode 0700.',
    });
  }
  acquireExclusiveLock(
    ownerLockPath,
    JSON.stringify({ pid, ...(processStartTime !== undefined ? { processStartTime } : {}), invocationId }),
  );

  const manifest: WorktreeManifest = {
    invocationId,
    pid,
    ...(processStartTime !== undefined ? { processStartTime } : {}),
    createdAt: new Date().toISOString(),
    repoRoot,
    ref,
    commit,
    path: wtPath,
  };
  writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2));

  const added = gitRun(repoRoot, ['worktree', 'add', '--detach', '--quiet', wtPath, commit]);
  if (!added.ok) {
    removeWorktreeDirectory(repoRoot, wtPath, entryDir);
    return cliError('NR_WORKTREE_SETUP_FAILED', `Failed to create temporary worktree for "${ref}": ${added.message}`, {
      status: 500,
      fix: 'Verify `git status` and run `git worktree prune` before retrying.',
      details: { ref, commit, repoRoot },
    });
  }

  const linkedNodeModules: string[] = [];
  const rootNodeModules = join(repoRoot, 'node_modules');
  const wtNodeModules = join(wtPath, 'node_modules');
  if (existsSync(rootNodeModules) && !existsSync(wtNodeModules)) {
    try {
      symlinkSync(rootNodeModules, wtNodeModules, 'dir');
      linkedNodeModules.push(wtNodeModules);
    } catch {
      ignoreCleanupError();
    }
  }

  const relCwd = relative(repoRoot, resolve(cwd));
  if (relCwd.length > 0 && !isAbsolute(relCwd) && relCwd !== '..' && !relCwd.startsWith(`..${sep}`) && !relCwd.startsWith('../')) {
    const subNodeModules = join(resolve(cwd), 'node_modules');
    const wtSubDir = resolve(wtPath, relCwd);
    const wtSubNodeModules = join(wtSubDir, 'node_modules');
    if (existsSync(subNodeModules) && existsSync(wtSubDir) && !existsSync(wtSubNodeModules)) {
      try {
        symlinkSync(subNodeModules, wtSubNodeModules, 'dir');
        linkedNodeModules.push(wtSubNodeModules);
      } catch {
        ignoreCleanupError();
      }
    }
  }

  if (linkedNodeModules.length > 0) {
    writeFileAtomic(manifestPath, JSON.stringify({ ...manifest, linkedNodeModules }, null, 2));
  }

  let cleaned = false;
  const cleanup = (): CliErrorEnvelope | undefined => {
    if (cleaned) return undefined;
    cleaned = true;
    return removeWorktreeDirectory(repoRoot, wtPath, entryDir, linkedNodeModules);
  };

  return {
    invocationId,
    repoRoot,
    ref,
    commit,
    path: wtPath,
    manifestPath,
    cleanup,
  };
}

export async function withGitWorktree<T>(
  cwd: string,
  ref: string,
  use: (worktree: ActiveWorktree) => Promise<T>,
  opts?: WorktreeRegistryOptions,
): Promise<T | CliErrorEnvelope> {
  const created = createGitWorktree(cwd, ref, opts);
  if ('schema' in created) return created;
  try {
    return await use(created);
  } finally {
    created.cleanup();
  }
}
