/**
 * Raw Bun HTTP server — zero-framework baseline for Bun benchmarks.
 *
 * Serves every benchmark scenario using only `Bun.serve()`. Overhead above
 * this server measures framework overhead on Bun.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BUN_IDLE_TIMEOUT_S,
  LISTEN_HOST,
  MAX_BODY_BYTES,
  MAX_LARGE_BODY_BYTES,
} from '../../config/constants.js';
import {
  ERROR_BODY,
  ERROR_MESSAGE,
  HELLO_WORLD,
  JSON_USER,
  LARGE_JSON,
  MIDDLEWARE_BODY,
  MIDDLEWARE_HEADERS,
  SEND_OBJECT_BODY,
  deepRoute,
  largePostResponse,
  mwHeaderValue,
  postUserResponse,
  searchResponse,
  userById,
} from '../_shared/payloads.js';

const PORT = parseInt(process.env.PORT || '8080', 10);
const PUBLIC_DIR = fileURLToPath(new URL('../../public/static', import.meta.url));
const STATIC_BENCH_BYTES = existsSync(join(PUBLIC_DIR, 'bench.txt'))
  ? readFileSync(join(PUBLIC_DIR, 'bench.txt'))
  : Buffer.from('benchmark static file\n');

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

function jsonResponse(data, status = 200, extraHeaders = null) {
  const headers = extraHeaders ? { ...JSON_HEADERS, ...extraHeaders } : JSON_HEADERS;
  return new Response(JSON.stringify(data), { status, headers });
}

const middlewareChain = MIDDLEWARE_HEADERS.map((header) => (headers, next) => {
  headers[header.name] = mwHeaderValue(header);
  return next();
});

function runChain(chain, headers, done) {
  let index = 0;
  const next = () => {
    const layer = chain[index++];
    if (layer) return layer(headers, next);
    return done();
  };
  return next();
}

const UNICODE_PREFIX = '/users/%F0%9F%9A%80/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/';

const server = Bun.serve({
  port: PORT,
  hostname: LISTEN_HOST,
  idleTimeout: BUN_IDLE_TIMEOUT_S,
  maxRequestBodySize: MAX_LARGE_BODY_BYTES,
  async fetch(req) {
    const method = req.method;
    const rawUrl = req.url;
    const pathStart = rawUrl.indexOf('/', rawUrl.indexOf('://') + 3);
    const queryStart = rawUrl.indexOf('?', pathStart);
    const path = queryStart === -1 ? rawUrl.slice(pathStart) : rawUrl.slice(pathStart, queryStart);

    if (method === 'GET') {
      if (path === '/') return jsonResponse(HELLO_WORLD);
      if (path === '/json') return jsonResponse(JSON_USER);
      if (path === '/large-json') return jsonResponse(LARGE_JSON);
      if (path === '/send-object') return jsonResponse(SEND_OBJECT_BODY);
      if (path === '/empty') return new Response(null, { status: 204 });
      if (path === '/static/bench.txt') {
        return new Response(STATIC_BENCH_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      if (path === '/middleware') {
        const headers = {};
        return runChain(middlewareChain, headers, () => jsonResponse(MIDDLEWARE_BODY, 200, headers));
      }
      if (path === '/error') {
        try {
          throw new Error(ERROR_MESSAGE);
        } catch {
          return jsonResponse(ERROR_BODY, 500);
        }
      }
      if (path === '/search') {
        const params = new URLSearchParams(queryStart === -1 ? '' : rawUrl.slice(queryStart + 1));
        return jsonResponse(searchResponse(params.get('q'), params.get('limit')));
      }
      if (path.startsWith(UNICODE_PREFIX)) {
        const id = decodeURIComponent(path.slice(UNICODE_PREFIX.length));
        if (id && !id.includes('/')) return jsonResponse(userById(id));
      }
      if (path.startsWith('/users/')) {
        const id = path.slice('/users/'.length);
        if (id && !id.includes('/')) return jsonResponse(userById(id));
      }
      if (path.startsWith('/hp/')) {
        const parts = path.slice('/hp/'.length).split('/');
        if (parts.length === 8 && parts.every(Boolean)) {
          return jsonResponse({ p0: parts[0], p7: parts[7], count: 8 });
        }
      }
      if (path.startsWith('/api/v1/orgs/')) {
        const parts = path.slice('/api/v1/orgs/'.length).split('/');
        if (parts.length === 5 && parts[1] === 'teams' && parts[3] === 'members') {
          return jsonResponse(deepRoute(parts[0], parts[2], parts[4]));
        }
      }
      return jsonResponse({ error: 'Not Found' }, 404);
    }

    if (method === 'POST' && path === '/users') {
      const len = Number(req.headers.get('content-length') || '0');
      if (len > MAX_BODY_BYTES) return jsonResponse({ error: 'Payload Too Large' }, 413);
      try {
        const text = await req.text();
        if (Buffer.byteLength(text) > MAX_BODY_BYTES) {
          return jsonResponse({ error: 'Payload Too Large' }, 413);
        }
        return jsonResponse(postUserResponse(JSON.parse(text)));
      } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
      }
    }

    if (method === 'POST' && path === '/large-post') {
      try {
        const parsed = await req.json();
        const items = parsed?.items;
        return jsonResponse(largePostResponse(Array.isArray(items) ? items.length : 0));
      } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
      }
    }

    return jsonResponse({ error: 'Not Found' }, 404);
  },
});

console.log(`Raw Bun server listening on http://${LISTEN_HOST}:${PORT}`);

const shutdown = () => {
  server.stop(true);
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
