import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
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
const fastify = Fastify({ logger: false, keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS });

fastify.get('/', () => HELLO_WORLD);
fastify.get('/json', () => JSON_USER);
fastify.get('/large-json', () => LARGE_JSON);

fastify.get('/users/:id', (req) => userById(req.params.id));
fastify.get('/hp/:p0/:p1/:p2/:p3/:p4/:p5/:p6/:p7', (req) => ({
  p0: req.params.p0,
  p7: req.params.p7,
  count: 8,
}));
fastify.get('/users/🚀/বাংলা/:id', (req) => userById(req.params.id));

fastify.get('/headers', (req) => headersResponse(req.headers['x-request-id'], req.headers['user-agent']));
fastify.get('/search', (req) => searchResponse(req.query.q, req.query.limit));

fastify.post('/users', (req) => postUserResponse(req.body));

fastify.register(async (instance) => {
  for (const header of REALISTIC_MW_HEADERS) {
    instance.addHook('onRequest', (_req, reply, done) => {
      reply.header(header.name, mwHeaderValue(header));
      done();
    });
  }
  instance.get('/api/v1/tenants/:tenantId/orders/:orderId', (req) =>
    realisticApiResponse(
      req.params.tenantId,
      req.params.orderId,
      req.query.include,
      req.query.currency,
      Boolean(req.headers.authorization),
      req.headers['x-request-id']
    )
  );
});

fastify.register(fastifyStatic, {
  root: join(__dirname, '..', '..', '..', 'public'),
});

fastify.register(async (instance) => {
  for (const header of MIDDLEWARE_HEADERS) {
    instance.addHook('onRequest', (_req, reply, done) => {
      reply.header(header.name, mwHeaderValue(header));
      done();
    });
  }
  instance.get('/middleware', () => MIDDLEWARE_BODY);
});

fastify.get('/error', () => {
  throw new Error(ERROR_MESSAGE);
});

fastify.setErrorHandler((error, _req, reply) => {
  const status = typeof error?.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 500;
  reply.code(status).send(status === 413 ? { error: 'Payload Too Large' } : ERROR_BODY);
});

const start = async () => {
  await fastify.listen({ port: PORT, host: LISTEN_HOST, backlog: LISTEN_BACKLOG });
  console.log(`Fastify server listening on http://${LISTEN_HOST}:${PORT}`);
};
start();

const shutdown = async () => {
  await fastify.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
