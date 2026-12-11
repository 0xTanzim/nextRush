import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import {
  detectAvailableRuntimes,
  parseTargetRuntime,
  runAxWorker,
} from '../app-entry/runtime-runner.js';
import {
  cliError,
  makeNextAction,
  type CliErrorEnvelope,
  type CliNextAction,
} from '../output/cli-output.js';
import type { Runtime } from '../runtime/detect.js';
import type { AxArgs } from './ax-args.js';
import { fail, succeed, type AxOutcome } from './ax-result.js';
import { isCliError, loadCoreAx, resolveDefaultEntry } from './ax-target.js';
import { resolveGitRoot, withGitWorktree } from './git-worktree.js';
import { findLockfile } from '../project/scan-project.js';
import { isRecord } from '../utils/guards.js';
import { errnoCode, readRegularFileBounded } from '../utils/regular-file.js';

function readGitRevision(cwd: string): Record<string, unknown> | undefined {
  const root = resolveGitRoot(cwd);
  if (root === undefined) return undefined;
  let gitCommit: string | undefined;
  let dirtyWorktree: boolean | undefined;
  try {
    gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    gitCommit = undefined;
  }
  try {
    const porcelain = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    dirtyWorktree = porcelain.length > 0;
  } catch {
    dirtyWorktree = undefined;
  }
  const lock = findLockfile(cwd);
  return {
    ...(gitCommit ? { gitCommit } : {}),
    ...(dirtyWorktree !== undefined ? { dirtyWorktree } : {}),
    ...(lock !== undefined ? { lockfileHash: lock.hash } : {}),
  };
}

function safeResolveFilePath(cwd: string, rawPath: string, flagName: string): string | CliErrorEnvelope {
  if (rawPath.includes('\0') || rawPath.trim().length === 0) {
    return cliError('CLI_USAGE', `Invalid path provided to ${flagName}`, {
      status: 400,
      fix: `Pass a valid file path to ${flagName}.`,
    });
  }
  return resolve(cwd, rawPath);
}

function buildWorkerBenchOptions(args: AxArgs, cwd: string): Record<string, unknown> {
  const quickMode = args.quick;
  const targets =
    args.path !== undefined
      ? [
          {
            method: args.method ?? 'GET',
            path: args.path,
            ...(Object.keys(args.headers).length > 0 ? { headers: args.headers } : {}),
            ...(args.body !== undefined ? { body: args.body } : {}),
          },
        ]
      : undefined;

  return {
    ...(targets !== undefined ? { targets } : {}),
    ...(args.exclude.length > 0 ? { exclude: args.exclude } : {}),
    wire: args.wire,
    ...(args.connections !== undefined ? { connections: args.connections } : {}),
    quickMode,
    ...(args.durationMs !== undefined ? { durationMs: args.durationMs } : {}),
    ...(args.warmupMs !== undefined ? { warmupMs: args.warmupMs } : {}),
    ...(args.samples !== undefined ? { samples: args.samples } : {}),
    ...(args.minRequests !== undefined ? { minRequestsPerSample: args.minRequests } : {}),
    ...(args.timeoutMs !== undefined ? { requestTimeoutMs: args.timeoutMs } : {}),
    ...(args.maxBodyBytes !== undefined ? { maxResponseBodyBytes: args.maxBodyBytes } : {}),
    revision: readGitRevision(cwd),
  };
}

