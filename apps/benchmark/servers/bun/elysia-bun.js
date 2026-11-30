/**
 * Elysia benchmark server on Bun.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Elysia } from 'elysia';

import { LISTEN_HOST } from '../../config/constants.js';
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

const app = new Elysia()
  .onError(({ code, set }) => {
    if (code === 'NOT_FOUND') {
      set.status = 404;
      return { error: 'Not Found' };
    }
    set.status = 500;
    return ERROR_BODY;
  });

const getAndHead = (path, handler) => app.get(path, handler).head(path, handler);

getAndHead('/', () => HELLO_WORLD);
getAndHead('/json', () => JSON_USER);
getAndHead('/large-json', () => LARGE_JSON);
getAndHead('/users/:id', ({ params }) => userById(params.id));
getAndHead('/hp/:p0/:p1/:p2/:p3/:p4/:p5/:p6/:p7', ({ params }) => ({
  p0: params.p0,
  p7: params.p7,
  count: 8,
}));
getAndHead('/users/🚀/বাংলা/:id', ({ params }) => userById(params.id));
getAndHead('/search', ({ query }) => searchResponse(query.q, query.limit));
getAndHead('/api/v1/orgs/:orgId/teams/:teamId/members/:memberId', ({ params }) =>
  deepRoute(params.orgId, params.teamId, params.memberId)
);
app.post('/users', ({ body }) => postUserResponse(body));
getAndHead('/send-object', () => SEND_OBJECT_BODY);
app.post('/large-post', ({ body }) => {
  const items = body?.items;
  return largePostResponse(Array.isArray(items) ? items.length : 0);
});
getAndHead('/static/bench.txt', () => new Response(STATIC_BENCH_BYTES, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
getAndHead('/middleware', ({ set }) => {
  for (const header of MIDDLEWARE_HEADERS) {
    set.headers[header.name] = mwHeaderValue(header);
  }
  return MIDDLEWARE_BODY;
});
getAndHead('/error', () => {
  throw new Error(ERROR_MESSAGE);
});
getAndHead('/empty', ({ set }) => {
  set.status = 204;
  return '';
});
app.listen({ port: PORT, hostname: LISTEN_HOST });

console.log(`Elysia (Bun) server listening on http://${LISTEN_HOST}:${PORT}`);

const shutdown = () => {
  app.stop();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
