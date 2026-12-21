import http from 'node:http';

import { getFreePort } from './process-supervisor.js';

export const pickPort = () => getFreePort('127.0.0.1');

function collect(res, resolve, reject) {
  const chunks = [];
  res.on('error', reject);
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
      (res) => collect(res, settle(resolve), settle(reject))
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
  const safeLimit = Math.max(1, Math.floor(Number(limit) || 1));
  const results = new Array(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(safeLimit, items.length) }, worker));
  return results;
}

export function resolveFrameworkTargets(argv, frameworks, fallbackIds) {
  let flagValue = null;
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--frameworks') {
      flagValue = argv[i + 1] ?? '';
      i++;
    } else if (arg.startsWith('--frameworks=')) {
      flagValue = arg.slice('--frameworks='.length);
    } else if (!arg.startsWith('-')) {
      positional.push(arg);
    }
  }
  const raw = flagValue !== null ? String(flagValue) : positional.join(',');
  if (!raw) return fallbackIds;
  if (raw === 'all') return Object.keys(frameworks);
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}
