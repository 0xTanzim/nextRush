# Design: HTTP `QUERY` Method (RFC 10008)

## Execution Path & Ownership

1. **Transport -> Adapter (`L2`):** Node (`http.METHODS` includes `QUERY` on Node >= 24), Bun (`Bun.serve`), Deno (`Deno.serve`), Cloudflare Workers (`fetch`), and AWS API GW (`_v2.ts` / `apigw-v1.ts` uppercase fast-path) forward `method = 'QUERY'` and stream body untouched.
2. **Core Pipeline (`L1`):** `SKIP_ON_BODYLESS` checks `GET | HEAD | OPTIONS | TRACE`, so `QUERY` runs `bodyParser` and `ctx.readBody()` identically to `POST`.
3. **Middleware (`L1`):**
   - `@nextrush/cors`: `DEFAULT_METHODS` becomes `'GET,HEAD,PUT,PATCH,POST,DELETE,QUERY'`.
   - `@nextrush/csrf`: `DEFAULT_IGNORED_METHODS` becomes `['GET', 'HEAD', 'OPTIONS', 'TRACE', 'QUERY']`.
   - `@nextrush/openapi`: Scans non-excluded routes for `method === 'QUERY'`. Resolves `'3.2.0'` when present, `'3.1.0'` when absent, and throws an actionable error if `openapiVersion: '3.1.0'` is forced on a router containing `QUERY` routes.
4. **Router (`L1`):**
   - `methodToId('QUERY') = 9`; `dod-table.ts` sizes `byMethod` to `new Array(10)` so parametric `QUERY` routes dispatch in O(1) without touching `GET` (`0`) or `POST` (`1`) hot slots.
   - `registerRedirect()` includes `'QUERY'` only on `307`/`308` (method-preserving redirects).
   - `createAllowedMethodsMiddleware()` includes `QUERY` in `Allow` and emits `Accept-Query` when matched node `QUERY` metadata declares `acceptQuery`.
   - `acceptQuery(mediaTypes)` attaches `[ROUTE_METADATA]: { acceptQuery }` and enforces `Content-Type` on `QUERY` requests (returning `415` + `Accept-Query` on mismatch).
5. **Class Runtime (`L1`):** `@HttpQuery` (`createMethodDecorator('QUERY')`) avoids colliding with `@Query()` (URL query parameters). `@AcceptQuery(...mediaTypes)` populates `route.doc.acceptQuery` / `ROUTE_METADATA` and applies `acceptQuery()` enforcement.
