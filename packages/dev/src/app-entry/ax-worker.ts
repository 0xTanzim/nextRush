import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { cpus, release as osRelease } from 'node:os';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NextRushError } from '@nextrush/errors';
import { toFetchHandler } from '@nextrush/runtime/web';
import { captureStdoutLines } from '../output/stdout-capture.js';
import { cliError, toCliErrorEnvelope } from '../output/cli-output.js';
import { getRuntimeInfo } from '../runtime/detect.js';
import { loadAxTarget, isCliError } from '../commands/ax-target.js';
import { writeIpcResultAtomic } from './subprocess-ipc.js';

export interface WorkerRequestPayload {
  readonly op: 'benchmark' | 'request' | 'batch' | 'diff-probe' | 'inspect-ir' | 'snapshot' | 'doctor';
  readonly entry: string;
  readonly cwd: string;
  readonly options?: Record<string, unknown>;
}

export interface WorkerIpcEnvelope {
  readonly ok: boolean;
  readonly data?: unknown;
  readonly error?: unknown;
  readonly logs?: readonly string[];
  readonly exitCode?: number;
}

function createRuntimeMemoryProbe(): { readonly name: string; sample: () => { readonly heapUsedBytes: number; readonly rssBytes?: number } } | undefined {
  if (typeof process === 'undefined' || typeof process.memoryUsage !== 'function') return undefined;
  return {
    name: `${getRuntimeInfo().runtime}-memoryUsage`,
    sample: () => {
      const m = process.memoryUsage();
      return { heapUsedBytes: m.heapUsed, rssBytes: m.rss };
    },
  };
}

function detectToolVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    for (const rel of ['../../package.json', '../../../package.json']) {
      const p = resolve(here, rel);
      if (existsSync(p)) {
        const parsed = JSON.parse(readFileSync(p, 'utf8')) as { version?: unknown };
        if (typeof parsed.version === 'string') return parsed.version;
      }
    }
  } catch {
    return 'unknown';
  }
  return 'unknown';
}

function buildRuntimeEnvironment(
  executionMode: 'inproc-fresh-process' | 'wire-loopback',
  connections: number,
  durationMs: number,
  samples: number,
  revision?: Record<string, unknown>,
): Record<string, unknown> {
  const info = getRuntimeInfo();
  const runtimeMajor = info.version.split('.')[0] ?? '0';
  const cpuList = cpus();
  return {
    comparabilityKey: {
      executionMode,
      runtime: info.runtime,
      runtimeMajor,
      platform: process.platform,
      arch: process.arch,
      connections,
      durationMs,
      samples,
      processRepetitions: 1,
    },
    runtimeVersion: info.version,
    osRelease: osRelease(),
    cpuModel: cpuList[0]?.model,
    cpuCount: cpuList.length,
    execArgv: [...process.execArgv],
    nodeEnv: process.env.NODE_ENV ?? 'development',
    toolVersion: detectToolVersion(),
    ...(revision !== undefined ? { revision } : {}),
  };
}

const MAX_LOOPBACK_BODY_BYTES = 16 * 1024 * 1024;

