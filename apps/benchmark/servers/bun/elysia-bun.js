import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Elysia } from 'elysia';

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
  headersResponse,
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

const app = new Elysia({
  serve: {
    idleTimeout: BUN_IDLE_TIMEOUT_S,
    maxRequestBodySize: MAX_LARGE_BODY_BYTES,
  },
})
  .onError(({ code, set }) => {
    if (code === 'NOT_FOUND') {
      set.status = 404;
      return { error: 'Not Found' };
    }
    set.status = 500;
    return ERROR_BODY;
  });

app.get('/', () => HELLO_WORLD);
app.get('/json', () => JSON_USER);
app.get('/large-json', () => LARGE_JSON);
app.get('/users/:id', ({ params }) => userById(params.id));
app.get('/hp/:p0/:p1/:p2/:p3/:p4/:p5/:p6/:p7', ({ params }) => ({
  p0: params.p0,
  p7: params.p7,
  count: 8,
}));
app.get('/users/🚀/বাংলা/:id', ({ params }) => userById(params.id));
app.get('/headers', ({ headers }) => headersResponse(headers['x-request-id'], headers['user-agent']));
app.get('/search', ({ query }) => searchResponse(query.q, query.limit));
app.get('/api/v1/orgs/:orgId/teams/:teamId/members/:memberId', ({ params }) =>
  deepRoute(params.orgId, params.teamId, params.memberId)
);
app.post('/users', ({ body, request, set }) => {
  const len = Number(request.headers.get('content-length') || '0');
  if (len > MAX_BODY_BYTES) {
    set.status = 413;
    return { error: 'Payload Too Large' };
  }
  return postUserResponse(body);
});
app.get('/send-object', () => SEND_OBJECT_BODY);
app.post('/large-post', ({ body }) => {
  const items = body?.items;
  return largePostResponse(Array.isArray(items) ? items.length : 0);
});
app.get('/static/bench.txt', () => new Response(STATIC_BENCH_BYTES, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
const middlewareHooks = MIDDLEWARE_HEADERS.map((header) => ({ set }) => {
  set.headers[header.name] = mwHeaderValue(header);
});
app.get('/middleware', { beforeHandle: middlewareHooks }, () => MIDDLEWARE_BODY);
app.get('/error', () => {
  throw new Error(ERROR_MESSAGE);
});
app.get('/empty', ({ set }) => {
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
