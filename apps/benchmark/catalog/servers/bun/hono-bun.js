import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';

import {
  BUN_IDLE_TIMEOUT_S,
  LISTEN_HOST,
  MAX_BODY_BYTES,
} from '../../constants.js';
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
const PUBLIC_DIR = fileURLToPath(new URL('../../../public/static', import.meta.url));
const STATIC_BENCH_BYTES = existsSync(join(PUBLIC_DIR, 'bench.txt'))
  ? readFileSync(join(PUBLIC_DIR, 'bench.txt'))
  : Buffer.from('benchmark static file\n');

const app = new Hono();
const jsonRes = (c, obj, status = 200) => c.json(obj, status);

app.get('/', (c) => jsonRes(c, HELLO_WORLD));
app.get('/json', (c) => jsonRes(c, JSON_USER));
app.get('/large-json', (c) => jsonRes(c, LARGE_JSON));
app.get('/users/:id', (c) => jsonRes(c, userById(c.req.param('id'))));
app.get('/hp/:p0/:p1/:p2/:p3/:p4/:p5/:p6/:p7', (c) =>
  jsonRes(c, { p0: c.req.param('p0'), p7: c.req.param('p7'), count: 8 })
);
app.get('/users/🚀/বাংলা/:id', (c) => jsonRes(c, userById(c.req.param('id'))));
app.get('/headers', (c) => jsonRes(c, headersResponse(c.req.header('x-request-id'), c.req.header('user-agent'))));
app.get('/search', (c) => jsonRes(c, searchResponse(c.req.query('q'), c.req.query('limit'))));
app.post('/users', async (c) => {
  const len = Number(c.req.header('content-length') || '0');
  if (len > MAX_BODY_BYTES) return jsonRes(c, { error: 'Payload Too Large' }, 413);
  return jsonRes(c, postUserResponse(await c.req.json()));
});
for (const header of REALISTIC_MW_HEADERS) {
  app.use('/api/v1/tenants/:tenantId/orders/:orderId', (c, next) => {
    c.header(header.name, mwHeaderValue(header));
    return next();
  });
}
app.get('/api/v1/tenants/:tenantId/orders/:orderId', (c) =>
  jsonRes(
    c,
    realisticApiResponse(
      c.req.param('tenantId'),
      c.req.param('orderId'),
      c.req.query('include'),
      c.req.query('currency'),
      Boolean(c.req.header('authorization')),
      c.req.header('x-request-id')
    )
  )
);
app.get('/static/bench.txt', (c) => c.body(STATIC_BENCH_BYTES, 200, { 'Content-Type': 'text/plain; charset=utf-8' }));

for (const header of MIDDLEWARE_HEADERS) {
  app.use('/middleware', (c, next) => {
    c.header(header.name, mwHeaderValue(header));
    return next();
  });
}
app.get('/middleware', (c) => jsonRes(c, MIDDLEWARE_BODY));
app.get('/error', () => {
  throw new Error(ERROR_MESSAGE);
});
app.onError((_err, c) => jsonRes(c, ERROR_BODY, 500));

const server = Bun.serve({
  port: PORT,
  hostname: LISTEN_HOST,
  idleTimeout: BUN_IDLE_TIMEOUT_S,
  maxRequestBodySize: MAX_BODY_BYTES,
  fetch: app.fetch,
});
console.log(`Hono (Bun) server listening on http://${LISTEN_HOST}:${PORT}`);

const shutdown = () => {
  server.stop(true);
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