async function readIncomingBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    total += buf.length;
    if (total > MAX_LOOPBACK_BODY_BYTES) {
      throw new NextRushError(
        `Loopback request body exceeded ${String(MAX_LOOPBACK_BODY_BYTES)} bytes`,
        {
          code: 'PAYLOAD_TOO_LARGE',
          status: 413,
          fix: 'Reduce the benchmark request payload size below 16 MiB.',
        },
      );
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

const LOOPBACK_INTERNAL_ERROR_JSON =
  '{"schema":"nextrush.error.v1","error":"HttpError","code":"INTERNAL_SERVER_ERROR","message":"Internal Server Error","status":500,"retryable":false}';

async function startLoopbackServer(
  app: unknown,
): Promise<{ readonly baseUrl: string; readonly close: () => Promise<void> }> {
  const fetchHandler = toFetchHandler(app as never);
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      try {
        const urlPath = req.url ?? '/';
        const method = req.method ?? 'GET';
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === 'string') headers.set(k, v);
          else if (Array.isArray(v)) headers.set(k, v.join(', '));
        }
        const bodyBuf = method !== 'GET' && method !== 'HEAD' ? await readIncomingBody(req) : undefined;
        const init: RequestInit = {
          method,
          headers,
          ...(bodyBuf !== undefined && bodyBuf.byteLength > 0 ? { body: new Uint8Array(bodyBuf) } : {}),
        };
        const fullUrl =
          urlPath.startsWith('http://') || urlPath.startsWith('https://')
            ? urlPath
            : new URL(urlPath, 'http://localhost').href;
        const webRes = await fetchHandler(new Request(fullUrl, init));
        const outHeaders: Record<string, string | string[]> = {};
        const maybeGetSetCookie = webRes.headers as Headers & { getSetCookie?: () => string[] };
        const setCookies = typeof maybeGetSetCookie.getSetCookie === 'function' ? maybeGetSetCookie.getSetCookie() : [];
        for (const [k, v] of webRes.headers) {
          if (k.toLowerCase() === 'set-cookie') continue;
          outHeaders[k] = v;
        }
        if (setCookies.length > 0) outHeaders['set-cookie'] = setCookies;
        res.writeHead(webRes.status, outHeaders);
        if (webRes.body) {
          const reader = (webRes.body as ReadableStream<Uint8Array>).getReader();
          const isResponseClosed = () => res.destroyed || res.writableEnded;
          try {
            for (;;) {
              if (isResponseClosed()) {
                await reader.cancel().catch(() => undefined);
                break;
              }
              const step = await reader.read();
              if (step.done) break;
              if (isResponseClosed()) {
                await reader.cancel().catch(() => undefined);
                break;
              }
              res.write(step.value);
            }
          } finally {
            reader.releaseLock();
          }
        }
        res.end();
      } catch {
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(LOOPBACK_INTERNAL_ERROR_JSON);
        } else {
          res.end();
        }
      }
    })();
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => {
          resolveClose();
        });
        server.closeAllConnections();
      }),
  };
}

async function runBenchmarkOp(
  target: Exclude<Awaited<ReturnType<typeof loadAxTarget>>, { schema: 'nextrush.error.v1' }>,
  options: Record<string, unknown>,
): Promise<WorkerIpcEnvelope> {
  const axBench = target.ax.benchmark;
  if (typeof axBench !== 'function') {
    return {
      ok: false,
      error: cliError('NR_CORE_AX_UNAVAILABLE', 'Installed @nextrush/ax does not export benchmark()', {
        status: 500,
        fix: 'Upgrade @nextrush/ax to a version exporting benchmark().',
      }),
    };
  }

  const wire = options.wire === true;
  const executionMode = wire ? 'wire-loopback' : 'inproc-fresh-process';
  const rawConn = Number(options.connections ?? (wire ? 16 : 1));
  const connections = Number.isFinite(rawConn) ? Math.min(1024, Math.max(1, Math.floor(rawConn))) : wire ? 16 : 1;
  const quickMode = options.quickMode === true;
  const rawDuration = Number(options.durationMs ?? (quickMode ? 150 : 500));
  const durationMs = Number.isFinite(rawDuration) && rawDuration > 0 ? Math.floor(rawDuration) : quickMode ? 150 : 500;
  const rawSamples = Number(options.samples ?? 5);
  const samples = Number.isFinite(rawSamples) && rawSamples >= 1 ? Math.floor(rawSamples) : 5;
  const envMeta: Record<string, unknown> = {
    ...buildRuntimeEnvironment(
      executionMode,
      connections,
      durationMs,
      samples,
      typeof options.revision === 'object' && options.revision !== null
        ? (options.revision as Record<string, unknown>)
        : undefined,
    ),
    ...(wire
      ? {
          wireTopology: {
            serverBridge: 'node-http-to-web-app-request',
            usesAdapterNode: false,
            sharedEventLoop: true,
            clientTransport: 'global-fetch',
          },
        }
      : {}),
  };
  const memoryProbe = createRuntimeMemoryProbe();

  let loopback: { readonly baseUrl: string; readonly close: () => Promise<void> } | undefined;
  try {
    let requestExecutor:
      | ((t: { readonly method: string; readonly path: string; readonly headers?: Readonly<Record<string, string>>; readonly body?: string }, signal: AbortSignal) => Promise<Response>)
      | undefined;

    if (wire) {
      loopback = await startLoopbackServer(target.app);
      const baseUrl = loopback.baseUrl;
      requestExecutor = (t, signal) =>
        fetch(`${baseUrl}${t.path}`, {
          method: t.method,
          ...(t.headers !== undefined ? { headers: t.headers } : {}),
          ...(t.body !== undefined ? { body: t.body } : {}),
          signal,
        });
    }

    const benchOpts: Record<string, unknown> = {
      ...options,
      executionMode,
      connections,
      memoryProbe,
      environment: envMeta,
      ...(requestExecutor !== undefined ? { requestExecutor } : {}),
    };
    const captured = await captureStdoutLines(() => Promise.resolve(axBench(target.app, benchOpts)));
    return {
      ok: true,
      data: captured.value,
      logs: [...target.loaded.logs, ...captured.lines],
      exitCode: 0,
    };
  } finally {
    if (loopback !== undefined) {
      await loopback.close();
    }
  }
}

