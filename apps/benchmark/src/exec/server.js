import { existsSync } from 'node:fs';
import { join } from 'node:path';

import {
  LISTEN_HOST,
  NODE_SERVER_FLAGS,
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
    runtime = 'node',
    env = {},
  } = {}
) {
  const serverPath = join(SERVERS_DIR, serverFile);
  if (!existsSync(serverPath)) {
    throw new Error(`Server file not found: ${serverPath}`);
  }

  if (await isPortListening(port, LISTEN_HOST)) {
    throw new Error(
      `Port ${LISTEN_HOST}:${port} is already accepting connections (stale zombie server?). Stop the existing listener before benchmarking.`
    );
  }

  let runtimeBin;
  let runtimeArgs;
  if (runtime === 'binary') {
    runtimeBin = serverPath;
    runtimeArgs = [];
  } else if (runtime === 'bun') {
    runtimeBin = 'bun';
    runtimeArgs = ['run', serverPath];
  } else {
    runtimeBin = 'node';
    const nodeArgs = [...NODE_SERVER_FLAGS];
    if (traceGc) nodeArgs.push('--trace-gc');
    if (inspectPort) nodeArgs.push(`--inspect=${inspectPort}`);
    if (cpuProfDir) nodeArgs.push('--cpu-prof', `--cpu-prof-dir=${cpuProfDir}`);
    nodeArgs.push(serverPath);
    runtimeArgs = nodeArgs;
  }

  const { command, args: commandArgs } = wrapWithTaskset(runtimeBin, runtimeArgs, pinCores, { label: 'Server' });

  const child = spawnDetached(command, commandArgs, {
    env: { ...process.env, PORT: String(port), NODE_ENV: 'production', ...env },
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
      url: `http://${LISTEN_HOST}:${port}/`,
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
