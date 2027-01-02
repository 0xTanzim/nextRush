# @nextrush/class

## 2.2.0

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
  - @nextrush/stage@1.1.0
  - @nextrush/di@5.1.0

## 2.1.0

### Minor Changes

- [#196](https://github.com/0xTanzim/nextRush/pull/196) [`77c9629`](https://github.com/0xTanzim/nextRush/commit/77c96297df1875dcc8694a8acc2f8adcbe70bcf7) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Harden `@nextrush/tenancy` Phase 1 and close cross-package composition gaps:
  
  - **`@nextrush/tenancy`:** Enforce hard `maxLiveEntries` admission cap (`503 TENANT_POOL_OVERLOADED`) with awaited idle-victim drain, add `createTimeoutMs`/`disposeTimeoutMs`/`idleTtlMs`/`onError`/`invalidateMatch`, abort in-flight initializers on `close()`, and auto-drain exclusively-owned pools on `tenancy.invalidate(tenantId)` / `invalidateLocal(tenantId)`. Bound L2 `TenantStore` `get()`/`set()` by `limits.timeoutMs` and `maxRecordBytes` (`65_536` UTF-8 bytes) before `JSON.parse()`, refresh L2 on `load({ minVersion })` through the pending-write fence, add `invalidateLookup(ref)` / `invalidateLookupLocal(ref)`, guard `cache.clock()` with `Number.isFinite()`, coalesce and backpressure `narrow()` with a zero-Promise sync L1 fast path, and preserve scope-kind generic `K` on `TenantClsStore<TData, K>`.
  - **`@nextrush/class`:** Propagate `GUARD_DENY_STATUS_KEY = 404` (`GuardNotFoundError` / `DEFAULT_NOT_FOUND_BODY`) across direct, async, composed, and telemetry-observed guard execution paths.
  - **`@nextrush/auth`:** Forward `overrides.grants` in `createTestAuthContext()`.
  - **`@nextrush/testing`:** Add `imports?: readonly ModuleInput[]` to `TestModuleConfig` with `.override()` precedence over imported module providers.
  - **`@nextrush/schedule`:** Add optional `path`, `version`, `region`, and `cell` fields to `ScheduleTenant` for direct structural compatibility with L1 `Tenant`.

- [#196](https://github.com/0xTanzim/nextRush/pull/196) [`1299a24`](https://github.com/0xTanzim/nextRush/commit/1299a249c9c882727da5d5531dd5985f735f274a) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add Phase 2 multi-tenant AX introspection, diagnostics, and opt-in observability:
  
  - **`@nextrush/stage-meta`:** Forward `TENANCY_STAGE_KEY` inside `forwardStageMeta()`, export cycle-safe `isTenancyStage()`, and expose optional validated own-property `region` and `cell` on `AmbientTenantBinding` via `readAmbientTenantBinding()`.
  - **`@nextrush/class`:** Propagate `TENANCY_STAGE_KEY` onto lowered `StageKind.GUARD` wrappers and non-lowered fused route handlers carrying tenancy guards or tenancy middleware; use `isTenancyStage()` in `extractGuardSecurityMeta()`.
  - **`@nextrush/tenancy` & `nextrush/tenancy`:** Add pre-computed, deeply frozen, secret-free `describe(): TenancyDescription` (`schema: 'nextrush.tenancy.v1'`) on `Tenancy` and `ClassTenancyHandle`, with selector `kind` metadata and exported description types.
  - **`@nextrush/ax`:** Project `tenantScoped` onto `ApplicationModel` routes, `securityHash`, `SecurityMatrixRow`, and `SecurityMatrixSummary` (`nextrush.matrix.v1` JSON), and emit `NR_SEC_AUTH_BEFORE_TENANCY` from `analyzeSecurityPolicy()` (`doctor()`) with strict `i > firstAuthIdx` ordering so valid fused Class routes produce zero false positives.
  - **`@nextrush/telemetry`:** Add opt-in `TelemetryOptions.readAmbientTenant` (default `false`) enriching sampled SERVER spans and `nextrush.event.v1` wide events from `readAmbientTenantBinding(token.ctx.state)` inside `finalizeRequest()` with zero Prometheus metric labels, and allowlist `nextrush.tenant.{id,region,cell}` in `OPAQUE_ALLOWED_KEYS` while preserving secret scrubbing and custom `redactAttribute` hooks.

### Patch Changes

- Updated dependencies [[`1299a24`](https://github.com/0xTanzim/nextRush/commit/1299a249c9c882727da5d5531dd5985f735f274a)]:
  - @nextrush/stage-meta@1.1.0

## 2.0.0

### Major Changes

- [#152](https://github.com/0xTanzim/nextRush/pull/152) [`3b932d4`](https://github.com/0xTanzim/nextRush/commit/3b932d4cdcdb64fd3cb0ee878eed7276ef905a40) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix NextRush v5 dogfooding issues across validation, errors, and request-id/logger correlation:
  
  - **BREAKING (`@nextrush/errors`):** `ValidationError` now derives a bounded, control-char-stripped, secret-free summary message from `issues` by default (max 5 issues / 512 chars, excluding `received`), exposes `formatIssues()`, and accepts `abstract new (...args: never[]) => Error` keys in `ErrorHandlerOptions.handlers`.
  - **`@nextrush/errors`:** Add `mapError` (runs before `defaultLogger` and redacts unmapped 5xx in production), `readActiveRequestId()` / `isSafeCorrelationId()`, automatic `requestId` propagation into `errorHandler()` and `notFoundHandler()`, and optional `notFoundHandler({ message?, render? })` (double-response safe).
  - **`@nextrush/logger`:** Check validated `ctx.state[stateKey]` (default `'requestId'`) before incoming headers and generation in both `logger()` and `attachLogger()`, preventing spoofed headers from overriding `requestId({ trustIncoming: false })` without mutating `ctx.headers`. Reject dangerous `stateKey` names at construction.
  - **`@nextrush/schema`:** Add `runStandardSchemaSnapshot()` to execute pre-resolved snapshots without re-walking descriptors per request.
  - **`@nextrush/validation`:** Bump past `1.1.2`, preserve `err.message` in `toRejectedValidation()`, stop hardcoding `'Validation failed'`, and add real `arktype` conformance tests (`devDependency` only).
  - **BREAKING (`@nextrush/class`):** Use `formatValidationIssues()` in `ValidationError` and align short-circuit validation responses with `nextrush.error.v1`.
  - **`@nextrush/core`:** Let `ValidationError` own default message formatting in inline route contracts instead of hardcoding `'Validation failed'`.
  - **Companion upgrade note:** Partial upgrades across `@nextrush/types` `4.1.x -> 4.4.x` (`HttpMethod` `'QUERY'` and `@nextrush/core` structural identity) should upgrade companion packages together and replace removed `@nextrush/timer` with `@nextrush/telemetry` / `@nextrush/observe`.

- [#126](https://github.com/0xTanzim/nextRush/pull/126) [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa) Thanks [@0xTanzim](https://github.com/0xTanzim)! - IR Single-Engine Wave 5A (`ir-single-engine-phase5a-pass-manager-ax-ir`):
  
  - **Single-Owner Telemetry Contract & `TELEMETRY_CARRIER_KEY` Consolidation:** `@nextrush/types` is now the sole owner of `TelemetryObserver` (with typed `irPass?`, `shutdown?`, `flush?`, `mountEndpoints?`, `runInContext?`, `emitLog?`, `onMetricSnapshot?`, `onProfile?`), `TELEMETRY_CARRIER_KEY`, `CLASS_OBSERVED_KEY`, and `MiddlewareMeta`. Removed `TELEMETRY_CONTEXT_KEY` (`nr.telemetry`) and ad-hoc symbol backdoors (`nr.telemetryIrPass`, `nr.telemetryObserver`, `nr.telemetryShutdown`, `nr.telemetryFlush`, `nr.telemetryMountEndpoints`, `nr.telemetryContext`, `nr.telemetryRunInContext`).
  - **Deterministic `PASS_REGISTRY`, `irSchemaVersion: 1`, & `verifyIR()`:** `CompiledAppIR` now stamps `irSchemaVersion: 1` and removes eager boot `modelHash` (along with `CompiledIRDiagnostic.modelHash`). `compileApp()` executes `PASS_REGISTRY` via `runIrPasses()` and runs `verifyIR()` (`IR-INV-01`..`IR-INV-06`) in non-production builds, failing closed with `NR_IR_SCHEMA_MISMATCH`, `NR_IR_PASS_FAILED`, or `NR_IR_INVARIANT_VIOLATION`.
  - **Single Route Truth (`CompiledRouteIR` Only):** Deleted `RouteDefinition`, `Router.getRoutes()`, `routeDefinitions`, `registrations`, `pushAnyMethodDefinition`, `packages/router/src/ax-ledger.ts`, `_mwLedger`, `_mountLedger`, and `packages/core/src/ax-ledger.ts`. `CompiledRouteIR` is now the single source of truth for router introspection, child-router sealing from `PipelineSegment[]`, and `@nextrush/openapi`.
  - **AX Trace IR Pass & `AppIntrospection`:** Deleted `packages/core/src/middleware-trace.ts` and `composeTracedPipeline`; `trace()` now runs through `compileApp(app, { extraPasses: [createAxTracePass(sink)] })`. Added typed `app.introspect(): AppIntrospection` and pure `computeModelHash(ir)` in `@nextrush/core/ax`.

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

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`59ccaea`](https://github.com/0xTanzim/nextRush/commit/59ccaea1a9af2e72be19a4123a44780abe6263de) Thanks [@0xTanzim](https://github.com/0xTanzim)! - `RegisteredApplication` now exposes the core application it was registered on as `application`, so `nextrush` AX commands (`tree`, `routes`, `request`, and others) work on entries that export only the `registerModuleAsync()` result. Shutdown errors from module bootstrap are reported to stderr instead of being dropped.

- [#163](https://github.com/0xTanzim/nextRush/pull/163) [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add decoupled multi-tenant identity/auth core (`@nextrush/auth`) and `@nextrush/class` guard/AX parity (`RFC-063` / `ADR-0049`):
  
  - `@nextrush/stage-meta`: register canonical `AUTH_CONTEXT_KEY` and `GUARD_DENY_STATUS_KEY` symbols.
  - `@nextrush/errors`: add opt-in `errorHandler({ logMinStatus })` to suppress expected `4xx` error logs while preserving `5xx` diagnostics.
  - `@nextrush/class`: add `@AuthPolicy()`, `@Public()` (with inheritance precedence and `CLASS_CONFLICTING_AUTH_POLICY` conflict throws), `GuardUnauthorizedError`, `StageEffects`/`SecurityCapabilities` forwarding on constructor/prototype/instance guards and telemetry-observed routes, per-guard named stages, and `401`/`403` guard denial parity across all four mirrored sites.
  - `@nextrush/auth`: introduce pure L1 runtime-independent package (`sideEffects: false`) with progressive `createAuth()` (`auth.optional()`, `auth.protect()`), four separated contracts (`authenticate`/`composeProviders`, `resolveAuthority`/`validateImpersonation`, `authorize`/`validateScopeConstraints`/`buildScopedFilter`, and fail-closed `mandatoryAudit`), plus `./class`, `./cls`, `./better-auth`, `./jwks`, `./webhook`, and `./testing` subpaths.
  - `nextrush`: add optional `nextrush/auth` peer subpath (`AUTH_PEER_MISSING` guard when `@nextrush/auth` is not installed).

- [#152](https://github.com/0xTanzim/nextRush/pull/152) [`aabfdf9`](https://github.com/0xTanzim/nextRush/commit/aabfdf914551458572a0b0875c9108c807c0c3b5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Support explicit `catches?: readonly ErrorConstructor[]` error scoping on object-literal `ExceptionFilter` objects so literals no longer silently degrade to catch-all (`catchTypes: []`). Validates `catches` entries fail-fast with `CLASS_INVALID_FILTER_CATCHES`, copies the constructor list to prevent post-compile mutation, and handles null-prototype filter literals safely while preserving `@Catch(...)` class instances and bare literal catch-all fallbacks ([#151](https://github.com/0xTanzim/nextrush/issues/151)).

### Patch Changes

- [#187](https://github.com/0xTanzim/nextRush/pull/187) [`ffd1ef7`](https://github.com/0xTanzim/nextRush/commit/ffd1ef745232c820134cd6bb8a24b539f93c5d3f) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix dogfood issues [#176](https://github.com/0xTanzim/nextrush/issues/176), [#182](https://github.com/0xTanzim/nextrush/issues/182), [#183](https://github.com/0xTanzim/nextrush/issues/183), [#184](https://github.com/0xTanzim/nextrush/issues/184), and [#185](https://github.com/0xTanzim/nextrush/issues/185):
  
  - `@nextrush/class`: widen Stage 3 decorator context `metadata` for `exactOptionalPropertyTypes` ([#185](https://github.com/0xTanzim/nextrush/issues/185)); throw `CLASS_METHOD_SHADOWED` with a `.fix` hint when an instance property shadows a singleton route method ([#184](https://github.com/0xTanzim/nextrush/issues/184)).
  - `@nextrush/di`: widen `DualClassDecorator` `context.metadata` for `exactOptionalPropertyTypes` ([#185](https://github.com/0xTanzim/nextrush/issues/185)).
  - `@nextrush/cors`: throw `CorsConfigError('CORS_INVALID_WILDCARD_ORIGIN')` with a credential-aware `.fix` hint when an origin array contains `'*'` ([#182](https://github.com/0xTanzim/nextrush/issues/182)).
  - `@nextrush/openapi`: track `input` vs `output` JSON Schema direction cleanly, guard `JSON.stringify` inside `try/catch` with `onSchemaError`, keep custom `toJsonSchema` converters 1-arg compatible, and apply `defaultErrorResponses` (`400`/`401`/`403`/`500`) after merging sibling routes ([#176](https://github.com/0xTanzim/nextrush/issues/176)).
  - `@nextrush/runtime`: add `AbstractContextBase.toJSON()` returning only `{ method, path, params, status }` using the live `this.status` getter so adapter-private fields never leak on serialization ([#183](https://github.com/0xTanzim/nextrush/issues/183)).
  - `@nextrush/core`: emit default `405 Method Not Allowed` with `Allow` (and `Accept-Query` when present) using the original-case canonical value path when a route path exists for another method ([#177](https://github.com/0xTanzim/nextrush/issues/177)).

- [#187](https://github.com/0xTanzim/nextRush/pull/187) [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Implement the Day-Zero multi-tenant architecture (`RFC-064` v1.1) across `@nextrush/types`, `@nextrush/stage-meta`, `@nextrush/auth` (`0.3.0-beta.0` clean-break), `@nextrush/class`, `@nextrush/tenancy`, and the optional `nextrush/tenancy` umbrella subpath:
  
  - `@nextrush/tenancy` (`0.1.0-beta.1` initial): stutter-free `defineTenancy()` builder with standalone selectors (`subdomain`, `customDomain`, `header`, `pathParam`, `pathSegment`, `customSource`), result helpers (`okTenant`, `tenantNotFound`, `tenantDenied`), strict JSON freeze, synchronous L1 fast path (`middleware()` returns `undefined` on sync hit + sync `admit`), ref-counted coalesced cancellation with honest `maxInFlight` tracking, two-stage monotonic `narrow()`, O(1) `byTenantId` L1 cache preserving negative LRU entries, raw-envelope L2 `TenantStore` (`onStoreError`, `onInvalidate`, `invalidateLocal`, `bypassCache`, `minVersion`), scoped `tenantKey()`, `createTenantResourcePool()` with active-lease eviction protection, Web Crypto HMAC-SHA256 `@nextrush/tenancy/propagation` (`createTenantSigner`, `createTenantVerifier`, `trustSigned`, queue envelopes), `defineClassTenancy()` (`./class`, zero-ALS `ROUTE_CONTEXT` DI + `@Narrow`/`@Skip`/`@Optional` + `/cls` bridge), and `./testing` (`createTestTenant`, `seedTestTenant`, `createMemoryTenantStore`).
  - `@nextrush/types`: strict JSON `Tenant<TData, K>` (`region?`, `cell?`, `version?`; removes `source` and `TenantContext` alias) and `ScopedGrant<TRole, TPermission, K>`.
  - `@nextrush/stage-meta`: export `MAX_TENANT_ID_LENGTH`, `MAX_SCOPE_DEPTH`, `TENANCY_STAGE_KEY`, `AUTH_REBIND_HOOK_KEY`, `ALLOW_CROSS_TENANT_AMBIENT_KEY`, and strictly one-way `bindingCoversPath()`. Remove `isLegacyCompatible()` and two-way `isPrefixCompatible()`. Reject inherited legacy keys (`orgId`, `branchId`, `workspaceId`).
  - `@nextrush/auth` (**pre-1.0 clean-break `0.2.x -> 0.3.0-beta.0`**):
    - Removed `orgId`, `branchId`, and `workspaceId` from `TenantScope`; migrate to `path: ScopeNode[]`.
    - Replaced multi-tenant flat `roles`/`permissions` with `grants: readonly ScopedGrant[]` (`<= 256` cap; forbids mixing top-level `roles`/`permissions` with `grants`). Single-tenant apps without `@nextrush/tenancy` continue using top-level `roles`/`permissions`.
    - Unscoped authenticated principals now fail closed (`403 AUTHZ_SCOPE_DENIED` / masked `404`) when an ambient tenant is present unless `allowCrossTenantAmbient: true`.
    - Added `grantedScopes(auth, filter?)`, `AUTH_REBIND_HOOK_KEY` synchronous rebind on `narrow()`, symmetric `ALLOW_CROSS_TENANT_AMBIENT_KEY`, and `scopeClaims` mapping in JWKS claim mappers.
  - `@nextrush/class`: widen `@UseMiddleware` to accept `MiddlewareFn | Middleware` and reject auth guards registered ahead of `TENANCY_STAGE_KEY` guards at compile time with `TENANT_CONFIG_INVALID`.
  - `nextrush`: re-export the Day-Zero `@nextrush/tenancy` root API from the optional `nextrush/tenancy` peer subpath (`0 B` core impact).

- [#170](https://github.com/0xTanzim/nextRush/pull/170) [`16816dd`](https://github.com/0xTanzim/nextRush/commit/16816dda955f35a4652b5bbb670d56cb46e0c69b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Hot-path performance improvements across Node, Bun, Edge, Next.js, body-parser, and `@nextrush/class` (keeping beta prerelease channel active), plus 5-layer independent versioning alignment in `create-nextrush`:
  
  - **`@nextrush/runtime`:** inline Promise settlement, deferred retire tracking, shared runner hooks, two-slot inline response headers, Bun `staticKindInit` Headers clone for multi-header responses, batched deferred `settleDispatch` microtasks, and `hasTelemetry` guards in `web-runner.ts`.
  - **`@nextrush/adapter-node`:** two-slot inline response headers, reused flat `writeHead` arrays, extended `CONTENT_LENGTH_STR` cache (`0..512`), and optimized UTF-8 byte-length check.
  - **`@nextrush/adapter-edge`:** hoisted `EdgeContext` constructor options, direct `new EdgeContext(...)` instantiation, internal `CACHED_EDGE_PLATFORM` export, and direct `run` fetch handler in `createCloudflareHandler`.
  - **`@nextrush/adapter-nextjs`:** streamlined warm dispatch path.
  - **`@nextrush/body-parser` & `@nextrush/http-codec`:** unlocked `bodyParser` JSON fast-path, extended guarded post-parse JSON checks up to 128 KB, inlined proto-key check and indexed array traversal, and zero-array `readStreamBounded`.
  - **`@nextrush/class`:** unrolled `param-invoker`, skipped redundant `finishPlain` wrapper for interceptor-only routes on compilable hosts, and fused 4-to-6 sync parameter singleton actions in `buildFusedAction`.
  - **`create-nextrush`:** updated fallback version map for 5-layer independent versioning.

- [#161](https://github.com/0xTanzim/nextRush/pull/161) [`f7b3149`](https://github.com/0xTanzim/nextRush/commit/f7b31497557f16ff9b18047c8738a44886f1ee5b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Allow explicit `undefined` on `AppLike.telemetryObserver`, `CompileRouteInput` optional fields (`moduleName`, `telemetryObserver`, `isCompilableHost`), and `ControllerOptions.path` so `registerModule(createApp(), ...)`, `registerModuleAsync`, `registerControllers`, `compileRoute`, and `@Controller({ path: undefined })` typecheck cleanly under `exactOptionalPropertyTypes: true`. Fixes [#160](https://github.com/0xTanzim/nextRush/issues/160).

- [#157](https://github.com/0xTanzim/nextRush/pull/157) [`8e97af8`](https://github.com/0xTanzim/nextRush/commit/8e97af8082cd53d2348c5f5252ab65ee1c328d24) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Accept object-form `@Controller({ path?: string })` (in addition to string `@Controller('/path')`), defaulting omitted `path` to `''` and throwing `CLASS_INVALID_DECORATOR_TARGET` for non-string `path` values. Exports `ControllerOptions` and `ControllerOptionsInput`. Fixes [#155](https://github.com/0xTanzim/nextrush/issues/155).

- [#117](https://github.com/0xTanzim/nextRush/pull/117) [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Unify telemetry onto a single core-owned request envelope and options-closed IR pass (Phase 2 single-engine cutover):
  
  - **Types (`@nextrush/types`)**: Additive `finalizeTelemetry?` on compiled-app contracts and centralized telemetry carrier/IR-pass symbols consumed by core and adapters.
  - **Core (`@nextrush/core`)**: New `createTelemetryEnvelope()` with pooled carriers, post-guard `onRouteMatched` on `baseSlotExec`, `finalizeTelemetry` settlement (including `nr.caughtError` for handled 5xx), and removal of `TELEMETRY_COMPILER_KEY` / legacy compiler bypass.
  - **Telemetry (`@nextrush/telemetry`)**: Options-closed `TELEMETRY_IR_PASS_KEY` IR pass; delete legacy `compileInstrumented*` / `UNSAMPLE_CARRIER_MAP` paths; keep public `applyTelemetryIRPass` compatible.
  - **Router (`@nextrush/router`)**: Drop dead unsample-map reads; keep `methodToId` / route-id wiring aligned with compiled Tier-1 matching.
  - **Runtime (`@nextrush/runtime`)**: Structural optional `finalizeTelemetry?` on boot/web runner apps; exact `Response.status` settlement for deadlines, errors, and aborts.
  - **Node adapter (`@nextrush/adapter-node`)**: Wire exact-status `finalizeTelemetry` across timeout / error / success paths.
  - **Next.js adapter (`@nextrush/adapter-nextjs`)**: Read-only matcher mount-mismatch probe (no synthetic engine fetch / phantom spans).
  - **Errors (`@nextrush/errors`) & Logger (`@nextrush/logger`)**: Correlate live W3C `traceId` from real `createTelemetry()` context; never emit unsampled `000…` sentinel exemplars.
  - **Class (`@nextrush/class`)**: Align controller telemetry stage wrapping with the single-engine IR pass.
  - **Stream (`@nextrush/stream`)**: Settle owned streams through `carrier.finalize`, release ownership on pre-write `discard()`, and complete cleanup if telemetry throws.

- [#121](https://github.com/0xTanzim/nextRush/pull/121) [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Complete the single-engine dispatch consolidation: move the unified stage/middleware executor from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath (core re-exports its public surface verbatim, and the subpath also exports `toStageIR` so compiled and standalone dispatch derive stage names identically), unify standalone `Router.routes()` and lazy `Router.match()` executors onto `CompiledMatcher` slots compiled by the shared executor with version-based snapshot invalidation, and delete the legacy router executor/dispatch twin plus the legacy application pipeline compiler (replaced by a minimal unbaked-custom-router fallback in `compile-app.ts`). Centralize `isThenable`, the canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and shared protocol symbols in the `@nextrush/types` root while preserving per-site domain error semantics. Standalone routes now skip bodyless-marked middleware on GET exactly like compiled dispatch, and a settled handler `next()` now rejects in standalone dispatch too. Calling `Router.match()` returns a lightweight `RouteMatch` (`{ handler, params, middleware, routeId, routePattern }`) without a per-match `executor` closure. The exported `HandlerEntry` type no longer carries `executor`/`directSyncHandler` fields; use `router.routes()` or `router.compileMatcher()` instead.

- [#127](https://github.com/0xTanzim/nextRush/pull/127) [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#94](https://github.com/0xTanzim/nextrush/issues/94)–[#114](https://github.com/0xTanzim/nextrush/issues/114) (except [#100](https://github.com/0xTanzim/nextrush/issues/100) closed and [#110](https://github.com/0xTanzim/nextrush/issues/110) deferred): canonicalize paths before global guards, contain static/form-data symlink escapes, serialize async rate-limit consume per key, harden template attribute escaping and production error envelopes, enforce strict class guard boolean semantics, wake stream abort waiters, require CORS boot audit coverage, reject unauthorized Edge WebSocket upgrades, keep express-bridge response header store parity, canonicalize IPv6 rate-limit keys, validate wildcard registrations, pad compressible bodies against BREACH length oracles, and refuse create-nextrush scaffold writes that escape the target directory or overwrite symlinks. Also own response-header Symbol.for keys in `@nextrush/types` and drop Scorecard job-level env that broke `publish_results`.

- [#91](https://github.com/0xTanzim/nextRush/pull/91) [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add per-package `lint` scripts wired into turbo `verify` (task depends on dependency builds for type-aware lint). Tooling-only change: no runtime code changes in any package.

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock Core IR PassManager, StageEffects, and always-on structural verification (RFC-060 Wave 2):
  
  - **Types (`@nextrush/types`)**: Add slim 7-bit `StageEffects` SMI bitmask (`NONE = 0`, `PARSES_IDENTITY`..`READS_BODY`), `STAGE_EFFECTS`, `RouteAuthPolicy`, `IrDiagnostic`, `IrPassAnalysisResult`, discriminated `IrPass` (`TransformIrPass | AnalyzeIrPass`), and optional `Router.matchesMountPrefix`. Remove `CLASS_OBSERVE_PASS_KEY`.
  - **Core (`@nextrush/core`)**: Add `Application.addIrPass(pass)` with duplicate-name protection; partition `PassManager` strictly into `transform` then structurally frozen `analyze` phases with dev-only reference-diffed verification; extend `verifyIR` with `IR-INV-07..11` (mount ownership partition, effect/authPolicy partial-order preservation, mount prefix alignment, trace opt-out, zero-AX metadata acyclicity) and run it always-on before `dispatchPlan` construction. Propagate `authPolicy` and effect tags in `inline-contract`.
  - **Router (`@nextrush/router`)**: Preserve `StageEffects` on tagged handler stages during route compilation.
  - **Telemetry & Class (`@nextrush/telemetry`, `@nextrush/class`)**: Preserve `stage.effects` and `[STAGE_EFFECTS]` across `wrapStageFn` and fused class-observe handlers; register class observation passes via `app.addIrPass()` with unique deterministic names.
  - **Built-in Middleware (`@nextrush/helmet`, `@nextrush/cors`, `@nextrush/csrf`, `@nextrush/rate-limit`, `@nextrush/validation`, `@nextrush/body-parser`)**: Tag exported middleware factories with their declared `StageEffects` bits.
- Updated dependencies [[`ffd1ef7`](https://github.com/0xTanzim/nextRush/commit/ffd1ef745232c820134cd6bb8a24b539f93c5d3f), [`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2), [`3b932d4`](https://github.com/0xTanzim/nextRush/commit/3b932d4cdcdb64fd3cb0ee878eed7276ef905a40), [`085c194`](https://github.com/0xTanzim/nextRush/commit/085c194d270f3b78a173dd8a2881122b6a5c92bb), [`efeb74e`](https://github.com/0xTanzim/nextRush/commit/efeb74e669abca5b9d5daad9e31c3ae5d323043a), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`a884b06`](https://github.com/0xTanzim/nextRush/commit/a884b06b29308d293615cef9ebd5d2b4370185f3), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`dbc49cf`](https://github.com/0xTanzim/nextRush/commit/dbc49cfc43aa7dd4af276e987e94b7179a7272d2), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/di@5.0.0
  - @nextrush/stage-meta@1.0.0
  - @nextrush/types@5.0.0
  - @nextrush/errors@5.0.0
  - @nextrush/router@5.0.0

## 2.0.0-beta.6

### Patch Changes

- [#170](https://github.com/0xTanzim/nextRush/pull/170) [`16816dd`](https://github.com/0xTanzim/nextRush/commit/16816dda955f35a4652b5bbb670d56cb46e0c69b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Hot-path performance improvements across Node, Bun, Edge, Next.js, body-parser, and `@nextrush/class` (keeping beta prerelease channel active), plus 5-layer independent versioning alignment in `create-nextrush`:
  
  - **`@nextrush/runtime`:** inline Promise settlement, deferred retire tracking, shared runner hooks, two-slot inline response headers, Bun `staticKindInit` Headers clone for multi-header responses, batched deferred `settleDispatch` microtasks, and `hasTelemetry` guards in `web-runner.ts`.
  - **`@nextrush/adapter-node`:** two-slot inline response headers, reused flat `writeHead` arrays, extended `CONTENT_LENGTH_STR` cache (`0..512`), and optimized UTF-8 byte-length check.
  - **`@nextrush/adapter-edge`:** hoisted `EdgeContext` constructor options, direct `new EdgeContext(...)` instantiation, internal `CACHED_EDGE_PLATFORM` export, and direct `run` fetch handler in `createCloudflareHandler`.
  - **`@nextrush/adapter-nextjs`:** streamlined warm dispatch path.
  - **`@nextrush/body-parser` & `@nextrush/http-codec`:** unlocked `bodyParser` JSON fast-path, extended guarded post-parse JSON checks up to 128 KB, inlined proto-key check and indexed array traversal, and zero-array `readStreamBounded`.
  - **`@nextrush/class`:** unrolled `param-invoker`, skipped redundant `finishPlain` wrapper for interceptor-only routes on compilable hosts, and fused 4-to-6 sync parameter singleton actions in `buildFusedAction`.
  - **`create-nextrush`:** updated fallback version map for 5-layer independent versioning.

## 2.0.0-beta.5

### Patch Changes

- Updated dependencies []:
  - @nextrush/di@5.0.0-beta.3
  - @nextrush/errors@5.0.0-beta.3
  - @nextrush/router@5.0.0-beta.3
  - @nextrush/types@5.0.0-beta.3
  - @nextrush/stage@1.0.0-beta.3
  - @nextrush/http-codec@1.0.0-beta.3
  - @nextrush/schema@1.0.0-beta.3
  - @nextrush/stage-meta@1.0.0-beta.3

## 2.0.0-beta.4

### Patch Changes

- Updated dependencies [[`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0)]:
  - @nextrush/stage-meta@1.0.0-beta.2
  - @nextrush/di@5.0.0-beta.2
  - @nextrush/errors@5.0.0-beta.2
  - @nextrush/router@5.0.0-beta.2
  - @nextrush/stage@1.0.0-beta.2
  - @nextrush/types@5.0.0-beta.2
  - @nextrush/http-codec@1.0.0-beta.2
  - @nextrush/schema@1.0.0-beta.2

## 2.0.0-beta.3

### Minor Changes

- [#163](https://github.com/0xTanzim/nextRush/pull/163) [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add decoupled multi-tenant identity/auth core (`@nextrush/auth`) and `@nextrush/class` guard/AX parity (`RFC-063` / `ADR-0049`):
  
  - `@nextrush/stage-meta`: register canonical `AUTH_CONTEXT_KEY` and `GUARD_DENY_STATUS_KEY` symbols.
  - `@nextrush/errors`: add opt-in `errorHandler({ logMinStatus })` to suppress expected `4xx` error logs while preserving `5xx` diagnostics.
  - `@nextrush/class`: add `@AuthPolicy()`, `@Public()` (with inheritance precedence and `CLASS_CONFLICTING_AUTH_POLICY` conflict throws), `GuardUnauthorizedError`, `StageEffects`/`SecurityCapabilities` forwarding on constructor/prototype/instance guards and telemetry-observed routes, per-guard named stages, and `401`/`403` guard denial parity across all four mirrored sites.
  - `@nextrush/auth`: introduce pure L1 runtime-independent package (`sideEffects: false`) with progressive `createAuth()` (`auth.optional()`, `auth.protect()`), four separated contracts (`authenticate`/`composeProviders`, `resolveAuthority`/`validateImpersonation`, `authorize`/`validateScopeConstraints`/`buildScopedFilter`, and fail-closed `mandatoryAudit`), plus `./class`, `./cls`, `./better-auth`, `./jwks`, `./webhook`, and `./testing` subpaths.
  - `nextrush`: add optional `nextrush/auth` peer subpath (`AUTH_PEER_MISSING` guard when `@nextrush/auth` is not installed).

### Patch Changes

- Updated dependencies [[`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2)]:
  - @nextrush/stage-meta@1.0.0-beta.1
  - @nextrush/errors@5.0.0-beta.1
  - @nextrush/di@5.0.0-beta.1
  - @nextrush/router@5.0.0-beta.1
  - @nextrush/stage@1.0.0-beta.1
  - @nextrush/types@5.0.0-beta.1
  - @nextrush/http-codec@1.0.0-beta.1
  - @nextrush/schema@1.0.0-beta.1

## 2.0.0-beta.2

### Patch Changes

- [#161](https://github.com/0xTanzim/nextRush/pull/161) [`f7b3149`](https://github.com/0xTanzim/nextRush/commit/f7b31497557f16ff9b18047c8738a44886f1ee5b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Allow explicit `undefined` on `AppLike.telemetryObserver`, `CompileRouteInput` optional fields (`moduleName`, `telemetryObserver`, `isCompilableHost`), and `ControllerOptions.path` so `registerModule(createApp(), ...)`, `registerModuleAsync`, `registerControllers`, `compileRoute`, and `@Controller({ path: undefined })` typecheck cleanly under `exactOptionalPropertyTypes: true`. Fixes [#160](https://github.com/0xTanzim/nextRush/issues/160).

## 2.0.0-beta.1

### Patch Changes

- [#157](https://github.com/0xTanzim/nextRush/pull/157) [`8e97af8`](https://github.com/0xTanzim/nextRush/commit/8e97af8082cd53d2348c5f5252ab65ee1c328d24) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Accept object-form `@Controller({ path?: string })` (in addition to string `@Controller('/path')`), defaulting omitted `path` to `''` and throwing `CLASS_INVALID_DECORATOR_TARGET` for non-string `path` values. Exports `ControllerOptions` and `ControllerOptionsInput`. Fixes [#155](https://github.com/0xTanzim/nextrush/issues/155).

## 2.0.0-beta.0

### Major Changes

- Fix NextRush v5 dogfooding issues across validation, errors, and request-id/logger correlation:
  
  - **BREAKING (`@nextrush/errors`):** `ValidationError` now derives a bounded, control-char-stripped, secret-free summary message from `issues` by default (max 5 issues / 512 chars, excluding `received`), exposes `formatIssues()`, and accepts `abstract new (...args: never[]) => Error` keys in `ErrorHandlerOptions.handlers`.
  - **`@nextrush/errors`:** Add `mapError` (runs before `defaultLogger` and redacts unmapped 5xx in production), `readActiveRequestId()` / `isSafeCorrelationId()`, automatic `requestId` propagation into `errorHandler()` and `notFoundHandler()`, and optional `notFoundHandler({ message?, render? })` (double-response safe).
  - **`@nextrush/logger`:** Check validated `ctx.state[stateKey]` (default `'requestId'`) before incoming headers and generation in both `logger()` and `attachLogger()`, preventing spoofed headers from overriding `requestId({ trustIncoming: false })` without mutating `ctx.headers`. Reject dangerous `stateKey` names at construction.
  - **`@nextrush/schema`:** Add `runStandardSchemaSnapshot()` to execute pre-resolved snapshots without re-walking descriptors per request.
  - **`@nextrush/validation`:** Bump past `1.1.2`, preserve `err.message` in `toRejectedValidation()`, stop hardcoding `'Validation failed'`, and add real `arktype` conformance tests (`devDependency` only).
  - **BREAKING (`@nextrush/class`):** Use `formatValidationIssues()` in `ValidationError` and align short-circuit validation responses with `nextrush.error.v1`.
  - **`@nextrush/core`:** Let `ValidationError` own default message formatting in inline route contracts instead of hardcoding `'Validation failed'`.
  - **Companion upgrade note:** Partial upgrades across `@nextrush/types` `4.1.x -> 4.4.x` (`HttpMethod` `'QUERY'` and `@nextrush/core` structural identity) should upgrade companion packages together and replace removed `@nextrush/timer` with `@nextrush/telemetry` / `@nextrush/observe`.

- [#126](https://github.com/0xTanzim/nextRush/pull/126) [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa) Thanks [@0xTanzim](https://github.com/0xTanzim)! - IR Single-Engine Wave 5A (`ir-single-engine-phase5a-pass-manager-ax-ir`):
  
  - **Single-Owner Telemetry Contract & `TELEMETRY_CARRIER_KEY` Consolidation:** `@nextrush/types` is now the sole owner of `TelemetryObserver` (with typed `irPass?`, `shutdown?`, `flush?`, `mountEndpoints?`, `runInContext?`, `emitLog?`, `onMetricSnapshot?`, `onProfile?`), `TELEMETRY_CARRIER_KEY`, `CLASS_OBSERVED_KEY`, and `MiddlewareMeta`. Removed `TELEMETRY_CONTEXT_KEY` (`nr.telemetry`) and ad-hoc symbol backdoors (`nr.telemetryIrPass`, `nr.telemetryObserver`, `nr.telemetryShutdown`, `nr.telemetryFlush`, `nr.telemetryMountEndpoints`, `nr.telemetryContext`, `nr.telemetryRunInContext`).
  - **Deterministic `PASS_REGISTRY`, `irSchemaVersion: 1`, & `verifyIR()`:** `CompiledAppIR` now stamps `irSchemaVersion: 1` and removes eager boot `modelHash` (along with `CompiledIRDiagnostic.modelHash`). `compileApp()` executes `PASS_REGISTRY` via `runIrPasses()` and runs `verifyIR()` (`IR-INV-01`..`IR-INV-06`) in non-production builds, failing closed with `NR_IR_SCHEMA_MISMATCH`, `NR_IR_PASS_FAILED`, or `NR_IR_INVARIANT_VIOLATION`.
  - **Single Route Truth (`CompiledRouteIR` Only):** Deleted `RouteDefinition`, `Router.getRoutes()`, `routeDefinitions`, `registrations`, `pushAnyMethodDefinition`, `packages/router/src/ax-ledger.ts`, `_mwLedger`, `_mountLedger`, and `packages/core/src/ax-ledger.ts`. `CompiledRouteIR` is now the single source of truth for router introspection, child-router sealing from `PipelineSegment[]`, and `@nextrush/openapi`.
  - **AX Trace IR Pass & `AppIntrospection`:** Deleted `packages/core/src/middleware-trace.ts` and `composeTracedPipeline`; `trace()` now runs through `compileApp(app, { extraPasses: [createAxTracePass(sink)] })`. Added typed `app.introspect(): AppIntrospection` and pure `computeModelHash(ir)` in `@nextrush/core/ax`.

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

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`59ccaea`](https://github.com/0xTanzim/nextRush/commit/59ccaea1a9af2e72be19a4123a44780abe6263de) Thanks [@0xTanzim](https://github.com/0xTanzim)! - `RegisteredApplication` now exposes the core application it was registered on as `application`, so `nextrush` AX commands (`tree`, `routes`, `request`, and others) work on entries that export only the `registerModuleAsync()` result. Shutdown errors from module bootstrap are reported to stderr instead of being dropped.

- Support explicit `catches?: readonly ErrorConstructor[]` error scoping on object-literal `ExceptionFilter` objects so literals no longer silently degrade to catch-all (`catchTypes: []`). Validates `catches` entries fail-fast with `CLASS_INVALID_FILTER_CATCHES`, copies the constructor list to prevent post-compile mutation, and handles null-prototype filter literals safely while preserving `@Catch(...)` class instances and bare literal catch-all fallbacks ([#151](https://github.com/0xTanzim/nextrush/issues/151)).

### Patch Changes

- [#117](https://github.com/0xTanzim/nextRush/pull/117) [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Unify telemetry onto a single core-owned request envelope and options-closed IR pass (Phase 2 single-engine cutover):
  
  - **Types (`@nextrush/types`)**: Additive `finalizeTelemetry?` on compiled-app contracts and centralized telemetry carrier/IR-pass symbols consumed by core and adapters.
  - **Core (`@nextrush/core`)**: New `createTelemetryEnvelope()` with pooled carriers, post-guard `onRouteMatched` on `baseSlotExec`, `finalizeTelemetry` settlement (including `nr.caughtError` for handled 5xx), and removal of `TELEMETRY_COMPILER_KEY` / legacy compiler bypass.
  - **Telemetry (`@nextrush/telemetry`)**: Options-closed `TELEMETRY_IR_PASS_KEY` IR pass; delete legacy `compileInstrumented*` / `UNSAMPLE_CARRIER_MAP` paths; keep public `applyTelemetryIRPass` compatible.
  - **Router (`@nextrush/router`)**: Drop dead unsample-map reads; keep `methodToId` / route-id wiring aligned with compiled Tier-1 matching.
  - **Runtime (`@nextrush/runtime`)**: Structural optional `finalizeTelemetry?` on boot/web runner apps; exact `Response.status` settlement for deadlines, errors, and aborts.
  - **Node adapter (`@nextrush/adapter-node`)**: Wire exact-status `finalizeTelemetry` across timeout / error / success paths.
  - **Next.js adapter (`@nextrush/adapter-nextjs`)**: Read-only matcher mount-mismatch probe (no synthetic engine fetch / phantom spans).
  - **Errors (`@nextrush/errors`) & Logger (`@nextrush/logger`)**: Correlate live W3C `traceId` from real `createTelemetry()` context; never emit unsampled `000…` sentinel exemplars.
  - **Class (`@nextrush/class`)**: Align controller telemetry stage wrapping with the single-engine IR pass.
  - **Stream (`@nextrush/stream`)**: Settle owned streams through `carrier.finalize`, release ownership on pre-write `discard()`, and complete cleanup if telemetry throws.

- [#121](https://github.com/0xTanzim/nextRush/pull/121) [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Complete the single-engine dispatch consolidation: move the unified stage/middleware executor from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath (core re-exports its public surface verbatim, and the subpath also exports `toStageIR` so compiled and standalone dispatch derive stage names identically), unify standalone `Router.routes()` and lazy `Router.match()` executors onto `CompiledMatcher` slots compiled by the shared executor with version-based snapshot invalidation, and delete the legacy router executor/dispatch twin plus the legacy application pipeline compiler (replaced by a minimal unbaked-custom-router fallback in `compile-app.ts`). Centralize `isThenable`, the canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and shared protocol symbols in the `@nextrush/types` root while preserving per-site domain error semantics. Standalone routes now skip bodyless-marked middleware on GET exactly like compiled dispatch, and a settled handler `next()` now rejects in standalone dispatch too. Calling `Router.match()` returns a lightweight `RouteMatch` (`{ handler, params, middleware, routeId, routePattern }`) without a per-match `executor` closure. The exported `HandlerEntry` type no longer carries `executor`/`directSyncHandler` fields; use `router.routes()` or `router.compileMatcher()` instead.

- [#127](https://github.com/0xTanzim/nextRush/pull/127) [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#94](https://github.com/0xTanzim/nextrush/issues/94)–[#114](https://github.com/0xTanzim/nextrush/issues/114) (except [#100](https://github.com/0xTanzim/nextrush/issues/100) closed and [#110](https://github.com/0xTanzim/nextrush/issues/110) deferred): canonicalize paths before global guards, contain static/form-data symlink escapes, serialize async rate-limit consume per key, harden template attribute escaping and production error envelopes, enforce strict class guard boolean semantics, wake stream abort waiters, require CORS boot audit coverage, reject unauthorized Edge WebSocket upgrades, keep express-bridge response header store parity, canonicalize IPv6 rate-limit keys, validate wildcard registrations, pad compressible bodies against BREACH length oracles, and refuse create-nextrush scaffold writes that escape the target directory or overwrite symlinks. Also own response-header Symbol.for keys in `@nextrush/types` and drop Scorecard job-level env that broke `publish_results`.

- [#91](https://github.com/0xTanzim/nextRush/pull/91) [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add per-package `lint` scripts wired into turbo `verify` (task depends on dependency builds for type-aware lint). Tooling-only change: no runtime code changes in any package.

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock Core IR PassManager, StageEffects, and always-on structural verification (RFC-060 Wave 2):
  
  - **Types (`@nextrush/types`)**: Add slim 7-bit `StageEffects` SMI bitmask (`NONE = 0`, `PARSES_IDENTITY`..`READS_BODY`), `STAGE_EFFECTS`, `RouteAuthPolicy`, `IrDiagnostic`, `IrPassAnalysisResult`, discriminated `IrPass` (`TransformIrPass | AnalyzeIrPass`), and optional `Router.matchesMountPrefix`. Remove `CLASS_OBSERVE_PASS_KEY`.
  - **Core (`@nextrush/core`)**: Add `Application.addIrPass(pass)` with duplicate-name protection; partition `PassManager` strictly into `transform` then structurally frozen `analyze` phases with dev-only reference-diffed verification; extend `verifyIR` with `IR-INV-07..11` (mount ownership partition, effect/authPolicy partial-order preservation, mount prefix alignment, trace opt-out, zero-AX metadata acyclicity) and run it always-on before `dispatchPlan` construction. Propagate `authPolicy` and effect tags in `inline-contract`.
  - **Router (`@nextrush/router`)**: Preserve `StageEffects` on tagged handler stages during route compilation.
  - **Telemetry & Class (`@nextrush/telemetry`, `@nextrush/class`)**: Preserve `stage.effects` and `[STAGE_EFFECTS]` across `wrapStageFn` and fused class-observe handlers; register class observation passes via `app.addIrPass()` with unique deterministic names.
  - **Built-in Middleware (`@nextrush/helmet`, `@nextrush/cors`, `@nextrush/csrf`, `@nextrush/rate-limit`, `@nextrush/validation`, `@nextrush/body-parser`)**: Tag exported middleware factories with their declared `StageEffects` bits.
- Updated dependencies [[`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), `3b932d4`, [`085c194`](https://github.com/0xTanzim/nextRush/commit/085c194d270f3b78a173dd8a2881122b6a5c92bb), [`efeb74e`](https://github.com/0xTanzim/nextRush/commit/efeb74e669abca5b9d5daad9e31c3ae5d323043a), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`a884b06`](https://github.com/0xTanzim/nextRush/commit/a884b06b29308d293615cef9ebd5d2b4370185f3), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`dbc49cf`](https://github.com/0xTanzim/nextRush/commit/dbc49cfc43aa7dd4af276e987e94b7179a7272d2), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0-beta.0
  - @nextrush/errors@5.0.0-beta.0
  - @nextrush/router@5.0.0-beta.0
  - @nextrush/di@5.0.0-beta.0
  - @nextrush/http-codec@1.0.0-beta.0
  - @nextrush/schema@1.0.0-beta.0
  - @nextrush/stage@1.0.0-beta.0
  - @nextrush/stage-meta@1.0.0-beta.0

## 1.2.0

### Minor Changes

- [#83](https://github.com/0xTanzim/nextRush/pull/83) [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add first-class support for the HTTP `QUERY` method (RFC 10008): a safe, idempotent, cacheable request that carries its query in the body.
  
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

- [#83](https://github.com/0xTanzim/nextRush/pull/83) [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add NextRush's multi-runtime observability stack (RFC-055, ADR-0041) across telemetry, OpenTelemetry export, and sampled profiling, and remove the deprecated `@nextrush/timer` package:
  
  - **New `@nextrush/telemetry`**: Pure-Web L1 core (`0` runtime deps) with dense `HistogramBank`, optional `HdrHistogram`, `CardinalityGuard` (`maxSeries: 1000`), fail-closed W3C `traceparent`/`baggage`, header/query redaction, `100/s` error-storm token bucket, Prometheus/OpenMetrics/JSON `/_nextrush/metrics`, `/_nextrush/traces/stream`, `injectTraceHeaders()`, `createTracedFetch()`, `getLogCorrelation()`, absorbed `responseTime()`/`serverTiming()` middleware, plus `./cls`, `./diagnostics`, and `./worker` (`SharedArrayBuffer` SPSC ring, `cgroup v2`/`smaps_rollup` PSS reader, `N:1` hub) subpaths.
  - **New `@nextrush/otel`**: Zero-dependency hybrid OTLP/HTTP (`application/x-protobuf` & `application/json`) wire codec with sticky `415` downgrade, `gzip` compression, `OTEL_DENO=true` enrich bridge, and lazy `@opentelemetry/api` bridge.
  - **New `@nextrush/profiler`**: Capability-negotiated multi-runtime CPU/heap profiler (`node-v8`, `bun-jsc`, `deno-v8`, `none` edge stub), memory leak watchdog (`healthCheck()`), 3-snapshot heap diff, and single-flight/cooldown-guarded `POST /_nextrush/profile`.
  - **Core, Class, Stream & Adapters**: Compile-time `TelemetryObserver` seam in `@nextrush/core`, `@Span`/`@Metric` decorators & 11-stage instrumentation in `@nextrush/class` (re-exported from `nextrush/class`), streaming TTFT & abort `inFlight` tracking in `@nextrush/stream`, `onShed` 503 reporting in `@nextrush/adapter-node`, and `waitUntil` telemetry flush in `@nextrush/adapter-edge` / `@nextrush/adapter-serverless`.
  - **Removed `@nextrush/timer`**: Hard-removed `packages/middleware/timer/`; use `responseTime()` and `serverTiming()` from `@nextrush/telemetry` instead.

### Patch Changes

- Updated dependencies [[`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860)]:
  - @nextrush/router@4.4.0
  - @nextrush/types@4.4.0
  - @nextrush/di@4.4.0
  - @nextrush/errors@4.4.0

## 1.1.0

### Minor Changes

- [`912323b`](https://github.com/0xTanzim/nextRush/commit/912323b8a706889dbf06b6f2e2b2562fbdfacbcc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add first-class support for the HTTP `QUERY` method (RFC 10008): a safe, idempotent, cacheable request that carries its query in the body.
  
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

- Add NextRush's multi-runtime observability stack (RFC-055, ADR-0041) across telemetry, OpenTelemetry export, and sampled profiling, and remove the deprecated `@nextrush/timer` package:
  
  - **New `@nextrush/telemetry`**: Pure-Web L1 core (`0` runtime deps) with dense `HistogramBank`, optional `HdrHistogram`, `CardinalityGuard` (`maxSeries: 1000`), fail-closed W3C `traceparent`/`baggage`, header/query redaction, `100/s` error-storm token bucket, Prometheus/OpenMetrics/JSON `/_nextrush/metrics`, `/_nextrush/traces/stream`, `injectTraceHeaders()`, `createTracedFetch()`, `getLogCorrelation()`, absorbed `responseTime()`/`serverTiming()` middleware, plus `./cls`, `./diagnostics`, and `./worker` (`SharedArrayBuffer` SPSC ring, `cgroup v2`/`smaps_rollup` PSS reader, `N:1` hub) subpaths.
  - **New `@nextrush/otel`**: Zero-dependency hybrid OTLP/HTTP (`application/x-protobuf` & `application/json`) wire codec with sticky `415` downgrade, `gzip` compression, `OTEL_DENO=true` enrich bridge, and lazy `@opentelemetry/api` bridge.
  - **New `@nextrush/profiler`**: Capability-negotiated multi-runtime CPU/heap profiler (`node-v8`, `bun-jsc`, `deno-v8`, `none` edge stub), memory leak watchdog (`healthCheck()`), 3-snapshot heap diff, and single-flight/cooldown-guarded `POST /_nextrush/profile`.
  - **Core, Class, Stream & Adapters**: Compile-time `TelemetryObserver` seam in `@nextrush/core`, `@Span`/`@Metric` decorators & 11-stage instrumentation in `@nextrush/class` (re-exported from `nextrush/class`), streaming TTFT & abort `inFlight` tracking in `@nextrush/stream`, `onShed` 503 reporting in `@nextrush/adapter-node`, and `waitUntil` telemetry flush in `@nextrush/adapter-edge` / `@nextrush/adapter-serverless`.
  - **Removed `@nextrush/timer`**: Hard-removed `packages/middleware/timer/`; use `responseTime()` and `serverTiming()` from `@nextrush/telemetry` instead.

### Patch Changes

- Updated dependencies [`faaf886`, [`912323b`](https://github.com/0xTanzim/nextRush/commit/912323b8a706889dbf06b6f2e2b2562fbdfacbcc), `b155646`]:
  - @nextrush/router@4.3.0
  - @nextrush/types@4.3.0
  - @nextrush/di@4.3.0
  - @nextrush/errors@4.3.0

## 1.0.4

### Patch Changes

- Updated dependencies [[`914f2de`](https://github.com/0xTanzim/nextRush/commit/914f2de19ffbb4ff1790f5be86eadcc771bb7611), [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140), [`4bb3dbf`](https://github.com/0xTanzim/nextRush/commit/4bb3dbf195cdc67833c598e3db1e70efa02bc93e), [`73fd473`](https://github.com/0xTanzim/nextRush/commit/73fd4736234780455adf95e69cc981d52b84422b)]:
  - @nextrush/types@4.2.0
  - @nextrush/core@4.2.0
  - @nextrush/router@4.2.0
  - @nextrush/errors@4.2.0
  - @nextrush/di@4.2.0

## 1.0.3

### Patch Changes

- [#63](https://github.com/0xTanzim/nextRush/pull/63) [`4bdf830`](https://github.com/0xTanzim/nextRush/commit/4bdf8303cbeed3bf4351d035935c44d5110f8738) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Opt-in lazy body parsing: `bodyParser({ lazy: true })` defers the read and the parse until the
  application calls `await ctx.readBody()`, so a request whose body is never read costs no body work.

  ```ts
  app.use(bodyParser({ lazy: true }));

  app.post('/hooks', async (ctx) => {
    const payload = await ctx.readBody<{ action: string }>(); // the only trigger
    return ctx.json({ received: payload.action });
  });
  ```

  Eager parsing remains the default and its behaviour is unchanged: same error codes, statuses,
  envelopes, `verify` ordering, and `rawBody` timing.

  On a request a lazy parser claimed, `ctx.body` throws `BODY_NOT_READ` until `readBody()` succeeds,
  so a missing await fails loudly instead of looking like an empty body. `readBody()` exists in both
  modes, reads the stream once, shares an in-flight read between concurrent callers, and caches a
  failure for the rest of the request. A write to `ctx.body` (a validation coercion, a terminal
  framework write) settles the body: a later `readBody()` returns the written value.

  `@nextrush/validation`, `@nextrush/class` guards and `@Body()` parameters, and `@nextrush/csrf`'s
  default extractor now consume the body through `readBody()`, so they work in both modes.

  **Implementer note (release classification).** `Context.readBody()` is a required member of the
  public contract. Applications are unaffected, but a custom `Context` implementation — an external
  adapter or a hand-written test double — must add it or stop compiling. Whether that warrants a
  major bump of `@nextrush/types` (and, through the fixed group, the whole framework) or a minor
  with a documented implementer note is a maintainer call; this changeset proposes minor.

  The evidence for the minor reading: every first-party context is either `WebContextBase`-derived (the
  Web adapters) or `NodeContext`, and both implement `readBody()` now. No package, example, or guide
  implements `Context` from scratch — the adapter documentation describes adapters as extending the
  shared base — so the break reaches hand-written test doubles and hypothetical from-scratch adapters,
  not applications. Adding a required member to `Context` also has precedent here (`ctx.cookies`,
  RFC-034). A major is still defensible if the project treats the interface as an implementable
  contract; the difference is a policy decision, not a technical one.

  Measured on Bun 1.4.4 with a 1 KB JSON `POST`: an unread lazy request drops from 9.39 µs to
  6.45 µs (−31 %); a request that reads pays ~0.4–0.5 µs more than eager. Details in RFC-047 §14.

- Updated dependencies [[`23e927a`](https://github.com/0xTanzim/nextRush/commit/23e927ae3d41b655da6e6862272356df7a2d481f), [`57d4713`](https://github.com/0xTanzim/nextRush/commit/57d4713e607d071112db9250c9e6e7984214fc15), [`9e6de5f`](https://github.com/0xTanzim/nextRush/commit/9e6de5f81b93401198138d11f6c2eaf5948502ad), [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b), [`2d0f0c1`](https://github.com/0xTanzim/nextRush/commit/2d0f0c185165d50960e2c66b4a9c714d1463381b), [`4bdf830`](https://github.com/0xTanzim/nextRush/commit/4bdf8303cbeed3bf4351d035935c44d5110f8738), [`b882dc8`](https://github.com/0xTanzim/nextRush/commit/b882dc8677b60c1b0f5f5cf62bdf099cabcd3153), [`ca01a63`](https://github.com/0xTanzim/nextRush/commit/ca01a63205e3bfec5fe4b85f5daad57383d1be8e), [`a701579`](https://github.com/0xTanzim/nextRush/commit/a701579e7ac52bfeab8a5d8c539e07b40661e885)]:
  - @nextrush/core@4.1.0
  - @nextrush/router@4.1.0
  - @nextrush/types@4.1.0
  - @nextrush/errors@4.1.0
  - @nextrush/di@4.1.0

## 1.0.2

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

- Updated dependencies [[`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8), [`b2a5e2c`](https://github.com/0xTanzim/nextRush/commit/b2a5e2c6d399f4ed6453df412652a8abf8ea55fd)]:
  - @nextrush/errors@4.0.2
  - @nextrush/router@4.0.2
  - @nextrush/types@4.0.2
  - @nextrush/core@4.0.2
  - @nextrush/di@4.0.2

## 1.0.1

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@4.0.1
  - @nextrush/errors@4.0.1
  - @nextrush/core@4.0.1
  - @nextrush/router@4.0.1
  - @nextrush/di@4.0.1

## 1.0.0

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

- Updated dependencies [[`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9)]:
  - @nextrush/core@4.0.0
  - @nextrush/di@4.0.0
  - @nextrush/errors@4.0.0
  - @nextrush/router@4.0.0
  - @nextrush/types@4.0.0

## 1.0.0-beta.2

### Patch Changes

- Consolidated patch release across all NextRush public packages.

- Updated dependencies []:
  - @nextrush/core@4.0.0-beta.2
  - @nextrush/di@4.0.0-beta.2
  - @nextrush/errors@4.0.0-beta.2
  - @nextrush/router@4.0.0-beta.2
  - @nextrush/types@4.0.0-beta.2

## 1.0.0-beta.1

### Patch Changes

- Updated dependencies [[`207dbca`](https://github.com/0xTanzim/nextRush/commit/207dbca2ee20a0ce7a00fe6ee14615bbb56562a2)]:
  - @nextrush/types@4.0.0-beta.1
  - @nextrush/core@4.0.0-beta.1
  - @nextrush/di@4.0.0-beta.1
  - @nextrush/errors@4.0.0-beta.1
  - @nextrush/router@4.0.0-beta.1

## 1.0.0-beta.0

### Major Changes

- 4231f6e: **BREAKING**: `nextrush`'s functional install no longer carries the class/DI stack, and
  `@nextrush/class`'s `RouteMetadata` type is renamed to `ControllerRouteMetadata`.

  **`nextrush`** (meta package): `@nextrush/class`, `@nextrush/di`, and `reflect-metadata` moved
  from `dependencies` to **optional `peerDependencies`**. A functional-only `pnpm add nextrush`
  no longer resolves the class runtime, the DI container, `tsyringe`, or `reflect-metadata` —
  closing the gap between the framework's "install only what you need" promise and what it
  actually shipped (see `report/framework/framework-composition-review.md`, F-01).

  **Migration:** if your project uses `nextrush/class` (decorators, DI, controllers), add the
  peer explicitly:

  ```bash
  pnpm add @nextrush/class reflect-metadata
  ```

  If you never install it, importing `nextrush/class` now fails with an actionable message
  naming the exact install command rather than an opaque module-resolution error. Projects
  scaffolded by `create-nextrush`'s **class-based** or **full** templates already add
  `@nextrush/class` for you — no action needed there.

  **`@nextrush/class`**: the decorator-storage interface `RouteMetadata` is renamed to
  `ControllerRouteMetadata`, reserving the name `RouteMetadata` for the single, unrelated,
  renderer-facing contract in `@nextrush/types` (re-exported via `nextrush`'s `.` entry). The two
  types had collided under one name with structurally incompatible shapes (F-02).

  **Migration:**

  ```ts
  // Before
  import type { RouteMetadata } from 'nextrush/class';

  // After
  import type { ControllerRouteMetadata } from 'nextrush/class';
  ```

  A `@deprecated` `RouteMetadata` alias for `ControllerRouteMetadata` ships in `nextrush/class`
  for this release only — it will be removed in the next major.

  **`create-nextrush`** (minor): the class-based and full templates now add `@nextrush/class`
  explicitly to the generated `package.json` (previously relied on it being a free transitive
  dependency of `nextrush`, which is no longer true after the change above).

  See `docs/guides/migration-framework-composition.md` for the full before/after guide and
  `docs/RFC/framework-composition/020-framework-composition-integrity.md` for the rationale.

- 7a05218: **BREAKING**: Removed `@nextrush/controllers` and `@nextrush/decorators`.

  Both packages were pure compatibility shims — every export was a straight re-export from
  `@nextrush/class` (six DI symbols in `@nextrush/controllers` re-exported from `@nextrush/di`
  instead, with an identical end result). Neither package contained any logic of its own. A
  repo-wide sweep found zero internal consumers, and the migration tooling this removal depends on
  already existed and was already tested from the earlier class-consolidation effort.

  **Migration:**

  ```bash
  nextrush codemod consolidate-imports "src/**/*.ts"
  ```

  This automated codemod rewrites imports from either removed package into a single merged
  `nextrush/class` import, preserving `import type` and aliases, and is idempotent. Or migrate
  manually:

  ```diff
  - import { Controller, Get, UseGuard } from '@nextrush/decorators';
  - import { registerControllers } from '@nextrush/controllers';
  + import { Controller, Get, UseGuard, registerControllers } from 'nextrush/class';
  ```

  Every symbol either package re-exported remains available at its current location in
  `nextrush/class` (or `@nextrush/di` directly) — only the two old import paths are gone. See
  [Deprecations](https://github.com/0xTanzim/nextRush/blob/2a488ee7/apps/website/content/docs/migrate/deprecations.mdx)
  for the complete symbol-by-symbol map.

  `nextrush` (the meta package) had `@nextrush/controllers` and `@nextrush/decorators` listed as
  direct dependencies with no code actually importing from either — both were removed from its
  `package.json`. `@nextrush/class`'s own version bumps because it is now the sole owner of the
  decorator/controller surface these two packages used to share responsibility for documenting and
  distributing, with no functional change to `@nextrush/class` itself.

### Patch Changes

- eee4462: Reliability hardening: bounded teardown, deterministic streaming, and cross-runtime request-timeout
  parity.

  A reliability audit (`report/reliability/reliability-framework-review.md`) found three failure
  paths that only surface in multi-week, streaming-heavy production runs. All fixes are additive or
  observable-behavior-only; no existing public signature is removed or narrowed.

  **`@nextrush/core`**
  - `Application.close(options?: { timeout?: number })` — bounds total teardown time. Omitting
    `timeout` is byte-identical to today's unbounded behavior. A teardown unit that doesn't finish in
    time is reported as a `TeardownTimeoutError` (exported) in the returned `Error[]`, naming which
    unit timed out, instead of hanging `close()` indefinitely.
  - `Application.onClose(hook)` — new teardown-registration API for subsystems outside the extension
    system (stateful middleware, long-lived services). Runs under the same bounded, per-hook-isolated
    guarantee as extension `destroy()`, reverse of registration order.
  - `Application.isDraining` — new getter, `true` from the moment `close()` begins until teardown
    completes. Shutdown start and any teardown failure/timeout are now logged via `app.logger`.

  **`@nextrush/class`** — a throwing `onShutdown()` service hook no longer strands every later
  service's teardown; each hook is now isolated (errors collected into an `AggregateError`).

  **`@nextrush/adapter-node`**
  - Streaming responses (`ctx.sse`/`ctx.stream`/`ctx.ndjson`/`ctx.sendStream`) now settle
    deterministically when the client disconnects while backpressured — previously the handler's
    promise could hang forever, stranding any `finally` cleanup after the stream call.
  - Graceful drain now releases idle keep-alive connections at drain start (`server
.closeIdleConnections()`) instead of only at the force-close timeout, and advertises `Connection:
close` on responses completed while draining — both reduce shutdown latency.
  - `drainAndClose` now passes `shutdownTimeout` as the teardown budget to `app.close()`, bounding
    the whole shutdown, not just the socket drain.
  - The request-abort-detection path no longer uses the deprecated `req.on('aborted')` event.
  - A body read that is interrupted by a client disconnect now rejects with a typed
    `RequestAbortedError` (from `@nextrush/runtime`) instead of a generic `Error`.
  - A response that completes without an explicit `Content-Type` now always gets one.

  **`@nextrush/adapter-bun` / `@nextrush/adapter-deno`** — `close()` now passes the same teardown
  budget into `app.close()`, so a hung extension teardown can no longer hang shutdown past
  `shutdownTimeout` on these runtimes either.

  **`@nextrush/runtime`**
  - New `RequestAbortedError` export (a `BadRequestError` subclass) — the typed client-abort
    condition used by the Node adapter's body-read path.
  - New `deriveDeadlineSignal(parentSignal, ms)` export — derives a child `AbortSignal` that aborts
    when either `ms` elapses or the parent signal aborts, for per-operation deadlines built on
    `ctx.signal`.

  **`@nextrush/websocket`**
  - The heartbeat interval is now `unref()`'d, so a missed disposal no longer keeps the process alive
    after an otherwise-complete graceful shutdown.
  - New `createWebSocketExtension()` export — offers the WebSocket server as a self-disposing
    `Extension` (`app.extend(createWebSocketExtension())`), whose `destroy()` calls `wss.close()` on
    `app.close()`. The existing `createWebSocket()` factory is unchanged, for manual/advanced attach.

  **`@nextrush/health`** — `CheckFn` now optionally receives an `AbortSignal` that aborts when the
  check exceeds `checkTimeoutMs`, so a cooperative check can cancel its in-flight work instead of
  leaking an orphaned operation on every probe. Existing signal-less checks are unaffected.

  **`@nextrush/rate-limit`** — `rateLimit()` accepts an optional `app` field; when provided (and no
  custom `store` is supplied), the default in-memory store's cleanup interval is registered via
  `app.onClose` for deterministic disposal, instead of relying solely on its `unref()`'d interval.

  None of the above changes default behavior for an application that does not opt into the new
  options — `timeout`/`onClose`/`createWebSocketExtension`/the health `signal` parameter are all
  additive. The Node adapter's streaming-disconnect fix, idle-drain release, and `Content-Type`/typed-
  abort corrections are observable-behavior fixes on paths that were previously incorrect, not new
  opt-in surfaces.

- 793d596: **BREAKING**: Removed a batch of dead backward-compatibility aliases across several packages.
  Each had been superseded for at least one release and carried zero remaining internal use.

  **Adapters (`@nextrush/adapter-bun`, `-deno`, `-node`)**: removed the deprecated
  `ServeOptions.hostname` / `ServerInstance.hostname` fields. Use `host` instead — it was already
  the canonical field; `hostname` was accepted only as a fallback.

  **Adapters (`@nextrush/adapter-bun`, `-deno`, `-edge`)**: removed the `{Bun,Deno,Edge}BodySource`
  type/value aliases and their `create{Bun,Deno,Edge}BodySource` factory functions. Use
  `WebBodySource` / `createWebBodySource` from `@nextrush/runtime` — the aliases were pure
  re-exports pointing at the same implementation.

  **`@nextrush/core`**: removed the `createHttpError` alias. Use `createError` (same function,
  different name) from `@nextrush/core`, `@nextrush/errors`, or `nextrush`.

  **`@nextrush/errors`**: removed `ErrorContext` (use `Context` from `@nextrush/types`),
  `ErrorMiddleware` (use `Middleware` from `@nextrush/types`), and `catchAsync()` (it was a no-op
  wrapper — `return handler` — remove the call, your handler already works without it; async
  errors propagate to `errorHandler()` on their own).

  **`@nextrush/body-parser`**: removed the Node-stream fallback path — `BodyParserContext.raw`,
  the `RequestStream` interface, and the `BodyParserMiddleware` type alias (use `Middleware` from
  `@nextrush/types`). Body parsing now requires `ctx.bodySource`, which every current adapter
  (Node, Bun, Deno, Edge) already provides — this only affects a custom/third-party adapter that
  never implemented `bodySource`.

  **`@nextrush/helmet`**: removed `frameguard()`, the `frameguard` option on `helmet()`, and the
  `XFrameOptionsValue` type. `X-Frame-Options` is superseded by the Content-Security-Policy
  `frame-ancestors` directive, which every modern browser honors. Replace
  `helmet({ frameguard: 'DENY' })` with
  `helmet({ contentSecurityPolicy: { directives: { 'frame-ancestors': ["'none'"] } } })` (or
  `["'self'"]` for the `SAMEORIGIN` equivalent).

  **`@nextrush/cors`**: removed the `CorsMiddleware` type alias (confirmed zero real usage anywhere
  in this repo). Use `Middleware` from `@nextrush/types`.

  **`nextrush`** (meta package): re-exported `catchAsync` — bumped as a consequence of the
  `@nextrush/errors` removal above. `@nextrush/class` bumped patch since it re-exports
  `@nextrush/di` symbols that are unaffected, included only because its own test suite exercises
  `@nextrush/core`'s error re-exports.

  No migration tooling is provided for this batch — every replacement is a one-line rename or
  import-path swap (`frameguard` is the one exception, needing a CSP directive instead of a
  function call; see the table in
  [the upgrade guide](https://github.com/0xTanzim/nextRush/blob/2a488ee7/apps/website/content/docs/migrate/upgrade-guide.mdx)
  for the full old → new mapping).

- 70197bb: Three small papercut fixes, batched because they touch the same class/router package pair:

  - **`@nextrush/router`**: `router.ts` (918 lines) split into `matching.ts`, `match-route.ts`,
    `composition.ts`, `middleware-adapter.ts`, and `registration.ts` along its existing thematic
    seams (matching engine, sub-router composition, middleware adaptation, route registration).
    `Router`'s public shape, exported symbols, and dispatch behavior are unchanged — confirmed via
    the package's public-surface snapshot test (byte-identical before/after) and the full
    behavioral suite (212/212 passing at every extraction step, not just at the end). Purely
    internal file reorganization.

  - **`@nextrush/router` + `@nextrush/class`**: `@All()`/`app.all()` (and `router.group(...).all()`)
    now register a single ANY-method route-table entry instead of one entry per explicitly-
    enumerated HTTP method. All 7 standard verbs still match an `@All()` route identically — this
    changes only what `getRoutes()` reports for an `@All()` route (1 row instead of 7), not
    dispatch. `@nextrush/openapi`, the one in-repo consumer of `getRoutes()` found via a codebase-
    wide search, was updated in the same change: previously it silently emitted only 1 of 7
    expected operations for an `@All()` route in a generated OpenAPI spec (a real correctness bug),
    now it correctly expands an ANY-method row into one operation per standard verb. New,
    additive `RouteDefinition.isAnyMethod?: boolean` field in `@nextrush/types`.

  - **`@nextrush/class`**: `@Body()` resolving to nothing because no body-parser middleware ran now
    throws a `MissingParameterError` whose message names the likely fix (`app.use(json())`),
    instead of the same generic message used for every other missing-parameter case. Other
    parameter sources (`@Param`, `@Query`, `@Header`) are unaffected — the hint is scoped to the
    body source specifically, where "no parser ran" is the common, previously-unexplained cause.

- Updated dependencies [2820a4c]
- Updated dependencies [eee4462]
- Updated dependencies [793d596]
- Updated dependencies [838367f]
- Updated dependencies [70197bb]
  - @nextrush/types@4.0.0-beta.0
  - @nextrush/core@4.0.0-beta.0
  - @nextrush/errors@4.0.0-beta.0
  - @nextrush/router@4.0.0-beta.0
  - @nextrush/di@4.0.0-beta.0