async function runDiffProbeOp(
  target: Exclude<Awaited<ReturnType<typeof loadAxTarget>>, { schema: 'nextrush.error.v1' }>,
  options: Record<string, unknown>,
): Promise<WorkerIpcEnvelope> {
  const maxProbes = typeof options.maxProbes === 'number' ? options.maxProbes : 20;
  const probeGet = options.probeGet !== false;
  const captured = await captureStdoutLines(async () => {
    const model = target.ax.inspect(target.app) as Record<string, unknown>;
    const routes = Array.isArray(model.routes) ? (model.routes as Record<string, unknown>[]) : [];
    const probes: {
      readonly path: string;
      readonly first: { readonly status: number; readonly headers: Record<string, string>; readonly body: unknown };
      readonly second: { readonly status: number; readonly headers: Record<string, string>; readonly body: unknown };
    }[] = [];

    if (probeGet) {
      const staticGets = routes
        .filter(
          (r) =>
            r.method === 'GET' &&
            typeof r.path === 'string' &&
            !r.path.includes(':') &&
            !r.path.includes('*'),
        )
        .slice(0, maxProbes);

      const probeTimeoutMs = typeof options.timeoutMs === 'number' && options.timeoutMs > 0 ? options.timeoutMs : 3000;
      for (const r of staticGets) {
        const path = r.path as string;
        const probeOnce = async (): Promise<{ readonly status: number; readonly headers: Record<string, string>; readonly body: unknown }> => {
          try {
            const tr = (await Promise.resolve(
              target.ax.trace(target.app, path, { method: 'GET', timeoutMs: probeTimeoutMs }),
            )) as Record<string, unknown>;
            return {
              status: Number(tr.status ?? 0),
              headers:
                typeof tr.headers === 'object' && tr.headers !== null
                  ? (tr.headers as Record<string, string>)
                  : {},
              body: tr.body,
            };
          } catch (err) {
            const isTimeout = err instanceof Error && err.name === 'TimeoutError';
            return {
              status: isTimeout ? 504 : 500,
              headers: {},
              body: { error: err instanceof Error ? err.message : 'Probe request failed' },
            };
          }
        };
        const first = await probeOnce();
        const second = await probeOnce();
        probes.push({ path, first, second });
      }
    }

    return { model, probes };
  });

  return { ok: true, data: captured.value, logs: [...target.loaded.logs, ...captured.lines], exitCode: 0 };
}

