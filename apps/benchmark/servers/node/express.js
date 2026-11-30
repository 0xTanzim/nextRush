/**
 * Express 5 benchmark server — all scenarios.
 *
 * Fairness notes:
 * - Response bodies come from the shared payload module.
 * - Body parser is attached only to the POST route.
 * - Error-handling middleware (4-arg) fires only on error (no per-request cost).
 */

import express from 'express';
import { KEEP_ALIVE_TIMEOUT_MS, LISTEN_BACKLOG, LISTEN_HOST } from '../../config/constants.js';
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
  largePostResponse,
  mwHeaderValue,
  postUserResponse,
  searchResponse,
  userById,
} from '../_shared/payloads.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const PORT = parseInt(process.env.PORT || '8080', 10);
const app = express();
// Fairness: Express sends `X-Powered-By: Express` by default, extra header bytes
// no other server emits. Disable it so on-the-wire responses match (audit F-M01).
app.disable('x-powered-by');
// Fairness: Express also defaults to `etag: 'weak'`, which runs a SHA-1 over the
// FULL response body on every `res.json()` — work and header bytes no other
// server in this suite produces. Measured cost before disabling: -14% RPS on
// `/json` (18.4k -> 21.4k with it off) and -13.7% on `/large-json` (13.1k ->
// 15.2k), i.e. larger than the gap that separates mid-field frameworks, applied
// to every like-for-like scenario. Leaving it on while `x-powered-by` was
// disabled normalized the cheap default and kept the expensive one.
app.set('etag', false);
const jsonParser = express.json();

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

app.get('/search', (req, res) => {
  res.json(searchResponse(req.query.q, req.query.limit));
});

app.get('/api/v1/orgs/:orgId/teams/:teamId/members/:memberId', (req, res) => {
  res.json(deepRoute(req.params.orgId, req.params.teamId, req.params.memberId));
});

app.post('/users', jsonParser, (req, res) => {
  res.json(postUserResponse(req.body));
});

app.get('/send-object', (_req, res) => {
  res.json(SEND_OBJECT_BODY);
});

// Raised past Express's default 100kb limit — the scenario body is ~1.5MB
// by design so it never rides the boundary of a default.
const largeJsonParser = express.json({ limit: '5mb' });
app.post('/large-post', largeJsonParser, (req, res) => {
  res.json(largePostResponse(Array.isArray(req.body?.items) ? req.body.items.length : 0));
});

// Path-scoped so unrelated routes never pay serve-static's per-request
// fs.stat — matching how every other server in this suite scopes static
// serving (see the fairness note in nextrush-v3.js).
app.use('/static', express.static(join(__dirname, '..', '..', 'public', 'static')));

// 5-layer middleware stack — one header per layer, chained via next().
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

app.get('/empty', (_req, res) => {
  res.status(204).end();
});

// eslint-disable-next-line no-unused-vars -- Express identifies error middleware by 4 args.
app.use((_err, _req, res, _next) => {
  res.status(500).json(ERROR_BODY);
});

const server = app.listen({ port: PORT, host: LISTEN_HOST, backlog: LISTEN_BACKLOG }, () => {
  console.log(`Express server listening on http://${LISTEN_HOST}:${PORT}`);
});
server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
