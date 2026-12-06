# RFC-054: First-Class HTTP `QUERY` Method (RFC 10008) Support

| Field | Value |
|---|---|
| **RFC ID** | `RFC-054` |
| **Template version** | `vNext` |
| **Status** | `Approved` |
| **Profile** | `High-impact` |
| **Created** | `2026-12-06` |
| **Last updated** | `2026-12-06` |
| **Author(s)** | Tanzim Hossain |
| **Proposal owner** | Tanzim Hossain |
| **Decision owner** | Tanzim Hossain |
| **Reviewers** | Core Router, Security, Adapters, OpenAPI |
| **Group** | `runtime-adapters` |
| **Affected packages** | `@nextrush/types`, `@nextrush/router`, `@nextrush/core`, `@nextrush/class`, `nextrush`, `@nextrush/cors`, `@nextrush/csrf`, `@nextrush/openapi`, `@nextrush/adapter-serverless`, `@nextrush/adapter-conformance`, `@nextrush/testing` |
| **Change type** | `Architecture` / `Public API` / `Runtime` / `Security` |
| **Compatibility impact** | `Non-breaking` (additive verb + OpenAPI 3.2 auto-upgrade only when `QUERY` routes exist; `cors` / `csrf` safe defaults updated) |
| **Implementation status** | `Complete` |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related** | `RFC-002`, `RFC-004`, `RFC-013`, `RFC-017`, `RFC-024`, `RFC-047`, `RFC-049`, `RFC-050`, `ADR-0040`, IETF RFC 10008, OpenAPI 3.2.0 |

**Profile rationale:** Adds a new HTTP method across public TypeScript contracts, the hot-path DOD routing table, CORS/CSRF security defaults, OpenAPI schema emission, class decorators, and multi-runtime adapters.

---

## Progress Tracker

**Work progress:** `[████████████████████]` **100%** — **6 / 6** applicable milestones complete  
**RFC status:** `Approved` · **Implementation:** `Complete` · **Updated:** `2026-12-06`  
**Current focus:** `Complete (M1–M6 verified)`  
**Blockers:** `None`

---

## 0. Revision History

- **v1 (`2026-12-06`)** — Initial approved architecture RFC and implementation plan covering RFC 10008 HTTP `QUERY` across core types, DOD/trie router, `Accept-Query` discovery/415 guard, `@HttpQuery`/`@AcceptQuery` decorators, CORS/CSRF defaults, OpenAPI 3.2.0 auto-upgrade, serverless fast paths, and cross-runtime conformance.

---

## 1. Summary (TL;DR)

NextRush adds first-class, multi-runtime, AX-first support for the standardized **HTTP `QUERY` method (IETF RFC 10008, June 2026)** — a safe, idempotent, cacheable read operation that carries a structured query payload in the request body.

Because `QUERY` touches hot-path routing (`dod-table.ts` / `methodToId`), browser security defaults (`cors` preflight and `csrf` safe-method exemptions), OpenAPI schema validity (3.1 forbids `query`; 3.2 adds `paths[p].query`), class decorator ergonomics (`@Query` already binds URL query strings), and platform boundaries (Next.js App Router lacks native `QUERY` dispatch), this RFC defines one cohesive contract across all layers without regressing `GET`/`POST` hot paths or making false portability claims.

---

## 1a. Terminology

- **`HTTP QUERY` (RFC 10008):** Standardized HTTP method that is safe, idempotent, and cacheable, whose request body supplies the query instructions for the target resource.
- **`Accept-Query`:** RFC 10008 HTTP response header (Structured Fields inner/list of media types, e.g. `application/json, application/graphql`) advertising supported query formats on `OPTIONS`, `405`, `200`, and `415` responses.
- **`DOD Table`:** `@nextrush/router`'s Data-Oriented Design compiled dispatch table (`packages/router/src/dod-table.ts`) indexing parametric routes by numeric `methodId`.
- **`AX-first`:** Agent-Experience-first API design favoring flat, unambiguous contracts, deterministic introspection, and actionable fail-fast errors.

---

## 2. Decision Summary

