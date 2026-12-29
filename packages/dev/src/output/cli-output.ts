import type {
  CliEnvelope as BaseCliEnvelope,
  CliFailureEnvelope as BaseCliFailureEnvelope,
  CliNextAction,
  CliNextActionSafety,
  CliSuccessEnvelope,
} from '@nextrush/types';
import { renderPlainText } from './plain-text.js';

export type { CliNextAction, CliNextActionSafety, CliSuccessEnvelope };

export interface CliErrorEnvelope {
  readonly schema: 'nextrush.error.v1';
  readonly error: string;
  readonly code: string;
  readonly message: string;
  readonly status: number;
  readonly fix?: string;
  readonly details?: unknown;
}

export type CliFailureEnvelope = BaseCliFailureEnvelope<CliErrorEnvelope>;

export type CliEnvelope<TData = unknown> = BaseCliEnvelope<TData, CliErrorEnvelope>;

export interface OutputMode {
  readonly plain: boolean;
  readonly args: readonly string[];
}

export interface RenderOptions<TData = unknown> {
  readonly plain: boolean;
  readonly human?: (data: TData) => string;
}

const PLAIN_FLAG = '--plain';
const CLI_FAILURE_CODE = 'CLI_COMMAND_FAILED';

export function extractOutputMode(args: readonly string[]): OutputMode {
  const rest = args.filter((arg) => arg !== PLAIN_FLAG);
  return { plain: rest.length !== args.length, args: rest };
}

export function successEnvelope<TData>(
  command: string,
  data: TData,
  next?: readonly CliNextAction[],
): CliSuccessEnvelope<TData> {
  return {
    schema: 'nextrush.cli.v1',
    ok: true,
    command,
    data,
    ...(next !== undefined && next.length > 0 ? { next } : {}),
  };
}

export function failureEnvelope(
  command: string,
  error: CliErrorEnvelope,
  next?: readonly CliNextAction[],
): CliFailureEnvelope {
  return {
    schema: 'nextrush.cli.v1',
    ok: false,
    command,
    error,
    ...(next !== undefined && next.length > 0 ? { next } : {}),
  };
}

export function makeNextAction(input: Omit<CliNextAction, 'command'> & { readonly command?: string }): CliNextAction {
  const renderedCommand =
    input.command ??
    input.argv
      .map((arg) => (/[\s"'$`\\]/.test(arg) ? JSON.stringify(arg) : arg))
      .join(' ');
  return {
    ...input,
    command: renderedCommand,
  };
}

export function cliError(
  code: string,
  message: string,
  options: { readonly status: number; readonly fix?: string; readonly details?: unknown },
): CliErrorEnvelope {
  return {
    schema: 'nextrush.error.v1',
    error: code,
    code,
    message,
    status: options.status,
    ...(options.fix === undefined ? {} : { fix: options.fix }),
    ...(options.details === undefined ? {} : { details: options.details }),
  };
}

export function toCliErrorEnvelope(err: unknown): CliErrorEnvelope {
  if (err instanceof Error) {
    return cliError(CLI_FAILURE_CODE, err.message, { status: 500 });
  }
  if (typeof err === 'string' || typeof err === 'number' || typeof err === 'boolean') return cliError(CLI_FAILURE_CODE, String(err), { status: 500 });
  return cliError(CLI_FAILURE_CODE, 'Non-Error value thrown', { status: 500 });
}

export function renderCliOutput<TData>(envelope: CliEnvelope<TData>, options: RenderOptions<TData>): string {
  if (!options.plain) {
    return `${JSON.stringify(envelope)}\n`;
  }
  if (!envelope.ok) {
    const fix = envelope.error.fix === undefined ? '' : `fix: ${envelope.error.fix}\n`;
    return `error [${envelope.error.code}]: ${envelope.error.message}\n${fix}`;
  }
  const text = options.human ? options.human(envelope.data) : renderPlainText(envelope.data);
  return `${text}\n`;
}
