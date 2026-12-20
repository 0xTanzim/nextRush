import { execSync } from 'node:child_process';

import { hasBinary } from '../core/binary.js';
import { parseDuration } from '../core/time.js';
import { wrapWithTaskset } from '../exec/pinning.js';
import { execDetached } from '../exec/process-supervisor.js';
import { formatBytes } from '../exec/system.js';
import { describeRequest } from './contract.js';

export const BOMBARDIER_CAVEATS = Object.freeze([
  'non_publishable_diagnostic_cross_check',
  'uses Go fasthttp client: Host header handling and connection pooling differ from standard net/http and curl/oha',
]);

export function hasBombardier() {
  return hasBinary('bombardier');
}

export function readBombardierVersion() {
  try {
    const out = execSync('bombardier --version', { encoding: 'utf8' }).trim();
    return out || 'bombardier (installed)';
  } catch {
    return 'bombardier (not installed)';
  }
}

function fmtUsAsMs(us) {
  return typeof us === 'number' && Number.isFinite(us) ? `${(us / 1000).toFixed(2)}ms` : null;
}

export function parseBombardierJson(jsonText) {
  const data = typeof jsonText === 'string' ? JSON.parse(jsonText) : jsonText;
  const spec = data?.spec ?? {};
  const res = data?.result ?? {};
  const lat = res.latency ?? {};
  const pct = lat.percentiles ?? {};

  const req1xx = Number(res.req1xx) || 0;
  const req2xx = Number(res.req2xx) || 0;
  const req3xx = Number(res.req3xx) || 0;
  const req4xx = Number(res.req4xx) || 0;
  const req5xx = Number(res.req5xx) || 0;
  const others = Number(res.others) || 0;
  const totalRequests = req1xx + req2xx + req3xx + req4xx + req5xx;
  const nonOk = req1xx + req3xx + req4xx + req5xx;
  const timeTakenSec = Number(res.timeTakenSeconds) || 0;
  const bytesPerSec = timeTakenSec > 0 ? (Number(res.bytesRead) || 0) / timeTakenSec : 0;

  return {
    driver: 'bombardier',
    evidenceTier: 'DIAGNOSTIC_ONLY',
    clientImpl: spec.client ?? 'fasthttp',
    caveats: BOMBARDIER_CAVEATS,
    rps: Number(res.rps?.mean) || 0,
    requests: totalRequests,
    okRequests: req2xx,
    transferPerSec: `${formatBytes(bytesPerSec)}/s`,
    latency: {
      avg: fmtUsAsMs(lat.mean),
      p50: fmtUsAsMs(pct['50']),
      p75: fmtUsAsMs(pct['75']),
      p90: fmtUsAsMs(pct['90']),
      p95: fmtUsAsMs(pct['95']),
      p99: fmtUsAsMs(pct['99']),
      p999: null,
      max: fmtUsAsMs(lat.max),
    },
    errors: {
      total: others,
      timeout: 0,
      timeouts: 0,
      nonOk,
    },
    statusCodes: { '1xx': req1xx, '2xx': req2xx, '3xx': req3xx, '4xx': req4xx, '5xx': req5xx },
    raw: data,
  };
}

export function buildBombardierArgs({
  url,
  method = 'GET',
  headers = {},
  body,
  connections = 64,
  duration = '10s',
  requestTimeout = '10s',
}) {
  const durSec = parseDuration(duration);
  const args = [
    '-c',
    String(connections),
    '-d',
    `${durSec}s`,
    '-t',
    requestTimeout,
    '-m',
    method,
    '-l',
    '-p',
    'r',
    '-o',
    'json',
  ];
  for (const [k, v] of Object.entries(headers || {})) {
    args.push('-H', `${k}: ${v}`);
  }
  if (body) {
    args.push('-b', typeof body === 'string' ? body : JSON.stringify(body));
  }
  args.push(url);
  return args;
}

export async function runBombardier({ pinCores = null, ...options }) {
  const args = buildBombardierArgs(options);
  const durSec = parseDuration(options.duration);
  const { command, args: commandArgs } = wrapWithTaskset('bombardier', args, pinCores, { label: 'Client' });
  const { stdout } = await execDetached(command, commandArgs, {
    timeoutMs: (durSec + 20) * 1000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return parseBombardierJson(stdout);
}

export const bombardierDriver = Object.freeze({
  id: 'bombardier',
  loadModel: 'closed-loop',
  binary: 'bombardier',
  caveats: BOMBARDIER_CAVEATS,
  capabilities: Object.freeze({ publishable: false, openLoop: false, defaultRank: null }),
  doctor: Object.freeze({ role: 'optional', purpose: 'optional non-publishable fasthttp cross-check' }),
  isAvailable: hasBombardier,
  getVersion: readBombardierVersion,
  async run(opts) {
    return runBombardier(describeRequest(opts));
  },
});
