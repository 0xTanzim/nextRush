import { renderPlainText } from './plain-text.js';

export type CliNextActionSafety = 'read-only' | 'in-memory-exec' | 'local-write' | 'network';

export interface CliNextAction {
  readonly id: string;
  readonly by: 'agent' | 'user';
  readonly argv: readonly string[];
  readonly command: string;
  readonly cwd?: string;
  readonly preconditions?: readonly string[];
  readonly why: string;
  readonly expectedOutcome: string;
  readonly safety: CliNextActionSafety;
  readonly idempotent: boolean;
  readonly requiresConfirmation: boolean;
  readonly sideEffects?: readonly string[];
  readonly relatedDiagnostic?: string;
}

export interface CliErrorEnvelope {
  readonly schema: 'nextrush.error.v1';
  readonly error: string;
  readonly code: string;
  readonly message: string;
  readonly status: number;
  readonly fix?: string;
  readonly details?: unknown;
}

export interface CliSuccessEnvelope<TData = unknown> {
  readonly schema: 'nextrush.cli.v1';
  readonly ok: true;
  readonly command: string;
  readonly data: TData;
  readonly next?: readonly CliNextAction[];
}

export interface CliFailureEnvelope {
  readonly schema: 'nextrush.cli.v1';
  readonly ok: false;
  readonly command: string;
  readonly error: CliErrorEnvelope;
  readonly next?: readonly CliNextAction[];
}

export type CliEnvelope<TData = unknown> = CliSuccessEnvelope<TData> | CliFailureEnvelope;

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

export function toErrorEnvelope(err: unknown): CliErrorEnvelope {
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
