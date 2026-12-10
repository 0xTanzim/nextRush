import {
  failureEnvelope,
  renderCliOutput,
  successEnvelope,
  type CliEnvelope,
  type CliErrorEnvelope,
} from '../output/cli-output.js';

export interface AxOutcome {
  readonly envelope: CliEnvelope;
  readonly exitCode: 0 | 1;
}

export interface AxResult {
  readonly exitCode: 0 | 1;
  readonly text: string;
}

export function succeed(command: string, data: unknown, exitCode: 0 | 1 = 0): AxOutcome {
  return { envelope: successEnvelope(command, data), exitCode };
}

export function fail(command: string, error: CliErrorEnvelope): AxOutcome {
  return { envelope: failureEnvelope(command, error), exitCode: 1 };
}

export function render(outcome: AxOutcome, plain: boolean): AxResult {
  return { exitCode: outcome.exitCode, text: renderCliOutput(outcome.envelope, { plain }) };
}