- **Decision:**
  1. Add `'QUERY'` to `HttpMethod`, `CommonHttpMethod`, and `HTTP_METHODS` in `@nextrush/types`, plus optional `acceptQuery?: readonly string[]` on `RouteMetadata`.
  2. Support `router.query()` / `app.query()` with `methodToId('QUERY') = 9` and `byMethod = new Array(10)` in `@nextrush/router` and `@nextrush/core`, preserving `GET`/`POST` fast paths and never auto-registering `HEAD` for `QUERY`.
  3. Add `acceptQuery(mediaTypes)` middleware/metadata helper in `@nextrush/router` (re-exported by `nextrush`), emitting `Accept-Query` automatically on `OPTIONS`/`405` via `allowedMethods()` and returning `415 Unsupported Media Type` + `Accept-Query` when incoming `QUERY` `Content-Type` does not match.
  4. Introduce `@HttpQuery(path?, options?)` and `@AcceptQuery(...mediaTypes)` in `@nextrush/class` (re-exported by `nextrush/class`), preserving `@Query()` strictly for URL query parameters.
  5. Update `@nextrush/cors` `DEFAULT_METHODS` to include `QUERY` and `@nextrush/csrf` `DEFAULT_IGNORED_METHODS` to include `'QUERY'` (overridable via `ignoredMethods`).
  6. Keep `@nextrush/openapi` emitting `'3.1.0'` by default when no `QUERY` route exists, auto-upgrade to `'3.2.0'` when any `QUERY` route exists, and expose `openapiVersion?: '3.1.0' | '3.2.0'` (failing fast if `'3.1.0'` is forced with `QUERY` routes).
  7. Add `'QUERY'` hot-path bypass in `@nextrush/adapter-serverless` mappers, keep `@nextrush/adapter-nextjs` free of a broken `QUERY` named export, and verify real parity in `@nextrush/adapter-conformance`.

---

## 2a. Decision Drivers

1. **Standards correctness:** RFC 10008 semantics (safe, idempotent, body-carrying, `Accept-Query`, `303`/`307`/`308`/`304`, no `HEAD` auto-registration) and OpenAPI 3.2.0 compliance.
2. **Zero silent failures:** Parametric `QUERY` routes must never silently 404 due to `byMethod` array sizing or `methodToId === -1`; OpenAPI 3.1 must never silently emit invalid `paths[p].query`.
3. **AX/DX predictability:** Avoid overloading `@Query()`, emit actionable errors, and avoid false portability claims on Next.js App Router.
4. **Hot-path neutrality:** `GET` and `POST` dispatch paths and allocations must remain untouched.

---

## 3. Problem & Motivation

### 3.1 Current State (Observed)

- `@nextrush/types` `HttpMethod`, `CommonHttpMethod`, and `HTTP_METHODS` do not include `'QUERY'`.
- `@nextrush/router` `methodToId()` returns `-1` for `'QUERY'` and `dod-table.ts` allocates `new Array(9)` (`0..8`), causing parametric `QUERY` routes without wildcard fallback to miss in `probeDodDispatch`. `router.query()` and `RoutableBase.query()` do not exist. `registerRedirect()` omits `'QUERY'` for `307`/`308`.
- `@nextrush/core` `Application` lacks `.query()`. (`SKIP_ON_BODYLESS` already skips only `GET | HEAD | OPTIONS | TRACE`, so `QUERY` bodies are not skipped by pipeline flags.)
- `@nextrush/class` reserves `@Query()` for URL query-string parameters (`ctx.query`) and lacks a `QUERY` method decorator or `AppLike.query`.
- `@nextrush/cors` `DEFAULT_METHODS` (`GET,HEAD,PUT,PATCH,POST,DELETE`) rejects browser `QUERY` preflights; `@nextrush/csrf` `DEFAULT_IGNORED_METHODS` (`['GET', 'HEAD', 'OPTIONS', 'TRACE']`) rejects body-carrying `QUERY` requests as unsafe.
- `@nextrush/openapi` hardcodes `openapi: '3.1.0'`, where `paths[p].query` is invalid per OpenAPI 3.1.0.

### 3.2 Real-World Production Failure Modes Addressed

