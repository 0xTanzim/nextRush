import { serve } from '@nextrush/adapter-node';
import { json } from '@nextrush/body-parser';
import { createApp } from '@nextrush/core';
import { createRouter } from '@nextrush/router';
import { createSendFile } from '@nextrush/static';
import { fileURLToPath } from 'node:url';

import { KEEP_ALIVE_TIMEOUT_MS, LISTEN_HOST } from '../../constants.js';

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

const PORT = parseInt(process.env.PORT || '8080', 10);

const app = createApp();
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

router.post('/users', json(), (ctx) => ctx.json(postUserResponse(ctx.body)));

const realisticMiddleware = REALISTIC_MW_HEADERS.map((header) => (ctx) => {
  ctx.set(header.name, mwHeaderValue(header));
  return ctx.next();
});
router.get('/api/v1/tenants/:tenantId/orders/:orderId', ...realisticMiddleware, (ctx) =>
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

const middleware = MIDDLEWARE_HEADERS.map((header) => (ctx) => {
  ctx.set(header.name, mwHeaderValue(header));
  return ctx.next();
});
router.get('/middleware', ...middleware, (ctx) => ctx.json(MIDDLEWARE_BODY));

router.get('/error', () => {
  throw new Error(ERROR_MESSAGE);
});


app.setErrorHandler((err, ctx) => {
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
  ctx.status = status;
  ctx.json(status === 413 ? { error: 'Payload Too Large' } : ERROR_BODY);
});

const sendStaticFile = createSendFile({
  root: fileURLToPath(new URL('../../../public/static', import.meta.url)),
});
router.get('/static/*', async (ctx) => {
  const served = await sendStaticFile(ctx, ctx.params['*'] ?? '');
  if (!served) {
    ctx.status = 404;
    ctx.json({ error: 'Not Found' });
  }
});

app.route('/', router);

let serverInstance;
(async () => {
  serverInstance = await serve(app, { port: PORT, host: LISTEN_HOST, keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS });
  console.log(`NextRush (Node) listening on http://${LISTEN_HOST}:${PORT}`);
})();

const shutdown = async () => {
  if (serverInstance) await serverInstance.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