async function runRequestOp(
  target: Exclude<Awaited<ReturnType<typeof loadAxTarget>>, { schema: 'nextrush.error.v1' }>,
  options: Record<string, unknown>,
): Promise<WorkerIpcEnvelope> {
  const path = typeof options.path === 'string' ? options.path : '/';
  const method = typeof options.method === 'string' ? options.method : 'GET';
  const traceOpts: Record<string, unknown> = {
    method,
    headers: options.headers ?? {},
    body: options.body,
    ...(options.maxBodyBytes !== undefined ? { maxBodyBytes: options.maxBodyBytes } : {}),
    ...(options.maxEvents !== undefined ? { maxEvents: options.maxEvents } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.showSecrets === true ? { showSecrets: true } : {}),
  };
  let captured: Awaited<ReturnType<typeof captureStdoutLines>>;
  try {
    captured = await captureStdoutLines(() => Promise.resolve(target.ax.trace(target.app, path, traceOpts)));
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') {
      return {
        ok: false,
        error: cliError('NR_REQUEST_TIMEOUT', err.message, {
          status: 504,
          fix: 'Increase `--timeout <ms>` or inspect the handler for unresolved async operations.',
        }),
        exitCode: 1,
      };
    }
    throw err;
  }
  const report = typeof captured.value === 'object' && captured.value !== null ? (captured.value as Record<string, unknown>) : {};
  const explainReport = options.explain === true ? target.ax.explain(target.app, method, path) : undefined;
  const runtime = getRuntimeInfo();
  const data =
    options.compact === true
      ? {
          runtime: runtime.runtime,
          runtimeVersion: runtime.version,
          method,
          path,
          status: report.status,
          body: report.body,
          ...(report.attribution !== undefined ? { attribution: report.attribution } : {}),
          ...(explainReport !== undefined ? { explain: explainReport } : {}),
          hopsCount: Array.isArray(report.hops) ? report.hops.length : 0,
        }
      : {
          runtime: runtime.runtime,
          runtimeVersion: runtime.version,
          ...report,
          ...(explainReport !== undefined ? { explain: explainReport } : {}),
          logs: captured.lines,
          entryLogs: target.loaded.logs,
        };
  return { ok: true, data, logs: [...target.loaded.logs, ...captured.lines], exitCode: 0 };
}

async function runBatchOp(
  target: Exclude<Awaited<ReturnType<typeof loadAxTarget>>, { schema: 'nextrush.error.v1' }>,
  options: Record<string, unknown>,
): Promise<WorkerIpcEnvelope> {
  const steps = Array.isArray(options.steps) ? options.steps : [];
  const batchOpts = typeof options.batchOptions === 'object' && options.batchOptions !== null ? options.batchOptions : {};
  const captured = await captureStdoutLines(() => Promise.resolve(target.ax.batch(target.app, steps, batchOpts)));
  const report = typeof captured.value === 'object' && captured.value !== null ? (captured.value as Record<string, unknown>) : {};
  const runtime = getRuntimeInfo();
  const passed = report.ok === true;
  return {
    ok: true,
    data: { runtime: runtime.runtime, runtimeVersion: runtime.version, ...report, logs: captured.lines },
    logs: [...target.loaded.logs, ...captured.lines],
    exitCode: passed ? 0 : 1,
  };
}

async function runInspectIrOp(
  target: Exclude<Awaited<ReturnType<typeof loadAxTarget>>, { schema: 'nextrush.error.v1' }>,
  options: Record<string, unknown>,
): Promise<WorkerIpcEnvelope> {
  const irFn = target.ax.inspectCompiledIRReport ?? target.ax.inspectCompiledIR;
  if (irFn === undefined) {
    return {
      ok: false,
      error: cliError('NR_CORE_AX_UNAVAILABLE', 'Installed @nextrush/ax does not export inspectCompiledIRReport()', {
        status: 500,
        fix: 'Upgrade @nextrush/ax to a version exporting inspectCompiledIRReport()/inspectCompiledIR().',
      }),
      exitCode: 1,
    };
  }
  const appWithReady = target.app as { ready?: () => Promise<unknown> };
  if (typeof appWithReady.ready === 'function') {
    await appWithReady.ready();
  }
  const captured = await captureStdoutLines(() => Promise.resolve(irFn(target.app)));
  const report = captured.value;
  const strict = options.strict === true;
  const failed =
    typeof report === 'object' &&
    report !== null &&
    Array.isArray((report as { readonly diagnostics?: readonly { readonly severity?: string }[] }).diagnostics) &&
    (report as { readonly diagnostics: readonly { readonly severity?: string }[] }).diagnostics.some(
      (diag) => diag.severity === 'error' || (strict && diag.severity === 'warning'),
    );
  return {
    ok: true,
    data: report,
    logs: [...target.loaded.logs, ...captured.lines],
    exitCode: failed ? 1 : 0,
  };
}

