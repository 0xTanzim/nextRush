import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cliError, type CliErrorEnvelope } from '../output/cli-output.js';
import { getSwcNodeRegisterPath } from '../runtime/node-modules.js';
import type { Runtime } from '../runtime/detect.js';
import { runSubprocessIpc, type SubprocessIpcResult } from './subprocess-ipc.js';
import type { WorkerIpcEnvelope, WorkerRequestPayload } from './ax-worker.js';

export type TargetRuntimeOption = Runtime | 'all';

const ALL_TARGET_RUNTIMES: readonly Runtime[] = ['node', 'bun', 'deno'];

function ignoreCleanupError(): void {
  return;
}

const runtimeAvailabilityCache = new Map<Runtime, boolean>();

export function isRuntimeAvailable(runtime: Runtime): boolean {
  const cached = runtimeAvailabilityCache.get(runtime);
  if (cached !== undefined) return cached;
  const runningUnderNode = !('Bun' in globalThis) && !('Deno' in globalThis);
  // capability-exempt: CLI runtime availability check for user-selected target executable
  const cmd = runtime === 'node' && runningUnderNode ? process.execPath : runtime;
  try {
    execFileSync(cmd, ['--version'], { stdio: ['ignore', 'ignore', 'ignore'] });
    runtimeAvailabilityCache.set(runtime, true);
    return true;
  } catch {
    runtimeAvailabilityCache.set(runtime, false);
    return false;
  }
}

export function detectAvailableRuntimes(): Runtime[] {
  return ALL_TARGET_RUNTIMES.filter((rt) => isRuntimeAvailable(rt));
}

export function parseTargetRuntime(raw: string | undefined): TargetRuntimeOption | CliErrorEnvelope | undefined {
  if (raw === undefined) return undefined;
  const lower = raw.toLowerCase();
  // capability-exempt: parsing explicit --runtime CLI flag value
  if (lower === 'node' || lower === 'bun' || lower === 'deno' || lower === 'all') {
    return lower;
  }
  return cliError('CLI_USAGE', `Invalid --runtime value "${raw}"`, {
    status: 400,
    fix: 'Use one of: --runtime node, --runtime bun, --runtime deno, or --runtime all (benchmark only).',
  });
}

function resolveWorkerEntryPath(_runtime: Runtime): { readonly entry: string; readonly isTs: boolean } {
  const here = dirname(fileURLToPath(import.meta.url));
  const siblingJs = resolve(here, 'ax-worker.js');
  const distFromSrc = resolve(here, '../../dist/app-entry/ax-worker.js');
  const distFromDistRoot = resolve(here, 'app-entry/ax-worker.js');
  const siblingTs = resolve(here, 'ax-worker.ts');

  if (existsSync(siblingJs)) return { entry: siblingJs, isTs: false };
  if (existsSync(distFromDistRoot)) return { entry: distFromDistRoot, isTs: false };
  if (existsSync(distFromSrc)) return { entry: distFromSrc, isTs: false };
  return { entry: siblingTs, isTs: true };
}

function buildWorkerCommand(
  runtime: Runtime,
  payloadFile: string,
): { readonly command: string; readonly args: readonly string[] } {
  const worker = resolveWorkerEntryPath(runtime);
  const workerArgs = [worker.entry, '--payload-file', payloadFile];
  // capability-exempt: building CLI invocation flags for user-selected target runtime executable
  if (runtime === 'bun') {
    return { command: 'bun', args: workerArgs };
  }
  // capability-exempt: building CLI invocation flags for user-selected target runtime executable
  if (runtime === 'deno') {
    return {
      command: 'deno',
      args: [
        'run',
        '--allow-read',
        '--allow-write',
        '--allow-env',
        '--allow-net',
        '--allow-run',
        '--allow-sys',
        '--unstable-sloppy-imports',
        ...workerArgs,
      ],
    };
  }
  const loaderPath = getSwcNodeRegisterPath();
  // capability-exempt: prefer exact parent Node binary when running under Node
  const nodeBin = !('Bun' in globalThis) && !('Deno' in globalThis) ? process.execPath : 'node';
  return {
    command: nodeBin,
    args: ['--import', loaderPath, ...workerArgs],
  };
}

export interface RunWorkerOptions {
  readonly runtime?: Runtime;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly onStderrLine?: (line: string) => void;
}

export async function runAxWorker(
  payload: WorkerRequestPayload,
  opts: RunWorkerOptions = {},
): Promise<SubprocessIpcResult<WorkerIpcEnvelope>> {
  const runtime: Runtime = opts.runtime ?? 'node';
  // capability-exempt: checking external runtime binary availability before spawning worker
  if (runtime !== 'node' && !isRuntimeAvailable(runtime)) {
    return {
      ok: false,
      exitCode: null,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      error: cliError('NR_RUNTIME_NOT_FOUND', `Runtime "${runtime}" is not installed or not found on PATH.`, {
        status: 422,
        fix: `Install ${runtime} or omit \`--runtime ${runtime}\` to run on Node.`,
        details: { runtime, availableRuntimes: detectAvailableRuntimes() },
      }),
    };
  }

  const payloadDir = join(tmpdir(), `nextrush-worker-req-${randomUUID()}`);
  const payloadFile = join(payloadDir, 'payload.json');
  mkdirSync(payloadDir, { recursive: true, mode: 0o700 });
  writeFileSync(payloadFile, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });

  try {
    const { command, args } = buildWorkerCommand(runtime, payloadFile);
    return await runSubprocessIpc<WorkerIpcEnvelope>({
      command,
      args,
      cwd: payload.cwd,
      timeoutMs: opts.timeoutMs ?? 120_000,
      signal: opts.signal,
      onStderrLine: opts.onStderrLine,
      passResultFileFlag: true,
    });
  } finally {
    try {
      rmSync(payloadDir, { recursive: true, force: true });
    } catch {
      ignoreCleanupError();
    }
  }
}
