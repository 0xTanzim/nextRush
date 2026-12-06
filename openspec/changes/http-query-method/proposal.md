# Proposal: First-Class HTTP `QUERY` Method (RFC 10008) Support

## Why

NextRush currently lacks support for the standardized **HTTP `QUERY` method (RFC 10008, June 2026)** — a safe, idempotent, cacheable read operation that carries its structured query specification in the request body. Today, parametric `QUERY` routes silently fail in the DOD dispatch table (`methodToId` returns `-1` and `byMethod` has length 9), `cors` rejects `QUERY` preflights, `csrf` treats `QUERY` as unsafe (`403`), `@nextrush/class` reserves `@Query()` for URL query strings with no method decorator for `QUERY`, and `@nextrush/openapi` emits `'3.1.0'` which forbids `paths[p].query`.

## What Changes

- **Core Types (`@nextrush/types`):** Add `'QUERY'` to `HttpMethod`, `CommonHttpMethod`, and `HTTP_METHODS`; add `Router.query()` and `RouteMetadata.acceptQuery`.
- **Router (`@nextrush/router`):** Map `'QUERY'` to `methodId = 9` and size `byMethod` to `10` in DOD dispatch; add `query()` on `RoutableBase` and `RouteGroup`; include `'QUERY'` in `307`/`308` redirects; keep `HEAD` auto-registration strictly `GET`-only; emit `Accept-Query` on `OPTIONS`/`405` when `acceptQuery` metadata is declared; export `acceptQuery(mediaTypes)` middleware/metadata helper enforcing `415 Unsupported Media Type` + `Accept-Query`.
- **Core, Class Runtime & Facade (`@nextrush/core`, `@nextrush/class`, `nextrush`):** Add `Application.query()`, `@HttpQuery()`, and `@AcceptQuery()`; forward `acceptQuery` in compiled route metadata; re-export `acceptQuery`, `HttpQuery`, and `AcceptQuery`.
- **Middleware (`cors`, `csrf`, `openapi`):** Include `QUERY` in `cors` `DEFAULT_METHODS` and `csrf` `DEFAULT_IGNORED_METHODS`; auto-upgrade `@nextrush/openapi` to `'3.2.0'` when any `QUERY` route exists (keeping `'3.1.0'` otherwise, and failing fast if `'3.1.0'` is explicitly forced with `QUERY` routes).
- **Adapters & Testing:** Add `'QUERY'` fast-path check in `@nextrush/adapter-serverless` mappers; add RFC 10008 conformance cases in `@nextrush/adapter-conformance` (excluding `nextjs` explicitly); add integration tests across `body-parser`, `validation`, `compression`, and `@nextrush/testing`.

## Capabilities

### New Capabilities
- None.

### Modified Capabilities
- `router`: Add `query()` verb registration, DOD `methodId = 9` / size `10`, `307`/`308` redirect support for `QUERY`, `Accept-Query` header emission in `allowedMethods()`, `acceptQuery()` `415` middleware, and non-auto-`HEAD` guarantee.
- `node-adapter`: Verify native `QUERY` dispatch, body streaming/parsing, and RFC 10008 headers/status handling (`Accept-Query`, `Content-Location`, `303`, `304`).
- `web-adapters`: Verify `QUERY` dispatch and body parity on Bun, Deno, and Edge (`workerd`); explicitly document Next.js App Router lack of native `QUERY` dispatch.
- `security-boundaries`: Add `QUERY` to `@nextrush/cors` `DEFAULT_METHODS` and `@nextrush/csrf` `DEFAULT_IGNORED_METHODS` (overridable via `ignoredMethods`).
- `public-surface-lock`: Lock updated exports (`HTTP_METHODS` containing `'QUERY'`, `acceptQuery`, `HttpQuery`, `AcceptQuery`).

## Impact

- **Governing RFC:** [RFC-054](../../../docs/RFC/runtime-adapters/054-http-query-method.md)
- **Non-goals:** Body-hashing HTTP cache middleware and default `X-HTTP-Method-Override` shim middleware are deferred to future RFCs. `@nextrush/adapter-nextjs` will not export `QUERY` (unsupported by Next.js App Router).
