import { cliError, type CliErrorEnvelope } from '../output/cli-output.js';
import { parseAxArgs, type AxArgs } from './ax-args.js';
import { fail, render, succeed, type AxOutcome, type AxResult } from './ax-result.js';
import { DEFAULT_ENTRY, isCliError, loadAxTarget, type AxTarget } from './ax-target.js';

export const ENTRY_COMMANDS = [
  'tree',
  'routes',
  'middleware',
  'explain',
  'context',
  'doctor',
  'inspect',
  'snapshot',
] as const;

export type EntryCommand = (typeof ENTRY_COMMANDS)[number];

export function isEntryCommand(value: string): value is EntryCommand {
  return (ENTRY_COMMANDS as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function hasCheckSeverity(report: unknown, severity: 'error' | 'warning'): boolean {
  if (!isRecord(report) || !Array.isArray(report.checks)) return false;
  return report.checks.some((check: unknown) => isRecord(check) && check.severity === severity);
}

function routesOf(report: unknown): unknown {
  if (!isRecord(report)) return report;
  return { routes: report.routes, omitted: report.omitted };
}

function explainUsage(): CliErrorEnvelope {
  return cliError('CLI_USAGE', 'explain needs a method and a path', {
    status: 400,
    fix: 'Run: nextrush explain GET /users/42',
  });
}

export async function projectEntry(command: EntryCommand, target: AxTarget, args: AxArgs): Promise<AxOutcome> {
  const { app, ax } = target;
  switch (command) {
    case 'tree':
      return succeed(command, ax.tree(app));
    case 'routes':
      return succeed(command, routesOf(ax.tree(app)));
    case 'middleware':
      return succeed(command, ax.middleware(app));
    case 'explain':
      return succeed(command, ax.explain(app, args.method, args.path));
    case 'context':
      return succeed(command, ax.context(app));
    case 'doctor': {
      const report = ax.doctor(app);
      return succeed(command, report, hasCheckSeverity(report, 'error') ? 1 : 0);
    }
    case 'inspect': {
      const report = ax.inspect(app);
      return succeed(command, report, args.strict && hasCheckSeverity(report, 'warning') ? 1 : 0);
    }
    case 'snapshot':
      return succeed(command, await ax.snapshot(app, { probeGet: args.probeGet }));
  }
}

export async function executeEntryCommand(command: EntryCommand, args: AxArgs, cwd: string): Promise<AxOutcome> {
  if (command === 'explain' && (args.method === undefined || args.path === undefined)) {
    return fail(command, explainUsage());
  }
  const target = await loadAxTarget(args.entry ?? DEFAULT_ENTRY, cwd);
  if (isCliError(target)) return fail(command, target);
  return projectEntry(command, target, args);
}

export async function runAppAxCommand(command: EntryCommand, args: readonly string[], cwd: string): Promise<AxResult> {
  const parsed = parseAxArgs(args);
  if (isCliError(parsed)) return render(fail(command, parsed), false);
  return render(await executeEntryCommand(command, parsed, cwd), parsed.plain);
}