async function runFreshProcessRepetitions(
  entry: string,
  cwd: string,
  runs: number,
  workerOptions: Record<string, unknown>,
  runtime: Runtime,
  signal: AbortSignal,
): Promise<{ readonly ok: true; readonly report: Record<string, unknown> } | { readonly ok: false; readonly error: CliErrorEnvelope }> {
  const reports: Record<string, unknown>[] = [];
  for (let i = 0; i < runs; i++) {
    if (signal.aborted) {
      return {
        ok: false,
        error: cliError('NR_SUBPROCESS_ABORTED', 'Benchmark cancelled by signal.', {
          status: 499,
          fix: 'Re-run `nextrush benchmark` when ready.',
        }),
      };
    }
    const ipc = await runAxWorker(
      { op: 'benchmark', entry, cwd, options: workerOptions },
      { runtime, timeoutMs: 120_000, signal },
    );
    if (!ipc.ok) {
      return { ok: false, error: ipc.error };
    }
    if (!ipc.payload.ok) {
      const err = ipc.payload.error;
      return {
        ok: false,
        error: isCliError(err)
          ? err
          : cliError('NR_BENCH_FAILED', 'Benchmark worker returned an error', { status: 500, details: err }),
      };
    }
    if (!isRecord(ipc.payload.data)) {
      return {
        ok: false,
        error: cliError('NR_BENCH_FAILED', 'Benchmark worker returned invalid report data', { status: 500 }),
      };
    }
    reports.push(ipc.payload.data);
  }

  if (reports.length === 1) {
    return { ok: true, report: reports[0]! };
  }

  const absEntry = resolve(cwd, entry);
  const coreAx = await loadCoreAx(absEntry);
  if (isCliError(coreAx)) return { ok: false, error: coreAx };
  if (typeof coreAx.aggregateProcessRuns !== 'function') {
    return {
      ok: false,
      error: cliError('NR_CORE_AX_UNAVAILABLE', 'Installed @nextrush/core/ax does not export aggregateProcessRuns()', {
        status: 500,
        fix: 'Upgrade @nextrush/core.',
      }),
    };
  }

  const aggregated = coreAx.aggregateProcessRuns(reports, {
    quickMode: workerOptions.quickMode === true,
  }) as Record<string, unknown>;
  return { ok: true, report: aggregated };
}

function buildDiffNextActions(diff: Record<string, unknown>, cwd: string, baseRef?: string): CliNextAction[] {
  const actions: CliNextAction[] = [];
  const verdict = typeof diff.verdict === 'string' ? diff.verdict : '';
  const routes = Array.isArray(diff.routes) ? (diff.routes as Record<string, unknown>[]) : [];
  if (verdict === 'REGRESSION') {
    const worst = routes.find((r) => r.verdict === 'REGRESSION');
    if (worst && typeof worst.path === 'string') {
      const method = typeof worst.method === 'string' ? worst.method : 'GET';
      actions.push(
        makeNextAction({
          id: 'trace-regressed-route',
          by: 'agent',
          argv: ['nextrush', 'request', worst.path, '-X', method, '--trace'],
          cwd,
          why: `Inspect middleware timing and error attribution on regressed route ${method} ${worst.path}.`,
          expectedOutcome: 'Detailed per-hop trace report pinpointing the slowdown or error.',
          safety: 'in-memory-exec',
          idempotent: true,
          requiresConfirmation: false,
          relatedDiagnostic: 'NR_BENCH_REGRESSION',
        }),
      );
    }
    actions.push(
      makeNextAction({
        id: 'diff-base-changes',
        by: 'agent',
        argv: ['nextrush', 'diff', '--base', baseRef ?? 'HEAD'],
        cwd,
        why: 'Inspect model, route, and response changes relative to the git base.',
        expectedOutcome: 'Structured diff showing changed routes and hashes.',
        safety: 'in-memory-exec',
        idempotent: true,
        requiresConfirmation: false,
        relatedDiagnostic: 'NR_BENCH_REGRESSION',
      }),
    );
  } else if (verdict === 'INSUFFICIENT_DATA' || verdict === 'NOISE') {
    actions.push(
      makeNextAction({
        id: 'rerun-higher-confidence',
        by: 'agent',
        argv: ['nextrush', 'benchmark', '--runs', '5', '--samples', '7'],
        cwd,
        why: 'Collect more independent process runs and sample windows to narrow confidence intervals.',
        expectedOutcome: 'Lower variance and decisive verdict.',
        safety: 'in-memory-exec',
        idempotent: true,
        requiresConfirmation: false,
        relatedDiagnostic: 'NR_BENCH_INSUFFICIENT_DATA',
      }),
    );
  }
  return actions;
}

function hasAnyErrors(report: Record<string, unknown>): boolean {
  const summary = isRecord(report.summary) ? report.summary : undefined;
  return Number(summary?.totalErrors ?? 0) > 0 || Number(summary?.totalTimeouts ?? 0) > 0;
}

