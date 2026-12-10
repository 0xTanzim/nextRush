import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { importFromEntry } from '../app-entry/import-from-entry.js';
import { loadAppEntry, type LoadedAppEntry } from '../app-entry/load-app-entry.js';
import {
  cliError,
  extractOutputMode,
  failureEnvelope,
  renderCliOutput,
  successEnvelope,
  toErrorEnvelope,
  type CliEnvelope,
  type CliErrorEnvelope,
} from '../output/cli-output.js';
import { getCwd } from '../runtime/index.js';

export const APP_AX_COMMANDS = ['tree', 'routes', 'middleware', 'explain', 'context', 'doctor'] as const;

export type AppAxCommand = (typeof APP_AX_COMMANDS)[number];

export function isAppAxCommand(value: string): value is AppAxCommand {
  return (APP_AX_COMMANDS as readonly string[]).includes(value);
}

export interface AppAxResult {
  readonly exitCode: 0 | 1;
  readonly text: string;
}

type AxCall = (app: unknown, ...rest: unknown[]) => unknown;

interface CoreAx {
  readonly tree: AxCall;
  readonly middleware: AxCall;
  readonly explain: AxCall;
  readonly context: AxCall;
  readonly doctor: AxCall;
}

interface ParsedAppArgs {
  readonly entry: string;
  readonly method?: string;
  readonly path?: string;
}

