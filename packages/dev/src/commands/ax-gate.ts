import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { runAxWorker } from '../app-entry/runtime-runner.js';
import {
  cliError,
  makeNextAction,
  type CliErrorEnvelope,
  type CliNextAction,
} from '../output/cli-output.js';
import { findLockfile } from '../project/scan-project.js';
import { isRecord } from '../utils/guards.js';
import type { AxArgs } from './ax-args.js';
import { runBenchmark } from './ax-benchmark.js';
import { fail, succeed, type AxOutcome } from './ax-result.js';
import { loadBatchStepsFromSource } from './ax-runtime.js';
import { isCliError, resolveDefaultEntry, withAxTarget, type AxTarget } from './ax-target.js';
import { resolveGitCommit, resolveGitRoot, withGitWorktree } from './git-worktree.js';
import { diffSnapshotFiles } from './snapshot-diff.js';

interface LockfileGuard {
  readonly file: string;
  readonly hash: string;
  readonly baseHash: string;
}

interface DoctorLike {
  readonly checks: readonly { readonly code: string; readonly severity: string; readonly message: string }[];
}

interface WorkingTreeSummary {
  readonly dirty: boolean;
  readonly modifiedCount: number;
  readonly untrackedCount: number;
  readonly stagedCount: number;
  readonly deletedCount: number;
  readonly renamedCount: number;
  readonly included: string;
  readonly excluded: string;
}

interface ProbeSnapshot {
  readonly path: string;
  readonly first: { readonly status: number; readonly headers: Record<string, string>; readonly body: unknown };
  readonly second: { readonly status: number; readonly headers: Record<string, string>; readonly body: unknown };
}

interface DiffProbeResult {
  readonly model: Record<string, unknown>;
  readonly probes: readonly ProbeSnapshot[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VOLATILE_KEYS = new Set([
  'timestamp',
  'createdat',
  'updatedat',
  'requestid',
  'traceid',
  'nonce',
  'iat',
  'exp',
  'capturedat',
  'uptime',
]);
const SECRET_KEYS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-access-token',
  'x-csrf-token',
  'proxy-authorization',
  'www-authenticate',
  'proxy-authenticate',
  'password',
  'passwd',
  'secret',
  'token',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'apikey',
  'api_key',
  'clientsecret',
  'client_secret',
  'privatekey',
  'private_key',
  'sessiontoken',
  'session_token',
  'authtoken',
  'auth_token',
  'idtoken',
  'id_token',
  'jwt',
]);
const SECRET_BODY_KEY_RE = /(?:^|[-_])(?:secret|token|password|passwd|api[-_]?key|private[-_]?key|jwt)(?:$|[-_])/i;
const SECRET_HEADER_RE = /(?:secret|token|password|api[-_]?key|auth|cookie|session)/i;
const VOLATILE_HEADERS = new Set([
  'date',
  'etag',
  'x-request-id',
  'x-trace-id',
  'age',
  'last-modified',
  'content-length',
]);

function isDoctorLike(value: unknown): value is DoctorLike {
  return isRecord(value) && Array.isArray(value.checks);
}

