import { createAdaptorServer } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { fileURLToPath } from 'node:url';

import { KEEP_ALIVE_TIMEOUT_MS, LISTEN_BACKLOG, LISTEN_HOST } from '../../config/constants.js';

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

app.get('/api/v1/orgs/:orgId/teams/:teamId/members/:memberId', (c) =>
  jsonRes(c, deepRoute(c.req.param('orgId'), c.req.param('teamId'), c.req.param('memberId')))
);

app.post('/users', async (c) => jsonRes(c, postUserResponse(await c.req.json())));

app.get('/send-object', (c) => jsonRes(c, SEND_OBJECT_BODY));

app.post('/large-post', async (c) => {
  const body = await c.req.json();
  const items = body?.items;
  return jsonRes(c, largePostResponse(Array.isArray(items) ? items.length : 0));
});

app.use('/static/*', serveStatic({ root: fileURLToPath(new URL('../../public', import.meta.url)) }));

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

app.get('/empty', (c) => c.newResponse(null, 204));

app.onError((_err, c) => jsonRes(c, ERROR_BODY, 500));

const server = createAdaptorServer({ fetch: app.fetch });
server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
server.listen({ port: PORT, host: LISTEN_HOST, backlog: LISTEN_BACKLOG }, () => {
  console.log(`Hono server listening on http://${LISTEN_HOST}:${PORT}`);
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