const DEFAULT_ENTRY = 'src/index.ts';
const HTTP_METHODS: readonly string[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function isAxCall(value: unknown): value is AxCall {
  return typeof value === 'function';
}

function isCoreAx(value: unknown): value is CoreAx {
  return (
    isRecord(value) &&
    isAxCall(value.tree) &&
    isAxCall(value.middleware) &&
    isAxCall(value.explain) &&
    isAxCall(value.context) &&
    isAxCall(value.doctor)
  );
}

function isCoreApplication(value: unknown): boolean {
  return isRecord(value) && typeof value.use === 'function' && typeof value.callback === 'function';
}

function pickApplication(loaded: LoadedAppEntry): unknown {
  const candidates = [loaded.captured, loaded.exports.app, loaded.exports.default];
  return candidates.find(isCoreApplication);
}

function usage(message: string, fix: string): CliErrorEnvelope {
  return cliError('CLI_USAGE', message, { status: 400, fix });
}

function splitMethodPair(item: string): string[] {
  const [head, ...rest] = item.split(/\s+/);
  return head !== undefined && HTTP_METHODS.includes(head) && rest.length === 1 ? [head, ...rest] : [item];
}

function parseAppArgs(args: readonly string[]): ParsedAppArgs | CliErrorEnvelope {
  const queue = [...args];
  const positionals: string[] = [];
  let method: string | undefined;
  let path: string | undefined;
  let token = queue.shift();
  while (token !== undefined) {
    if (token === '--method' || token === '--path') {
      const value = queue.shift();
      if (value === undefined) {
        return usage(`${token} requires a value`, `Pass ${token} followed by its value.`);
      }
      if (token === '--method') method = value.toUpperCase();
      else path = value;
    } else {
      positionals.push(token);
    }
    token = queue.shift();
  }

  const tokens = positionals.flatMap(splitMethodPair);
  const methodIndex = tokens.findIndex((item) => HTTP_METHODS.includes(item));
  if (methodIndex !== -1 && method === undefined) {
    method = tokens[methodIndex];
    path = tokens[methodIndex + 1] ?? path;
    tokens.splice(methodIndex, 2);
  }

  return { entry: tokens[0] ?? DEFAULT_ENTRY, method, path };
}

function routesOf(report: unknown): unknown {
  if (!isRecord(report)) return report;
  return { routes: report.routes, omitted: report.omitted };
}

function hasErrorChecks(report: unknown): boolean {
  if (!isRecord(report) || !Array.isArray(report.checks)) return false;
  return report.checks.some((check: unknown) => isRecord(check) && check.severity === 'error');
}

function project(
  ax: CoreAx,
  command: AppAxCommand,
  app: unknown,
  request: ParsedAppArgs,
): unknown {
  switch (command) {
    case 'tree':
      return ax.tree(app);
    case 'routes':
      return routesOf(ax.tree(app));
    case 'middleware':
      return ax.middleware(app);
    case 'explain':
      return ax.explain(app, request.method, request.path);
    case 'context':
      return ax.context(app);
    case 'doctor':
      return ax.doctor(app);
  }
}

interface Outcome {
  readonly envelope: CliEnvelope;
  readonly exitCode: 0 | 1;
}

function failed(command: string, error: CliErrorEnvelope): Outcome {
  return { envelope: failureEnvelope(command, error), exitCode: 1 };
}

async function buildOutcome(command: AppAxCommand, args: readonly string[], cwd: string): Promise<Outcome> {
  const parsed = parseAppArgs(args);
  if ('code' in parsed) return failed(command, parsed);
  if (command === 'explain' && (parsed.method === undefined || parsed.path === undefined)) {
    return failed(
      command,
      usage('explain needs a method and a path', 'Run: nextrush explain GET /users/42'),
    );
  }

  const absEntry = resolve(cwd, parsed.entry);
  if (!existsSync(absEntry)) {
    return failed(
      command,
      cliError('NR_ENTRY_NOT_FOUND', `Entry not found: ${parsed.entry}`, {
        status: 404,
        fix: 'Pass the app entry path, or create src/index.ts that exports `app`.',
      }),
    );
  }

  let loaded: LoadedAppEntry;
  try {
    loaded = await loadAppEntry(absEntry);
  } catch (err) {
    return failed(
      command,
      cliError('NR_ENTRY_LOAD_FAILED', toErrorEnvelope(err).message, {
        status: 500,
        fix: 'Fix the import-time error in the entry file. The entry must be importable without binding a port.',
      }),
    );
  }

  const app = pickApplication(loaded);
  if (app === undefined) {
    return failed(
      command,
      cliError('NR_ENTRY_NOT_APPLICATION', `Entry "${parsed.entry}" does not export an Application`, {
        status: 422,
        fix: 'Export a functional app: `export const app = createApp()`, or call serve(app) at top level.',
      }),
    );
  }

  const ax = await importFromEntry<unknown>(absEntry, '@nextrush/core/ax');
  if (!isCoreAx(ax)) {
    return failed(
      command,
      cliError('NR_CORE_AX_UNAVAILABLE', '@nextrush/core/ax could not be resolved from the entry', {
        status: 500,
        fix: 'Install @nextrush/core in the project that owns the entry file.',
      }),
    );
  }

  let data: unknown;
  try {
    data = project(ax, command, app, parsed);
  } catch (err) {
    return failed(command, toErrorEnvelope(err));
  }

  const exitCode = command === 'doctor' && hasErrorChecks(data) ? 1 : 0;
  return { envelope: successEnvelope(command, data), exitCode };
}

export async function runAppAxCommand(
  command: AppAxCommand,
  args: readonly string[],
  cwd: string,
): Promise<AppAxResult> {
  const mode = extractOutputMode(args);
  const outcome = await buildOutcome(command, mode.args, cwd);
  return {
    exitCode: outcome.exitCode,
    text: renderCliOutput(outcome.envelope, { plain: mode.plain }),
  };
}

export async function appAxCli(command: AppAxCommand, args: readonly string[]): Promise<void> {
  const result = await runAppAxCommand(command, args, getCwd());
  process.stdout.write(result.text);
  process.exitCode = result.exitCode;
}

export function appAxHelp(command: AppAxCommand): void {
  const usage: Record<AppAxCommand, string> = {
    tree: 'nextrush tree [entry] [--plain]',
    routes: 'nextrush routes [entry] [--plain]',
    middleware: 'nextrush middleware [entry] [--plain]',
    explain: 'nextrush explain [entry] --method <METHOD> --path <PATH> [--plain]',
    context: 'nextrush context [entry] [--plain]',
    doctor: 'nextrush doctor [entry] [--plain]   (workspace checks: nextrush doctor --env [dir])',
  };
  console.log(`
NextRush ${command} — app projection from the entry's functional Application

Usage:
  ${usage[command]}

The entry defaults to src/index.ts. It is imported with port capture, so nothing listens.
Output is always nextrush.cli.v1 JSON; pass --plain for human text.
`);
}
