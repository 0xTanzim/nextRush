import { SCENARIOS } from './scenarios.js';

export const IDIOMATIC_SCENARIOS = Object.freeze(SCENARIOS.filter((scenario) => !scenario.identicalOutput).map((scenario) => scenario.id));

export const STATIC_ACCESS = Object.freeze({
  PER_REQUEST_FS: 'per-request-fs',
  PRELOADED: 'preloaded-buffer',
});

const entry = (fields) => Object.freeze({ middlewareLayers: 5, ...fields });

export const WORK_MANIFEST = Object.freeze({
  'raw-node': entry({
    'middleware-stack': 'hand-written next() chain of 5 functions, each setting one header',
    'error-handling': 'local try/catch around the throwing call; no error pipeline exists',
    'static-file': 'exact-match on the single fixture path, read with fs.readFile; no traversal-safe resolver',
    staticAccess: STATIC_ACCESS.PER_REQUEST_FS,
  }),
  'nextrush-node': entry({
    'middleware-stack': '5 route-level handlers chained on the route, each setting one header',
    'error-handling': 'app.setErrorHandler',
    'static-file': '`@nextrush/static` createSendFile mounted as a router route, with traversal and dotfile checks',
    staticAccess: STATIC_ACCESS.PER_REQUEST_FS,
  }),
  'nextrush-node-class': entry({
    'middleware-stack': '5 header interceptors applied to the route through the class decorator pipeline',
    'error-handling': 'app.setErrorHandler',
    'static-file': '`@nextrush/static` createSendFile mounted as a router route, with traversal and dotfile checks',
    staticAccess: STATIC_ACCESS.PER_REQUEST_FS,
  }),
  'nestjs-node': entry({
    'middleware-stack': '5 NestJS interceptors applied via @UseInterceptors on the /middleware route',
    'error-handling': 'custom NestJS exception filter returning 500 JSON',
    'static-file': 'route reading the fixture via fs.readFile on @nestjs/platform-node',
    staticAccess: STATIC_ACCESS.PER_REQUEST_FS,
  }),
  'elysia-node': entry({
    'middleware-stack': '5 beforeHandle hooks on the /middleware route, each setting one header',
    'error-handling': 'onError lifecycle hook',
    'static-file': 'route reading the fixture via fs.readFile on @elysia/node',
    staticAccess: STATIC_ACCESS.PER_REQUEST_FS,
  }),
  fastify: entry({
    'middleware-stack': '5 onRequest hooks scoped to the /middleware route',
    'error-handling': 'setErrorHandler',
    'static-file': '`@fastify/static`',
    staticAccess: STATIC_ACCESS.PER_REQUEST_FS,
  }),
  hono: entry({
    'middleware-stack': '5 app.use(\'/middleware\') layers, each calling next()',
    'error-handling': 'app.onError handler',
    'static-file': '`serveStatic` from @hono/node-server',
    staticAccess: STATIC_ACCESS.PER_REQUEST_FS,
  }),
  koa: entry({
    'middleware-stack': '5 router middleware functions on the route, each calling next()',
    'error-handling': 'route-scoped try/catch middleware; Koa has no error-handler hook, and app.silent is set',
    'static-file': '`koa-static` mounted on the route',
    staticAccess: STATIC_ACCESS.PER_REQUEST_FS,
  }),
  express: entry({
    'middleware-stack': '5 route-level middleware functions, each calling next()',
    'error-handling': 'four-argument error middleware',
    'static-file': '`express.static` mounted on /static',
    staticAccess: STATIC_ACCESS.PER_REQUEST_FS,
  }),
  'raw-bun': entry({
    'middleware-stack': 'hand-written chain of 5 functions, each setting one header',
    'error-handling': 'local try/catch around the throwing call; no error pipeline exists',
    'static-file': 'exact-match on the single fixture path, serving a buffer loaded once at startup',
    staticAccess: STATIC_ACCESS.PRELOADED,
  }),
  'nextrush-bun': entry({
    'middleware-stack': '5 route-level handlers chained on the route, each setting one header',
    'error-handling': 'app.setErrorHandler',
    'static-file': 'route serving a buffer loaded once at startup; @nextrush/static is not exercised',
    staticAccess: STATIC_ACCESS.PRELOADED,
  }),
  'nextrush-bun-class': entry({
    'middleware-stack': '5 header interceptors applied through the @nextrush/class decorator pipeline on Bun',
    'error-handling': 'app.setErrorHandler',
    'static-file': 'route serving a buffer loaded once at startup; @nextrush/static is not exercised',
    staticAccess: STATIC_ACCESS.PRELOADED,
  }),
  'hono-bun': entry({
    'middleware-stack': '5 app.use(\'/middleware\') layers, each calling next()',
    'error-handling': 'app.onError handler',
    'static-file': 'route serving a buffer loaded once at startup; serveStatic is not exercised',
    staticAccess: STATIC_ACCESS.PRELOADED,
  }),
  'elysia-bun': entry({
    'middleware-stack': '5 beforeHandle hooks on the /middleware route, each setting one header',
    'error-handling': 'onError lifecycle hook',
    'static-file': 'route serving a buffer loaded once at startup; no static plugin is exercised',
    staticAccess: STATIC_ACCESS.PRELOADED,
  }),
});
