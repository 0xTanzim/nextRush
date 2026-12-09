import { existsSync } from 'node:fs';
import { join } from 'node:path';

import {
  LISTEN_HOST,
  SERVER_POLL_INTERVAL_MS,
  SERVER_START_TIMEOUT_MS,
} from '../../catalog/constants.js';
import { SERVERS_DIR } from '../core/paths.js';
import {
  appendTail,
  isPortListening,
  killProcessGroup,
  raceReady,
  spawnDetached,
} from './process-supervisor.js';
import { wrapWithTaskset } from './pinning.js';
import { DEFAULT_RUNTIME, getRuntime } from './runtimes.js';

const MAX_GC_EVENTS = 50_000;

const GC_TRACE_PATTERN =
  /\[(\d+):[^\]]*\]\s+(\d+)\s+ms:\s+(Scavenge|Mark-Compact|Mark-compact|MinorGC|MajorGC)\s+[\d.]+\s+\([\d.]+\)\s+->\s+[\d.]+\s+\([\d.]+\)\s+MB,(?:\s+pooled:\s+[\d.]+\s+MB,)?\s+([\d.]+)\s+\/\s+([\d.]+)\s+ms/g;

function collectGcEvents(chunk, sink) {
  if (sink.length >= MAX_GC_EVENTS) return;
  for (const m of chunk.matchAll(GC_TRACE_PATTERN)) {
    if (sink.length >= MAX_GC_EVENTS) break;
    sink.push({
      timestamp: parseInt(m[2], 10),
      type: m[3],
      pauseMs: parseFloat(m[4]),
      totalMs: parseFloat(m[5]),
    });
  }
}

export async function startServer(
  serverFile,
  port = 8080,
  {
    traceGc = false,
    pinCores = null,
    inspectPort = null,
    cpuProfDir = null,
    runtime = DEFAULT_RUNTIME,
    host = LISTEN_HOST,
    env = {},
  } = {}
) {
  const serverPath = join(SERVERS_DIR, serverFile);
  if (!existsSync(serverPath)) {
    throw new Error(`Server file not found: ${serverPath}`);
  }

  const probeHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  if (await isPortListening(port, probeHost)) {
    throw new Error(
      `Port ${probeHost}:${port} is already accepting connections (stale zombie server?). Stop the existing listener before benchmarking.`
    );
  }

  const launched = getRuntime(runtime).launch(serverPath, { traceGc, inspectPort, cpuProfDir });
  const { command, args: commandArgs } = wrapWithTaskset(launched.command, launched.args, pinCores, { label: 'Server' });

  const child = spawnDetached(command, commandArgs, {
    env: { ...process.env, PORT: String(port), BENCH_LISTEN_HOST: host, NODE_ENV: 'production', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const gcEvents = [];
  let stderr = '';
  child.stderr.on('data', (data) => {
    const line = data.toString();
    stderr = appendTail(stderr, line);
    collectGcEvents(line, gcEvents);
  });

  child.stdout.on('data', (data) => {
    collectGcEvents(data.toString(), gcEvents);
  });

  try {
    await raceReady({
      child,
      url: `http://${probeHost}:${port}/`,
      timeoutMs: SERVER_START_TIMEOUT_MS,
      pollIntervalMs: SERVER_POLL_INTERVAL_MS,
      getStderr: () => stderr,
    });
  } catch (err) {
    await killProcessGroup(child, 500);
    throw new Error(`Server ${serverFile} failed to start: ${err.message}`);
  }

  return { child, port, gcEvents };
}

export async function stopServer(handle) {
  if (!handle?.child) return;
  await killProcessGroup(handle.child, 800);
}
