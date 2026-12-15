import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DevError } from '../errors.js';
import { cliError, type CliErrorEnvelope } from '../output/cli-output.js';
import { ensureSafePrivateDir } from '../utils/regular-file.js';

export const MAX_IPC_LOG_BYTES = 65_536;
const KILL_GRACE_MS = 1_500;

export interface SubprocessIpcOptions {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly onStderrLine?: (line: string) => void;
  readonly passResultFileFlag?: boolean;
}

export interface SubprocessIpcSuccess<T = unknown> {
  readonly ok: true;
  readonly payload: T;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
}

export interface SubprocessIpcFailure {
  readonly ok: false;
  readonly error: CliErrorEnvelope;
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
}

export type SubprocessIpcResult<T = unknown> = SubprocessIpcSuccess<T> | SubprocessIpcFailure;

class BoundedBuffer {
  private readonly maxBytes: number;
  private chunks: Buffer[] = [];
  private total = 0;
  public truncated = false;

  constructor(maxBytes: number) {
    this.maxBytes = maxBytes;
  }

  push(chunk: Buffer): void {
    if (chunk.byteLength === 0) return;
    if (this.total >= this.maxBytes) {
      this.truncated = true;
      return;
    }
    const remaining = this.maxBytes - this.total;
    if (chunk.byteLength > remaining) {
      this.chunks.push(chunk.subarray(0, remaining));
      this.total += remaining;
      this.truncated = true;
    } else {
      this.chunks.push(chunk);
      this.total += chunk.byteLength;
    }
  }

  toString(): string {
    return Buffer.concat(this.chunks, this.total).toString('utf8');
  }
}

