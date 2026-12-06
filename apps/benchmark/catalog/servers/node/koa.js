import Koa from 'koa';
import bodyParser from 'koa-bodyparser';
import Router from 'koa-router';
import serve from 'koa-static';
import { KEEP_ALIVE_TIMEOUT_MS, LISTEN_BACKLOG, LISTEN_HOST } from '../../constants.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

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

const __dirname = dirname(fileURLToPath(import.meta.url));

const PORT = parseInt(process.env.PORT || '8080', 10);
const app = new Koa();
app.silent = true;
const router = new Router();

const jsonBodyParser = bodyParser({ enableTypes: ['json'] });

router.get('/', (ctx) => {
  ctx.body = HELLO_WORLD;
});
router.get('/json', (ctx) => {
  ctx.body = JSON_USER;
});
router.get('/large-json', (ctx) => {
  ctx.body = LARGE_JSON;
});

router.get('/users/:id', (ctx) => {
  ctx.body = userById(ctx.params.id);
});
router.get('/hp/:p0/:p1/:p2/:p3/:p4/:p5/:p6/:p7', (ctx) => {
  ctx.body = { p0: ctx.params.p0, p7: ctx.params.p7, count: 8 };
});
router.get('/users/%F0%9F%9A%80/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/:id', (ctx) => {
  ctx.body = userById(decodeURIComponent(ctx.params.id));
});

router.get('/headers', (ctx) => {
  ctx.body = headersResponse(ctx.get('x-request-id'), ctx.get('user-agent'));
});

router.get('/search', (ctx) => {
  ctx.body = searchResponse(ctx.query.q, ctx.query.limit);
});

router.get('/api/v1/orgs/:orgId/teams/:teamId/members/:memberId', (ctx) => {
  ctx.body = deepRoute(ctx.params.orgId, ctx.params.teamId, ctx.params.memberId);
});

router.post('/users', jsonBodyParser, (ctx) => {
  ctx.body = postUserResponse(ctx.request.body);
});

router.get('/send-object', (ctx) => {
  ctx.body = SEND_OBJECT_BODY;
});

const largeJsonParser = bodyParser({ enableTypes: ['json'], jsonLimit: '5mb' });
router.post('/large-post', largeJsonParser, (ctx) => {
  const items = ctx.request.body?.items;
  ctx.body = largePostResponse(Array.isArray(items) ? items.length : 0);
});

const middleware = MIDDLEWARE_HEADERS.map((header) => (ctx, next) => {
  ctx.set(header.name, mwHeaderValue(header));
  return next();
});
router.get('/middleware', ...middleware, (ctx) => {
  ctx.body = MIDDLEWARE_BODY;
});

const errorBoundary = async (ctx, next) => {
  try {
    await next();
  } catch {
    ctx.status = 500;
    ctx.body = ERROR_BODY;
  }
};
router.get('/error', errorBoundary, () => {
  throw new Error(ERROR_MESSAGE);
});

router.get('/empty', (ctx) => {
  ctx.status = 204;
});

const staticServe = serve(join(__dirname, '..', '..', '..', 'public'), { defer: false });
router.get('/static/*filepath', staticServe);

app.use(router.routes());

const server = app.listen({ port: PORT, host: LISTEN_HOST, backlog: LISTEN_BACKLOG }, () => {
  console.log(`Koa server listening on http://${LISTEN_HOST}:${PORT}`);
});
server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
