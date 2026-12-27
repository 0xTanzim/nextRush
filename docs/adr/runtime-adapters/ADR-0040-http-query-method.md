# ADR-0040 — First-class HTTP `QUERY` method (RFC 10008), `@HttpQuery` separation, and conditional OpenAPI 3.2.0 upgrade

- **Status:** `Accepted`
- **Primary group:** `runtime-adapters`
- **Date:** `2026-12`
- **Deciders:** Tanzim Hossain
- **Governing RFC:** `docs/RFC/runtime-adapters/054-http-query-method.md`
- **Supersedes:** `—`
- **Superseded by:** `—`
- **Related:** `ADR-0014`, `ADR-0037`, `ADR-0038`

---

## Lifecycle progress

`Proposed ▶ Accepted ▶ Shipped` · `[████████████████████]` **Shipped** — 3 / 3

---

## Context

IETF RFC 10008 (published June 2026) standardized the HTTP `QUERY` method as a safe, idempotent, cacheable read operation carrying structured query payloads in the request body. Supporting `QUERY` cleanly across NextRush requires coordinated decisions across four boundaries:

1. **Class decorator collision:** `@nextrush/class` already uses `@Query()` as the parameter decorator for URL query-string parameters (`ctx.query`).
2. **Router DOD dispatch & security defaults:** NextRush's compiled DOD table sized `byMethod` to 9 slots (`methodToId` returned `-1` for `'QUERY'`), `@nextrush/cors` excluded `QUERY` from `DEFAULT_METHODS` (breaking browser preflights), and `@nextrush/csrf` excluded `'QUERY'` from `DEFAULT_IGNORED_METHODS` (causing false `403` rejections).
3. **OpenAPI validity:** OpenAPI 3.1.0 forbids `query` as a Path Item field, whereas OpenAPI 3.2.0 (September 2025) adds native `paths[p].query`.
4. **Platform honesty:** Next.js App Router only dispatches `GET`/`POST`/`PUT`/`PATCH`/`DELETE`/`HEAD`/`OPTIONS` and rejects unknown route-handler exports.

---

## Decision

1. **Route `QUERY` as a first-class L1/L2 HTTP method (`methodId = 9`, `byMethod` length `10`):**
   Add `'QUERY'` to `HttpMethod`, `CommonHttpMethod`, `HTTP_METHODS`, `Router.query()`, `Application.query()`, `307`/`308` redirects, and serverless mappers without altering `GET`/`POST` hot paths or auto-registering `HEAD` for `QUERY`.
2. **Separate `@HttpQuery` and `@AcceptQuery` from `@Query`:**
   Keep `@Query()` strictly for URL query-string binding; introduce `@HttpQuery(path?, options?)` and `@AcceptQuery(...mediaTypes)` in `@nextrush/class`, backed by `acceptQuery(mediaTypes)` in `@nextrush/router` (`Accept-Query` header on `OPTIONS`/`405`/`200`/`415`, rejecting mismatched `Content-Type` with `415`).
3. **Update browser security defaults:**
   Add `QUERY` to `@nextrush/cors` `DEFAULT_METHODS` and `'QUERY'` to `@nextrush/csrf` `DEFAULT_IGNORED_METHODS` (still overridable via `csrf({ ignoredMethods })`).
4. **Conditional OpenAPI `3.2.0` auto-upgrade:**
   Emit `'3.1.0'` when no active `QUERY` routes exist, auto-upgrade to `'3.2.0'` when any non-internal, non-excluded `QUERY` route exists, and fail fast if `openapiVersion: '3.1.0'` is forced on a router with `QUERY` routes.
5. **No broken Next.js export:**
   Do not export `QUERY` from `@nextrush/adapter-nextjs`; mark `nextjsDriver.supportsQuery = false` in conformance.

---

## Options considered

- **Separate `@HttpQuery`, conditional OpenAPI 3.2.0, updated CORS/CSRF defaults** — ✅ chosen: preserves backward compatibility for existing 3.1 OpenAPI and `@Query()` users, prevents silent DOD 404s and invalid specs, and makes browser `QUERY` work out of the box.
- **Overload `@Query()` for both parameter binding and `QUERY` routes** — ❌ rejected: breaks AX flat-contract predictability and Stage 3 vs parameter decorator diagnostics.
- **Always emit OpenAPI `3.2.0`** — ❌ rejected: breaks downstream OpenAPI 3.1 validators and code generators for apps not using `QUERY`.
- **Do nothing** — ❌ rejected: parametric `QUERY` routes silently 404 in DOD dispatch and fail CORS/CSRF/OpenAPI validation.

---

## Consequences

- **Positive:** End-to-end RFC 10008 `QUERY` parity across Node `v26.12.1`, Bun `1.4.5`, Deno `2.9.8`, Cloudflare `workerd`, and AWS Lambda/Vercel serverless; `Accept-Query` discovery and `415` enforcement via one declaration.
- **Negative / cost:** Each DOD table `byMethod` array grows from 9 to 10 slots; `cors()` default `Access-Control-Allow-Methods` header includes `QUERY` (+6 bytes); teams opting into strict CSRF on `QUERY` must pass `ignoredMethods`.
- **Neutral:** Body-hashing response caching and `X-HTTP-Method-Override` remain deferred to future RFCs.

---

## Compliance / enforcement

- `packages/integration-tests/src/router/http-query-method.test.ts` pins DOD dispatch, `Accept-Query`, `415`, `307`/`308` redirects, and non-auto-`HEAD`.
- `packages/middleware/{cors,csrf,openapi}/src/__tests__/` verify CORS preflights, CSRF exemption/override, and OpenAPI `3.1.0`/`3.2.0` rules.
- `packages/adapters/conformance` verifies Node, Bun, Deno, and `workerd` real-runtime parity while skipping `nextjs` via `supportsQuery: false`.

---

## Checklist

- [x] One decision only (if it's really two, split into two ADRs).
- [x] Context states the forces/trigger without pre-empting the decision.
- [x] Decision is in the active voice with its primary reason.
- [x] Options list includes the chosen one, ≥1 alternative, and "do nothing".
- [x] Consequences include at least one real negative/cost.
- [x] Compliance/enforcement names a concrete mechanism (or explicit "by review").
- [x] Lifecycle progress bar reflects the current Status field.
- [x] Governing RFC linked (or "—" justified for a small/process decision).
- [x] All guidance blocks deleted; document is terse (fits on ~1 screen-plus).
- [x] Registered in docs/adr/INDEX.md.
