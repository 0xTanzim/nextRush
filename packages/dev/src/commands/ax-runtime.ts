import { readSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseTargetRuntime, runAxWorker } from '../app-entry/runtime-runner.js';
import { captureStdoutLines } from '../output/stdout-capture.js';
import {
  cliError,
  makeNextAction,
  type CliErrorEnvelope,
  type CliNextAction,
} from '../output/cli-output.js';
import type { AxArgs } from './ax-args.js';
import { fail, succeed, type AxOutcome } from './ax-result.js';
import { isCliError, resolveDefaultEntry, withAxTarget } from './ax-target.js';
import { isRecord } from '../utils/guards.js';
import { errnoCode, readRegularFileBounded, type RegularFileResult } from '../utils/regular-file.js';

export const MAX_BATCH_INPUT_BYTES = 1_048_576;
export const MAX_BATCH_LINES = 500;

function readStdinBounded(maxBytes: number): { readonly text: string; readonly exceeded: boolean; readonly bytes: number } {
  const chunks: Buffer[] = [];
  let total = 0;
  const scratch = Buffer.allocUnsafe(65_536);
  for (;;) {
    let bytesRead = 0;
    try {
      bytesRead = readSync(0, scratch, 0, scratch.length, null);
    } catch (err) {
      if (errnoCode(err) === 'EAGAIN') continue;
      break;
    }
    if (bytesRead <= 0) break;
    total += bytesRead;
    if (total > maxBytes) {
      return { text: '', exceeded: true, bytes: total };
    }
    chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
  }
  return { text: Buffer.concat(chunks, total).toString('utf8'), exceeded: false, bytes: total };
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

function loadBodyArg(raw: string, cwd: string): unknown {
  if (raw === '@-') {
    const stdin = readStdinBounded(10_485_760);
    if (stdin.exceeded) {
      return cliError('NR_REQUEST_BODY_TOO_LARGE', `Stdin body (${String(stdin.bytes)} bytes) exceeds 10 MiB limit.`, {
        status: 413,
        fix: 'Use a smaller request body (<= 10 MiB).',
      });
    }
    return parseBody(stdin.text);
  }
  if (raw.startsWith('@') && raw.length > 1) {
    const abs = resolve(cwd, raw.slice(1));
    let read: RegularFileResult;
    try {
      read = readRegularFileBounded(abs, { maxBytes: 10_485_760 });
    } catch (err) {
      if (errnoCode(err) === 'ENOENT') {
        return cliError('NR_REQUEST_BODY_FILE_NOT_FOUND', `Body file not found: ${raw.slice(1)}`, {
          status: 404,
          fix: 'Pass an existing file path with `-d @payload.json` or inline JSON.',
        });
      }
      throw err;
    }
    if (!read.ok) {
      if (read.reason === 'not-regular') {
        return cliError('CLI_USAGE', `Body path is not a regular file: ${raw.slice(1)}`, {
          status: 400,
          fix: 'Pass a regular file path to `-d @file`.',
        });
      }
      return cliError('NR_REQUEST_BODY_TOO_LARGE', `Body file (${String(read.size)} bytes) exceeds 10 MiB limit.`, {
        status: 413,
        fix: 'Use a smaller request body file (<= 10 MiB).',
      });
    }
    return parseBody(read.text);
  }
  return parseBody(raw);
}

function requestNextActions(method: string, path: string, status: unknown, cwd: string): CliNextAction[] {
  const code = typeof status === 'number' ? status : 0;
  if (code === 404 || code === 405) {
    return [
      makeNextAction({
        id: 'explain-unmatched-route',
        by: 'agent',
        argv: ['nextrush', 'explain', method, path],
        cwd,
        why: `Route ${method} ${path} returned ${String(code)}; explain why it did not match.`,
        expectedOutcome: 'Candidate routes, allowed methods, and concrete fix.',
        safety: 'read-only',
        idempotent: true,
        requiresConfirmation: false,
        relatedDiagnostic: 'ROUTING_404_405',
      }),
    ];
  }
  if (code >= 500) {
    return [
      makeNextAction({
        id: 'doctor-after-5xx',
        by: 'agent',
        argv: ['nextrush', 'doctor'],
        cwd,
        why: `Route ${method} ${path} returned ${String(code)}; check for missing DI providers or middleware errors.`,
        expectedOutcome: 'Diagnostic checks highlighting root cause.',
        safety: 'read-only',
        idempotent: true,
        requiresConfirmation: false,
        relatedDiagnostic: 'SERVER_5XX',
      }),
    ];
  }
  return [];
}

export async function runRequest(args: AxArgs, cwd: string): Promise<AxOutcome> {
  if (args.path === undefined) {
    return fail(
      'request',
      usage('request needs a path', 'Run: nextrush request /users/42 [--method POST] [--body JSON]'),
    );
  }
  const path = args.path;
  let body: unknown;
  if (args.body !== undefined) {
    const loadedBody = loadBodyArg(args.body, cwd);
    if (isCliError(loadedBody)) {
      return fail('request', loadedBody);
    }
    body = loadedBody;
  }

  const parsedRuntime = parseTargetRuntime(args.runtime);
  if (isCliError(parsedRuntime)) return fail('request', parsedRuntime);
  if (parsedRuntime === 'all') {
    return fail(
      'request',
      usage('`--runtime all` is only supported on `nextrush benchmark`', 'Pass `--runtime node`, `--runtime bun`, or `--runtime deno`.'),
    );
  }

  const method = args.method ?? 'GET';
  const entry = args.entry ?? resolveDefaultEntry(cwd);

  if (parsedRuntime !== undefined) {
    const ipc = await runAxWorker(
      {
        op: 'request',
        entry,
        cwd,
        options: {
          path,
          method,
          headers: args.headers,
          body,
          ...(args.maxBodyBytes !== undefined ? { maxBodyBytes: args.maxBodyBytes } : {}),
          ...(args.maxEvents !== undefined ? { maxEvents: args.maxEvents } : {}),
          ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
          showSecrets: args.showSecrets,
          explain: args.explain,
          compact: args.compact,
        },
      },
      {
        runtime: parsedRuntime,
        timeoutMs: args.timeoutMs !== undefined ? Math.max(30_000, args.timeoutMs + 15_000) : 60_000,
      },
    );
    if (!ipc.ok) return fail('request', ipc.error);
    if (!ipc.payload.ok) {
      return fail(
        'request',
        isCliError(ipc.payload.error)
          ? ipc.payload.error
          : cliError('NR_SUBPROCESS_CRASHED', 'Request worker returned an error', { status: 500, details: ipc.payload.error }),
      );
    }
    const data = isRecord(ipc.payload.data) ? ipc.payload.data : {};
    return succeed('request', data, 0, requestNextActions(method, path, data.status, cwd));
  }

  return withAxTarget('request', entry, cwd, async (target) => {
    const traceOpts: Record<string, unknown> = { method, headers: args.headers, body };
    if (args.maxBodyBytes !== undefined) traceOpts.maxBodyBytes = args.maxBodyBytes;
    if (args.maxEvents !== undefined) traceOpts.maxEvents = args.maxEvents;
    if (args.timeoutMs !== undefined) traceOpts.timeoutMs = args.timeoutMs;
    if (args.showSecrets) traceOpts.showSecrets = true;
    let value: unknown;
    let logs: readonly string[];
    try {
      const result = await runWithLogs(() =>
        Promise.resolve(target.ax.trace(target.app, path, traceOpts)),
      );
      value = result.value;
      logs = result.logs;
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        return fail(
          'request',
          cliError('NR_REQUEST_TIMEOUT', err.message, {
            status: 504,
            fix: 'Increase `--timeout <ms>` or inspect the handler for unresolved async operations.',
          }),
        );
      }
      throw err;
    }
    const report = isRecord(value) ? value : {};
    const explainReport = args.explain ? target.ax.explain(target.app, method, path) : undefined;
    const next = requestNextActions(method, path, report.status, cwd);
    if (args.compact) {
      return succeed(
        'request',
        {
          method,
          path,
          status: report.status,
          body: report.body,
          ...(report.attribution !== undefined ? { attribution: report.attribution } : {}),
          ...(explainReport !== undefined ? { explain: explainReport } : {}),
          hopsCount: Array.isArray(report.hops) ? report.hops.length : 0,
        },
        0,
        next,
      );
    }
    return succeed(
      'request',
      {
        ...report,
        ...(explainReport !== undefined ? { explain: explainReport } : {}),
        logs,
        entryLogs: target.loaded.logs,
      },
      0,
      next,
    );
  });
}

