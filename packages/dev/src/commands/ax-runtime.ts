import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { captureStdoutLines } from '../output/stdout-capture.js';
import { cliError, type CliErrorEnvelope } from '../output/cli-output.js';
import type { AxArgs } from './ax-args.js';
import { fail, succeed, type AxOutcome } from './ax-result.js';
import { DEFAULT_ENTRY, isCliError, loadAxTarget } from './ax-target.js';

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null;
}

function usage(message: string, fix: string): CliErrorEnvelope {
  return cliError('CLI_USAGE', message, { status: 400, fix });
}

function parseBody(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

async function runWithLogs(
  run: () => Promise<unknown>,
): Promise<{ readonly value: unknown; readonly logs: readonly string[] }> {
  const captured = await captureStdoutLines(run);
  return { value: captured.value, logs: captured.lines };
}

export async function runRequest(args: AxArgs, cwd: string): Promise<AxOutcome> {
  if (args.path === undefined) {
    return fail(
      'request',
      usage('request needs a path', 'Run: nextrush request /users/42 [--method POST] [--body JSON]'),
    );
  }
  const target = await loadAxTarget(args.entry ?? DEFAULT_ENTRY, cwd);
  if (isCliError(target)) return fail('request', target);

  const path = args.path;
  const body = args.body === undefined ? undefined : parseBody(args.body);
  const method = args.method ?? 'GET';
  const { value, logs } = await runWithLogs(() =>
    Promise.resolve(target.ax.trace(target.app, path, { method, headers: args.headers, body })),
  );
  const report = isRecord(value) ? value : {};
  return succeed('request', { ...report, logs, entryLogs: target.loaded.logs });
}

function isStep(value: unknown): boolean {
  return isRecord(value) && typeof value.path === 'string';
}

export async function runBatch(args: AxArgs, cwd: string): Promise<AxOutcome> {
  const file = args.positionals[0];
  if (file === undefined) {
    return fail('batch', usage('batch needs a steps JSON file', 'Run: nextrush batch steps.json'));
  }

  const absFile = resolve(cwd, file);
  if (!existsSync(absFile)) {
    return fail(
      'batch',
      cliError('NR_BATCH_INPUT_NOT_FOUND', `Steps file not found: ${file}`, {
        status: 404,
        fix: 'Pass a JSON file containing an array of { "path", "method?", "expect?" } steps.',
      }),
    );
  }

  let steps: unknown;
  try {
    steps = JSON.parse(readFileSync(absFile, 'utf8')) as unknown;
  } catch (err) {
    return fail(
      'batch',
      cliError('NR_BATCH_INPUT_INVALID', err instanceof Error ? err.message : 'Steps file is not valid JSON', {
        status: 400,
        fix: 'Fix the JSON syntax in the steps file.',
      }),
    );
  }
  if (!Array.isArray(steps) || !steps.every(isStep)) {
    return fail(
      'batch',
      cliError('NR_BATCH_INPUT_INVALID', 'Steps file must be a JSON array of objects with a string "path"', {
        status: 400,
        fix: 'Example: [{ "path": "/health", "expect": { "status": 200 } }]',
      }),
    );
  }

  const target = await loadAxTarget(args.entry ?? DEFAULT_ENTRY, cwd);
  if (isCliError(target)) return fail('batch', target);

  const { value, logs } = await runWithLogs(() =>
    Promise.resolve(target.ax.batch(target.app, steps)),
  );
  const report = isRecord(value) ? value : {};
  const passed = report.ok === true;
  return succeed('batch', { ...report, logs }, passed ? 0 : 1);
}
