/**
 * `oha` (Rust HTTP load generator) driver — executes out-of-process with
 * `--no-tui --output-format json` and normalizes into DriverResult.
 */

import { execSync } from 'node:child_process';

import { execDetached } from '../process-supervisor.js';
import { formatBytes, hasTaskset } from '../system.js';
import { parseDuration } from '../time.js';

export function hasOha() {
  try {
    execSync('command -v oha', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function readOhaVersion() {
  try {
    return execSync('oha --version', { encoding: 'utf8' }).trim();
  } catch {
    return 'oha (not installed)';
  }
}

function fmtSecAsMs(sec) {
  return typeof sec === 'number' && Number.isFinite(sec) ? `${(sec * 1000).toFixed(2)}ms` : null;
}

export function parseOhaJson(jsonText) {
  const data = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
  const summary = data?.summary ?? {};
  const pct = data?.latencyPercentiles ?? {};
  const statusDist = data?.statusCodeDistribution ?? {};
  const errorDist = data?.errorDistribution ?? {};

  let totalRequests = 0;
  let nonOk = 0;
  for (const [codeStr, count] of Object.entries(statusDist)) {
    const c = Number(count) || 0;
    totalRequests += c;
    const code = Number(codeStr);
    if (code < 200 || code >= 300) nonOk += c;
  }

  let totalErrors = 0;
  let timeoutErrors = 0;
  for (const [msg, count] of Object.entries(errorDist)) {
    const c = Number(count) || 0;
    totalErrors += c;
    if (/timeout|timed out/i.test(msg)) timeoutErrors += c;
  }

  const rps = Number(summary.requestsPerSec) || 0;
  const bytesPerSec = Number(summary.sizePerSec) || 0;

  return {
    driver: 'oha',
    rps,
    requests: totalRequests || Math.round(rps * (Number(summary.total) || 0)),
    transferPerSec: `${formatBytes(bytesPerSec)}/s`,
    latency: {
      avg: fmtSecAsMs(summary.average),
      p50: fmtSecAsMs(pct.p50),
      p75: fmtSecAsMs(pct.p75),
      p90: fmtSecAsMs(pct.p90),
      p99: fmtSecAsMs(pct.p99),
      p999: fmtSecAsMs(pct['p99.9']),
      max: fmtSecAsMs(summary.slowest),
    },
    errors: {
      total: totalErrors,
      timeout: timeoutErrors,
      timeouts: timeoutErrors,
      nonOk,
    },
    statusCodes: Object.fromEntries(Object.entries(statusDist).map(([code, count]) => [code, Number(count) || 0])),
    raw: data,
  };
}

export async function runOha({
  url,
  method = 'GET',
  headers = {},
  body,
  connections,
  threads,
  duration,
  pinCores = null,
  requestTimeout = '10s',
  latencyCorrection = false,
}) {
  const durSec = parseDuration(duration);
  const args = [
    '-c',
    String(connections),
    '-z',
    `${durSec}s`,
    '-t',
    requestTimeout,
    '-m',
    method,
    '--no-tui',
    '--output-format',
    'json',
  ];
  if (typeof threads === 'number' && threads > 0) {
    args.push('--worker-threads', String(Math.max(1, Math.min(threads, connections))));
  }
  if (latencyCorrection) args.push('--latency-correction');
  for (const [k, v] of Object.entries(headers || {})) {
    args.push('-H', `${k}: ${v}`);
  }
  if (body) {
    args.push('-d', typeof body === 'string' ? body : JSON.stringify(body));
  }
  args.push(url);

  let command = 'oha';
  let commandArgs = args;
  if (pinCores && process.platform === 'linux' && hasTaskset()) {
    command = 'taskset';
    commandArgs = ['-c', String(pinCores), 'oha', ...args];
  }

  const { stdout } = await execDetached(command, commandArgs, {
    timeoutMs: (durSec + 20) * 1000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return parseOhaJson(stdout);
}
