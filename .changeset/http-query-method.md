---
'@nextrush/types': minor
'@nextrush/router': minor
'@nextrush/core': minor
'@nextrush/class': minor
'@nextrush/cors': minor
'@nextrush/csrf': minor
'@nextrush/body-parser': minor
'@nextrush/openapi': minor
'@nextrush/adapter-serverless': patch
'nextrush': minor
---

Add first-class support for the HTTP `QUERY` method (RFC 10008): a safe, idempotent, cacheable request that carries its query in the body.

```ts
import { createApp, acceptQuery } from 'nextrush';

const app = createApp();

app.query('/search', acceptQuery(['application/json']), (ctx) => ctx.json({ filter: ctx.body }));
```

- `@nextrush/types`: `'QUERY'` joins `HttpMethod`, `CommonHttpMethod`, and `HTTP_METHODS`; `Router.query()` and `RouteMetadata.acceptQuery` are new.
- `@nextrush/router`: `router.query()`, `acceptQuery()` (`415` plus `Accept-Query` on a mismatched `Content-Type`), `Accept-Query` on `OPTIONS` and `405`, `QUERY` in `router.all()` and `307`/`308` redirects. Parametric `QUERY` routes dispatch through the DOD table. `HEAD` is never auto-registered for `QUERY`.
- `@nextrush/core`: `app.query()`.
- `@nextrush/class` and `nextrush/class`: `@HttpQuery()` and `@AcceptQuery()`. `@Query()` stays the URL query-string parameter decorator.
- `@nextrush/cors`: `QUERY` is in the default `methods`, so browser preflights succeed.
- `@nextrush/csrf`: `QUERY` is in the default `ignoredMethods` (safe method). Pass `ignoredMethods` to enforce tokens on `QUERY`.
- `@nextrush/openapi`: documents containing a `QUERY` route are emitted as OpenAPI `3.2.0`; other documents stay `3.1.0`. The new `openapiVersion` option throws when `'3.1.0'` is forced on a router with `QUERY` routes.
- `@nextrush/adapter-serverless`: `QUERY` takes the uppercase fast path in the API Gateway v1 and v2 mappers.

Behavior change to review: `cors()` now answers preflights for `QUERY` by default, and `csrf()` no longer requires a token on `QUERY`.
