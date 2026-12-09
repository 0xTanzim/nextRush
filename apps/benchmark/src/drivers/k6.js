import { execSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { hasBinary } from '../core/binary.js';
import { WRK_GENERATED_DIR } from '../core/paths.js';
import { execDetached } from '../exec/process-supervisor.js';
import { wrapWithTaskset } from '../exec/pinning.js';
import { formatBytes } from '../exec/system.js';
import { parseDuration } from '../core/time.js';
import { describeRequest } from './contract.js';

export function hasK6() {
  return hasBinary('k6');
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

const K6_TREND_STATS = 'avg,min,med,max,p(75),p(90),p(95),p(99),p(99.9)';

export function buildK6Args({ connections, durationSec, summaryPath, scriptPath }) {
  return [
    'run',
    '--quiet',
    '--no-color',
    '--summary-trend-stats',
    K6_TREND_STATS,
    '--vus',
    String(connections),
    '--duration',
    `${durationSec}s`,
    '--summary-export',
    summaryPath,
    scriptPath,
  ];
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
  const timeouts = Number(metrics.request_timeouts?.values?.count) || 0;
  const bytesPerSec = Number(dataRecv.rate) || (durationSec > 0 ? (Number(dataRecv.count) || 0) / durationSec : 0);

  return {
    driver: 'k6',
    rps,
    requests: totalReq,
    transferPerSec: `${formatBytes(bytesPerSec)}/s`,
    latency: {
      avg: fmtMs(dur.avg),
      p50: fmtMs(dur.med ?? dur['p(50)']),
      p75: fmtMs(dur['p(75)']),
      p90: fmtMs(dur['p(90)']),
      p99: fmtMs(dur['p(99)']),
      p999: fmtMs(dur['p(99.9)']),
      max: fmtMs(dur.max),
    },
    errors: {
      total: nonOk,
      timeout: timeouts,
      timeouts,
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
    "import { Counter } from 'k6/metrics';",
    "const timeoutCounter = new Counter('request_timeouts');",
    'export default function () {',
    `  const res = http.request(${methodLiteral}, ${targetLiteral}, ${bodyLiteral}, ${paramsJson});`,
    '  if (res.status === 0) timeoutCounter.add(1);',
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
  threads,
  duration,
  pinCores = null,
  runId = 'adhoc',
  scenarioId = 'default',
}) {
  const durSec = parseDuration(duration);
  const genDir = join(WRK_GENERATED_DIR, runId);
  mkdirSync(genDir, { recursive: true });
  const scriptPath = join(genDir, `k6-${scenarioId}-${Date.now()}.js`);
  const summaryPath = join(genDir, `k6-${scenarioId}-${Date.now()}.summary.json`);

  writeFileSync(scriptPath, buildK6Script({ url, method, headers, body }));
  const args = buildK6Args({ connections, durationSec: durSec, summaryPath, scriptPath });

  const { command, args: commandArgs } = wrapWithTaskset('k6', args, pinCores, { label: 'Client' });

  const env =
    typeof threads === 'number' && threads > 0
      ? { ...process.env, GOMAXPROCS: String(Math.max(1, Math.min(threads, connections))) }
      : process.env;

  try {
    await execDetached(command, commandArgs, {
      env,
      timeoutMs: (durSec + 25) * 1000,
      maxBuffer: 8 * 1024 * 1024,
    });
    const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
    return parseK6Summary(summary, durSec);
  } finally {
    rmSync(scriptPath, { force: true });
    rmSync(summaryPath, { force: true });
    try {
      if (readdirSync(genDir).length === 0) rmSync(genDir, { recursive: true, force: true });
    } catch {
    }
  }
}

export const k6Driver = Object.freeze({
  id: 'k6',
  loadModel: 'closed-loop',
  binary: 'k6',
  capabilities: Object.freeze({ publishable: true, openLoop: false, defaultRank: null }),
  doctor: Object.freeze({ role: 'optional', purpose: 'scripted load driver' }),
  isAvailable: hasK6,
  getVersion: readK6Version,
  async run(opts) {
    return runK6({
      ...describeRequest(opts),
      runId: opts.runId ?? 'adhoc',
      scenarioId: opts.scenario?.id ?? 'default',
    });
  },
});
