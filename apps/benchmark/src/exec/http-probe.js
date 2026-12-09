import http from 'node:http';

import { parseArgs } from '../core/args.js';
import { getFreePort } from './process-supervisor.js';

export const pickPort = () => getFreePort('127.0.0.1');

function collect(res, resolve) {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => {
    resolve({
      status: res.statusCode,
      headers: res.headers,
      body: Buffer.concat(chunks).toString('utf8'),
    });
  });
}

function send({ host = '127.0.0.1', port, path, method, headers, body, timeoutMs, chunked }) {
  return new Promise((resolve, reject) => {
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    const settle = (fn) => (value) => {
      agent.destroy();
      fn(value);
    };
    const req = http.request(
      { hostname: host, port, path, method, headers, agent, timeout: timeoutMs },
      (res) => collect(res, settle(resolve))
    );
    req.on('error', settle(reject));
    req.on('timeout', () => {
      req.destroy();
      settle(reject)(new Error(`Request timeout on ${method} ${path}`));
    });

    if (!chunked) {
      if (body) req.write(body);
      req.end();
      return;
    }
    const bytes = Buffer.from(body, 'utf8');
    let index = 0;
    const next = () => {
      if (index >= bytes.length) return void req.end();
      req.write(bytes.subarray(index, index + 1));
      index += 1;
      setImmediate(next);
    };
    next();
  });
}

export function probeHttp(port, scenario, { timeoutMs = 5000, host = '127.0.0.1' } = {}) {
  const headers = { ...(scenario.headers || {}) };
  if (scenario.body && headers['Content-Length'] === undefined) {
    headers['Content-Length'] = Buffer.byteLength(scenario.body);
  }
  return send({ host, port, path: scenario.path, method: scenario.method, headers, body: scenario.body, timeoutMs, chunked: false });
}

export function probeChunkedJson(port, path, body, { timeoutMs = 5000, host = '127.0.0.1' } = {}) {
  const headers = { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' };
  return send({ host, port, path, method: 'POST', headers, body, timeoutMs, chunked: true });
}

export async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export function resolveFrameworkTargets(argv, frameworks, fallbackIds) {
  const parsed = parseArgs(argv);
  const positional = argv.filter((a) => !a.startsWith('-'));
  const raw = parsed.frameworks ? String(parsed.frameworks) : positional.join(',');
  if (!raw) return fallbackIds;
  if (raw === 'all') return Object.keys(frameworks);
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}