1. **Silent 404 on parametric `QUERY` routes** when `methodToId('QUERY') === -1` and `byMethod` has length 9.
2. **Browser CORS preflight failures** because `QUERY` is not CORS-safelisted and triggers `OPTIONS` preflight.
3. **False-positive 403 from CSRF middleware** treating body-carrying `QUERY` as state-mutating.
4. **Decorator collision** if `@Query()` were overloaded between URL query params and HTTP `QUERY`.
5. **Invalid OpenAPI 3.1 documents** if `paths[p].query` were emitted under `openapi: '3.1.0'`.
6. **Missing `Accept-Query` media-type discovery & `415`** on `OPTIONS`, `405`, and unsupported query DSLs.
7. **Body-parser skips, empty `QUERY` bodies, and custom query media types** (`application/graphql`, `application/sql`).
8. **Cache poisoning & legacy proxy incompatibility** (addressed via `Content-Location`, `303`, `Vary`, `ETag`/`304`, and docs).
9. **Query-body DoS** (bounded by `@nextrush/body-parser` byte limits and `maxDepth: 64`, plus `@nextrush/rate-limit`).
10. **WAF/Next.js App Router incompatibilities** (fail-closed; no blind `X-HTTP-Method-Override`; no broken `QUERY` export in `@nextrush/adapter-nextjs`).
11. **Incorrect `HEAD` auto-registration** (prevented: `HEAD` pairs only with `GET`).

---

## 4. Goals & Non-Goals

### 4.1 Goals

- Complete, consistent `QUERY` support across types, router, core, class controllers, testing, serverless, and conformance suites.
- Built-in `Accept-Query` discovery (`OPTIONS`/`405`) and opt-in `415` enforcement via `acceptQuery()` / `@AcceptQuery()`.
- Browser-ready CORS preflight and RFC 10008-compliant CSRF safe-method defaults.
- Automatic OpenAPI `3.2.0` emission when `QUERY` routes exist, preserving `'3.1.0'` otherwise.
- Verified parity across Node (`v26.12.1`), Bun (`1.4.5`), Deno (`2.9.8`), and Edge (`workerd`/Miniflare).

### 4.2 Non-Goals

- Full body-hashing HTTP response cache middleware (deferred to a dedicated caching RFC).
- Default `X-HTTP-Method-Override` shim middleware (deferred due to verb-tampering/cache-poisoning surface).
- Exporting `QUERY` from `@nextrush/adapter-nextjs` (Next.js App Router only recognizes the 7 standard exports and rejects unknown handler exports at build time).

---

## 5. Impact

- **Public surface additions:** `HTTP_METHODS` includes `'QUERY'`; `Router.query` / `Application.query`; `RouteMetadata.acceptQuery`; `acceptQuery` middleware helper; `@HttpQuery` and `@AcceptQuery` decorators.
- **Default security/middleware behavior:** `cors` allows `QUERY` in `DEFAULT_METHODS`; `csrf` includes `'QUERY'` in `DEFAULT_IGNORED_METHODS`; `openapi` upgrades output `openapi` field to `'3.2.0'` only when `QUERY` routes are present.
- **Hot-path impact:** `byMethod` array per DOD node grows from 9 to 10 pointers; `staticGet`/`staticPost` fast paths remain unchanged.

---

## 6. Proposed Solution (overview)

Extend NextRush's L1 portable core (`types`, `router`, `core`, `class`, `middleware`) and L2 adapters (`serverless`, `conformance`) in dependency order so `QUERY` flows identically to `POST` through body parsing while retaining safe/idempotent semantics in CORS, CSRF, redirects (`307`/`308` preserve, `303` redirects to `GET`), and OpenAPI `3.2.0` rendering.

---

## 6a. Trade-offs

- **Dedicated `@HttpQuery` vs overloaded `@Query`:** Choosing `@HttpQuery` avoids signature ambiguity and Stage 3 vs parameter decorator conflicts at the minor cost of a longer decorator name.
- **Auto-upgrade OpenAPI to `3.2.0` on `QUERY` vs always `3.2.0`:** Conditional auto-upgrade keeps 100% backward compatibility for existing OpenAPI 3.1 toolchains while guaranteeing valid specs when `QUERY` is used.
- **`csrf` ignoring `'QUERY'` by default vs requiring CSRF on `QUERY`:** Aligns with RFC 10008 safe-method semantics and browser CORS preflight protection; teams needing defense-in-depth for custom non-standard setups can override `ignoredMethods`.

