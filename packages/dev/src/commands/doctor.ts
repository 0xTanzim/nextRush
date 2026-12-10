import { cliError, extractOutputMode, failureEnvelope, renderCliOutput, type CliEnvelope } from '../output/cli-output.js';
import { runDoctorEnv } from '../project/doctor-env.js';
import { getCwd } from '../runtime/index.js';
import type { ProjectModel } from '../project/scan-project.js';

export interface DoctorCommandResult {
  readonly exitCode: 0 | 1;
  readonly text: string;
}

const ENV_FLAG = '--env';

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

export function runDoctorCommand(args: readonly string[], cwd: string): DoctorCommandResult {
  const { plain, args: rest } = extractOutputMode(args);
  if (!rest.includes(ENV_FLAG)) {
    const envelope: CliEnvelope = failureEnvelope(
      'doctor',
      cliError('CLI_USAGE', 'Only "doctor --env" is available in this build.', {
        status: 400,
        fix: 'Run "nextrush doctor --env [dir]".',
      }),
    );
    return { exitCode: 1, text: renderCliOutput(envelope, { plain }) };
  }

  const positional = rest.filter((arg) => arg !== ENV_FLAG && !arg.startsWith('-'));
  const result = runDoctorEnv({ rootDir: positional[0] ?? cwd });
  const text = renderCliOutput(result.envelope, {
    plain,
    human: (data: ProjectModel) => renderProjectText(data),
  });
  return { exitCode: result.exitCode, text };
}

export function doctorCli(args: readonly string[]): void {
  const result = runDoctorCommand(args, getCwd());
  process.stdout.write(result.text);
  process.exitCode = result.exitCode;
}

export function doctorHelp(): void {
  console.log(`
NextRush Doctor — project environment checks

Usage:
  nextrush doctor --env [dir] [--plain]

Options:
  --env       Check the workspace (ESM, tsconfig decorators, duplicate @nextrush copies, engines, lockfile)
  --plain     Human-readable output instead of nextrush.cli.v1 JSON
  -h, --help  Show this help message

Exit codes: 0 when no error-severity checks, 1 otherwise.
`);
}