function isStep(value: unknown): value is Readonly<Record<string, unknown>> {
  return isRecord(value) && typeof value.path === 'string' && value.path.length > 0;
}

export function parseBatchStepsInput(
  raw: string,
  formatHint: 'auto' | 'json' | 'jsonl' = 'auto',
): readonly Record<string, unknown>[] | CliErrorEnvelope {
  const byteLen = Buffer.byteLength(raw, 'utf8');
  if (byteLen > MAX_BATCH_INPUT_BYTES) {
    return cliError(
      'NR_BATCH_INPUT_TOO_LARGE',
      `Batch input (${String(byteLen)} bytes) exceeds maximum limit of ${String(MAX_BATCH_INPUT_BYTES)} bytes.`,
      {
        status: 413,
        fix: 'Split large batch suites into files smaller than 1 MiB.',
        details: { byteLen, maxBytes: MAX_BATCH_INPUT_BYTES },
      },
    );
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return cliError('NR_BATCH_INPUT_INVALID', 'Batch input is empty.', {
      status: 400,
      fix: 'Provide a JSON array or JSONL lines containing `{ "path": "/health" }` steps.',
    });
  }

  if (formatHint === 'json' || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed) as unknown;
    } catch (err) {
      return cliError(
        'NR_BATCH_INPUT_INVALID',
        err instanceof Error ? err.message : 'Steps file is not valid JSON',
        { status: 400, fix: 'Fix the JSON syntax in the steps file.' },
      );
    }
    if (!Array.isArray(parsed) || !parsed.every(isStep)) {
      return cliError(
        'NR_BATCH_INPUT_INVALID',
        'Steps file must be a JSON array of objects with a non-empty string "path"',
        { status: 400, fix: 'Example: [{ "path": "/health", "expect": { "status": 200 } }]' },
      );
    }
    if (parsed.length > MAX_BATCH_LINES) {
      return cliError(
        'NR_BATCH_TOO_MANY_STEPS',
        `Batch input contains ${String(parsed.length)} steps, exceeding the ${String(MAX_BATCH_LINES)} step limit.`,
        { status: 413, fix: `Split into batches of at most ${String(MAX_BATCH_LINES)} steps.` },
      );
    }
    return parsed;
  }

  const lines = raw.split(/\r?\n/);
  const steps: Record<string, unknown>[] = [];
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = (lines[i] ?? '').trim();
    if (line.length === 0 || line.startsWith('#')) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch (err) {
      return cliError(
        'NR_BATCH_JSONL_LINE_INVALID',
        `Invalid JSONL at line ${String(lineNo)}: ${err instanceof Error ? err.message : 'syntax error'}`,
        {
          status: 400,
          fix: `Fix JSON syntax on line ${String(lineNo)} of your batch input.`,
          details: { line: lineNo, content: line.slice(0, 200) },
        },
      );
    }
    if (!isStep(parsed)) {
      return cliError(
        'NR_BATCH_JSONL_LINE_INVALID',
        `Invalid batch step at line ${String(lineNo)}: expected a JSON object with a non-empty string "path"`,
        {
          status: 400,
          fix: `Ensure line ${String(lineNo)} is an object like {"method":"GET","path":"/health"}.`,
          details: { line: lineNo },
        },
      );
    }
    steps.push(parsed);
    if (steps.length > MAX_BATCH_LINES) {
      return cliError(
        'NR_BATCH_TOO_MANY_STEPS',
        `Batch JSONL exceeds maximum of ${String(MAX_BATCH_LINES)} steps (at line ${String(lineNo)}).`,
        { status: 413, fix: `Split into batches of at most ${String(MAX_BATCH_LINES)} steps.` },
      );
    }
  }

  if (steps.length === 0) {
    return cliError('NR_BATCH_INPUT_INVALID', 'Batch JSONL contained no executable steps.', {
      status: 400,
      fix: 'Provide at least one JSONL line with a "path" field.',
    });
  }
  return steps;
}

