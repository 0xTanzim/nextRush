import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { json } from '@nextrush/body-parser';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { serve } from '@nextrush/adapter-bun';

import { BUN_IDLE_TIMEOUT_S, LISTEN_HOST, MAX_LARGE_BODY_BYTES } from '../../config/constants.js';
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

const router = createRouter();

router.get('/', (ctx) => ctx.json(HELLO_WORLD));
router.get('/json', (ctx) => ctx.json(JSON_USER));
router.get('/large-json', (ctx) => ctx.json(LARGE_JSON));
router.get('/users/:id', (ctx) => ctx.json(userById(ctx.params.id)));
router.get('/hp/:p0/:p1/:p2/:p3/:p4/:p5/:p6/:p7', (ctx) =>
  ctx.json({ p0: ctx.params.p0, p7: ctx.params.p7, count: 8 })
);
router.get('/users/🚀/বাংলা/:id', (ctx) => ctx.json(userById(ctx.params.id)));

router.get('/headers', (ctx) =>
  ctx.json(headersResponse(ctx.headers['x-request-id'], ctx.headers['user-agent']))
);

router.get('/search', (ctx) => ctx.json(searchResponse(ctx.query.q, ctx.query.limit)));
router.get('/api/v1/orgs/:orgId/teams/:teamId/members/:memberId', (ctx) =>
  ctx.json(deepRoute(ctx.params.orgId, ctx.params.teamId, ctx.params.memberId))
);

router.post('/users', json(), (ctx) => ctx.json(postUserResponse(ctx.body)));

router.get('/send-object', (ctx) => ctx.json(SEND_OBJECT_BODY));

router.post('/large-post', json({ limit: '5mb' }), (ctx) => {
  const items = ctx.body?.items;
  return ctx.json(largePostResponse(Array.isArray(items) ? items.length : 0));
});

router.get('/static/bench.txt', (ctx) => {
  ctx.set('Content-Type', 'text/plain; charset=utf-8');
  return ctx.send(STATIC_BENCH_BYTES);
});

const mwHandlers = MIDDLEWARE_HEADERS.map((header) => (ctx) => {
  ctx.set(header.name, mwHeaderValue(header));
  return ctx.next();
});
router.get('/middleware', ...mwHandlers, (ctx) => ctx.json(MIDDLEWARE_BODY));

router.get('/error', () => {
  throw new Error(ERROR_MESSAGE);
});

router.get('/empty', (ctx) => {
  ctx.status = 204;
  ctx.send();
});

const app = createApp({
  router,
  onError: (_err, ctx) => {
    ctx.status = 500;
    ctx.json(ERROR_BODY);
  },
});

const server = await serve(app, {
  port: PORT,
  host: LISTEN_HOST,
  idleTimeout: BUN_IDLE_TIMEOUT_S,
  maxRequestBodySize: MAX_LARGE_BODY_BYTES,
});
console.log(`NextRush (Bun) server listening on http://${LISTEN_HOST}:${PORT}`);

const shutdown = async () => {
  await server.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
