/**
 * `k6` (Grafana k6 load testing engine) driver — generates a run-scoped script,
 * executes under `taskset` with a hard timeout, and parses `--summary-export` JSON.
 */

import { execFile, execSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { WRK_DIR } from '../paths.js';
import { formatBytes, hasTaskset } from '../system.js';
import { parseDuration } from '../time.js';

const execFileAsync = promisify(execFile);

export function hasK6() {
  try {
    execSync('command -v k6', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function readK6Version() {
  try {
    return execSync('k6 version', { encoding: 'utf8' }).trim();
  } catch {
    return 'k6 (not installed)';
  }
}

function fmtMs(val) {
  return typeof val === 'number' && Number.isFinite(val) ? `${val.toFixed(2)}ms` : null;
}

export function parseK6Summary(summary, durationSec = 10) {
  const metrics = summary?.metrics ?? {};
  const reqs = metrics.http_reqs?.values ?? metrics.http_reqs ?? {};
  const dur = metrics.http_req_duration?.values ?? metrics.http_req_duration ?? {};
  const failed = metrics.http_req_failed?.values ?? metrics.http_req_failed ?? {};
  const dataRecv = metrics.data_received?.values ?? metrics.data_received ?? {};

  const rps = Number(reqs.rate) || 0;
  const totalReq = Number(reqs.count) || 0;
  const nonOk = Number(failed.passes) || 0;
  const bytesPerSec = Number(dataRecv.rate) || (durationSec > 0 ? (Number(dataRecv.count) || 0) / durationSec : 0);

  return {
    driver: 'k6',
    rps,
    requests: totalReq,
    transferPerSec: `${formatBytes(bytesPerSec)}/s`,
    latency: {
      avg: fmtMs(dur.avg),
      p50: fmtMs(dur.med ?? dur['p(50)']),
      p75: fmtMs(dur['p(75)'] ?? dur['p(90)']),
      p90: fmtMs(dur['p(90)']),
      p99: fmtMs(dur['p(99)'] ?? dur['p(95)']),
      p999: fmtMs(dur['p(99.9)'] ?? dur['p(99)'] ?? dur.max),
      max: fmtMs(dur.max),
    },
    errors: {
      total: nonOk,
      timeout: 0,
      timeouts: 0,
      nonOk,
    },
    raw: summary,
  };
}

export function buildK6Script({ url, method = 'GET', headers = {}, body }) {
  const paramsJson = JSON.stringify({ headers: headers || {}, timeout: '10s' });
  const bodyLiteral = body ? JSON.stringify(typeof body === 'string' ? body : JSON.stringify(body)) : 'null';
  const targetLiteral = JSON.stringify(url);
  const methodLiteral = JSON.stringify(method);

  return [
    "import http from 'k6/http';",
    'export default function () {',
    `  http.request(${methodLiteral}, ${targetLiteral}, ${bodyLiteral}, ${paramsJson});`,
    '}',
    '',
  ].join('\n');
}

export async function runK6({
  url,
  method = 'GET',
  headers = {},
  body,
  connections,
  duration,
  pinCores = null,
  runId = 'adhoc',
  scenarioId = 'default',
}) {
  const durSec = parseDuration(duration);
  const genDir = join(WRK_DIR, '.generated', runId);
  mkdirSync(genDir, { recursive: true });
  const scriptPath = join(genDir, `k6-${scenarioId}-${Date.now()}.js`);
  const summaryPath = join(genDir, `k6-${scenarioId}-${Date.now()}.summary.json`);

  writeFileSync(scriptPath, buildK6Script({ url, method, headers, body }));
  const args = [
    'run',
    '--quiet',
    '--no-color',
    '--summary-trend-stats',
    'avg,min,med,max,p(90),p(95),p(99)',
    '--vus',
    String(connections),
    '--duration',
    `${durSec}s`,
    '--summary-export',
    summaryPath,
    scriptPath,
  ];

  let command = 'k6';
  let commandArgs = args;
  if (pinCores && process.platform === 'linux' && hasTaskset()) {
    command = 'taskset';
    commandArgs = ['-c', String(pinCores), 'k6', ...args];
  }

  try {
    await execFileAsync(command, commandArgs, {
      encoding: 'utf8',
      timeout: (durSec + 25) * 1000,
      maxBuffer: 8 * 1024 * 1024,
    });
    const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
    return parseK6Summary(summary, durSec);
  } finally {
    rmSync(scriptPath, { force: true });
    rmSync(summaryPath, { force: true });
  }
}
