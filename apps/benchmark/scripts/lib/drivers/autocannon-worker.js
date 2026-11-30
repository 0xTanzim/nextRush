/**
 * Out-of-process isolated `autocannon` driver — spawns a dedicated Node child
 * process (optionally pinned via `taskset`) with a hard deadline so it never
 * blocks the orchestrator event loop or starves `/proc` telemetry sampling.
 */

import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { formatBytes, hasTaskset } from '../system.js';
import { parseDuration } from '../time.js';

const execFileAsync = promisify(execFile);
const CHILD_SCRIPT = fileURLToPath(new URL('./autocannon-worker-thread.mjs', import.meta.url));

export function normalizeAutocannonResult(result) {
  return {
    driver: 'autocannon',
    rps: result.requests.average,
    requests: result.requests.total,
    transferPerSec: `${formatBytes(result.throughput.average)}/s`,
    latency: {
      avg: `${result.latency.average}ms`,
      p50: `${result.latency.p50}ms`,
      p75: `${result.latency.p75}ms`,
      p90: `${result.latency.p90}ms`,
      p99: `${result.latency.p99}ms`,
      p999: `${result.latency.p99_9 || result.latency.p99}ms`,
      max: `${result.latency.max}ms`,
    },
    errors: {
      total: result.errors || 0,
      timeouts: result.timeouts || 0,
      timeout: result.timeouts || 0,
      nonOk: result.non2xx || 0,
    },
    raw: result,
  };
}

export async function runAutocannonIsolated({
  url,
  connections,
  duration,
  pipelining = 1,
  method = 'GET',
  body,
  headers,
  pinCores = null,
}) {
  const durSec = parseDuration(duration);
  const opts = { url, connections, duration: durSec, pipelining, method };
  if (body) opts.body = body;
  if (headers) opts.headers = headers;

  let command = 'node';
  let args = [CHILD_SCRIPT, JSON.stringify(opts)];
  if (pinCores && process.platform === 'linux' && hasTaskset()) {
    command = 'taskset';
    args = ['-c', String(pinCores), 'node', ...args];
  }

  const { stdout } = await execFileAsync(command, args, {
    encoding: 'utf8',
    timeout: (durSec + 15) * 1000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return normalizeAutocannonResult(JSON.parse(stdout));
}