---

## 7. Architecture

```mermaid
flowchart TD
    Client["Client / Browser / AI Agent"] -->|"HTTP QUERY + Body (JSON / SQL / GraphQL)"| Transport
    Transport["Runtime Transport (Node / Bun / Deno / Workers / Lambda)"] --> Adapter
    Adapter["Adapter Layer (NodeContext / WebContextBase)"] -->|"method='QUERY', bodySource active"| Middleware
    subgraph Middleware["Middleware Pipeline (SKIP_ON_BODYLESS does NOT skip QUERY)"]
        CORS["@nextrush/cors (preflight allows QUERY)"]
        CSRF["@nextrush/csrf (QUERY in safe ignoredMethods)"]
        RateLimit["@nextrush/rate-limit (guards expensive query bodies)"]
        BodyParser["@nextrush/body-parser (eager or lazy ctx.readBody, limit + maxDepth)"]
        Validate["@nextrush/validation (body + query + params schemas)"]
        CORS --> CSRF --> RateLimit --> BodyParser --> Validate
    end
    Middleware --> Router
    subgraph Router["@nextrush/router"]
        StaticMap["staticRoutes.get('QUERY')"]
        DodTable["DOD Param Table (methodId = 9, array size 10)"]
        AllowMw["allowedMethods() (Allow + Accept-Query on OPTIONS/405)"]
    end
    Router --> Handler["Route Handler / @HttpQuery Controller"]
    Handler -->|"200 + ETag/Content-Location / 303 See Other / 304 / 415 + Accept-Query"| Adapter
```

---

## 7a. Architecture Invariants

1. **L1 runtime purity:** Zero `node:*`, `Bun`, or `Deno` APIs added to `types`, `router`, `core`, `class`, or portable middleware.
2. **Hot-path isolation:** `GET` and `POST` keep dedicated fast slots (`staticGet`/`staticPost`); `QUERY` uses `staticRoutes.get('QUERY')` and `byMethod[9]`.
3. **No `HEAD` auto-registration for `QUERY`:** Only `GET` auto-registers `HEAD`.
4. **Strict source comment policy:** Touched files contain zero non-mandatory comments (`AGENTS.md` §5).

---

## 8. Detailed Design

### 8.1 `@nextrush/types`
- Add `'QUERY'` to `HttpMethod`, `CommonHttpMethod`, and `HTTP_METHODS`.
- Add `query(path: string, ...entries: RouteEntry[]): this;` to `Router`.
- Add `readonly acceptQuery?: readonly string[];` to `RouteMetadata`.

### 8.2 `@nextrush/router`
- `methodToId('QUERY')` returns `9`; `dod-table.ts` allocates `new Array(10)`.
- `RoutableBase.query()` and `RouteGroup.query()` register `'QUERY'` routes (`RouteEntry[]` supported across `RouteGroup` verb methods).
- `registerRedirect()` registers `'QUERY'` for `307` and `308` redirects.
- `mergeContributions()` deduplicates and merges `acceptQuery` media types cleanly; `registration.ts` compiles one merged runtime guard per route from `mergedMetadata.acceptQuery` when `acceptQuery()` is applied (eliminating split-brain `415` rejections across stacked calls or `endpoint({ acceptQuery })`).
- `findAllowedRouteInfo()` inspects matched node `QUERY` route metadata so `createAllowedMethodsMiddleware()` sets `Accept-Query` on `OPTIONS` and `405` responses when declared.
- Export `acceptQuery(mediaTypes: readonly string[], options?: AcceptQueryOptions): Middleware` stamped with `[ROUTE_METADATA]: { acceptQuery }`:
  - Validates media types against RFC 9110 token grammar (`type/subtype`, supporting `type/*` or `*/*` while rejecting invalid `*/subtype`, commas, HTML characters, or control characters).
  - Reads headers lazily via `ctx.get?.()` first with safe fallback to `ctx.headers`.
  - Supports `{ allowEmptyBody?: boolean }` (default `false`) to allow empty zero-byte `QUERY` requests without `Content-Type` when `transfer-encoding` is absent and length is zero/empty.
  - Sets `Accept-Query` and throws `UnsupportedQueryMediaTypeError` (`status: 415`, `code: 'UNSUPPORTED_QUERY_MEDIA_TYPE'`) so custom error handlers intercept it cleanly.

