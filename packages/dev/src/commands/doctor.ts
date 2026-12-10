import { cliError, extractOutputMode, failureEnvelope, renderCliOutput } from '../output/cli-output.js';
import { runDoctorEnv } from '../project/doctor-env.js';
import { getCwd } from '../runtime/index.js';
import type { ProjectModel } from '../project/scan-project.js';
import { runAppAxCommand } from './app-ax.js';

export interface DoctorCommandResult {
  readonly exitCode: 0 | 1;
  readonly text: string;
}

const ENV_FLAG = '--env';
const CLEAN_WORKTREES_FLAG = '--clean-worktrees';

function renderProjectText(model: ProjectModel): string {
  const errors = model.checks.filter((c) => c.severity === 'error').length;
  const warnings = model.checks.filter((c) => c.severity === 'warning').length;
  const lines = [
    `NextRush project: ${model.rootDir}`,
    `  Package manager: ${model.packageManager} | ESM: ${model.isEsmModule ? 'yes' : 'no'} | Checks: ${String(errors)} error(s), ${String(warnings)} warning(s)`,
  ];
  for (const check of model.checks) {
    lines.push(`  [${check.severity.toUpperCase()}] ${check.code} (${check.target}): ${check.message}`, `    Fix: ${check.fix}`);
  }
  return lines.join('\n');
}

export async function runDoctorCommand(args: readonly string[], cwd: string): Promise<DoctorCommandResult> {
  const { plain, args: rest } = extractOutputMode(args);
  if (!rest.includes(ENV_FLAG)) {
    return runAppAxCommand('doctor', args, cwd);
  }

  const unknownFlag = rest.find((arg) => arg.startsWith('-') && arg !== ENV_FLAG && arg !== CLEAN_WORKTREES_FLAG);
  if (unknownFlag !== undefined) {
    const err = cliError('CLI_USAGE', `Unknown option ${unknownFlag} for \`nextrush doctor --env\``, {
      status: 400,
      fix: 'Supported flags for `nextrush doctor --env` are `--clean-worktrees` and `--plain`.',
    });
    const text = renderCliOutput(failureEnvelope('doctor', err), { plain });
    return { exitCode: 1, text };
  }
  const cleanWorktrees = rest.includes(CLEAN_WORKTREES_FLAG);
  const positional = rest.filter((arg) => arg !== ENV_FLAG && arg !== CLEAN_WORKTREES_FLAG);
  const result = runDoctorEnv({ rootDir: positional[0] ?? cwd, cleanWorktrees });
  const text = renderCliOutput(result.envelope, {
    plain,
    human: (data: ProjectModel) => renderProjectText(data),
  });
  return { exitCode: result.exitCode, text };
}

export async function doctorCli(args: readonly string[]): Promise<void> {
  const result = await runDoctorCommand(args, getCwd());
  process.stdout.write(result.text);
  process.exitCode = result.exitCode;
}

export function doctorHelp(): void {
  console.log(`
NextRush Doctor — app and workspace diagnostics

Usage:
  nextrush doctor [entry] [--plain]      Diagnose the app entry (default src/index.ts)
  nextrush doctor --env [dir] [--plain]  Check the workspace (ESM, tsconfig decorators, duplicate @nextrush copies, engines, lockfile)

Options:
  --env              Workspace checks instead of app checks
  --clean-worktrees  Safely sweep stale, orphaned, and quarantined temporary worktree directories (with --env)
  --plain            Human-readable output instead of nextrush.cli.v1 JSON
  -h, --help         Show this help message

Exit codes: 0 when no error-severity checks, 1 otherwise.
`);
}
