import {
  cliError,
  failureEnvelope,
  successEnvelope,
  type CliEnvelope,
} from '../output/cli-output.js';
import { ProjectScanError, scanProject, type ProjectModel } from './scan-project.js';

export interface DoctorEnvOptions {
  readonly rootDir: string;
  readonly runtimeNodeVersion?: string;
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

  const firstError = model.checks.find((check) => check.severity === 'error');
  if (firstError === undefined) {
    return { exitCode: 0, envelope: successEnvelope(COMMAND, model) };
  }

  return {
    exitCode: 1,
    envelope: failureEnvelope(
      COMMAND,
      cliError(firstError.code, firstError.message, {
        status: VALIDATION_STATUS,
        fix: firstError.fix,
        details: { checks: model.checks },
      }),
    ),
  };
}
