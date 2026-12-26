import express from 'express';
import { KEEP_ALIVE_TIMEOUT_MS, LISTEN_BACKLOG, LISTEN_HOST, MAX_BODY_BYTES } from '../../constants.js';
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
  REALISTIC_MW_HEADERS,
  headersResponse,
  mwHeaderValue,
  postUserResponse,
  realisticApiResponse,
  searchResponse,
  userById,
} from '../_shared/payloads.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const PORT = parseInt(process.env.PORT || '8080', 10);
const app = express();
app.disable('x-powered-by');
app.set('etag', false);
const jsonParser = express.json({ limit: MAX_BODY_BYTES });

app.get('/', (_req, res) => {
  res.json(HELLO_WORLD);
});
app.get('/json', (_req, res) => {
  res.json(JSON_USER);
});
app.get('/large-json', (_req, res) => {
  res.json(LARGE_JSON);
});

app.get('/users/:id', (req, res) => {
  res.json(userById(req.params.id));
});
app.get('/hp/:p0/:p1/:p2/:p3/:p4/:p5/:p6/:p7', (req, res) => {
  res.json({ p0: req.params.p0, p7: req.params.p7, count: 8 });
});
app.get('/users/%F0%9F%9A%80/%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE/:id', (req, res) => {
  res.json(userById(req.params.id));
});

app.get('/headers', (req, res) => {
  res.json(headersResponse(req.get('x-request-id'), req.get('user-agent')));
});

app.get('/search', (req, res) => {
  res.json(searchResponse(req.query.q, req.query.limit));
});

app.post('/users', jsonParser, (req, res) => {
  res.json(postUserResponse(req.body));
});

const realisticMiddleware = REALISTIC_MW_HEADERS.map((header) => (_req, res, next) => {
  res.set(header.name, mwHeaderValue(header));
  next();
});
app.get('/api/v1/tenants/:tenantId/orders/:orderId', ...realisticMiddleware, (req, res) => {
  res.json(
    realisticApiResponse(
      req.params.tenantId,
      req.params.orderId,
      req.query.include,
      req.query.currency,
      Boolean(req.get('authorization')),
      req.get('x-request-id')
    )
  );
});

app.use('/static', express.static(join(__dirname, '..', '..', '..', 'public', 'static')));

const middleware = MIDDLEWARE_HEADERS.map((header) => (_req, res, next) => {
  res.set(header.name, mwHeaderValue(header));
  next();
});
app.get('/middleware', ...middleware, (_req, res) => {
  res.json(MIDDLEWARE_BODY);
});

app.get('/error', () => {
  throw new Error(ERROR_MESSAGE);
});

// eslint-disable-next-line no-unused-vars -- Express identifies error middleware by 4 args.
app.use((err, _req, res, _next) => {
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
  res.status(status).json(status === 413 ? { error: 'Payload Too Large' } : ERROR_BODY);
});

const server = app.listen({ port: PORT, host: LISTEN_HOST, backlog: LISTEN_BACKLOG }, () => {
  console.log(`Express server listening on http://${LISTEN_HOST}:${PORT}`);
});
server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
