# Tasks: HTTP `QUERY` Method (RFC 10008)

## 1. Governance & Spec Artifacts
- [x] 1.1 Author RFC-054 (`docs/RFC/runtime-adapters/054-http-query-method.md`) and register in `docs/RFC/INDEX.md`.
- [x] 1.2 Author OpenSpec change artifacts under `openspec/changes/http-query-method/` and validate with `openspec validate`.

## 2. Core Types & Router (`@nextrush/types`, `@nextrush/router`)
- [x] 2.1 Write failing adversarial tests for `QUERY` in `@nextrush/types` and `@nextrush/router` (DOD parametric dispatch, `OPTIONS`/`405` `Allow` + `Accept-Query`, `acceptQuery()` `415`, `307`/`308` redirects, no auto-`HEAD`).
- [x] 2.2 Implement `@nextrush/types` (`HttpMethod`, `CommonHttpMethod`, `HTTP_METHODS`, `Router.query`, `RouteMetadata.acceptQuery`) and pass `pnpm --filter @nextrush/types test`.
- [x] 2.3 Implement `@nextrush/router` (`methodToId`, `dod-table`, `group-router`, `registration`, `route-metadata`, `find-node`, `dispatch`, `acceptQuery`) and pass `pnpm --filter @nextrush/router test`.

## 3. Core, Class Runtime & Facade (`@nextrush/core`, `@nextrush/class`, `nextrush`)
- [x] 3.1 Write failing tests for `app.query()`, `@HttpQuery()`, `@AcceptQuery()`, and public surface locks.
- [x] 3.2 Implement `Application.query()`, `@HttpQuery`, `@AcceptQuery`, `AppLike.query`, and `nextrush` re-exports; pass `@nextrush/core`, `@nextrush/class`, and `nextrush` test suites.

## 4. Middleware Ecosystem (`cors`, `csrf`, `openapi`, `body-parser`, `validation`, `compression`)
- [x] 4.1 Write failing tests for `cors` `QUERY` preflight, `csrf` `QUERY` exemption + override, and `openapi` 3.2.0 auto-upgrade / 3.1.0 fail-fast.
- [x] 4.2 Implement `cors`, `csrf`, and `openapi` updates and add `QUERY` integration tests in `body-parser`, `validation`, and `compression`.

## 5. Adapters, Testing & Cross-Runtime Conformance
- [x] 5.1 Add `'QUERY'` uppercase fast-path in `@nextrush/adapter-serverless` (`_v2.ts`, `apigw-v1.ts`) and tests.
- [x] 5.2 Add `@HttpQuery` + `@AcceptQuery` composition tests in `@nextrush/testing`.
- [x] 5.3 Add RFC 10008 `QUERY` conformance suite in `@nextrush/adapter-conformance` (excluding `nextjs`) and run real Node, Bun, Deno, and Edge/workerd runners.

## 6. Documentation, ADR & Full Verification
- [x] 6.1 Update docs and record ADR-0040; update RFC-054 progress tracker.
- [x] 6.2 Run `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm verify`, and `pnpm bench:dev:node` / `pnpm bench:dev:bun` regression checks; inspect `git diff`.
