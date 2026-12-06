/**
 * Shared HTTP probing and concurrency helpers for `validate-parity.js` and `smoke-test.js`.
 */

import http from 'node:http';

import { parseArgs } from '../core/args.js';
import { getFreePort } from './process-supervisor.js';

export const pickPort = () => getFreePort('127.0.0.1');

/** Issue one HTTP/1.1 request against 127.0.0.1:port for a benchmark scenario. */
export function probeHttp(port, scenario, { timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { ...(scenario.headers || {}) };
    if (scenario.body && headers['Content-Length'] === undefined) {
      headers['Content-Length'] = Buffer.byteLength(scenario.body);
    }
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: scenario.path,
        method: scenario.method,
        headers,
        agent: false,
        timeout: timeoutMs,
      },
      (res) => {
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
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Request timeout on ${scenario.method} ${scenario.path}`));
    });
    if (scenario.body) req.write(scenario.body);
    req.end();
  });
}

/** Run `fn(item, index)` across `items` with bounded concurrency `limit`. */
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

/** Resolve target framework IDs from `--frameworks <csv|all>` or positional args. */
export function resolveFrameworkTargets(argv, frameworks, fallbackIds) {
  const parsed = parseArgs(argv);
  const positional = argv.filter((a) => !a.startsWith('-'));
  const raw = parsed.frameworks ? String(parsed.frameworks) : positional.join(',');
  if (!raw) return fallbackIds;
  if (raw === 'all') return Object.keys(frameworks);
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}
