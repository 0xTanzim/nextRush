export const KNOWN_LIMITATIONS = Object.freeze([
  Object.freeze({
    id: 'linear-route-matching',
    text:
      'Express and Koa match routes linearly in registration order. Every server registers the same routes in a fixed order that is not randomized or equalised, and `/middleware`, `/error`, `/empty` and `/static` come last, so scenarios on those paths include a longer scan for linear routers than for tree or radix routers.',
  }),
  Object.freeze({
    id: 'json-content-type-charset',
    text:
      'Frameworks that default to `application/json` (NextRush, Hono) send a Content-Type 15 bytes shorter than `application/json; charset=utf-8` (raw, Fastify, Koa, Express), and Elysia differs by one byte. Express and Koa cannot drop the charset, and adding it to the others would penalize them, so each difference is disclosed (`affectsWire`) and the wire-size parity gate fails on any undisclosed header-size difference. A throughput effect was not measurable above run-to-run noise.',
  }),
  Object.freeze({
    id: 'unequal-body-parsers',
    text:
      'The body-parsing scenarios (`query-string`, `post-json`, `large-post`) use each framework\'s own parser, and the parsers do unequal work. They stay in the headline; the equal-work sensitivity table shows whether the ordering depends on them.',
  }),
]);
