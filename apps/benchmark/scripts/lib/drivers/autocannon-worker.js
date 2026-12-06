/**
 * Out-of-process isolated `autocannon` driver — spawns a dedicated Node child
 * process (optionally pinned via `taskset`) with a hard deadline so it never
 * blocks the orchestrator event loop or starves `/proc` telemetry sampling.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { execDetached } from '../process-supervisor.js';
import { formatBytes, hasTaskset } from '../system.js';
import { parseDuration } from '../time.js';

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
      p999: typeof result.latency.p99_9 === 'number' ? `${result.latency.p99_9}ms` : null,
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
  threads,
  duration,
  pipelining = 1,
  method = 'GET',
  body,
  headers,
  pinCores = null,
}) {
  const durSec = parseDuration(duration);
  const opts = { url, connections, duration: durSec, pipelining, method };
  if (typeof threads === 'number' && threads > 1 && connections > 1) {
    opts.workers = Math.min(threads, connections);
  }
  if (body) opts.body = body;
  if (headers) opts.headers = headers;

  let command = 'node';
  let args = [CHILD_SCRIPT, JSON.stringify(opts)];
  if (pinCores && process.platform === 'linux' && hasTaskset()) {
    command = 'taskset';
    args = ['-c', String(pinCores), 'node', ...args];
  }

  const { stdout } = await execDetached(command, args, {
    timeoutMs: (durSec + 15) * 1000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return normalizeAutocannonResult(JSON.parse(stdout));
}

export function readAutocannonVersion() {
  try {
    const pkgUrl = new URL('../../../node_modules/autocannon/package.json', import.meta.url);
    const pkg = JSON.parse(readFileSync(pkgUrl, 'utf-8'));
    return `autocannon ${pkg.version}`;
  } catch {
    return 'autocannon (version unknown)';
  }
}
