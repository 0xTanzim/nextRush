export const FRAMEWORK_DEVIATIONS = Object.freeze({
  'raw-node': Object.freeze([
    Object.freeze({
      setting: 'Static file resolution',
      from: 'n/a — no static serving exists',
      to: 'exact-match on the single fixture path only',
      direction: 'favours',
      why: 'the baseline implements no traversal-safe resolver, so it does strictly less work than every framework in the static-file scenario, which is why that scenario is not like-for-like',
    }),
  ]),

  fastify: Object.freeze([
    Object.freeze({
      setting: 'Response schemas (`fast-json-stringify`)',
      from: 'recommended for production; schemas compile a specialised serializer',
      to: 'none declared — falls back to `JSON.stringify`',
      direction: 'costs',
      why: 'schema-compiled serialization is a capability no other server in this suite has, so enabling it would stop the serialization scenarios being like-for-like; the cost to Fastify is disclosed rather than hidden',
    }),
    Object.freeze({
      setting: 'keepAliveTimeout',
      from: '72000 ms',
      to: '5000 ms (Node\u2019s own default, used by all six servers)',
      direction: 'neutral',
      why: 'a 14x deeper idle-socket window is an uncontrolled variable; measured inert under sustained load (native 72 s: 16,953 RPS vs 5 s: 17,347 — inside noise) because sockets are never idle for 5 s while wrk is running',
    }),
    Object.freeze({
      setting: 'logger',
      from: 'pino, enabled',
      to: 'false (noop logger)',
      direction: 'favours',
      why: 'no server in this suite logs per request; with `logger: false` Fastify also skips per-request child-logger creation entirely',
    }),
    Object.freeze({
      setting: 'bodyLimit (large-post route only)',
      from: '1 MB',
      to: '5 MB',
      direction: 'neutral',
      why: 'the scenario body is ~1.5 MB by design, so every server raises its parser limit for that route rather than riding the boundary of a default',
    }),
  ]),

  hono: Object.freeze([
    Object.freeze({
      setting: 'JSON `Content-Type` value',
      from: '`application/json; charset=utf-8` (raw-node, fastify, koa, express)',
      to: '`application/json` (this framework\u2019s own default, RFC 8259)',
      direction: 'favours',
      affectsWire: true,
      why: 'measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs',
    }),
  ]),

  koa: Object.freeze([
    Object.freeze({
      setting: '`router.allowedMethods()`',
      from: 'commonly mounted',
      to: 'not mounted',
      direction: 'favours',
      why: 'it made Koa the only server answering a wrong-method request with 405 + `Allow`, so Koa alone paid a per-request layer for a behaviour no scenario exercises and no competitor provides',
    }),
    Object.freeze({
      setting: 'app.silent',
      from: 'false (errors logged to stderr)',
      to: 'true',
      direction: 'neutral',
      why: 'no server in this suite logs; Koa has no dedicated error-handler hook, so `/error` is answered by a route-scoped try/catch middleware and silencing the built-in handler removes the only logging left',
    }),
  ]),

  express: Object.freeze([
    Object.freeze({
      setting: 'etag',
      from: "'weak' — SHA-1 over the full response body on every res.json()",
      to: 'false',
      direction: 'favours',
      why: 'no other server computes a response hash; measured cost before disabling was -14% RPS on /json and -13.7% on /large-json, larger than the gaps separating mid-field frameworks',
    }),
    Object.freeze({
      setting: 'x-powered-by',
      from: 'enabled',
      to: 'disabled',
      direction: 'favours',
      why: 'extra response-header bytes no other server emits, which the header-set parity gate rejects',
    }),
  ]),

  'nextrush-v4': Object.freeze([
    Object.freeze({
      setting: 'JSON `Content-Type` value',
      from: '`application/json; charset=utf-8` (raw-node, fastify, koa, express)',
      to: '`application/json` (this framework\u2019s own default, RFC 8259)',
      direction: 'favours',
      affectsWire: true,
      why: 'measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs',
    }),
    Object.freeze({
      setting: 'Static serving registration',
      from: '`app.use()` middleware is the general form',
      to: 'registered as a router route',
      direction: 'favours',
      why: 'keeps the application middleware stack at one entry so `compose()` stays on its single-middleware fast path; fastify, hono and koa scope static per-route in this suite too, but Express uses `app.use(path, ...)` because that is its own idiomatic form',
    }),
    Object.freeze({
      setting: 'Diagnostic `/__elu-sample` route',
      from: 'n/a',
      to: 'mounted only when ENABLE_ELU_SAMPLE=1 (profiler mode)',
      direction: 'neutral',
      why: 'polled only by scripts/profile.js; disabled during throughput runs so the router trie carries zero extra routes',
    }),
    Object.freeze({
      setting: 'Per-request deadline and socket timeouts',
      from: 'raw `node:http` has no per-request deadline and leaves server timeouts at Node defaults',
      to: 'the adapter schedules a per-request deadline (effective value recorded in the report) and sets `server.timeout`, `requestTimeout` and `headersTimeout` itself',
      direction: 'costs',
      why: 'a production NextRush application gets this by default, so it stays on and its cost is disclosed instead of being switched off for the benchmark; a healthy run never reaches the deadline',
    }),
  ]),

  'nextrush-v4-class': Object.freeze([
    Object.freeze({
      setting: 'JSON `Content-Type` value',
      from: '`application/json; charset=utf-8` (raw-node, fastify, koa, express)',
      to: '`application/json` (this framework\u2019s own default, RFC 8259)',
      direction: 'favours',
      affectsWire: true,
      why: 'measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs',
    }),
    Object.freeze({
      setting: 'Static serving registration',
      from: '`app.use()` middleware is the general form',
      to: 'registered as a router route on `/static/*`',
      direction: 'favours',
      why: 'keeps the application middleware stack at one entry matching `nextrush-v4.js`, fastify, hono, and koa',
    }),
    Object.freeze({
      setting: 'Diagnostic `/__elu-sample` route',
      from: 'n/a',
      to: 'mounted only when ENABLE_ELU_SAMPLE=1 (profiler mode)',
      direction: 'neutral',
      why: 'polled only by scripts/profile.js; disabled during throughput runs so the router trie carries zero extra routes',
    }),
    Object.freeze({
      setting: 'Per-request deadline and socket timeouts',
      from: 'raw `node:http` has no per-request deadline and leaves server timeouts at Node defaults',
      to: 'the adapter schedules a per-request deadline (effective value recorded in the report) and sets `server.timeout`, `requestTimeout` and `headersTimeout` itself',
      direction: 'costs',
      why: 'a production NextRush application gets this by default, so it stays on and its cost is disclosed instead of being switched off for the benchmark; a healthy run never reaches the deadline',
    }),
  ]),

  'raw-bun': Object.freeze([
    Object.freeze({
      setting: 'Static file resolution, idleTimeout & body limits',
      from: 'n/a — no static middleware exists in bare Bun.serve; Bun default idleTimeout is 10 s and maxRequestBodySize is 128 MB',
      to: 'exact-match `/static/bench.txt` serving preloaded buffer; `idleTimeout: 5 s`, `maxRequestBodySize: 5 MB` (1 MB check on `/users`)',
      direction: 'favours',
      why: 'implements no traversal-safe static resolver so `static-file` is not like-for-like, while matching the 5 s idle-socket window and 1 MB / 5 MB body limits used across the suite',
    }),
    Object.freeze({
      setting: '1 MB body guard on /users',
      from: 'the body-parsing middleware of the framework counts the bytes it reads',
      to: 'the handler compares the `Content-Length` header with 1 MB; a chunked body without that header is bounded only by `maxRequestBodySize` (5 MB)',
      direction: 'favours',
      why: 'the guard keeps the 1 MB limit identical for the declared-length requests the benchmark sends at the cost of one header read, which is cheaper than counting streamed bytes; it does not enforce 1 MB on a chunked upload',
    }),
  ]),

  'nextrush-bun': Object.freeze([
    Object.freeze({
      setting: 'JSON `Content-Type` value',
      from: '`application/json; charset=utf-8` (raw-bun) and `application/json;charset=utf-8` (elysia-bun)',
      to: '`application/json` (this framework\u2019s own default, RFC 8259)',
      direction: 'favours',
      affectsWire: true,
      why: 'measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs',
    }),
    Object.freeze({
      setting: 'Static file serving, idleTimeout & maxRequestBodySize',
      from: 'default `maxRequestBodySize` is 1 MB on `@nextrush/adapter-bun`; Bun default `idleTimeout` is 10 s',
      to: '`idleTimeout: 5 s`, `maxRequestBodySize: 5 MB` globally with `json()` (1 MB) on `/users` and `json({ limit: "5mb" })` on `/large-post`; preloaded static buffer on `/static/bench.txt`',
      direction: 'neutral',
      why: 'matches Node’s 5 s idle-socket window and lets `/large-post` send ~1.5 MB while `/users` keeps the 1 MB default limit',
    }),
  ]),

  'hono-bun': Object.freeze([
    Object.freeze({
      setting: 'JSON `Content-Type` value',
      from: '`application/json; charset=utf-8` (raw-bun) and `application/json;charset=utf-8` (elysia-bun)',
      to: '`application/json` (this framework\u2019s own default, RFC 8259)',
      direction: 'favours',
      affectsWire: true,
      why: 'measured on the wire: 15 fewer response-header bytes per JSON response than the servers that append the charset. Parity treats the two values as equivalent JSON, so the gap is disclosed and the parity gate fails on any other unexplained header-byte difference. A throughput A/B could not resolve its effect: ten alternating raw-node pairs on this shared host ranged from 13k to 46k rps between identical runs',
    }),
    Object.freeze({
      setting: 'idleTimeout & body limit',
      from: 'Bun default `idleTimeout` is 10 s and `maxRequestBodySize` is 128 MB',
      to: '`idleTimeout: 5 s`, `maxRequestBodySize: 5 MB`, and 1 MB guard on `/users` (stock `c.json()` without extra header allocation)',
      direction: 'neutral',
      why: 'matches the suite’s 5 s idle-socket window and 1 MB / 5 MB body limits while keeping Hono’s native `c.json()` serializer',
    }),
    Object.freeze({
      setting: '1 MB body guard on /users',
      from: 'the body-parsing middleware of the framework counts the bytes it reads',
      to: 'the handler compares the `Content-Length` header with 1 MB; a chunked body without that header is bounded only by `maxRequestBodySize` (5 MB)',
      direction: 'favours',
      why: 'the guard keeps the 1 MB limit identical for the declared-length requests the benchmark sends at the cost of one header read, which is cheaper than counting streamed bytes; it does not enforce 1 MB on a chunked upload',
    }),
  ]),

  'elysia-bun': Object.freeze([
    Object.freeze({
      setting: 'JSON `Content-Type` value',
      from: '`application/json; charset=utf-8` (raw-bun)',
      to: '`application/json;charset=utf-8` (elysia\u2019s own default, no space)',
      direction: 'favours',
      affectsWire: true,
      why: 'measured on the wire: 1 fewer response-header byte per JSON response than raw-bun; disclosed so the header-byte parity gate has no unexplained difference left',
    }),
    Object.freeze({
      setting: 'idleTimeout & maxRequestBodySize',
      from: 'Bun default `idleTimeout` is 10 s and `maxRequestBodySize` is 128 MB',
      to: '`idleTimeout: 5 s`, `maxRequestBodySize: 5 MB` via `serve` options, and 1 MB guard on `/users`',
      direction: 'neutral',
      why: 'matches the suite’s 5 s idle-socket window and bounds request buffering comparably to `nextrush-bun`, `hono-bun`, and `raw-bun`',
    }),
    Object.freeze({
      setting: '1 MB body guard on /users',
      from: 'the body-parsing middleware of the framework counts the bytes it reads',
      to: 'the handler compares the `Content-Length` header with 1 MB; a chunked body without that header is bounded only by `maxRequestBodySize` (5 MB)',
      direction: 'favours',
      why: 'the guard keeps the 1 MB limit identical for the declared-length requests the benchmark sends at the cost of one header read, which is cheaper than counting streamed bytes; it does not enforce 1 MB on a chunked upload',
    }),
  ]),
});

export function wireDisclosedIds() {
  return new Set(
    Object.entries(FRAMEWORK_DEVIATIONS)
      .filter(([, deviations]) => deviations.some((deviation) => deviation.affectsWire === true))
      .map(([id]) => id)
  );
}

export function deviationsFor(frameworkId) {
  return FRAMEWORK_DEVIATIONS[frameworkId] ?? [];
}