### 8.3 `@nextrush/core`, `@nextrush/class`, `nextrush`
- `Application.query(path, ...entries)` delegates to `this._verb('query', path, entries)`.
- `@HttpQuery = createMethodDecorator('QUERY')` and `@AcceptQuery(...mediaTypes: string[])` in `@nextrush/class`; `AppLike.query` added; `RouteDocMetadata.acceptQuery` forwarded to compiled `ROUTE_METADATA`; `compileRoute()` compiles one merged guard from `route.doc.acceptQuery` (for both `@AcceptQuery` and `defineController({ endpoint: { acceptQuery } })`), throwing `HttpError(415)` inside `@nextrush/class` exception filters (`@Catch(HttpError)`).
- Re-export `acceptQuery` from `nextrush` and `HttpQuery`, `AcceptQuery` from `nextrush/class`.

### 8.4 Middleware (`cors`, `csrf`, `openapi`, `body-parser`, `validation`, `compression`)
- `@nextrush/cors`: `DEFAULT_METHODS = 'GET,HEAD,PUT,PATCH,POST,DELETE,QUERY'` (and document `exposedHeaders: ['Accept-Query']` for cross-origin browser discovery).
- `@nextrush/csrf`: `DEFAULT_IGNORED_METHODS = ['GET', 'HEAD', 'OPTIONS', 'TRACE', 'QUERY'] as const` and `raw === 'QUERY'` in `normalizeMethodFast()`.
- `@nextrush/body-parser`: add `'QUERY'` to `BodyMethod` and fail closed with `415 UNSUPPORTED_CONTENT_ENCODING` on non-`identity` request `Content-Encoding` (`gzip`/`br`/`deflate`).
- `@nextrush/openapi`:
  - Add `openapiVersion?: '3.1.0' | '3.2.0'` to `OpenApiOptions`.
  - Detect any non-excluded route with `method === 'QUERY'`.
  - Throw actionable `Error` if `openapiVersion === '3.1.0'` and any `QUERY` route exists.
  - Auto-select `'3.2.0'` when any `QUERY` route exists, `'3.1.0'` otherwise.
  - Scope `md.acceptQuery` media-type mapping strictly to `verb === 'query'`, emit `requestBody` and `415` response entries for schema-less DSL `QUERY` routes declaring `acceptQuery`, and add `415: 'Unsupported Media Type'` to `STATUS_TEXT`.

### 8.5 Runtime Adapters, Serverless & Conformance
- `@nextrush/adapter-serverless`: add `rawMethod === 'QUERY'` / `event.httpMethod === 'QUERY'` uppercase fast-path checks in `_v2.ts` and `apigw-v1.ts`.
- `@nextrush/adapter-nextjs`: intentionally omit `QUERY` named export; document platform limit.
- `@nextrush/adapter-conformance`: add RFC 10008 `QUERY` conformance scenarios across Node, Bun, Deno, and Edge/workerd, skipping only `nextjs` with explicit documented reason.

---

## 9. Alternatives Considered

- **Overload `@Query()` in `@nextrush/class`:** Rejected due to ambiguous call signatures (`@Query('page')` vs `@Query('/search')`), broken TypeScript inference, and Stage 3 decorator divergence.
- **Always emit OpenAPI `3.2.0`:** Rejected to avoid breaking downstream OpenAPI 3.1 codegen/validators for apps that do not use `QUERY`.
- **Add `X-HTTP-Method-Override` by default:** Rejected for security (verb tampering / cache poisoning).

---

## 10. Rejected Ideas

- Implicitly mapping `POST` routes to `QUERY` or `QUERY` to `GET` — violates HTTP semantics and surprises developers.
- Auto-registering `HEAD` for `QUERY` — `HEAD` corresponds solely to `GET` (RFC 9110).

---

## 11. Risks & Mitigations

| Risk | Mitigation |
| --- | --- |
| Legacy CDN/proxy ignores `QUERY` body in cache key | Document `Vary: Content-Type, Content-Encoding`, `Content-Location`, and `303 See Other` patterns; test `304`/`Content-Location`. |
| Unbounded query bodies / nested ASTs | `@nextrush/body-parser` enforces `BodySource.buffer(limit)` + `maxDepth: 64`. |
| Next.js App Router expectation mismatch | Document limitation prominently; exclude from Next.js conformance target with explicit capability note. |