async function runSnapshotOp(
  target: Exclude<Awaited<ReturnType<typeof loadAxTarget>>, { schema: 'nextrush.error.v1' }>,
  options: Record<string, unknown>,
): Promise<WorkerIpcEnvelope> {
  const captured = await captureStdoutLines(() => Promise.resolve(target.ax.snapshot(target.app, options)));
  return { ok: true, data: captured.value, logs: [...target.loaded.logs, ...captured.lines], exitCode: 0 };
}

async function runDoctorOp(
  target: Exclude<Awaited<ReturnType<typeof loadAxTarget>>, { schema: 'nextrush.error.v1' }>,
  options: Record<string, unknown>,
): Promise<WorkerIpcEnvelope> {
  const captured = await captureStdoutLines(() =>
    Promise.resolve(Object.keys(options).length > 0 ? target.ax.doctor(target.app, options) : target.ax.doctor(target.app)),
  );
  const report = captured.value;
  const strict = options.strict === true;
  const unhealthy =
    typeof report === 'object' &&
    report !== null &&
    Array.isArray((report as { readonly checks?: readonly { readonly severity?: string }[] }).checks) &&
    (report as { readonly checks: readonly { readonly severity?: string }[] }).checks.some(
      (check) => check.severity === 'error' || (strict && check.severity === 'warning'),
    );
  return {
    ok: true,
    data: report,
    logs: [...target.loaded.logs, ...captured.lines],
    exitCode: unhealthy ? 1 : 0,
  };
}

export async function runWorkerMain(argv: readonly string[]): Promise<void> {
  const resultIdx = argv.indexOf('--result-file');
  const resultFile =
    (resultIdx !== -1 ? argv[resultIdx + 1] : undefined) ?? process.env.NEXTRUSH_IPC_RESULT_FILE;
  const payloadIdx = argv.indexOf('--payload');
  const payloadFileIdx = argv.indexOf('--payload-file');
  const rawPayload =
    payloadFileIdx !== -1 && argv[payloadFileIdx + 1] !== undefined
      ? readFileSync(argv[payloadFileIdx + 1]!, 'utf8')
      : payloadIdx !== -1
        ? argv[payloadIdx + 1]
        : process.env.NEXTRUSH_WORKER_PAYLOAD;

  if (!resultFile) {
    process.stderr.write('ax-worker requires --result-file <path>\n');
    process.exitCode = 1;
    return;
  }

  try {
    if (!rawPayload) {
      writeIpcResultAtomic(resultFile, {
        ok: false,
        error: cliError('NR_SUBPROCESS_CRASHED', 'Worker missing request payload', { status: 500 }),
      });
      return;
    }

    const req = JSON.parse(rawPayload) as WorkerRequestPayload;
    const target = await loadAxTarget(req.entry, req.cwd);
    if (isCliError(target)) {
      writeIpcResultAtomic(resultFile, { ok: false, error: target, exitCode: 1 });
      return;
    }

    try {
      const opts = req.options ?? {};
      let result: WorkerIpcEnvelope;
      switch (req.op) {
        case 'benchmark':
          result = await runBenchmarkOp(target, opts);
          break;
        case 'diff-probe':
          result = await runDiffProbeOp(target, opts);
          break;
        case 'request':
          result = await runRequestOp(target, opts);
          break;
        case 'batch':
          result = await runBatchOp(target, opts);
          break;
        case 'inspect-ir':
          result = await runInspectIrOp(target, opts);
          break;
        case 'snapshot':
          result = await runSnapshotOp(target, opts);
          break;
        case 'doctor':
          result = await runDoctorOp(target, opts);
          break;
      }
      writeIpcResultAtomic(resultFile, result);
    } finally {
      await target.dispose();
    }
  } catch (err) {
    writeIpcResultAtomic(resultFile, {
      ok: false,
      error: toCliErrorEnvelope(err),
      exitCode: 1,
    });
  }
}

function isDirectEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const selfPath = fileURLToPath(import.meta.url);
    return resolve(entry) === resolve(selfPath) || entry.endsWith(join('app-entry', 'ax-worker.js')) || entry.endsWith(join('app-entry', 'ax-worker.ts'));
  } catch {
    return false;
  }
}

if (isDirectEntry()) {
  void runWorkerMain(process.argv.slice(2)).then(() => {
    process.exit(typeof process.exitCode === 'number' ? process.exitCode : 0);
  });
}
