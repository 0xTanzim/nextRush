# @nextrush/di

## 5.1.0

### Minor Changes

- [#198](https://github.com/0xTanzim/nextRush/pull/198) [`fcc8db8`](https://github.com/0xTanzim/nextRush/commit/fcc8db8abf83aaea5adfc9c790010051d708ec5d) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Address v5.1.0 class-adoption dogfooding feedback, high-scale SaaS DX demands (D1–D3, D5–D6, D9, D11–D13), and architectural hardening:
  
  - **`@nextrush/stage-meta` & `@nextrush/stage`:**
    - Extend `RouteAuthPolicy` to 4 tiers (`'public' | 'optional' | 'authenticated' | 'authorized' | 'webhook-hmac'`).
    - Export `GUARD_SKIP_ON_PUBLIC_KEY`, `GUARD_SKIP_ON_OPTIONAL_KEY`, `TENANCY_ROUTE_MODE_KEY`, and `AUTH_PARAM_REQUIRED_KEY` (preserving guard skip flags in `forwardStageMeta()`).
  - **`@nextrush/auth` & `nextrush/auth` (D1, D2, D3 / F1, F3):**
    - Add `createClassAuth(auth, { mapIdentity? })` in `@nextrush/auth/class` returning `{ SessionGuard, OptionalGuard, OptionalAuth, RequirePermission, RequireRole, RequireScope, RequirePolicy, CurrentAuth, CurrentIdentity, CurrentScope, getIdentity, requireIdentity, Public, AuthPolicy }` with per-request memoized identity mapping, auto-promoted `'authorized'` policy on `Require*` decorators, single-decorator `@OptionalAuth()`, and `InferIdentity<T>` / `InferAuth<T>` helpers.
    - Flow `TMeta` end-to-end through `createAuth<TRole, TPermission, TMeta>()` → `createClassAuth` → `mapIdentity` → `CurrentScope`.
    - Add `buildScopePath(entries)` (object and ordered-tuple overloads), `getScopeId(scope, kind)`, and `toTenantScope(tenant)`.
    - Discriminate `OkAuthInput` (`grants` mutually exclusive with `roles`/`permissions`), add optional `ScopedGrantInput` fields, and reject passing raw `Tenant` where `TenantScope` is expected at compile time.
    - Re-export `Public`, `AuthPolicy`, and `type RouteAuthPolicy` from `@nextrush/auth/class`.
  - **`@nextrush/class` & `nextrush/class` (D5, D6, D11, D12 / F2, F4):**
    - Elide `GUARD_SKIP_ON_PUBLIC_KEY` / `GUARD_SKIP_ON_OPTIONAL_KEY` guards at both app and controller levels, elide `TENANCY_STAGE_KEY` guards at compile time on `@Public({ tenant: 'skip' })` and `@tenancy.Skip()`, and reject same-target `@Public()` + AuthZ guard conflicts at compile time.
    - Support single-decorator validated params `@Body(schema)`, `@Query(schema)`, `@Param(schema)`, and `@Header(schema)` (failing closed on non-StandardSchema objects) plus global `RegisterOptions.validation` defaults.
    - Support hierarchical `@Module({ prefix })` route prefix inheritance (failing closed with `CLASS_MODULE_PREFIX_CONFLICT` on conflicting diamond controller imports) and transitive module re-exports (`exports: [SubMod]`).
    - Add `@GuardEffects(effects, options?)` decorator (with validated `denyStatus: 401 | 403 | 404`, `skipOnPublic`, `skipOnOptional`, `capabilities`), handle `GuardNotFoundError` in `handleBuiltInOrRethrow`, and fix `resolveAsyncModuleTree` for static `@Module()` classes.
    - Enforce strict `@Module` visibility on app-level guards, cross-module pipeline classes, default-provider factories, and `options.providers` overrides; extract `module-graph.ts` and sync `nextrush/class` exports (`GuardNotFoundError`, `provideValue`, `provideClass`, `provideFactory`, `InferToken`, `InferTokens`).
  - **`@nextrush/tenancy` (D9):**
    - Add `header(name, { forbidWhenCookiePresent })` anti-spoofing guard with HTTP/2 multi-header `Cookie` (`string[]`) support (`403 TENANT_AUTH_MISMATCH`).
    - Pre-cache `TenancyGuard` middleware, inject `[TENANCY]` directly (zero app-wide DI container penalty), give `TenancyDynamicModule` a unique name per tenancy, skip `@Narrow()` cleanly when `@Optional()` resolves no tenant, and infer `SymbolToken<T>` values in `.inject(...)`.
  - **`@nextrush/testing`:**
    - Make `TestModuleBuilder.override<T>()` generic on `T`, add `[Symbol.asyncDispose]()` on `TestModuleRef`, add `strictScopes` / `lazySingletons` / `validation` / `AsyncModuleInput` parity, and enforce module visibility on `createTestModule({ imports })`.
  - **`@nextrush/ax`:**
    - Make `matrix()` report actual guard-enforced `authenticated` / `authorized` and accurate `tenantScoped` on skipped routes; detect `OptionalGuard`-before-tenancy and `public`+`ENFORCES_AUTHZ` conflicts in `analyzeSecurityPolicy()`.
  - **`@nextrush/di` & `@nextrush/types` (D11, D13 / F4):**
    - Export `provideValue`, `provideClass`, `provideFactory`, `normalizeProviderInput`, `assertValidToken`, `InferToken`, and `InferTokens`; brand `createToken<T>()` as `SymbolToken<T>` with validated default providers working in both compiled and uncompiled `Container` + `bootstrap()`.
    - Support `lazy?: boolean` and `lazySingletons?: boolean` (keeping `OnInit` roots and their transitive dependencies eager while rejecting runtime Promises from sync lazy factories with `DI_ASYNC_FACTORY_NOT_BOOTSTRAPPED`), and accept `TokenInput` across `CompiledContainer`.

### Patch Changes

- Updated dependencies [[`fcc8db8`](https://github.com/0xTanzim/nextRush/commit/fcc8db8abf83aaea5adfc9c790010051d708ec5d)]:
  - @nextrush/types@5.1.0
  - @nextrush/stage-meta@1.2.0

## 5.0.0

### Major Changes

- [#126](https://github.com/0xTanzim/nextRush/pull/126) [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remove legacy v4 compatibility shims and `@deprecated` surfaces for NextRush v5:
  
  - **`@nextrush/di` / `@nextrush/class` / `nextrush/class`:** Removed the global singleton `container` export and legacy `reflect-metadata` `design:paramtypes` reader. Use `createContainer()` (or `app.container`) and `static readonly inject` / Stage 3 `@inject(Token)`.
  - **`@nextrush/router` / `@nextrush/types`:** Removed `RouteMatch.executor` and `MatchState.matchExecutorCache`; use `router.routes()` or `router.compileMatcher()`. Removed `ServerAddress.hostname`; use `ServerAddress.host`.
  - **`@nextrush/adapter-bun` & `@nextrush/adapter-deno`:** Removed `isBunRuntime` and `isDenoRuntime` aliases; use `isBun()` and `isDeno()`. Removed Deno flat `cert`/`key` TLS options; use `tls: { cert, key }`.
  - **`@nextrush/adapter-edge`:** Removed `createHandler` alias; use `createFetchHandler`.
  - **`@nextrush/dev`:** Removed `legacyDevCli`; use the `nextrush` CLI (`@nextrush/dev/cli`).
  - **`@nextrush/helmet` & `@nextrush/request-id`:** Removed local `Middleware` / `HelmetMiddleware` type aliases; import `Middleware` from `@nextrush/types`.
  - **`@nextrush/rate-limit`:** Removed `LEGACY_RATE_LIMIT_HEADERS`; use `STANDARD_RATE_LIMIT_HEADERS`.

### Minor Changes

- [#187](https://github.com/0xTanzim/nextRush/pull/187) [`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add `@nextrush/config` (and optional `nextrush/config` umbrella subpath): vendor-agnostic, layered, secret-safe, multi-runtime configuration supporting zero-dependency `env.*` field specs, any Standard Schema v1 validator (`@nextrush/schema`), custom validator functions, `.env`/JSON file loading (`@nextrush/config/files`), remote async secret sources (`loadConfig`), Cloudflare Workers bindings (`defineConfig.fromBinding`), Stage-3 safe direct DI injection via the canonical `DI_TOKEN` protocol (`@nextrush/types`, `@nextrush/stage-meta`, `@nextrush/di`, `@nextrush/testing`), `createConfigToken` for deferred async bootstrap, and deterministic test overrides (`@nextrush/config/testing`).

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

### Patch Changes

- [#187](https://github.com/0xTanzim/nextRush/pull/187) [`ffd1ef7`](https://github.com/0xTanzim/nextRush/commit/ffd1ef745232c820134cd6bb8a24b539f93c5d3f) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix dogfood issues [#176](https://github.com/0xTanzim/nextrush/issues/176), [#182](https://github.com/0xTanzim/nextrush/issues/182), [#183](https://github.com/0xTanzim/nextrush/issues/183), [#184](https://github.com/0xTanzim/nextrush/issues/184), and [#185](https://github.com/0xTanzim/nextrush/issues/185):
  
  - `@nextrush/class`: widen Stage 3 decorator context `metadata` for `exactOptionalPropertyTypes` ([#185](https://github.com/0xTanzim/nextrush/issues/185)); throw `CLASS_METHOD_SHADOWED` with a `.fix` hint when an instance property shadows a singleton route method ([#184](https://github.com/0xTanzim/nextrush/issues/184)).
  - `@nextrush/di`: widen `DualClassDecorator` `context.metadata` for `exactOptionalPropertyTypes` ([#185](https://github.com/0xTanzim/nextrush/issues/185)).
  - `@nextrush/cors`: throw `CorsConfigError('CORS_INVALID_WILDCARD_ORIGIN')` with a credential-aware `.fix` hint when an origin array contains `'*'` ([#182](https://github.com/0xTanzim/nextrush/issues/182)).
  - `@nextrush/openapi`: track `input` vs `output` JSON Schema direction cleanly, guard `JSON.stringify` inside `try/catch` with `onSchemaError`, keep custom `toJsonSchema` converters 1-arg compatible, and apply `defaultErrorResponses` (`400`/`401`/`403`/`500`) after merging sibling routes ([#176](https://github.com/0xTanzim/nextrush/issues/176)).
  - `@nextrush/runtime`: add `AbstractContextBase.toJSON()` returning only `{ method, path, params, status }` using the live `this.status` getter so adapter-private fields never leak on serialization ([#183](https://github.com/0xTanzim/nextrush/issues/183)).
  - `@nextrush/core`: emit default `405 Method Not Allowed` with `Allow` (and `Accept-Query` when present) using the original-case canonical value path when a route path exists for another method ([#177](https://github.com/0xTanzim/nextrush/issues/177)).

- [#118](https://github.com/0xTanzim/nextRush/pull/118) [`efeb74e`](https://github.com/0xTanzim/nextRush/commit/efeb74e669abca5b9d5daad9e31c3ae5d323043a) Thanks [@Beehtrix](https://github.com/Beehtrix)! - Throw `CircularDependencyError` when a factory re-enters resolution of an in-flight token through `CONTAINER`, in both the base container and the compiled container, instead of recursing until the stack overflows. Independent route-plan invocations also keep separate resolution chains, so a transient controller that starts a nested `app.fetch()` does not trigger a false cycle when `CONTAINER` is enabled elsewhere.

- [#121](https://github.com/0xTanzim/nextRush/pull/121) [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Complete the single-engine dispatch consolidation: move the unified stage/middleware executor from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath (core re-exports its public surface verbatim, and the subpath also exports `toStageIR` so compiled and standalone dispatch derive stage names identically), unify standalone `Router.routes()` and lazy `Router.match()` executors onto `CompiledMatcher` slots compiled by the shared executor with version-based snapshot invalidation, and delete the legacy router executor/dispatch twin plus the legacy application pipeline compiler (replaced by a minimal unbaked-custom-router fallback in `compile-app.ts`). Centralize `isThenable`, the canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and shared protocol symbols in the `@nextrush/types` root while preserving per-site domain error semantics. Standalone routes now skip bodyless-marked middleware on GET exactly like compiled dispatch, and a settled handler `next()` now rejects in standalone dispatch too. Calling `Router.match()` returns a lightweight `RouteMatch` (`{ handler, params, middleware, routeId, routePattern }`) without a per-match `executor` closure. The exported `HandlerEntry` type no longer carries `executor`/`directSyncHandler` fields; use `router.routes()` or `router.compileMatcher()` instead.

- [#91](https://github.com/0xTanzim/nextRush/pull/91) [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add per-package `lint` scripts wired into turbo `verify` (task depends on dependency builds for type-aware lint). Tooling-only change: no runtime code changes in any package.
- Updated dependencies [[`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2), [`3b932d4`](https://github.com/0xTanzim/nextRush/commit/3b932d4cdcdb64fd3cb0ee878eed7276ef905a40), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/stage-meta@1.0.0
  - @nextrush/types@5.0.0
  - @nextrush/errors@5.0.0

## 5.0.0-beta.3

### Patch Changes

- Updated dependencies []:
  - @nextrush/errors@5.0.0-beta.3
  - @nextrush/types@5.0.0-beta.3
  - @nextrush/http-codec@1.0.0-beta.3
  - @nextrush/stage-meta@1.0.0-beta.3

## 5.0.0-beta.2

### Patch Changes

- Updated dependencies [[`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0)]:
  - @nextrush/stage-meta@1.0.0-beta.2
  - @nextrush/errors@5.0.0-beta.2
  - @nextrush/types@5.0.0-beta.2
  - @nextrush/http-codec@1.0.0-beta.2

## 5.0.0-beta.1

### Patch Changes

- Updated dependencies [[`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2)]:
  - @nextrush/stage-meta@1.0.0-beta.1
  - @nextrush/errors@5.0.0-beta.1
  - @nextrush/types@5.0.0-beta.1
  - @nextrush/http-codec@1.0.0-beta.1

## 5.0.0-beta.0

### Major Changes

- [#126](https://github.com/0xTanzim/nextRush/pull/126) [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remove legacy v4 compatibility shims and `@deprecated` surfaces for NextRush v5:
  
  - **`@nextrush/di` / `@nextrush/class` / `nextrush/class`:** Removed the global singleton `container` export and legacy `reflect-metadata` `design:paramtypes` reader. Use `createContainer()` (or `app.container`) and `static readonly inject` / Stage 3 `@inject(Token)`.
  - **`@nextrush/router` / `@nextrush/types`:** Removed `RouteMatch.executor` and `MatchState.matchExecutorCache`; use `router.routes()` or `router.compileMatcher()`. Removed `ServerAddress.hostname`; use `ServerAddress.host`.
  - **`@nextrush/adapter-bun` & `@nextrush/adapter-deno`:** Removed `isBunRuntime` and `isDenoRuntime` aliases; use `isBun()` and `isDeno()`. Removed Deno flat `cert`/`key` TLS options; use `tls: { cert, key }`.
  - **`@nextrush/adapter-edge`:** Removed `createHandler` alias; use `createFetchHandler`.
  - **`@nextrush/dev`:** Removed `legacyDevCli`; use the `nextrush` CLI (`@nextrush/dev/cli`).
  - **`@nextrush/helmet` & `@nextrush/request-id`:** Removed local `Middleware` / `HelmetMiddleware` type aliases; import `Middleware` from `@nextrush/types`.
  - **`@nextrush/rate-limit`:** Removed `LEGACY_RATE_LIMIT_HEADERS`; use `STANDARD_RATE_LIMIT_HEADERS`.

### Minor Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

### Patch Changes

- [#118](https://github.com/0xTanzim/nextRush/pull/118) [`efeb74e`](https://github.com/0xTanzim/nextRush/commit/efeb74e669abca5b9d5daad9e31c3ae5d323043a) Thanks [@Beehtrix](https://github.com/Beehtrix)! - Throw `CircularDependencyError` when a factory re-enters resolution of an in-flight token through `CONTAINER`, in both the base container and the compiled container, instead of recursing until the stack overflows. Independent route-plan invocations also keep separate resolution chains, so a transient controller that starts a nested `app.fetch()` does not trigger a false cycle when `CONTAINER` is enabled elsewhere.

- [#121](https://github.com/0xTanzim/nextRush/pull/121) [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Complete the single-engine dispatch consolidation: move the unified stage/middleware executor from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath (core re-exports its public surface verbatim, and the subpath also exports `toStageIR` so compiled and standalone dispatch derive stage names identically), unify standalone `Router.routes()` and lazy `Router.match()` executors onto `CompiledMatcher` slots compiled by the shared executor with version-based snapshot invalidation, and delete the legacy router executor/dispatch twin plus the legacy application pipeline compiler (replaced by a minimal unbaked-custom-router fallback in `compile-app.ts`). Centralize `isThenable`, the canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and shared protocol symbols in the `@nextrush/types` root while preserving per-site domain error semantics. Standalone routes now skip bodyless-marked middleware on GET exactly like compiled dispatch, and a settled handler `next()` now rejects in standalone dispatch too. Calling `Router.match()` returns a lightweight `RouteMatch` (`{ handler, params, middleware, routeId, routePattern }`) without a per-match `executor` closure. The exported `HandlerEntry` type no longer carries `executor`/`directSyncHandler` fields; use `router.routes()` or `router.compileMatcher()` instead.

- [#91](https://github.com/0xTanzim/nextRush/pull/91) [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add per-package `lint` scripts wired into turbo `verify` (task depends on dependency builds for type-aware lint). Tooling-only change: no runtime code changes in any package.
- Updated dependencies [[`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), `3b932d4`, [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0-beta.0
  - @nextrush/errors@5.0.0-beta.0
  - @nextrush/http-codec@1.0.0-beta.0
  - @nextrush/stage-meta@1.0.0-beta.0

## 4.4.0

### Patch Changes

- Updated dependencies [[`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860)]:
  - @nextrush/types@4.4.0

## 4.3.0

### Patch Changes

- Updated dependencies [[`912323b`](https://github.com/0xTanzim/nextRush/commit/912323b8a706889dbf06b6f2e2b2562fbdfacbcc), `b155646`]:
  - @nextrush/types@4.3.0

## 4.2.0

### Patch Changes

- Updated dependencies [[`914f2de`](https://github.com/0xTanzim/nextRush/commit/914f2de19ffbb4ff1790f5be86eadcc771bb7611), [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140), [`73fd473`](https://github.com/0xTanzim/nextRush/commit/73fd4736234780455adf95e69cc981d52b84422b)]:
  - @nextrush/types@4.2.0

## 4.1.0

### Minor Changes

- [#63](https://github.com/0xTanzim/nextRush/pull/63) [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - A JSON response's `Content-Type` is now `application/json`, with no `charset` parameter.

  **What changes.** Every framework-generated JSON response — a handler's `ctx.json()`, an object
  passed to `ctx.send()`, and the framework's own `404`/`500`/`504` envelope — carries
  `content-type: application/json` on every adapter. It previously carried
  `application/json; charset=utf-8`.

  ```ts
  // Before
  expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
  // After
  expect(res.headers.get('content-type')).toBe('application/json');
  ```

  **Why.** RFC 8259 §8.1 registers `application/json` with no parameters — JSON is UTF-8 by
  definition, so a `charset` parameter is one the specification does not define. Hono 4.13.0 and
  Express 5.2.1 already send the bare value; only Fastify sends the parameterised form. The earlier
  conformance rule that pinned the parameterised value existed to stop adapters drifting apart — Edge
  and Bun's server-level error path emitted a bare `application/json` while the shared helper emitted
  the parameterised form. Every adapter now goes through the one shared helper that emits the bare
  value, so the uniformity is preserved and the drift is gone.

  **Migration.** Applications that only _parse_ the media type are unaffected: JSON parsing keys off
  the `application/json` type, and the `charset` parameter was never required for it. Only an
  exact-string comparison needs updating. The value is now identical on every adapter, so one
  assertion update covers all of them.

  **What does not change.** The status, the body bytes, `Content-Length`, the header set, the
  multi-value `Set-Cookie` behaviour, `text/plain` and `text/html`, and every other response
  behaviour. Request parsing, routing, middleware ordering, `ctx.next()`, body limits, raw-body bytes,
  UTF-8 correctness, caching, streaming, and error status mapping are all untouched.

  **Why this is a minor release.** No exported API, status, body, or request behavior changes, and
  JSON parsing keys off the media type rather than the exact header string. The one observable
  difference is the `Content-Type` value: an application that compares it to the old parameterised
  string exactly must update that assertion as shown above. The maintainer classified that
  wire-visible difference as a minor change for this release line; it is documented here rather
  than left implicit.

  **Performance.** The change removes a per-request `Headers` allocation from every Web response,
  and the bare media type lets Deno's `Response` constructor take its static fast path — together
  **−16.6 % server CPU per request on Deno GET** and −8.1 % on Deno POST, measured against the
  previous release, with no regression on Bun or Node.

  **The request deadline no longer costs a timer per request.** A request that waits on I/O — a body
  read, a database call — is still pending when the timeout window opens, so the framework armed a
  `setTimeout` for it and cleared it when the request settled. That pair costs 2.15 µs on Deno
  against 0.16 µs on Bun, and it measured **8.28 µs of server CPU per request on Deno POST (+29.8 %)**.
  The deadline is now served by one shared timer per runner: the deadline value, the `504`, the
  `ctx.signal` cancellation, and the late-rejection guard are unchanged, and the measured effect is
  **−13.8 % on Deno POST and −10.4 % on Bun POST**, with no change on the GET fast path.

### Patch Changes

- Updated dependencies [[`57d4713`](https://github.com/0xTanzim/nextRush/commit/57d4713e607d071112db9250c9e6e7984214fc15), [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b), [`4bdf830`](https://github.com/0xTanzim/nextRush/commit/4bdf8303cbeed3bf4351d035935c44d5110f8738), [`a701579`](https://github.com/0xTanzim/nextRush/commit/a701579e7ac52bfeab8a5d8c539e07b40661e885)]:
  - @nextrush/types@4.1.0

## 4.0.2

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

- Updated dependencies [[`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8)]:
  - @nextrush/types@4.0.2

## 4.0.1

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@4.0.1

## 4.0.0

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

- Updated dependencies [[`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9)]:
  - @nextrush/types@4.0.0

## 4.0.0-beta.2

### Patch Changes

- Consolidated patch release across all NextRush public packages.

- Updated dependencies []:
  - @nextrush/types@4.0.0-beta.2

## 4.0.0-beta.1

### Patch Changes

- Updated dependencies [[`207dbca`](https://github.com/0xTanzim/nextRush/commit/207dbca2ee20a0ce7a00fe6ee14615bbb56562a2)]:
  - @nextrush/types@4.0.0-beta.1

## 4.0.0-beta.0

### Patch Changes

- Updated dependencies [2820a4c]
- Updated dependencies [838367f]
  - @nextrush/types@4.0.0-beta.0

## 3.1.0

### Major Changes

- d7eb075: Extension Model — replace the plugin system with Composition-First (RFC-NEXTRUSH-PLUGIN-SYSTEM).

  **Breaking changes**
  - **Removed the plugin system.** `Plugin`, `PluginWithHooks`, `PluginMeta`, `PluginFactory`, `ApplicationLike`, `app.plugin()`, `app.pluginAsync()`, `app.getPlugin()`, `app.hasPlugin()`, and the deprecated `app.onError()` setter are gone.
  - **New `Extension` contract** (`@nextrush/types`): `{ name, needs?, setup(ctx), destroy? }`, registered via `app.extend()` and booted at `app.ready()` (a deferred boot barrier that adapters call automatically before serving — eliminating the un-awaited-async-plugin race). Extensions decorate the app via the extension-only `ctx.decorate()`; `app.hasDecorator()` is the public read side. Error handling: use `app.setErrorHandler()`.
  - **App-owned router.** `Application` accepts `{ router }`; `app.get/post/put/patch/delete/head/all` delegate to it and it mounts last at `ready()`. `nextrush`'s `createApp()` injects a default router (batteries-included); `@nextrush/core`'s `createApp()` is bring-your-own-router. (No `app.options()` verb — it collides with the config property; use `app.all()`/CORS for OPTIONS.)
  - **Per-app DI container.** The container contract moved to `@nextrush/types` (`Container`); `@nextrush/di` re-exports it (the previous `ContainerInterface` alias has been removed — use `Container` directly). Each app owns its container (`app.container`, `createApp({ container })`), exposed to extensions via `ExtensionContext.container`.
  - **Package reclassification:** `@nextrush/events` → an Extension (`events()`); `@nextrush/openapi` → middleware (`app.use(openapi({ router }))`); `@nextrush/template` → middleware only (`templatePlugin()` removed); `@nextrush/controllers` → `registerControllers(app, options)` registrar (`ControllersPlugin`/`controllersPlugin` removed, `ControllersPluginOptions` → `ControllersOptions`). Adapter `serve()`/`listen()` are now async on Bun and Deno.

  See `docs/guides/migration-extension-model.md` for a full before/after guide.

### Patch Changes

- Updated dependencies [d7eb075]
- Updated dependencies [32a0db6]
  - @nextrush/types@3.1.0

## 3.0.7

## 3.0.6

## 3.0.5

### Patch Changes

- [#21](https://github.com/0xTanzim/nextRush/pull/21) [`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

## 3.0.4

### Patch Changes

- Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

## 3.0.3

### Patch Changes

- Patch **3.0.3**: **`nextrush`** ships the **`nextrush`** CLI via **`@nextrush/dev`**; **`@nextrush/dev`** skips false-positive decorator `tsconfig` warnings on functional scaffolds; **`create-nextrush`** / docs / plugin metadata aligned to **3.0.3**.

## 3.0.1
