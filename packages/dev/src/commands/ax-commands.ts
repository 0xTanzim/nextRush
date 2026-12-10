import { getCwd } from '../runtime/index.js';
import { AX_COMMANDS, isAxCommand, type AxCommand } from './ax-catalog.js';
import { parseAxArgs, type AxArgs } from './ax-args.js';
import { cliError } from '../output/cli-output.js';
import { executeEntryCommand, isEntryCommand, projectEntry } from './app-ax.js';
import { runCheck, runDiff } from './ax-gate.js';
import { fail, render, type AxOutcome, type AxResult } from './ax-result.js';
import { runAgentInit, runDocs, runSchema, runSearch } from './ax-static.js';
import { runBatch, runRequest } from './ax-runtime.js';
import { DEFAULT_ENTRY, isCliError, loadAxTarget } from './ax-target.js';
import { inspectCli } from './inspect.js';

export { AX_COMMANDS, isAxCommand, type AxCommand } from './ax-catalog.js';

async function dispatch(command: AxCommand, args: AxArgs, cwd: string): Promise<AxOutcome> {
  if (isEntryCommand(command)) return executeEntryCommand(command, args, cwd);
  switch (command) {
    case 'request':
      return runRequest(args, cwd);
    case 'batch':
      return runBatch(args, cwd);
    case 'diff':
      return runDiff(args, cwd);
    case 'check':
      return runCheck(args, cwd);
    case 'docs':
      return runDocs(args, cwd);
    case 'search':
      return runSearch(args, cwd);
    case 'schema':
      return runSchema();
    case 'agent-init':
      return runAgentInit(args);
  }
}

export async function runAxCommand(command: string, args: readonly string[], cwd: string): Promise<AxResult> {
  if (!isAxCommand(command)) {
    return render(
      fail(command, cliError('CLI_USAGE', `Unknown command: ${command}`, { status: 400, fix: `Known commands: ${AX_COMMANDS.join(', ')}.` })),
      false,
    );
  }
  const parsed = parseAxArgs(args);
  if (isCliError(parsed)) return render(fail(command, parsed), false);
  return render(await dispatch(command, parsed, cwd), parsed.plain);
}

export async function axCli(command: AxCommand, args: readonly string[]): Promise<void> {
  const result = await runAxCommand(command, args, getCwd());
  process.stdout.write(result.text);
  process.exitCode = result.exitCode;
}

export async function inspectAxCli(args: readonly string[]): Promise<void> {
  const parsed = parseAxArgs(args);
  if (isCliError(parsed)) {
    await axCli('inspect', args);
    return;
  }
  const cwd = getCwd();
  const target = await loadAxTarget(parsed.entry ?? DEFAULT_ENTRY, cwd);
  if (isCliError(target) && target.code === 'NR_ENTRY_NOT_APPLICATION') {
    await inspectCli(args);
    return;
  }
  const outcome = isCliError(target)
    ? fail('inspect', target)
    : await projectEntry('inspect', target, parsed);
  const result = render(outcome, parsed.plain);
  process.stdout.write(result.text);
  process.exitCode = result.exitCode;
}

const USAGE: Readonly<Record<AxCommand, string>> = {
  tree: 'nextrush tree [entry] [--plain]',
  routes: 'nextrush routes [entry] [--plain]',
  middleware: 'nextrush middleware [entry] [--plain]',
  inspect: 'nextrush inspect [entry] [--strict] [--plain]',
  doctor: 'nextrush doctor [entry] [--plain]   (workspace checks: nextrush doctor --env [dir])',
  explain: 'nextrush explain [entry] --method <METHOD> --path <PATH> [--plain]',
  context: 'nextrush context [entry] [--plain]',
  request: 'nextrush request <path> [--method M] [--header "name: value"] [--body JSON] [--entry file]',
  batch: 'nextrush batch <steps.json> [--entry file]',
  snapshot: 'nextrush snapshot [entry] [--probe-get]',
  diff: 'nextrush diff [--base <ref>]',
  check: 'nextrush check [entry] [--base <ref>]',
  docs: 'nextrush docs [capability-id]',
  search: 'nextrush search <query> [entry]',
  schema: 'nextrush schema',
  'agent-init': 'nextrush agent-init [entry]',
};

export function axHelp(command: AxCommand): void {
  console.log(`
NextRush ${command} — agent command (nextrush.cli.v1 JSON on stdout)

Usage:
  ${USAGE[command]}

Output is always JSON. Pass --plain for human-readable text.
Entries default to src/index.ts and are imported with port capture, so nothing listens.
Known commands: ${AX_COMMANDS.join(', ')}.
`);
}
