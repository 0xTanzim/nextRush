import { execSync } from 'node:child_process';

import { hasBinary } from '../core/binary.js';
import { execDetached } from '../exec/process-supervisor.js';
import { wrapWithTaskset } from '../exec/pinning.js';
import { formatBytes } from '../exec/system.js';
import { parseDuration } from '../core/time.js';
import { describeRequest } from './contract.js';

export function hasOha() {
  return hasBinary('oha');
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
      p95: fmtSecAsMs(pct.p95),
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

export function buildOhaArgs({
  url,
  method = 'GET',
  headers = {},
  body,
  connections,
  threads,
  duration,
  requestTimeout = '10s',
  rate = null,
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
  if (rate) args.push('-q', String(rate), '--latency-correction', '-w');
  for (const [k, v] of Object.entries(headers || {})) {
    args.push('-H', `${k}: ${v}`);
  }
  if (body) {
    args.push('-d', typeof body === 'string' ? body : JSON.stringify(body));
  }
  args.push(url);
  return args;
}

export async function runOha({ pinCores = null, ...options }) {
  const args = buildOhaArgs(options);
  const durSec = parseDuration(options.duration);

  const { command, args: commandArgs } = wrapWithTaskset('oha', args, pinCores, { label: 'Client' });

  const { stdout } = await execDetached(command, commandArgs, {
    timeoutMs: (durSec + 20) * 1000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return parseOhaJson(stdout);
}

export const ohaDriver = Object.freeze({
  id: 'oha',
  loadModel: 'closed-loop',
  binary: 'oha',
  capabilities: Object.freeze({ publishable: true, openLoop: true, defaultRank: 20 }),
  doctor: Object.freeze({ role: 'optional', purpose: 'open-loop cross-check driver' }),
  isAvailable: hasOha,
  getVersion: readOhaVersion,
  async run(opts) {
    return runOha({ ...describeRequest(opts), rate: opts.rate ?? null });
  },
});
