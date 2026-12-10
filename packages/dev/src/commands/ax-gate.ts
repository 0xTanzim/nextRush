import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import { cliError, type CliErrorEnvelope } from '../output/cli-output.js';
import { findLockfile } from '../project/scan-project.js';
import type { AxArgs } from './ax-args.js';
import { fail, succeed, type AxOutcome } from './ax-result.js';
import { resolveDefaultEntry, withAxTarget, type AxTarget } from './ax-target.js';
import { diffSnapshotFiles } from './snapshot-diff.js';

interface LockfileGuard {
  readonly file: string;
  readonly hash: string;
  readonly baseHash: string;
}

interface DoctorLike {
  readonly checks: readonly { readonly code: string; readonly severity: string; readonly message: string }[];
}

function isDoctorLike(value: unknown): value is DoctorLike {
  return typeof value === 'object' && value !== null && 'checks' in value && Array.isArray(value.checks);
}

function git(cwd: string, args: readonly string[]): Buffer | undefined {
  try {
    return execFileSync('git', [...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return undefined;
  }
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function guardLockfile(cwd: string, base: string): LockfileGuard | CliErrorEnvelope {
  const lock = findLockfile(cwd);
  if (lock === undefined) {
    return cliError('NR_LOCKFILE_MISSING', 'No lockfile was found in the workspace', {
      status: 422,
      fix: 'Install dependencies with your package manager and commit the lockfile.',
    });
  }
  const gitRoot = gitText(cwd, ['rev-parse', '--show-toplevel']);
  if (gitRoot === undefined || git(gitRoot, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]) === undefined) {
    return cliError('NR_GIT_UNAVAILABLE', `Cannot resolve git ref "${base}" in this workspace`, {
      status: 422,
      fix: 'Run inside a git repository and pass --base <ref> that exists (default HEAD).',
    });
  }
  const lockGitPath = relative(gitRoot, join(lock.dir, lock.file)).split(sep).join('/');
  const baseBytes = git(gitRoot, ['show', `${base}:${lockGitPath}`]);
  if (baseBytes === undefined) {
    return cliError('NR_LOCKFILE_DIVERGED', `${lock.file} does not exist at ${base}`, {
      status: 409,
      fix: `Commit ${lock.file} or pass a base that contains it.`,
    });
  }
  const baseHash = sha256(baseBytes);
  if (baseHash !== lock.hash) {
    return cliError('NR_LOCKFILE_DIVERGED', `${lock.file} differs from ${base}`, {
      status: 409,
      fix: `Commit or revert the lockfile change (inspect with: git diff ${base} -- ${lockGitPath}).`,
      details: { file: lock.file, baseHash, currentHash: lock.hash },
    });
  }
  return { file: lock.file, hash: lock.hash, baseHash };
}

function isGuardFailure(value: LockfileGuard | CliErrorEnvelope): value is CliErrorEnvelope {
  return 'code' in value;
}

export function runDiff(args: AxArgs, cwd: string): AxOutcome {
  if (args.rawPositionals.length === 2) {
    const [beforeFile, afterFile] = args.rawPositionals;
    if (beforeFile !== undefined && afterFile !== undefined) {
      return diffSnapshotFiles(beforeFile, afterFile, cwd);
    }
  }
  if (args.rawPositionals.length === 1 || args.rawPositionals.length > 2) {
    return fail(
      'diff',
      cliError('CLI_USAGE', 'nextrush diff accepts either no positional arguments (lockfile guard) or two snapshot JSON paths', {
        status: 400,
        fix: 'Run `nextrush diff [--base <ref>]` or `nextrush diff <before.json> <after.json>`.',
      }),
    );
  }
  const base = args.base ?? 'HEAD';
  const guard = guardLockfile(cwd, base);
  if (isGuardFailure(guard)) return fail('diff', guard);
  return succeed('diff', {
    schema: 'nextrush.diff.v1',
    base,
    lockfile: { file: guard.file, status: 'unchanged', hash: guard.hash },
  });
}

function gitText(cwd: string, args: readonly string[]): string | undefined {
  return git(cwd, args)?.toString('utf8').trim();
}

export function runCheck(args: AxArgs, cwd: string): Promise<AxOutcome> {
  return withAxTarget('check', args.entry ?? resolveDefaultEntry(cwd), cwd, (target) =>
    Promise.resolve(checkTarget(target, args, cwd)),
  );
}

function checkTarget(target: AxTarget, args: AxArgs, cwd: string): AxOutcome {
  const base = args.base ?? 'HEAD';
  const doctorReport: unknown = target.ax.doctor(target.app);
  const issues = isDoctorLike(doctorReport)
    ? doctorReport.checks.filter((check) => check.severity !== 'info')
    : [];
  const checks: { id: string; status: 'PASS' | 'FAIL'; reason?: string }[] = [
    { id: 'doctor', status: issues.length === 0 ? 'PASS' : 'FAIL' },
    ...issues.map((issue) => ({ id: `doctor:${issue.code}`, status: 'FAIL' as const, reason: issue.message })),
  ];

  const guard = guardLockfile(cwd, base);
  checks.push(
    isGuardFailure(guard)
      ? { id: 'lockfile', status: 'FAIL', reason: guard.message }
      : { id: 'lockfile', status: 'PASS' },
  );

  const gitCommit = gitText(cwd, ['rev-parse', 'HEAD']);
  const dirtyWorktree = gitText(cwd, ['status', '--porcelain']);
  const receipt: unknown = target.ax.createReceipt(target.app, checks, {
    ...(gitCommit === undefined || gitCommit === '' ? {} : { gitCommit }),
    ...(dirtyWorktree === undefined ? {} : { dirtyWorktree: dirtyWorktree.length > 0 }),
  });

  const ok = typeof receipt === 'object' && receipt !== null && 'ok' in receipt && receipt.ok === true;
  if (ok) return succeed('check', receipt);
  return fail(
    'check',
    cliError('NR_CHECK_FAILED', 'One or more gate checks failed', {
      status: 409,
      fix: 'Read details.checks, fix every FAIL entry, then re-run nextrush check.',
      details: receipt,
    }),
  );
}
