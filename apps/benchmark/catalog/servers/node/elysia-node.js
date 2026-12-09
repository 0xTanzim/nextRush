import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Elysia } from 'elysia';
import { node } from '@elysia/node';

import { KEEP_ALIVE_TIMEOUT_MS, LISTEN_BACKLOG, LISTEN_HOST, MAX_BODY_BYTES } from '../../constants.js';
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

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATIC_BENCH_PATH = join(__dirname, '..', '..', '..', 'public', 'static', 'bench.txt');
const PORT = parseInt(process.env.PORT || '8080', 10);

const app = new Elysia({ adapter: node() }).onError(({ code, set }) => {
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
app.post('/users', ({ body, request, set }) => {
  const len = Number(request.headers.get('content-length') || '0');
  if (len > MAX_BODY_BYTES) {
    set.status = 413;
    return { error: 'Payload Too Large' };
  }
  return postUserResponse(body);
});
const realisticHooks = REALISTIC_MW_HEADERS.map((header) => ({ set }) => {
  set.headers[header.name] = mwHeaderValue(header);
});
app.get('/api/v1/tenants/:tenantId/orders/:orderId', { beforeHandle: realisticHooks }, ({ params, query, headers }) =>
  realisticApiResponse(
    params.tenantId,
    params.orderId,
    query.include,
    query.currency,
    Boolean(headers.authorization),
    headers['x-request-id']
  )
);
app.get('/static/bench.txt', async () => {
  const data = await readFile(STATIC_BENCH_PATH);
  return new Response(data, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
});
const middlewareHooks = MIDDLEWARE_HEADERS.map((header) => ({ set }) => {
  set.headers[header.name] = mwHeaderValue(header);
});
app.get('/middleware', { beforeHandle: middlewareHooks }, () => MIDDLEWARE_BODY);
app.get('/error', () => {
  throw new Error(ERROR_MESSAGE);
});
if (process.env.ENABLE_ELU_SAMPLE === '1') {
  app.get('/__elu-sample', () => performance.eventLoopUtilization());
}

app.listen({ port: PORT, hostname: LISTEN_HOST, node: { backlog: LISTEN_BACKLOG } }, (server) => {
  const nodeServer = server?.node?.server ?? server;
  if (nodeServer && typeof nodeServer === 'object' && 'keepAliveTimeout' in nodeServer) {
    nodeServer.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  }
  console.log(`Elysia (Node) server listening on http://${LISTEN_HOST}:${PORT}`);
});

const shutdown = async () => {
  await app.stop();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
