import { getCwd } from '../runtime/index.js';
import { AX_COMMANDS, isAxCommand, type AxCommand } from './ax-catalog.js';
import { parseAxArgs, type AxArgs } from './ax-args.js';
import { cliError } from '../output/cli-output.js';
import { executeEntryCommand, isEntryCommand } from './app-ax.js';
import { inspectEntry } from './ax-inspect.js';
import { runBenchmark } from './ax-benchmark.js';
import { runCheck, runDiff } from './ax-gate.js';
import { fail, render, type AxOutcome, type AxResult } from './ax-result.js';
import { runAgentInit, runDocs, runSchema, runSearch } from './ax-static.js';
import { runBatch, runRequest } from './ax-runtime.js';
import { isCliError } from './ax-target.js';

export { AX_COMMANDS, isAxCommand, type AxCommand } from './ax-catalog.js';

async function dispatch(command: AxCommand, args: AxArgs, cwd: string): Promise<AxOutcome> {
  if (command === 'inspect') return inspectEntry(args, cwd);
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
    case 'benchmark':
      return runBenchmark(args, cwd);
    case 'docs':
      return runDocs(args, cwd);
    case 'search':
      return runSearch(args, cwd);
    case 'schema':
      return runSchema();
    case 'agent-init':
      return runAgentInit(args, cwd);
  }
}

export async function runAxCommand(command: string, args: readonly string[], cwd: string): Promise<AxResult> {
  if (!isAxCommand(command)) {
    return render(
      fail(command, cliError('CLI_USAGE', `Unknown command: ${command}`, { status: 400, fix: `Known commands: ${AX_COMMANDS.join(', ')}.` })),
      false,
    );
  }
  const parsed = parseAxArgs(command === 'inspect' ? args.filter((arg) => arg !== '--check') : args);
  if (isCliError(parsed)) return render(fail(command, parsed), false);
  const outcome = await dispatch(command, parsed, cwd);
  if (
    command === 'snapshot' &&
    parsed.jsonl &&
    outcome.envelope.ok &&
    typeof outcome.envelope.data === 'object' &&
    outcome.envelope.data !== null &&
    '__rawJsonl' in outcome.envelope.data &&
    typeof (outcome.envelope.data as { __rawJsonl?: unknown }).__rawJsonl === 'string'
  ) {
    const raw = (outcome.envelope.data as { __rawJsonl: string }).__rawJsonl;
    return { exitCode: outcome.exitCode, text: raw.length > 0 ? `${raw}\n` : '' };
  }
  return render(outcome, parsed.plain);
}

export async function axCli(command: AxCommand, args: readonly string[]): Promise<void> {
  const result = await runAxCommand(command, args, getCwd());
  process.stdout.write(result.text);
  process.exitCode = result.exitCode;
}

const USAGE: Readonly<Record<AxCommand, string>> = {
  tree: 'nextrush tree [entry] [--plain]',
  routes: 'nextrush routes [entry] [--plain]',
  middleware: 'nextrush middleware [entry] [--plain]',
  inspect: 'nextrush inspect [entry] [--json] [--mermaid] [--check] [--ir] [--strict] [--plain]',
  doctor: 'nextrush doctor [entry] [--profile strict-api|public-webhook|internal-service] [--strict] [--plain]   (workspace checks: nextrush doctor --env [dir])',
  explain: 'nextrush explain [entry] --method <METHOD> --path <PATH> [--plain]',
  context: 'nextrush context [entry] [--plain]',
  request: 'nextrush request <path> [--method M] [--header "name: value"] [--body JSON] [--entry file]',
  batch: 'nextrush batch <steps.json> [--entry file]',
  snapshot: 'nextrush snapshot [entry] [--profile strict-api|public-webhook|internal-service] [--probe-get] [--jsonl] [--include-stubs]',
  diff: 'nextrush diff [--base <ref>] | nextrush diff <before.json> <after.json>',
  check: 'nextrush check [entry] [--base <ref>] [--batch <file|->] [--profile strict-api|public-webhook|internal-service] [--bench] [--strict] [--fail-fast]',
  benchmark: 'nextrush benchmark [entry] [-P /path] [--wire] [--runs N] [--quick] [--save file] [--baseline file] [--base ref] [--runtime node|bun|deno|all]',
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
Entries default to src/app.ts (falling back to src/index.ts) and are imported with port capture, so nothing listens.
Known commands: ${AX_COMMANDS.join(', ')}.
`);
}