export function writeIpcResultAtomic(resultFile: string, payload: unknown): void {
  const parent = dirname(resultFile);
  if (!ensureSafePrivateDir(parent)) {
    throw new DevError('DEV_UNSAFE_IPC_DIR', `Refusing unsafe IPC directory: ${parent}`, { status: 500 });
  }
  const tmpFile = `${resultFile}.${randomUUID()}.tmp`;
  writeFileSync(tmpFile, JSON.stringify(payload), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  try {
    renameSync(tmpFile, resultFile);
  } catch (err) {
    try {
      unlinkSync(tmpFile);
    } catch {
      ignoreCleanupError();
    }
    throw err;
  }
}

function ignoreCleanupError(): void {
  return;
}

function terminateChild(child: ChildProcess): void {
  if (child.killed || child.exitCode !== null) return;
  try {
    child.kill('SIGTERM');
  } catch {
    return;
  }
  const killTimer = setTimeout(() => {
    if (child.exitCode === null) {
      try {
        child.kill('SIGKILL');
      } catch {
        ignoreCleanupError();
      }
    }
  }, KILL_GRACE_MS);
  killTimer.unref();
}

export async function runSubprocessIpc<T = unknown>(
  options: SubprocessIpcOptions,
): Promise<SubprocessIpcResult<T>> {
  if (options.signal?.aborted) {
    return {
      ok: false,
      exitCode: null,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      error: cliError('NR_SUBPROCESS_ABORTED', 'Subprocess execution was cancelled by signal.', {
        status: 499,
        fix: 'Re-run the command when ready.',
      }),
    };
  }
  const ipcDir = mkdtempSync(join(tmpdir(), 'nextrush-ipc-'));
  const resultFile = join(ipcDir, 'result.json');

  const runningUnderNode = !('Bun' in globalThis) && !('Deno' in globalThis);
  // capability-exempt: resolve Node binary to current execPath only when host runtime is Node
  const actualCommand = options.command === 'node' && runningUnderNode ? process.execPath : options.command;
  const fullArgs = options.passResultFileFlag
    ? [...options.args, '--result-file', resultFile]
    : [...options.args];
  const stdoutBuf = new BoundedBuffer(MAX_IPC_LOG_BYTES);
  const stderrBuf = new BoundedBuffer(MAX_IPC_LOG_BYTES);

  const state = { timedOut: false, aborted: false };

  try {
    const exitInfo = await new Promise<{ readonly code: number | null; readonly spawnError?: Error }>((resolvePromise) => {
      const child = nodeSpawn(actualCommand, fullArgs, {
        cwd: options.cwd,
        env: {
          ...process.env,
          ...(options.env ?? {}),
          NEXTRUSH_IPC_RESULT_FILE: resultFile,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stderrPartial = '';
      child.stdout.on('data', (chunk: Buffer) => {
        stdoutBuf.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        stderrBuf.push(chunk);
        if (options.onStderrLine) {
          stderrPartial += chunk.toString('utf8');
          const lines = stderrPartial.split(/\r?\n/);
          stderrPartial = lines.pop() ?? '';
          for (const line of lines) {
            if (line.length > 0) options.onStderrLine(line);
          }
        }
      });

      const onAbort = () => {
        state.aborted = true;
        terminateChild(child);
      };
      if (options.signal !== undefined) {
        if (options.signal.aborted) {
          onAbort();
        } else {
          options.signal.addEventListener('abort', onAbort, { once: true });
        }
      }

      const timer =
        options.timeoutMs !== undefined && options.timeoutMs > 0
          ? setTimeout(() => {
              state.timedOut = true;
              terminateChild(child);
            }, options.timeoutMs)
          : undefined;

      let settled = false;
      const finish = (info: { readonly code: number | null; readonly spawnError?: Error }) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        if (options.signal !== undefined) options.signal.removeEventListener('abort', onAbort);
        if (options.onStderrLine && stderrPartial.length > 0) options.onStderrLine(stderrPartial);
        resolvePromise(info);
      };

      child.on('error', (spawnError) => {
        finish({ code: null, spawnError });
      });
      child.on('close', (code) => {
        finish({ code });
      });
    });

    const stdout = stdoutBuf.toString();
    const stderr = stderrBuf.toString();

    if (exitInfo.spawnError !== undefined) {
      const errCode = (exitInfo.spawnError as NodeJS.ErrnoException).code;
      const isNotFound = errCode === 'ENOENT';
      return {
        ok: false,
        exitCode: null,
        stdout,
        stderr,
        stdoutTruncated: stdoutBuf.truncated,
        stderrTruncated: stderrBuf.truncated,
        error: cliError(
          isNotFound ? 'NR_RUNTIME_NOT_FOUND' : 'NR_SUBPROCESS_SPAWN_FAILED',
          isNotFound
            ? `Runtime executable "${options.command}" was not found on PATH.`
            : `Failed to spawn "${options.command}": ${exitInfo.spawnError.message}`,
          {
            status: isNotFound ? 422 : 500,
            fix: isNotFound
              ? `Install "${options.command}" or omit \`--runtime ${options.command}\` to run on the active runtime.`
              : 'Verify runtime permissions and entrypoint path.',
            details: { command: options.command, code: errCode },
          },
        ),
      };
    }

    if (state.aborted) {
      return {
        ok: false,
        exitCode: exitInfo.code,
        stdout,
        stderr,
        stdoutTruncated: stdoutBuf.truncated,
        stderrTruncated: stderrBuf.truncated,
        error: cliError('NR_SUBPROCESS_ABORTED', 'Subprocess execution was cancelled by signal.', {
          status: 499,
          fix: 'Re-run the command when ready.',
        }),
      };
    }

    if (state.timedOut) {
      return {
        ok: false,
        exitCode: exitInfo.code,
        stdout,
        stderr,
        stdoutTruncated: stdoutBuf.truncated,
        stderrTruncated: stderrBuf.truncated,
        error: cliError(
          'NR_SUBPROCESS_TIMEOUT',
          `Subprocess exceeded timeout of ${String(options.timeoutMs)}ms.`,
          {
            status: 504,
            fix: 'Increase `--timeout` or inspect hanging middleware/routes with `nextrush request --trace`.',
            details: {
              timeoutMs: options.timeoutMs,
              stderrExcerpt: stderr.slice(0, 1024),
              stdoutExcerpt: stdout.slice(0, 1024),
            },
          },
        ),
      };
    }

    if (!existsSync(resultFile)) {
      return {
        ok: false,
        exitCode: exitInfo.code,
        stdout,
        stderr,
        stdoutTruncated: stdoutBuf.truncated,
        stderrTruncated: stderrBuf.truncated,
        error: cliError(
          'NR_SUBPROCESS_CRASHED',
          `Subprocess exited (code=${String(exitInfo.code)}) without writing a structured IPC result.`,
          {
            status: 500,
            fix: 'Inspect details.stderrExcerpt for startup or runtime errors in the application entry.',
            details: {
              exitCode: exitInfo.code,
              stderrExcerpt: stderr.slice(0, 2048),
              stdoutExcerpt: stdout.slice(0, 2048),
              stdoutTruncated: stdoutBuf.truncated,
              stderrTruncated: stderrBuf.truncated,
            },
          },
        ),
      };
    }

    try {
      const payload = JSON.parse(readFileSync(resultFile, 'utf8')) as T;
      return {
        ok: true,
        payload,
        exitCode: exitInfo.code ?? 0,
        stdout,
        stderr,
        stdoutTruncated: stdoutBuf.truncated,
        stderrTruncated: stderrBuf.truncated,
      };
    } catch (parseErr) {
      return {
        ok: false,
        exitCode: exitInfo.code,
        stdout,
        stderr,
        stdoutTruncated: stdoutBuf.truncated,
        stderrTruncated: stderrBuf.truncated,
        error: cliError(
          'NR_SUBPROCESS_CRASHED',
          `Subprocess produced malformed IPC result JSON: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
          {
            status: 500,
            fix: 'Re-run the command; if the issue persists, inspect stderrExcerpt.',
            details: { exitCode: exitInfo.code, stderrExcerpt: stderr.slice(0, 2048) },
          },
        ),
      };
    }
  } finally {
    try {
      rmSync(ipcDir, { recursive: true, force: true });
    } catch {
      ignoreCleanupError();
    }
  }
}
