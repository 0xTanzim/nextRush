import { serve } from '@nextrush/adapter-deno';
import { json } from '@nextrush/body-parser';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';

import { LISTEN_HOST, MAX_BODY_BYTES } from '../../constants.js';
import {
  ERROR_BODY,
  ERROR_MESSAGE,
  HELLO_WORLD,
  JSON_USER,
  LARGE_JSON,
  MIDDLEWARE_BODY,
  MIDDLEWARE_HEADERS,
  REALISTIC_MW_HEADERS,
  headersResponse,
  mwHeaderValue,
  postUserResponse,
  realisticApiResponse,
  searchResponse,
  userById,
} from '../_shared/payloads.js';

const PORT = parseInt(Deno.env.get('PORT') || '8080', 10);
const router = createRouter();

router.get('/', (ctx) => ctx.json(HELLO_WORLD));
router.get('/json', (ctx) => ctx.json(JSON_USER));
router.get('/large-json', (ctx) => ctx.json(LARGE_JSON));
router.get('/users/:id', (ctx) => ctx.json(userById(ctx.params.id)));
router.get('/headers', (ctx) =>
  ctx.json(headersResponse(ctx.headers['x-request-id'], ctx.headers['user-agent']))
);
router.get('/search', (ctx) => ctx.json(searchResponse(ctx.query.q, ctx.query.limit)));
router.post('/users', json(), (ctx) => ctx.json(postUserResponse(ctx.body)));

const realisticHandlers = REALISTIC_MW_HEADERS.map((header) => (ctx) => {
  ctx.set(header.name, mwHeaderValue(header));
  return ctx.next();
});
router.get('/api/v1/tenants/:tenantId/orders/:orderId', ...realisticHandlers, (ctx) =>
  ctx.json(
    realisticApiResponse(
      ctx.params.tenantId,
      ctx.params.orderId,
      ctx.query.include,
      ctx.query.currency,
      Boolean(ctx.headers.authorization),
      ctx.headers['x-request-id']
    )
  )
);

const mwHandlers = MIDDLEWARE_HEADERS.map((header) => (ctx) => {
  ctx.set(header.name, mwHeaderValue(header));
  return ctx.next();
});
router.get('/middleware', ...mwHandlers, (ctx) => ctx.json(MIDDLEWARE_BODY));
router.get('/hp/:p0/:p1/:p2/:p3/:p4/:p5/:p6/:p7', (ctx) => ctx.json(ctx.params));
router.get('/error', () => {
  throw new Error(ERROR_MESSAGE);
});

const app = createApp({ router });
app.setErrorHandler((_err, ctx) => {
  ctx.status = 500;
  ctx.json(ERROR_BODY);
});

const server = await serve(app, {
  port: PORT,
  host: LISTEN_HOST,
  maxBodySize: MAX_BODY_BYTES,
});

Deno.addSignalListener('SIGTERM', async () => {
  await server.close();
  Deno.exit(0);
});