---

## 12. Backward Compatibility & Migration

Additive and backward compatible for existing apps. Existing `cors()` unit assertions checking exact `Access-Control-Allow-Methods` default string update to include `QUERY`. Existing OpenAPI apps without `QUERY` routes remain on `3.1.0` byte-for-byte.

---

## 13. Cross-Cutting Concerns

- **Security:** CORS preflight support, CSRF safe-method exemption (with `ignoredMethods` override), `acceptQuery` `415` fail-closed validation, prototype-pollution and depth guards in `body-parser`.
- **Portability:** Verified empirically on Node `v26.12.1`, Bun `1.4.5`, Deno `2.9.8`, and Cloudflare `workerd`/Miniflare.

---

## 14. Success Metrics

- Zero regression on `GET`/`POST` dev benchmarks (`pnpm bench:dev:node`, `pnpm bench:dev:bun`).
- 100% pass across all package test suites, `pnpm verify`, and real-runtime conformance (`node`, `bun`, `deno`, `workerd`).

---

## 15. Implementation Plan & Testing

| Milestone | Deliverable | Status | Evidence |
| --- | --- | --- | --- |
| `M1` | `@nextrush/types` & `@nextrush/router` (`QUERY`, DOD `10`, `acceptQuery`, `307`/`308` redirect, `OPTIONS`/`405`) | ✅ Done | `pnpm --filter @nextrush/types test` (41/41), `pnpm --filter @nextrush/router test` (588/588) |
| `M2` | `@nextrush/core`, `@nextrush/class` (`@HttpQuery`, `@AcceptQuery`), `nextrush` facade | ✅ Done | `@nextrush/core` (488/488), `@nextrush/class` (67/67), `nextrush` (116/116) |
| `M3` | Middleware (`cors`, `csrf`, `openapi` 3.2, `body-parser`/`validation`/`compression` tests) | ✅ Done | `cors` (89/89), `csrf` (172/172), `openapi` (28/28), `body-parser` (370/370), `validation` (101/101), `compression` (181/181) |
| `M4` | `@nextrush/adapter-serverless`, `@nextrush/testing`, `@nextrush/adapter-conformance` (Node/Bun/Deno/workerd) | ✅ Done | `serverless` (97/97), `testing` (16/16), `conformance` Vitest, `deno-runner` (80/80), `workerd-runner` (19/19), `bun-runner` (`#31`–`#34` pass; 2 pre-existing stream/SSE timeouts) |
| `M5` | Docs, ADR-0040, OpenSpec updates | ✅ Done | `ADR-0040`, `openspec validate http-query-method`, `pnpm validate:doc-links` (4413 links) |
| `M6` | Full `pnpm verify` + benchmark regression check | ✅ Done | 38 framework packages build; `pnpm bench:dev:node` & `pnpm bench:dev:bun` PASS 28 / FAIL 0 |

---

## 16. Rollback & Recovery

All changes are isolated to the `feat/http-query-method` feature branch and additive across packages; reverting the branch commits restores prior state cleanly without schema or data migration.

---

## 17. Future Work

- Body-hashing HTTP response cache middleware RFC (`QUERY` + `Content-Digest` cache keys).
- Opt-in security-hardened method-override shim RFC if enterprise proxy demand warrants it.

---

## 18. Open Questions

None — decorator naming (`@HttpQuery`), `cors`/`csrf` defaults, and Phase 1 scope are settled.

---

## 19. Decisions Log

- `2026-12-06`: Adopted `@HttpQuery` + `@AcceptQuery` (preserving `@Query` for URL query strings), conditional OpenAPI `3.2.0` auto-upgrade, `QUERY` in `cors` `DEFAULT_METHODS` and `csrf` `DEFAULT_IGNORED_METHODS`.

---

## 20. References

- IETF RFC 10008 — *The HTTP QUERY Method* (June 2026)
- OpenAPI Specification 3.2.0 (September 2025)
- `AGENTS.md`, `openspec/README.md`, `.playbook/PLAYBOOK.md`
