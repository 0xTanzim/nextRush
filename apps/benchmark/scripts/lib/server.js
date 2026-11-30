/** Benchmark server process lifecycle: start, readiness, stop (ProcessSupervisor-backed). */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import {
  LISTEN_HOST,
  NODE_SERVER_FLAGS,
  SERVER_POLL_INTERVAL_MS,
  SERVER_START_TIMEOUT_MS,
} from '../../config/constants.js';
import { logWarn } from './logging.js';
import { SERVERS_DIR } from './paths.js';
import {
  appendTail,
  isPortListening,
  killProcessGroup,
  raceReady,
  spawnDetached,
} from './process-supervisor.js';
import { hasTaskset } from './system.js';
import { sleep } from './time.js';

/**
 * `--trace-gc` record parser.
 *
 * The optional `pooled: N MB, ` segment is what current Node (observed on 26)
 * emits between the heap figures and the pause times; matching it optionally
 * keeps older formats working too. Global so a chunk carrying several records
 * yields all of them rather than only the first.
 */
const GC_TRACE_PATTERN =
  /\[(\d+):[^\]]*\]\s+(\d+)\s+ms:\s+(Scavenge|Mark-Compact|Mark-compact|MinorGC|MajorGC)\s+[\d.]+\s+\([\d.]+\)\s+->\s+[\d.]+\s+\([\d.]+\)\s+MB,(?:\s+pooled:\s+[\d.]+\s+MB,)?\s+([\d.]+)\s+\/\s+([\d.]+)\s+ms/g;

/**
 * Append every `--trace-gc` record found in a stream chunk to `sink`.
 *
 * @param {string} chunk
 * @param {Array<{ timestamp: number, type: string, pauseMs: number, totalMs: number }>} sink
 */
function collectGcEvents(chunk, sink) {
  for (const m of chunk.matchAll(GC_TRACE_PATTERN)) {
    sink.push({
      timestamp: parseInt(m[2], 10),
      type: m[3],
      pauseMs: parseFloat(m[4]),
      totalMs: parseFloat(m[5]),
    });
  }
}

async function waitForServer(url, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await fetch(url);
      return true; // any response (even 404/500) means the server is up
    } catch {
      // not ready yet
    }
    await sleep(SERVER_POLL_INTERVAL_MS);
  }
  return false;
}

export { waitForServer };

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

  // Optional CPU pinning (taskset, Linux) to reduce scheduler noise on clean-env runs.
  let command = runtimeBin;
  let commandArgs = runtimeArgs;
  if (pinCores && process.platform === 'linux' && hasTaskset()) {
    command = 'taskset';
    commandArgs = ['-c', String(pinCores), runtimeBin, ...runtimeArgs];
  } else if (pinCores) {
    logWarn('CPU pinning requested but taskset is unavailable — running unpinned.');
  }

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