export async function runBenchmark(args: AxArgs, cwd: string): Promise<AxOutcome> {
  const entry = args.entry ?? resolveDefaultEntry(cwd);
  const absEntry = resolve(cwd, entry);
  if (!existsSync(absEntry)) {
    return fail(
      'benchmark',
      cliError('NR_ENTRY_NOT_FOUND', `Entry not found: ${entry}`, {
        status: 404,
        fix: 'Pass the app entry path, or run from a NextRush project containing src/app.ts or src/index.ts.',
      }),
    );
  }

  const parsedRuntime = parseTargetRuntime(args.runtime);
  if (isCliError(parsedRuntime)) return fail('benchmark', parsedRuntime);
  if (args.base !== undefined && args.baseline !== undefined) {
    return fail(
      'benchmark',
      cliError('CLI_USAGE', '`--base` and `--baseline` cannot be used together.', {
        status: 400,
        fix: 'Choose either `--base <git-ref>` (paired worktree comparison) or `--baseline <file>` (saved baseline JSON).',
      }),
    );
  }
  const isComparison = args.baseline !== undefined || args.base !== undefined;
  const runs = args.runs ?? (args.quick ? 1 : isComparison ? 3 : 1);

  if (parsedRuntime === 'all') {
    if (isComparison) {
      return fail(
        'benchmark',
        cliError('CLI_USAGE', '`--runtime all` cannot be combined with `--base` or `--baseline` comparison.', {
          status: 400,
          fix: 'Run `--runtime all` standalone for cross-runtime profiling, or pick a single `--runtime` for regression comparison.',
        }),
      );
    }
    const available = detectAvailableRuntimes();
    if (available.length === 0) {
      return fail(
        'benchmark',
        cliError('NR_RUNTIME_NOT_FOUND', 'No supported JavaScript runtime binaries were found on PATH.', {
          status: 422,
          fix: 'Ensure node, bun, or deno is installed and available on PATH.',
        }),
      );
    }

    const controller = new AbortController();
    const onSig = () => {
      controller.abort();
    };
    process.once('SIGINT', onSig);
    process.once('SIGTERM', onSig);

    try {
      const results: { readonly runtime: Runtime; readonly ok: boolean; readonly report?: unknown; readonly error?: unknown }[] = [];
      const isAborted = () => controller.signal.aborted;
      for (const rt of available) {
        if (isAborted()) {
          return fail(
            'benchmark',
            cliError('NR_SUBPROCESS_ABORTED', 'Benchmark matrix was interrupted by signal.', {
              status: 499,
              fix: 'Re-run `nextrush benchmark --runtime all` when ready.',
            }),
          );
        }
        const res = await runFreshProcessRepetitions(
          entry,
          cwd,
          runs,
          buildWorkerBenchOptions(args, cwd),
          rt,
          controller.signal,
        );
        if (isAborted()) {
          return fail(
            'benchmark',
            cliError('NR_SUBPROCESS_ABORTED', 'Benchmark matrix was interrupted by signal.', {
              status: 499,
              fix: 'Re-run `nextrush benchmark --runtime all` when ready.',
            }),
          );
        }
        if (res.ok) {
          results.push({ runtime: rt, ok: true, report: res.report });
        } else {
          results.push({ runtime: rt, ok: false, error: res.error });
        }
      }
      const allOk = results.every((r) => r.ok);
      return succeed(
        'benchmark',
        {
          schema: 'nextrush.benchmark-matrix.v1',
          runtimes: results,
          note: 'Runtimes are executed sequentially with isolated environment blocks and never merged into a single verdict.',
        },
        allOk ? 0 : 1,
      );
    } finally {
      process.off('SIGINT', onSig);
      process.off('SIGTERM', onSig);
    }
  }

  const runtime: Runtime = parsedRuntime ?? 'node';
  const controller = new AbortController();
  const onSig = () => {
    controller.abort();
  };
  process.once('SIGINT', onSig);
  process.once('SIGTERM', onSig);

  try {
    let currentReport: Record<string, unknown>;
    let baselineReport: unknown;

    if (args.base !== undefined && args.baseline === undefined) {
      const repoRoot = resolveGitRoot(cwd);
      if (repoRoot === undefined) {
        return fail(
          'benchmark',
          cliError('NR_GIT_UNAVAILABLE', 'Cannot run `benchmark --base` outside a Git repository', {
            status: 422,
            fix: 'Run inside a Git repository or compare against a file with `--baseline <file>`.',
          }),
        );
      }
      const relCwd = relative(repoRoot, cwd);
      const relEntry = relative(repoRoot, absEntry);
      if (relEntry.startsWith('..') || isAbsolute(relEntry)) {
        return fail(
          'benchmark',
          cliError('CLI_USAGE', `Entry path "${entry}" is outside Git repository root "${repoRoot}".`, {
            status: 400,
            fix: 'Pass an `--entry` path located inside the Git repository when using `benchmark --base`.',
          }),
        );
      }
      const currOpts = buildWorkerBenchOptions(args, cwd);
      const baseRef = args.base;
      const paired = await withGitWorktree(cwd, baseRef, async (wt) => {
        const wtCwd = relCwd.length > 0 ? resolve(wt.path, relCwd) : wt.path;
        const wtEntry = resolve(wt.path, relEntry);
        if (!existsSync(wtEntry)) {
          return cliError('NR_ENTRY_NOT_FOUND', `Entry "${relEntry}" does not exist at base revision "${baseRef}".`, {
            status: 404,
            fix: 'Pass a base revision where the entry file exists, or use `--baseline <file>`.',
          });
        }
        const baseOpts = buildWorkerBenchOptions(args, wtCwd);
        const currReports: Record<string, unknown>[] = [];
        const baseReports: Record<string, unknown>[] = [];
        for (let i = 0; i < runs; i++) {
          const runCurrFirst = i % 2 === 0;
          const first = runCurrFirst
            ? await runFreshProcessRepetitions(entry, cwd, 1, currOpts, runtime, controller.signal)
            : await runFreshProcessRepetitions(wtEntry, wtCwd, 1, baseOpts, runtime, controller.signal);
          if (!first.ok) return first.error;
          const second = runCurrFirst
            ? await runFreshProcessRepetitions(wtEntry, wtCwd, 1, baseOpts, runtime, controller.signal)
            : await runFreshProcessRepetitions(entry, cwd, 1, currOpts, runtime, controller.signal);
          if (!second.ok) return second.error;
          currReports.push(runCurrFirst ? first.report : second.report);
          baseReports.push(runCurrFirst ? second.report : first.report);
        }
        return { currReports, baseReports };
      });
      if (isCliError(paired)) return fail('benchmark', paired);

      const coreAxAgg = await loadCoreAx(absEntry);
      if (isCliError(coreAxAgg)) return fail('benchmark', coreAxAgg);
      if (typeof coreAxAgg.aggregateProcessRuns !== 'function') {
        return fail(
          'benchmark',
          cliError('NR_CORE_AX_UNAVAILABLE', 'Installed @nextrush/core/ax does not export aggregateProcessRuns()', {
            status: 500,
            fix: 'Upgrade @nextrush/core.',
          }),
        );
      }
      currentReport =
        paired.currReports.length === 1
          ? paired.currReports[0]!
          : (coreAxAgg.aggregateProcessRuns(paired.currReports, { quickMode: args.quick }) as Record<string, unknown>);
      baselineReport =
        paired.baseReports.length === 1
          ? paired.baseReports[0]!
          : coreAxAgg.aggregateProcessRuns(paired.baseReports, { quickMode: args.quick });
    } else {
      const currentRun = await runFreshProcessRepetitions(
        entry,
        cwd,
        runs,
        buildWorkerBenchOptions(args, cwd),
        runtime,
        controller.signal,
      );
      if (!currentRun.ok) return fail('benchmark', currentRun.error);
      currentReport = currentRun.report;
    }

    if (args.save !== undefined) {
      const savePath = safeResolveFilePath(cwd, args.save, '--save');
      if (isCliError(savePath)) return fail('benchmark', savePath);
      try {
        mkdirSync(dirname(savePath), { recursive: true });
        writeFileSync(savePath, `${JSON.stringify(currentReport, null, 2)}\n`, 'utf8');
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Unable to write benchmark report';
        return fail(
          'benchmark',
          cliError(
            'NR_BENCH_SAVE_FAILED',
            `Failed to save benchmark report to "${args.save}": ${reason}`,
            {
              status: 500,
              fix: 'Provide a writable file path (not a directory) to `--save`.',
            },
          ),
        );
      }
    }

    if (!isComparison) {
      const errored = args.failOnError && hasAnyErrors(currentReport);
      const next: CliNextAction[] = [
        makeNextAction({
          id: 'save-benchmark-baseline',
          by: 'user',
          argv: ['nextrush', 'benchmark', '--runs', '3', '--save', '.nextrush-baseline.json'],
          cwd,
          why: 'Save a 3-process baseline for future regression comparisons.',
          expectedOutcome: 'Writes a validated nextrush.benchmark.v1 baseline file.',
          safety: 'local-write',
          idempotent: true,
          requiresConfirmation: true,
        }),
      ];
      return succeed('benchmark', currentReport, errored ? 1 : 0, next);
    }

    const coreAx = await loadCoreAx(absEntry);
    if (isCliError(coreAx)) return fail('benchmark', coreAx);
    if (typeof coreAx.compareBenchmarks !== 'function' || typeof coreAx.validateBenchmarkReport !== 'function') {
      return fail(
        'benchmark',
        cliError('NR_CORE_AX_UNAVAILABLE', 'Installed @nextrush/core/ax does not export compareBenchmarks()', {
          status: 500,
          fix: 'Upgrade @nextrush/core.',
        }),
      );
    }

    if (args.baseline !== undefined) {
      const baselinePath = safeResolveFilePath(cwd, args.baseline, '--baseline');
      if (isCliError(baselinePath)) return fail('benchmark', baselinePath);
      try {
        const read = readRegularFileBounded(baselinePath, { maxBytes: 16_777_216 });
        if (!read.ok) {
          if (read.reason === 'not-regular') {
            return fail(
              'benchmark',
              cliError('NR_BENCH_INVALID_BASELINE', 'Baseline path must be a regular file', {
                status: 400,
                fix: 'Pass a valid benchmark baseline JSON file to `--baseline`.',
              }),
            );
          }
          return fail(
            'benchmark',
            cliError('NR_BENCH_INVALID_BASELINE', `Baseline file (${String(read.size)} bytes) exceeds 16 MiB limit`, {
              status: 413,
              fix: 'Use a standard benchmark baseline JSON file (<= 16 MiB).',
            }),
          );
        }
        const parsed: unknown = JSON.parse(read.text);
        baselineReport = coreAx.validateBenchmarkReport(parsed);
      } catch (err) {
        if (errnoCode(err) === 'ENOENT') {
          return fail(
            'benchmark',
            cliError('NR_BENCH_BASELINE_NOT_FOUND', `Baseline file not found: ${args.baseline}`, {
              status: 404,
              fix: 'Create a baseline first with `nextrush benchmark --runs 3 --save baseline.json`.',
            }),
          );
        }
        return fail(
          'benchmark',
          cliError(
            'NR_BENCH_INVALID_BASELINE',
            err instanceof Error ? err.message : 'Baseline file is invalid',
            {
              status: 400,
              fix: 'Re-generate the baseline with `nextrush benchmark --runs 3 --save baseline.json`.',
            },
          ),
        );
      }
    }

    const diff = coreAx.compareBenchmarks(baselineReport, currentReport, {
      ...(args.thresholdPct !== undefined ? { thresholdPct: args.thresholdPct } : {}),
      forceCompare: args.forceCompare,
    }) as Record<string, unknown>;

    const verdict = typeof diff.verdict === 'string' ? diff.verdict : 'INSUFFICIENT_DATA';
    const failed =
      verdict === 'REGRESSION' ||
      (args.strict && (verdict === 'INSUFFICIENT_DATA' || diff.releaseGateEligible !== true)) ||
      (args.failOnError && hasAnyErrors(currentReport));

    const next = buildDiffNextActions(diff, cwd, args.base);
    return succeed(
      'benchmark',
      {
        ...diff,
        current: currentReport,
        ...(args.base !== undefined ? { baseRef: args.base } : {}),
        ...(args.baseline !== undefined ? { baselineFile: args.baseline } : {}),
      },
      failed ? 1 : 0,
      next,
    );
  } finally {
    process.off('SIGINT', onSig);
    process.off('SIGTERM', onSig);
  }
}