function git(cwd: string, args: readonly string[]): Buffer | undefined {
  try {
    return execFileSync('git', [...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return undefined;
  }
}

function gitText(cwd: string, args: readonly string[]): string | undefined {
  return git(cwd, args)?.toString('utf8').trim();
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function inspectWorkingTree(repoRoot: string): WorkingTreeSummary {
  const raw = git(repoRoot, ['status', '--porcelain'])?.toString('utf8') ?? '';
  let modifiedCount = 0;
  let untrackedCount = 0;
  let stagedCount = 0;
  let deletedCount = 0;
  let renamedCount = 0;

  for (const line of raw.split(/\r?\n/)) {
    if (line.length < 2) continue;
    const x = line[0] ?? ' ';
    const y = line[1] ?? ' ';
    if (x === '?' && y === '?') {
      untrackedCount++;
      continue;
    }
    if (x === 'R' || y === 'R') renamedCount++;
    if (x === 'D' || y === 'D') deletedCount++;
    if (x !== ' ' && x !== '?') stagedCount++;
    if (y === 'M') modifiedCount++;
  }

  return {
    dirty: raw.trim().length > 0,
    modifiedCount,
    untrackedCount,
    stagedCount,
    deletedCount,
    renamedCount,
    included: 'Live working tree (tracked modified, staged, deleted, renamed, and untracked files)',
    excluded: 'Uncommitted changes outside this repository; gitignored files are omitted from git status counts but remain loadable on disk if imported',
  };
}

export function guardLockfile(cwd: string, base: string): LockfileGuard | CliErrorEnvelope {
  const lock = findLockfile(cwd);
  if (lock === undefined) {
    return cliError('NR_LOCKFILE_MISSING', 'No lockfile was found in the workspace', {
      status: 422,
      fix: 'Install dependencies with your package manager and commit the lockfile.',
    });
  }
  const gitRoot = resolveGitRoot(cwd);
  if (gitRoot === undefined) {
    return cliError('NR_GIT_UNAVAILABLE', `Cannot resolve git repository for "${base}"`, {
      status: 422,
      fix: 'Run inside a git repository and pass --base <ref> that exists (default HEAD).',
    });
  }
  const commit = resolveGitCommit(gitRoot, base);
  if (typeof commit !== 'string') return commit;

  const lockGitPath = relative(gitRoot, join(lock.dir, lock.file)).split(sep).join('/');
  const baseBytes = git(gitRoot, ['show', `${commit}:${lockGitPath}`]);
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

export function normalizeDeterministicValue(value: unknown, keyHint?: string): unknown {
  if (keyHint !== undefined) {
    const lowerKey = keyHint.toLowerCase();
    if (SECRET_KEYS.has(lowerKey) || SECRET_BODY_KEY_RE.test(lowerKey)) return '[REDACTED]';
    if (VOLATILE_KEYS.has(lowerKey)) return '<VOLATILE>';
  }
  if (typeof value === 'string') {
    if (ISO_DATE_RE.test(value)) return '<ISO_TIMESTAMP>';
    if (UUID_RE.test(value)) return '<UUID>';
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeDeterministicValue(item));
  }
  if (isRecord(value)) {
    const out = Object.create(null) as Record<string, unknown>;
    for (const key of Object.keys(value).sort()) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      out[key] = normalizeDeterministicValue(value[key], key);
    }
    return out;
  }
  return value;
}

function normalizeHeadersForDiff(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(headers).sort()) {
    const lower = key.toLowerCase();
    if (VOLATILE_HEADERS.has(lower)) continue;
    if (SECRET_KEYS.has(lower) || SECRET_HEADER_RE.test(lower)) {
      out[lower] = '[REDACTED]';
    } else {
      out[lower] = headers[key] ?? '';
    }
  }
  return out;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isRecord(a) && isRecord(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, k) || !deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

export function findNonDeterministicKeys(a: unknown, b: unknown, prefix = ''): string[] {
  if (deepEqual(a, b)) return [];
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return [prefix.length > 0 ? prefix : '$'];
    const diffs: string[] = [];
    for (let i = 0; i < a.length; i++) {
      const idxPath = prefix.length > 0 ? `${prefix}[${String(i)}]` : `[${String(i)}]`;
      if (!deepEqual(a[i], b[i])) {
        if ((Array.isArray(a[i]) && Array.isArray(b[i])) || (isRecord(a[i]) && isRecord(b[i]) && !Array.isArray(a[i]) && !Array.isArray(b[i]))) {
          diffs.push(...findNonDeterministicKeys(a[i], b[i], idxPath));
        } else {
          diffs.push(idxPath);
        }
      }
    }
    return diffs;
  }
  if (isRecord(a) && isRecord(b) && !Array.isArray(a) && !Array.isArray(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    const diffs: string[] = [];
    for (const k of [...keys].sort()) {
      const path = prefix.length > 0 ? `${prefix}.${k}` : k;
      if (!deepEqual(a[k], b[k])) {
        if ((Array.isArray(a[k]) && Array.isArray(b[k])) || (isRecord(a[k]) && isRecord(b[k]) && !Array.isArray(a[k]) && !Array.isArray(b[k]))) {
          diffs.push(...findNonDeterministicKeys(a[k], b[k], path));
        } else {
          diffs.push(path);
        }
      }
    }
    return diffs;
  }
  return [prefix.length > 0 ? prefix : '$'];
}

function stripDotPaths(value: unknown, paths: ReadonlySet<string>, prefix = ''): unknown {
  if (paths.has(prefix.length > 0 ? prefix : '$')) return '<NON_DETERMINISTIC>';
  if (Array.isArray(value)) {
    return value.map((item, i) => {
      const idxPath = prefix.length > 0 ? `${prefix}[${String(i)}]` : `[${String(i)}]`;
      return paths.has(idxPath) ? '<NON_DETERMINISTIC>' : stripDotPaths(item, paths, idxPath);
    });
  }
  if (isRecord(value)) {
    const out = Object.create(null) as Record<string, unknown>;
    for (const k of Object.keys(value).sort()) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const nextPath = prefix.length > 0 ? `${prefix}.${k}` : k;
      out[k] = paths.has(nextPath) ? '<NON_DETERMINISTIC>' : stripDotPaths(value[k], paths, nextPath);
    }
    return out;
  }
  return value;
}

function extractRouteKeys(model: Record<string, unknown>): string[] {
  if (!Array.isArray(model.routes)) return [];
  return (model.routes as Record<string, unknown>[])
    .filter((r) => typeof r.method === 'string' && typeof r.path === 'string')
    .map((r) => `${String(r.method)} ${String(r.path)}`)
    .sort();
}

function extractHashes(model: Record<string, unknown>): Record<string, string> {
  const empty = {
    hashAlgorithm: '',
    apiHash: '',
    topologyHash: '',
    securityHash: '',
    modelHash: '',
    semanticHash: '',
    planHash: '',
  };
  if (isRecord(model.hashes)) {
    const h = model.hashes;
    const read = (key: string): string => (typeof h[key] === 'string' ? h[key] : '');
    return {
      hashAlgorithm: read('hashAlgorithm'),
      apiHash: read('apiHash'),
      topologyHash: read('topologyHash'),
      securityHash: read('securityHash'),
      modelHash: read('modelHash'),
      semanticHash: read('semanticHash'),
      planHash: read('planHash'),
    };
  }
  return empty;
}

function compareProbeResponses(
  baseProbes: readonly ProbeSnapshot[],
  currProbes: readonly ProbeSnapshot[],
): readonly Record<string, unknown>[] {
  const baseMap = new Map(baseProbes.map((p) => [p.path, p]));
  const currMap = new Map(currProbes.map((p) => [p.path, p]));
  const diffs: Record<string, unknown>[] = [];

  for (const [path, baseProbe] of baseMap) {
    const currProbe = currMap.get(path);
    if (currProbe === undefined) continue;

    const baseFirstNorm = normalizeDeterministicValue(baseProbe.first.body);
    const baseSecondNorm = normalizeDeterministicValue(baseProbe.second.body);
    const currFirstNorm = normalizeDeterministicValue(currProbe.first.body);
    const currSecondNorm = normalizeDeterministicValue(currProbe.second.body);

    const nonDetPaths = new Set<string>([
      ...findNonDeterministicKeys(baseFirstNorm, baseSecondNorm),
      ...findNonDeterministicKeys(currFirstNorm, currSecondNorm),
    ]);

    const stableBaseBody = stripDotPaths(baseFirstNorm, nonDetPaths);
    const stableCurrBody = stripDotPaths(currFirstNorm, nonDetPaths);
    const baseHeaders = normalizeHeadersForDiff(baseProbe.first.headers);
    const currHeaders = normalizeHeadersForDiff(currProbe.first.headers);

    const statusChanged = baseProbe.first.status !== currProbe.first.status;
    const bodyChanged = JSON.stringify(stableBaseBody) !== JSON.stringify(stableCurrBody);
    const headersChanged = JSON.stringify(baseHeaders) !== JSON.stringify(currHeaders);

    if (statusChanged || bodyChanged || headersChanged || nonDetPaths.size > 0) {
      diffs.push({
        path,
        statusChanged,
        beforeStatus: baseProbe.first.status,
        afterStatus: currProbe.first.status,
        bodyChanged,
        headersChanged,
        nonDeterministicFields: [...nonDetPaths],
        ...(bodyChanged ? { beforeBody: stableBaseBody, afterBody: stableCurrBody } : {}),
        ...(headersChanged ? { beforeHeaders: baseHeaders, afterHeaders: currHeaders } : {}),
      });
    }
  }
  return diffs;
}

export async function runDiff(args: AxArgs, cwd: string): Promise<AxOutcome> {
  if (args.rawPositionals.length === 2) {
    const [beforeFile, afterFile] = args.rawPositionals;
    if (beforeFile !== undefined && afterFile !== undefined) {
      return diffSnapshotFiles(beforeFile, afterFile, cwd);
    }
  }
  if (args.rawPositionals.length === 1 || args.rawPositionals.length > 2) {
    return fail(
      'diff',
      cliError('CLI_USAGE', 'nextrush diff accepts either no positional arguments (live git diff) or two snapshot JSON paths', {
        status: 400,
        fix: 'Run `nextrush diff [--base <ref>]` or `nextrush diff <before.json> <after.json>`.',
      }),
    );
  }

  const base = args.base ?? 'HEAD';
  const repoRoot = resolveGitRoot(cwd);
  if (repoRoot === undefined) {
    return fail(
      'diff',
      cliError('NR_GIT_UNAVAILABLE', `Cannot resolve git repository for "${base}"`, {
        status: 422,
        fix: 'Run inside a git repository or compare two snapshot JSON files.',
      }),
    );
  }
  const baseCommit = resolveGitCommit(repoRoot, base);
  if (typeof baseCommit !== 'string') return fail('diff', baseCommit);

  const entry = args.entry ?? resolveDefaultEntry(cwd);
  const absEntry = resolve(cwd, entry);
  const hasEntry = existsSync(absEntry);

  const lock = findLockfile(cwd);
  let lockfileSummary: Record<string, unknown>;
  if (lock !== undefined) {
    const guard = guardLockfile(cwd, base);
    if (isGuardFailure(guard)) return fail('diff', guard);
    lockfileSummary = { file: guard.file, status: 'unchanged', hash: guard.hash };
  } else if (!hasEntry || args.strict) {
    return fail(
      'diff',
      cliError('NR_LOCKFILE_MISSING', 'No lockfile was found in the workspace', {
        status: 422,
        fix: 'Install dependencies with your package manager and commit the lockfile.',
      }),
    );
  } else {
    lockfileSummary = { status: 'missing' };
  }

  const workingTree = inspectWorkingTree(repoRoot);
  if (!hasEntry) {
    return succeed('diff', {
      schema: 'nextrush.diff.v1',
      mode: 'lockfile',
      base,
      baseCommit,
      workingTree,
      lockfile: lockfileSummary,
    });
  }

  const relCwd = relative(repoRoot, cwd);
  const relEntry = relative(repoRoot, absEntry);
  if (relEntry.startsWith('..') || isAbsolute(relEntry)) {
    return fail(
      'diff',
      cliError('CLI_USAGE', `Entry path "${entry}" is outside Git repository root "${repoRoot}".`, {
        status: 400,
        fix: 'Pass an `--entry` path located inside the Git repository when using `diff --base`.',
      }),
    );
  }
  const currIpc = await runAxWorker({ op: 'diff-probe', entry, cwd, options: { probeGet: true } });
  if (!currIpc.ok) return fail('diff', currIpc.error);
  if (!currIpc.payload.ok || !isRecord(currIpc.payload.data)) {
    return fail(
      'diff',
      isCliError(currIpc.payload.error)
        ? currIpc.payload.error
        : cliError('NR_DIFF_FAILED', 'Failed to inspect live working tree app', { status: 500 }),
    );
  }
  const currProbe = currIpc.payload.data as unknown as DiffProbeResult;

  const baseProbeRes = await withGitWorktree(cwd, base, async (wt) => {
    const wtCwd = relCwd.length > 0 ? resolve(wt.path, relCwd) : wt.path;
    const wtEntryPath = resolve(wt.path, relEntry);
    if (!existsSync(wtEntryPath)) {
      return { missingInBase: true as const };
    }
    const ipc = await runAxWorker({ op: 'diff-probe', entry: wtEntryPath, cwd: wtCwd, options: { probeGet: true } });
    if (!ipc.ok) return ipc.error;
    if (!ipc.payload.ok || !isRecord(ipc.payload.data)) {
      return isCliError(ipc.payload.error)
        ? ipc.payload.error
        : cliError('NR_DIFF_FAILED', `Failed to inspect base app at ${base}`, { status: 500 });
    }
    return { missingInBase: false as const, data: ipc.payload.data as unknown as DiffProbeResult };
  });

  if (isCliError(baseProbeRes)) return fail('diff', baseProbeRes);
  if (baseProbeRes.missingInBase) {
    return succeed('diff', {
      schema: 'nextrush.diff.v1',
      mode: 'live-git',
      base,
      baseCommit,
      workingTree,
      lockfile: lockfileSummary,
      entryMissingInBase: true,
      changed: true,
      hashes: { current: extractHashes(currProbe.model) },
      routes: { added: extractRouteKeys(currProbe.model), removed: [] },
      responseDiffs: [],
    });
  }

  const baseProbe = baseProbeRes.data;
  const baseHashes = extractHashes(baseProbe.model);
  const currHashes = extractHashes(currProbe.model);
  const baseRoutes = new Set(extractRouteKeys(baseProbe.model));
  const currRoutes = new Set(extractRouteKeys(currProbe.model));
  const addedRoutes = [...currRoutes].filter((r) => !baseRoutes.has(r));
  const removedRoutes = [...baseRoutes].filter((r) => !currRoutes.has(r));
  const responseDiffs = compareProbeResponses(baseProbe.probes, currProbe.probes);

  const hashesChanged = {
    apiHash: baseHashes.apiHash !== currHashes.apiHash,
    topologyHash: baseHashes.topologyHash !== currHashes.topologyHash,
    securityHash: baseHashes.securityHash !== currHashes.securityHash,
    modelHash: baseHashes.modelHash !== currHashes.modelHash,
    semanticHash: baseHashes.semanticHash !== currHashes.semanticHash,
    planHash: baseHashes.planHash !== currHashes.planHash,
  };
  const hasResponseDiff = responseDiffs.some(
    (d) => d.statusChanged === true || d.bodyChanged === true || d.headersChanged === true,
  );
  const changed =
    hashesChanged.modelHash ||
    addedRoutes.length > 0 ||
    removedRoutes.length > 0 ||
    hasResponseDiff;

  const next: CliNextAction[] = changed
    ? [
        makeNextAction({
          id: 'run-check-after-diff',
          by: 'agent',
          argv: ['nextrush', 'check', '--base', base],
          cwd,
          why: 'Verify all behavioral and structural checks against the git base.',
          expectedOutcome: 'Unified nextrush.receipt.v1 confirming PASS or pinpointing failures.',
          safety: 'in-memory-exec',
          idempotent: true,
          requiresConfirmation: false,
        }),
      ]
    : [];

  return succeed(
    'diff',
    {
      schema: 'nextrush.diff.v1',
      mode: 'live-git',
      base,
      baseCommit,
      workingTree,
      lockfile: lockfileSummary,
      changed,
      hashes: {
        base: baseHashes,
        current: currHashes,
        changed: hashesChanged,
      },
      routes: {
        added: addedRoutes,
        removed: removedRoutes,
      },
      headerDiffPolicy: {
        ignoredVolatileHeaders: [...VOLATILE_HEADERS].sort(),
        redactedHeaders: [...SECRET_KEYS].sort(),
        redactedPattern: SECRET_HEADER_RE.source,
      },
      responseDiffs,
    },
    0,
    next,
  );
}

export function runCheck(args: AxArgs, cwd: string, stdinText?: string): Promise<AxOutcome> {
  return withAxTarget('check', args.entry ?? resolveDefaultEntry(cwd), cwd, (target) =>
    checkTarget(target, args, cwd, stdinText),
  );
}

async function checkTarget(
  target: AxTarget,
  args: AxArgs,
  cwd: string,
  stdinText?: string,
): Promise<AxOutcome> {
  const base = args.base ?? 'HEAD';
  const repoRoot = resolveGitRoot(cwd);
  const gitCommit = repoRoot !== undefined ? gitText(repoRoot, ['rev-parse', 'HEAD']) : undefined;
  const workingTree = repoRoot !== undefined ? inspectWorkingTree(repoRoot) : undefined;

  const checks: { id: string; status: 'PASS' | 'FAIL' | 'NOT_RUN' | 'SKIPPED'; durationMs?: number; reason?: string }[] = [];
  const warnings: string[] = [];
  const stageDetails: Record<string, unknown> = {};
  const next: CliNextAction[] = [];
  let hasFailed = false;

  const docStart = performance.now();
  const doctorOpts = {
    ...(args.profile !== undefined ? { profile: args.profile } : {}),
    ...(args.strict ? { strict: true } : {}),
  };
  const doctorReport: unknown =
    Object.keys(doctorOpts).length > 0 ? target.ax.doctor(target.app, doctorOpts) : target.ax.doctor(target.app);
  const doctorChecks = isDoctorLike(doctorReport) ? doctorReport.checks : [];
  const doctorErrors = doctorChecks.filter((check) => check.severity === 'error');
  const doctorWarnings = doctorChecks.filter((check) => check.severity === 'warning');
  const doctorIssues = args.strict ? [...doctorErrors, ...doctorWarnings] : doctorErrors;
  const doctorPass = doctorIssues.length === 0;
  const advisoryWarnings = doctorPass ? doctorWarnings.map((check) => `${check.code}: ${check.message}`) : [];
  for (const warning of advisoryWarnings) warnings.push(warning);
  checks.push({
    id: 'doctor',
    status: doctorPass ? 'PASS' : 'FAIL',
    durationMs: Math.max(0, performance.now() - docStart),
    ...(doctorPass ? {} : { reason: `${String(doctorIssues.length)} diagnostic issue(s)` }),
  });
  stageDetails.doctor = {
    status: doctorPass ? 'PASS' : 'FAIL',
    issueCount: doctorIssues.length,
    ...(advisoryWarnings.length > 0 ? { warnings: advisoryWarnings } : {}),
    ...(doctorPass
      ? {}
      : { issues: doctorIssues.map((i) => ({ code: i.code, severity: i.severity, message: i.message })) }),
  };
  if (!doctorPass) {
    hasFailed = true;
    next.push(
      makeNextAction({
        id: 'inspect-doctor',
        by: 'agent',
        argv: ['nextrush', 'doctor'],
        cwd,
        why: 'Inspect full diagnostic details and fixes for failing doctor checks.',
        expectedOutcome: 'Actionable remediation for each doctor check.',
        safety: 'read-only',
        idempotent: true,
        requiresConfirmation: false,
      }),
    );
  }

  if (!(args.failFast && hasFailed)) {
    const lockStart = performance.now();
    const guard = guardLockfile(cwd, base);
    if (isGuardFailure(guard)) {
      checks.push({
        id: 'lockfile',
        status: 'FAIL',
        durationMs: Math.max(0, performance.now() - lockStart),
        reason: guard.message,
      });
      stageDetails.lockfile = { status: 'FAIL', code: guard.code, reason: guard.message };
      hasFailed = true;
    } else {
      checks.push({
        id: 'lockfile',
        status: 'PASS',
        durationMs: Math.max(0, performance.now() - lockStart),
      });
      stageDetails.lockfile = { status: 'PASS', file: guard.file, hash: guard.hash };
    }
  } else {
    checks.push({ id: 'lockfile', status: 'SKIPPED', reason: 'Skipped due to --fail-fast after earlier failure' });
    stageDetails.lockfile = { status: 'SKIPPED', reason: '--fail-fast' };
  }

  if (args.batchFile === undefined) {
    checks.push({ id: 'batch', status: 'SKIPPED', reason: '--batch not specified' });
    stageDetails.batch = { status: 'SKIPPED', reason: '--batch not specified' };
  } else if (args.failFast && hasFailed) {
    checks.push({ id: 'batch', status: 'SKIPPED', reason: 'Skipped due to --fail-fast after earlier failure' });
    stageDetails.batch = { status: 'SKIPPED', reason: '--fail-fast' };
  } else {
    const batchStart = performance.now();
    const steps = loadBatchStepsFromSource(args.batchFile, cwd, stdinText);
    if (isCliError(steps)) {
      checks.push({
        id: 'batch',
        status: 'FAIL',
        durationMs: Math.max(0, performance.now() - batchStart),
        reason: steps.message,
      });
      stageDetails.batch = { status: 'FAIL', code: steps.code, reason: steps.message };
      hasFailed = true;
    } else {
      const report = (await Promise.resolve(
        target.ax.batch(target.app, steps, { cookies: !args.noCookies }),
      )) as Record<string, unknown>;
      const ok = report.ok === true;
      checks.push({
        id: 'batch',
        status: ok ? 'PASS' : 'FAIL',
        durationMs: Math.max(0, performance.now() - batchStart),
        ...(ok ? {} : { reason: 'One or more batch steps failed' }),
      });
      stageDetails.batch = { status: ok ? 'PASS' : 'FAIL', summary: report.summary };
      if (!ok) {
        hasFailed = true;
        next.push(
          makeNextAction({
            id: 'rerun-batch-compact',
            by: 'agent',
            argv: ['nextrush', 'batch', args.batchFile, '--compact'],
            cwd,
            why: 'Inspect failing behavioral steps in compact format.',
            expectedOutcome: 'Shows exact failed assertions and response diffs.',
            safety: 'in-memory-exec',
            idempotent: true,
            requiresConfirmation: false,
          }),
        );
      }
    }
  }

  let benchmarkQuality: unknown;
  if (!args.bench) {
    checks.push({ id: 'benchmark', status: 'SKIPPED', reason: '--bench not specified' });
    stageDetails.benchmark = { status: 'SKIPPED', reason: '--bench not specified' };
  } else if (args.failFast && hasFailed) {
    checks.push({ id: 'benchmark', status: 'SKIPPED', reason: 'Skipped due to --fail-fast after earlier failure' });
    stageDetails.benchmark = { status: 'SKIPPED', reason: '--fail-fast' };
  } else {
    const benchStart = performance.now();
    const benchOutcome = await runBenchmark(args, cwd);
    const durationMs = Math.max(0, performance.now() - benchStart);
    if (!benchOutcome.envelope.ok) {
      checks.push({
        id: 'benchmark',
        status: 'FAIL',
        durationMs,
        reason: benchOutcome.envelope.error.message,
      });
      stageDetails.benchmark = {
        status: 'FAIL',
        code: benchOutcome.envelope.error.code,
        reason: benchOutcome.envelope.error.message,
      };
      hasFailed = true;
    } else {
      const data = isRecord(benchOutcome.envelope.data) ? benchOutcome.envelope.data : {};
      const verdict = typeof data.verdict === 'string' ? data.verdict : undefined;
      const forcedComparison = data.forcedComparison === true;
      const quickMode = data.quickMode === true || args.quick;
      const releaseGateEligible = data.releaseGateEligible === true;
      const routes = Array.isArray(data.routes) ? (data.routes as Record<string, unknown>[]) : [];
      const standaloneInsufficient =
        verdict === undefined &&
        routes.some(
          (r) =>
            isRecord(r.quality) &&
            r.quality.confidence === 'insufficient',
        );
      const standaloneErrors =
        verdict === undefined &&
        isRecord(data.summary) &&
        (Number(data.summary.totalErrors ?? 0) > 0 || Number(data.summary.totalTimeouts ?? 0) > 0);

      benchmarkQuality = {
        ...(verdict !== undefined ? { verdict } : {}),
        forcedComparison,
        quickMode,
        releaseGateEligible,
        comparable: data.comparable,
      };

      let benchFailReason: string | undefined;
      let exploratoryOnlyReason: string | undefined;
      let diagnosticStatus: string | undefined;

      if (verdict === 'REGRESSION') {
        benchFailReason = 'Benchmark detected a performance or behavioral REGRESSION.';
      } else if (verdict === 'INSUFFICIENT_DATA') {
        benchFailReason = 'Benchmark returned INSUFFICIENT_DATA; unreliable results cannot pass a performance gate.';
      } else if (verdict === 'NOISE' && (args.strict || quickMode)) {
        benchFailReason = 'Benchmark returned inconclusive NOISE; cannot satisfy performance gate.';
      } else if (standaloneErrors) {
        benchFailReason = 'Benchmark recorded request errors or timeouts.';
      } else if (quickMode && args.strict) {
        benchFailReason = 'Quick benchmark mode (--quick) is forbidden under --strict.';
      } else if (quickMode && !args.allowQuickBench) {
        benchFailReason = 'Quick benchmark mode (--quick) is ineligible for release gates without --allow-quick-bench.';
      } else if (forcedComparison && args.strict) {
        benchFailReason = 'Forced benchmark comparison (--force-compare) is forbidden under --strict.';
      } else if (forcedComparison && !args.allowForcedBench) {
        benchFailReason = 'Forced benchmark comparison (--force-compare) is ineligible for release gates without --allow-forced-bench.';
      } else if (benchOutcome.exitCode !== 0) {
        benchFailReason = 'Benchmark exited non-zero.';
      } else if (quickMode && args.allowQuickBench) {
        if (standaloneInsufficient && args.base !== undefined) {
          benchFailReason = 'Quick benchmark produced insufficient route confidence.';
        } else {
          exploratoryOnlyReason =
            'Exploratory --quick benchmark completed (not a passing performance gate; run without --quick and with --runs >= 3 for release verification).';
          diagnosticStatus = 'EXPLORATORY_ONLY';
        }
      } else if (forcedComparison && args.allowForcedBench) {
        exploratoryOnlyReason =
          'Forced benchmark comparison completed across incompatible environments (not a passing performance gate).';
        diagnosticStatus = 'FORCED_EXPLORATORY';
      } else if (!releaseGateEligible) {
        benchFailReason = 'Benchmark report is not release-gate eligible (requires >= 3 process runs and sufficient data).';
      }

      if (benchFailReason !== undefined) {
        checks.push({ id: 'benchmark', status: 'FAIL', durationMs, reason: benchFailReason });
        stageDetails.benchmark = { status: 'FAIL', reason: benchFailReason, quality: benchmarkQuality };
        hasFailed = true;
        if (benchOutcome.envelope.next) {
          next.push(...benchOutcome.envelope.next);
        }
      } else if (exploratoryOnlyReason !== undefined) {
        checks.push({ id: 'benchmark', status: 'SKIPPED', durationMs, reason: exploratoryOnlyReason });
        stageDetails.benchmark = {
          status: 'SKIPPED',
          diagnosticStatus,
          reason: exploratoryOnlyReason,
          quality: benchmarkQuality,
        };
        warnings.push(exploratoryOnlyReason);
      } else {
        checks.push({ id: 'benchmark', status: 'PASS', durationMs });
        stageDetails.benchmark = { status: 'PASS', quality: benchmarkQuality };
      }
    }
  }

  if (workingTree?.dirty) {
    warnings.push('Working tree has uncommitted changes.');
  }

  const baseReceipt = target.ax.createReceipt(target.app, checks, {
    ...(gitCommit === undefined || gitCommit === '' ? {} : { gitCommit }),
    ...(workingTree === undefined ? {} : { dirtyWorktree: workingTree.dirty }),
  }) as Record<string, unknown>;

  const enrichedReceipt = {
    ...baseReceipt,
    baseRef: base,
    ...(workingTree !== undefined ? { workingTree } : {}),
    stages: stageDetails,
    warnings,
    ...(benchmarkQuality !== undefined ? { benchmarkQuality } : {}),
  };

  const ok = baseReceipt.ok === true && !hasFailed;
  if (ok) return succeed('check', enrichedReceipt, 0, next);
  return fail(
    'check',
    cliError('NR_CHECK_FAILED', 'One or more gate checks failed', {
      status: 409,
      fix: 'Inspect details.stages and details.checks, resolve every FAIL entry, then re-run nextrush check.',
      details: enrichedReceipt,
    }),
    next,
  );
}
