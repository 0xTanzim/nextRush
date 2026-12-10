import {
  failureEnvelope,
  renderCliOutput,
  successEnvelope,
  type CliEnvelope,
  type CliErrorEnvelope,
  type CliNextAction,
} from '../output/cli-output.js';

export interface AxOutcome {
  readonly envelope: CliEnvelope;
  readonly exitCode: 0 | 1;
}

export interface AxResult {
  readonly exitCode: 0 | 1;
  readonly text: string;
}

export function succeed(
  command: string,
  data: unknown,
  exitCode: 0 | 1 = 0,
  next?: readonly CliNextAction[],
): AxOutcome {
  return { envelope: successEnvelope(command, data, next), exitCode };
}

export function fail(
  command: string,
  error: CliErrorEnvelope,
  next?: readonly CliNextAction[],
): AxOutcome {
  return { envelope: failureEnvelope(command, error, next), exitCode: 1 };
}

export function render(outcome: AxOutcome, plain: boolean): AxResult {
  return { exitCode: outcome.exitCode, text: renderCliOutput(outcome.envelope, { plain }) };
}