export function loadBatchStepsFromSource(
  source: string,
  cwd: string,
  stdinText?: string,
): readonly Record<string, unknown>[] | CliErrorEnvelope {
  if (source === '-') {
    if (stdinText !== undefined) {
      return parseBatchStepsInput(stdinText);
    }
    const stdin = readStdinBounded(MAX_BATCH_INPUT_BYTES);
    if (stdin.exceeded) {
      return cliError('NR_BATCH_INPUT_TOO_LARGE', `Batch stdin exceeds ${String(MAX_BATCH_INPUT_BYTES)} byte limit.`, {
        status: 413,
        fix: 'Split the batch into <= 1 MiB chunks.',
      });
    }
    return parseBatchStepsInput(stdin.text);
  }
  const absFile = resolve(cwd, source);
  let read: RegularFileResult;
  try {
    read = readRegularFileBounded(absFile, { maxBytes: MAX_BATCH_INPUT_BYTES });
  } catch (err) {
    if (errnoCode(err) === 'ENOENT') {
      return cliError('NR_BATCH_INPUT_NOT_FOUND', `Steps file not found: ${source}`, {
        status: 404,
        fix: 'Pass a JSON or JSONL file (or `-` for stdin) containing `{ "path", "method?", "expect?" }` steps.',
      });
    }
    throw err;
  }
  if (!read.ok) {
    if (read.reason === 'not-regular') {
      return cliError('NR_BATCH_INPUT_INVALID', `Steps path is not a regular file: ${source}`, {
        status: 400,
        fix: 'Pass a JSON or JSONL file (or `-` for stdin).',
      });
    }
    return cliError(
      'NR_BATCH_INPUT_TOO_LARGE',
      `Batch input (${String(read.size)} bytes) exceeds maximum limit of ${String(MAX_BATCH_INPUT_BYTES)} bytes.`,
      {
        status: 413,
        fix: 'Split large batch suites into files smaller than 1 MiB.',
        details: { byteLen: read.size, maxBytes: MAX_BATCH_INPUT_BYTES },
      },
    );
  }
  const formatHint = source.toLowerCase().endsWith('.json')
    ? 'json'
    : source.toLowerCase().endsWith('.jsonl') || source.toLowerCase().endsWith('.ndjson')
      ? 'jsonl'
      : 'auto';
  return parseBatchStepsInput(read.text, formatHint);
}

