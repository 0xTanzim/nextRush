import {
  KEEP_ALIVE_TIMEOUT_MS,
  LISTEN_BACKLOG,
  LISTEN_HOST,
  MAX_BODY_BYTES,
  MAX_LARGE_BODY_BYTES,
} from '../../constants.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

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
  headersResponse,
  largePostResponse,
  mwHeaderValue,
  postUserResponse,
  searchResponse,
  userById,
} from '../_shared/payloads.js';

const STATIC_ROOT = fileURLToPath(new URL('../../../public', import.meta.url));

const PORT = parseInt(process.env.PORT || '8080', 10);
const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { ...JSON_HEADERS, 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const middlewareChain = MIDDLEWARE_HEADERS.map((header) => (req, res, next) => {
  res.setHeader(header.name, mwHeaderValue(header));
  next();
});

function runChain(chain, req, res, done) {
  let index = 0;
  const next = () => {
    const layer = chain[index++];
    if (layer) layer(req, res, next);
    else done();
  };
  next();
}

const server = createServer((req, res) => {
  const url = req.url;
  const method = req.method;

  if (method === 'GET') {
    if (url === '/') return void sendJson(res, 200, HELLO_WORLD);
    if (url === '/json') return void sendJson(res, 200, JSON_USER);
    if (url === '/large-json') return void sendJson(res, 200, LARGE_JSON);

    if (url === '/headers') {
      return void sendJson(res, 200, headersResponse(req.headers['x-request-id'], req.headers['user-agent']));
    }

    if (url === '/empty') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (url === '/middleware') {
      runChain(middlewareChain, req, res, () => sendJson(res, 200, MIDDLEWARE_BODY));
      return;
    }

    if (url === '/error') {
      try {
        throw new Error(ERROR_MESSAGE);
      } catch {
        sendJson(res, 500, ERROR_BODY);
      }
      return;
    }

    const unicodePrefix = '/users/%F0%9F%9A%80/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/';
    if (url.startsWith(unicodePrefix)) {
      return void sendJson(res, 200, userById(decodeURIComponent(url.slice(unicodePrefix.length))));
    }

    if (url.startsWith('/hp/')) {
      const parts = url.split('/');
      if (parts.length === 10) {
        return void sendJson(res, 200, { p0: parts[2], p7: parts[9], count: 8 });
      }
    }

    if (url.startsWith('/users/') && url.indexOf('/', 7) === -1) {
      return void sendJson(res, 200, userById(url.slice(7)));
    }

    if (url === '/send-object') {
      return void sendJson(res, 200, SEND_OBJECT_BODY);
    }

    if (url === '/static/bench.txt') {
      readFile(STATIC_ROOT + '/static/bench.txt')
        .then((data) => {
          res.writeHead(200, {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Length': data.length,
          });
          res.end(data);
        })
        .catch(() => {
          sendJson(res, 404, { error: 'Not Found' });
        });
      return;
    }

    if (url.startsWith('/search')) {
      const qIdx = url.indexOf('?');
      const params = qIdx !== -1 ? new URLSearchParams(url.slice(qIdx + 1)) : new URLSearchParams();
      return void sendJson(res, 200, searchResponse(params.get('q'), params.get('limit')));
    }

    if (url.startsWith('/api/v1/orgs/')) {
      const parts = url.split('/');
      if (parts.length === 9 && parts[5] === 'teams' && parts[7] === 'members') {
        return void sendJson(res, 200, deepRoute(parts[4], parts[6], parts[8]));
      }
    }
  }

  if (method === 'POST' && url === '/users') {
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        aborted = true;
        sendJson(res, 413, { error: 'Payload Too Large' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        sendJson(res, 200, postUserResponse(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON' });
      }
    });
    return;
  }

  if (method === 'POST' && url === '/large-post') {
    const chunks = [];
    let size = 0;
    let aborted = false;
    req.on('data', (chunk) => {
      if (aborted) return;
      size += chunk.length;
      if (size > MAX_LARGE_BODY_BYTES) {
        aborted = true;
        sendJson(res, 413, { error: 'Payload Too Large' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const items = parsed?.items;
        sendJson(res, 200, largePostResponse(Array.isArray(items) ? items.length : 0));
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON' });
      }
    });
    return;
  }

  sendJson(res, 404, { error: 'Not Found' });
});

server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
server.listen({ port: PORT, host: LISTEN_HOST, backlog: LISTEN_BACKLOG }, () => {
  console.log(`Raw Node.js server listening on http://${LISTEN_HOST}:${PORT}`);
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
