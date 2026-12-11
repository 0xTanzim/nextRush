import {
  cliError,
  failureEnvelope,
  makeNextAction,
  successEnvelope,
  type CliEnvelope,
  type CliNextAction,
} from '../output/cli-output.js';
import { listStaleWorktrees, resolveGitRoot, sweepStaleWorktrees } from '../commands/git-worktree.js';
import { ProjectScanError, scanProject, type ProjectCheck, type ProjectModel } from './scan-project.js';

export interface DoctorEnvOptions {
  readonly rootDir: string;
  readonly runtimeNodeVersion?: string;
  readonly cleanWorktrees?: boolean;
}

export interface DoctorEnvResult {
  readonly exitCode: 0 | 1;
  readonly envelope: CliEnvelope<ProjectModel>;
}

const COMMAND = 'doctor --env';
const VALIDATION_STATUS = 422;

export function runDoctorEnv(options: DoctorEnvOptions): DoctorEnvResult {
  let model: ProjectModel;
  try {
    model = scanProject(options.rootDir, { runtimeNodeVersion: options.runtimeNodeVersion });
  } catch (err) {
    if (!(err instanceof ProjectScanError)) throw err;
    return {
      exitCode: 1,
      envelope: failureEnvelope(
        COMMAND,
        cliError(err.code, err.message, { status: err.status, fix: err.fix }),
      ),
    };
  }

  const extraChecks: ProjectCheck[] = [];
  const gitRoot = resolveGitRoot(options.rootDir);
  if (gitRoot !== undefined) {
    if (options.cleanWorktrees === true) {
      sweepStaleWorktrees(gitRoot, { includeQuarantined: true });
    }
    const stale = listStaleWorktrees(gitRoot);
    for (const entry of stale) {
      const id =
        entry.kind === 'corrupt'
          ? 'worktree:corrupt'
          : entry.kind === 'orphan'
            ? 'worktree:orphan'
            : 'worktree:stale';
      const code =
        entry.kind === 'corrupt'
          ? 'NR_WORKTREE_CORRUPT_MANIFEST'
          : entry.kind === 'orphan'
            ? 'NR_WORKTREE_ORPHAN'
            : 'NR_WORKTREE_STALE';
      extraChecks.push({
        id,
        code,
        severity: 'warning',
        target: entry.dir,
        message: entry.reason,
        fix: `Run \`nextrush doctor --env --clean-worktrees\` or inspect ${entry.dir}.`,
        retryable: true,
      });
    }
  }

  const mergedModel: ProjectModel =
    extraChecks.length > 0 ? { ...model, checks: [...model.checks, ...extraChecks] } : model;

  const firstError = mergedModel.checks.find((check) => check.severity === 'error');
  if (firstError === undefined) {
    const next: CliNextAction[] =
      extraChecks.length > 0
        ? [
            makeNextAction({
              id: 'clean-worktrees',
              by: 'user',
              argv: ['nextrush', 'doctor', '--env', '--clean-worktrees'],
              cwd: options.rootDir,
              why: 'Safely remove stale, orphaned, and quarantined NextRush temporary worktree directories.',
              expectedOutcome: 'Stale and orphaned worktree warnings are cleared without affecting active processes.',
              safety: 'local-write',
              idempotent: true,
              requiresConfirmation: true,
              relatedDiagnostic: extraChecks[0]?.code,
            }),
          ]
        : [];
    return { exitCode: 0, envelope: successEnvelope(COMMAND, mergedModel, next) };
  }

  return {
    exitCode: 1,
    envelope: failureEnvelope(
      COMMAND,
      cliError(firstError.code, firstError.message, {
        status: VALIDATION_STATUS,
        fix: firstError.fix,
        details: { checks: mergedModel.checks },
      }),
      [
        makeNextAction({
          id: 'recheck-doctor-env',
          by: 'agent',
          argv: ['nextrush', 'doctor', '--env'],
          cwd: options.rootDir,
          why: `Re-verify workspace after fixing ${firstError.code}.`,
          expectedOutcome: 'doctor --env exits 0 with zero error checks.',
          safety: 'read-only',
          idempotent: true,
          requiresConfirmation: false,
          relatedDiagnostic: firstError.code,
        }),
      ],
    ),
  };
}