export async function runBatch(args: AxArgs, cwd: string, stdinText?: string): Promise<AxOutcome> {
  const source = args.positionals[0] ?? args.path;
  if (source === undefined) {
    return fail('batch', usage('batch needs a steps JSON/JSONL file or `-` for stdin', 'Run: nextrush batch steps.json'));
  }

  const parsedRuntime = parseTargetRuntime(args.runtime);
  if (isCliError(parsedRuntime)) return fail('batch', parsedRuntime);
  if (parsedRuntime === 'all') {
    return fail(
      'batch',
      usage('`--runtime all` is only supported on `nextrush benchmark`', 'Pass `--runtime node`, `--runtime bun`, or `--runtime deno`.'),
    );
  }

  const steps = loadBatchStepsFromSource(source, cwd, stdinText);
  if (isCliError(steps)) return fail('batch', steps);

  const batchOptions: Record<string, unknown> = {
    cookies: !args.noCookies,
    ...(Object.keys(args.headers).length > 0 ? { headers: args.headers } : {}),
    ...(args.compact ? { compact: true } : {}),
  };
  const entry = args.entry ?? resolveDefaultEntry(cwd);

  if (parsedRuntime !== undefined) {
    const ipc = await runAxWorker(
      { op: 'batch', entry, cwd, options: { steps, batchOptions } },
      {
        runtime: parsedRuntime,
        timeoutMs: args.timeoutMs !== undefined ? Math.max(30_000, args.timeoutMs + 15_000) : 60_000,
      },
    );
    if (!ipc.ok) return fail('batch', ipc.error);
    if (!ipc.payload.ok) {
      return fail(
        'batch',
        isCliError(ipc.payload.error)
          ? ipc.payload.error
          : cliError('NR_SUBPROCESS_CRASHED', 'Batch worker returned an error', { status: 500, details: ipc.payload.error }),
      );
    }
    const report = isRecord(ipc.payload.data) ? ipc.payload.data : {};
    const passed = report.ok === true;
    return succeed('batch', report, passed ? 0 : 1);
  }

  return withAxTarget('batch', entry, cwd, async (target) => {
    const { value, logs } = await runWithLogs(() =>
      Promise.resolve(target.ax.batch(target.app, steps, batchOptions)),
    );
    const report = isRecord(value) ? value : {};
    const passed = report.ok === true;
    return succeed('batch', { ...report, logs }, passed ? 0 : 1);
  });
}
