# @nextrush/stage-meta

## 1.2.0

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

## 1.1.0

### Minor Changes

- [#196](https://github.com/0xTanzim/nextRush/pull/196) [`1299a24`](https://github.com/0xTanzim/nextRush/commit/1299a249c9c882727da5d5531dd5985f735f274a) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add Phase 2 multi-tenant AX introspection, diagnostics, and opt-in observability:
  
  - **`@nextrush/stage-meta`:** Forward `TENANCY_STAGE_KEY` inside `forwardStageMeta()`, export cycle-safe `isTenancyStage()`, and expose optional validated own-property `region` and `cell` on `AmbientTenantBinding` via `readAmbientTenantBinding()`.
  - **`@nextrush/class`:** Propagate `TENANCY_STAGE_KEY` onto lowered `StageKind.GUARD` wrappers and non-lowered fused route handlers carrying tenancy guards or tenancy middleware; use `isTenancyStage()` in `extractGuardSecurityMeta()`.
  - **`@nextrush/tenancy` & `nextrush/tenancy`:** Add pre-computed, deeply frozen, secret-free `describe(): TenancyDescription` (`schema: 'nextrush.tenancy.v1'`) on `Tenancy` and `ClassTenancyHandle`, with selector `kind` metadata and exported description types.
  - **`@nextrush/ax`:** Project `tenantScoped` onto `ApplicationModel` routes, `securityHash`, `SecurityMatrixRow`, and `SecurityMatrixSummary` (`nextrush.matrix.v1` JSON), and emit `NR_SEC_AUTH_BEFORE_TENANCY` from `analyzeSecurityPolicy()` (`doctor()`) with strict `i > firstAuthIdx` ordering so valid fused Class routes produce zero false positives.
  - **`@nextrush/telemetry`:** Add opt-in `TelemetryOptions.readAmbientTenant` (default `false`) enriching sampled SERVER spans and `nextrush.event.v1` wide events from `readAmbientTenantBinding(token.ctx.state)` inside `finalizeRequest()` with zero Prometheus metric labels, and allowlist `nextrush.tenant.{id,region,cell}` in `OPAQUE_ALLOWED_KEYS` while preserving secret scrubbing and custom `redactAttribute` hooks.

## 1.0.0

### Minor Changes

- [#187](https://github.com/0xTanzim/nextRush/pull/187) [`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add `@nextrush/config` (and optional `nextrush/config` umbrella subpath): vendor-agnostic, layered, secret-safe, multi-runtime configuration supporting zero-dependency `env.*` field specs, any Standard Schema v1 validator (`@nextrush/schema`), custom validator functions, `.env`/JSON file loading (`@nextrush/config/files`), remote async secret sources (`loadConfig`), Cloudflare Workers bindings (`defineConfig.fromBinding`), Stage-3 safe direct DI injection via the canonical `DI_TOKEN` protocol (`@nextrush/types`, `@nextrush/stage-meta`, `@nextrush/di`, `@nextrush/testing`), `createConfigToken` for deferred async bootstrap, and deterministic test overrides (`@nextrush/config/testing`).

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

- [#165](https://github.com/0xTanzim/nextRush/pull/165) [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Ship Modified Shape C day-zero DX, canonical error hierarchy, audit pseudonymization, and stage-meta forwarding upgrades across auth and core packages:
  
  - `@nextrush/stage-meta`: export canonical `WEBHOOK_CONTEXT_KEY` (`Symbol.for('nextrush.auth.webhookContext')`) and extend `forwardStageMeta()` to preserve `GUARD_DENY_STATUS_KEY` and `STAGE_SECURITY_CAPABILITIES`.
  - `@nextrush/core` and `nextrush`: re-export `forwardStageMeta` for brownfield middleware wrappers.
  - `@nextrush/auth`:
    - Add `okAuth()`, `unauthenticated()`, `abstain()`, and `isAuthenticated()` helpers.
    - Add `<TRole, TPermission>` generics across `createAuth()`, providers, resolvers, evaluators, and helpers plus 2-arg `auth.protect(evaluator, options)`.
    - Return canonical `@nextrush/errors` subclasses (`UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `ServiceUnavailableError`, `InternalServerError`) with `AUTH_*`/`AUTHZ_*` `.code` values and export `isAuthError(err)`.
    - Add `auditHashSalt` (synchronous pure-JS SHA-256 `redacted:<32-hex>`), `hashIdentifier`, default `'[REDACTED]'` redaction, `durationMs`, and `requestId` on `AuthAuditEvent`.
    - Reuse canonical `WEBHOOK_CONTEXT_KEY` from `@nextrush/stage-meta`.
  - `@nextrush/ax`: update `NR_SEC_BODY_BEFORE_AUTH` remediation hint to recommend mounting `auth.protect()` before body parsing.

- [#163](https://github.com/0xTanzim/nextRush/pull/163) [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add DX/AX scale, input-guard, and agentic-safety improvements:
  
  - `@nextrush/stage-meta`: add `forwardStageMeta(source, target)` to propagate stage metadata symbols and wrapped origins without overwriting target metadata.
  - `@nextrush/validation`: add `'headers'` validation target (`validated.headers(ctx)`), `ValidationTarget`, `RequestSchemas`, `InferValidated<S>`, and `validatedHandler(schemas, handler, options?)`.
  - `@nextrush/core` / `nextrush`: add `createGuard(check, options?)` with sync fast-path and `ENFORCES_AUTHN | ENFORCES_AUTHZ` defaults; update `peer-guard` install command detection to prefer `npm_config_user_agent`.
  - `@nextrush/ax`: add `WeakMap` sealed-model cache (`{ fresh?: boolean }`), `AX_INVALID_INPUT` input guards, top-K `explain()` candidates on miss, grouped/summary `doctor()` (`nextrush.doctor.v2`), scoped/paginated `inspect()`, `doctor({ baseline, failOn })` ratchet with `doctorFingerprint()`, `diffModels()`, `matrix()`, `effectNames` on `model.routes`, pinpointed `NR_SEC_OPAQUE_GUARD` diagnostics, and `readOnly`/`blockMethods`/`redactPatterns` on `trace()` and `batch()`.

- [#163](https://github.com/0xTanzim/nextRush/pull/163) [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add decoupled multi-tenant identity/auth core (`@nextrush/auth`) and `@nextrush/class` guard/AX parity (`RFC-063` / `ADR-0049`):
  
  - `@nextrush/stage-meta`: register canonical `AUTH_CONTEXT_KEY` and `GUARD_DENY_STATUS_KEY` symbols.
  - `@nextrush/errors`: add opt-in `errorHandler({ logMinStatus })` to suppress expected `4xx` error logs while preserving `5xx` diagnostics.
  - `@nextrush/class`: add `@AuthPolicy()`, `@Public()` (with inheritance precedence and `CLASS_CONFLICTING_AUTH_POLICY` conflict throws), `GuardUnauthorizedError`, `StageEffects`/`SecurityCapabilities` forwarding on constructor/prototype/instance guards and telemetry-observed routes, per-guard named stages, and `401`/`403` guard denial parity across all four mirrored sites.
  - `@nextrush/auth`: introduce pure L1 runtime-independent package (`sideEffects: false`) with progressive `createAuth()` (`auth.optional()`, `auth.protect()`), four separated contracts (`authenticate`/`composeProviders`, `resolveAuthority`/`validateImpersonation`, `authorize`/`validateScopeConstraints`/`buildScopedFilter`, and fail-closed `mandatoryAudit`), plus `./class`, `./cls`, `./better-auth`, `./jwks`, `./webhook`, and `./testing` subpaths.
  - `nextrush`: add optional `nextrush/auth` peer subpath (`AUTH_PEER_MISSING` guard when `@nextrush/auth` is not installed).

### Patch Changes

- Updated dependencies [[`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0

## 1.0.0-beta.3

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@5.0.0-beta.3
  - @nextrush/http-codec@1.0.0-beta.3

## 1.0.0-beta.2

### Minor Changes

- [#165](https://github.com/0xTanzim/nextRush/pull/165) [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Ship Modified Shape C day-zero DX, canonical error hierarchy, audit pseudonymization, and stage-meta forwarding upgrades across auth and core packages:
  
  - `@nextrush/stage-meta`: export canonical `WEBHOOK_CONTEXT_KEY` (`Symbol.for('nextrush.auth.webhookContext')`) and extend `forwardStageMeta()` to preserve `GUARD_DENY_STATUS_KEY` and `STAGE_SECURITY_CAPABILITIES`.
  - `@nextrush/core` and `nextrush`: re-export `forwardStageMeta` for brownfield middleware wrappers.
  - `@nextrush/auth`:
    - Add `okAuth()`, `unauthenticated()`, `abstain()`, and `isAuthenticated()` helpers.
    - Add `<TRole, TPermission>` generics across `createAuth()`, providers, resolvers, evaluators, and helpers plus 2-arg `auth.protect(evaluator, options)`.
    - Return canonical `@nextrush/errors` subclasses (`UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `ServiceUnavailableError`, `InternalServerError`) with `AUTH_*`/`AUTHZ_*` `.code` values and export `isAuthError(err)`.
    - Add `auditHashSalt` (synchronous pure-JS SHA-256 `redacted:<32-hex>`), `hashIdentifier`, default `'[REDACTED]'` redaction, `durationMs`, and `requestId` on `AuthAuditEvent`.
    - Reuse canonical `WEBHOOK_CONTEXT_KEY` from `@nextrush/stage-meta`.
  - `@nextrush/ax`: update `NR_SEC_BODY_BEFORE_AUTH` remediation hint to recommend mounting `auth.protect()` before body parsing.

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@5.0.0-beta.2
  - @nextrush/http-codec@1.0.0-beta.2

## 1.0.0-beta.1

### Minor Changes

- [#163](https://github.com/0xTanzim/nextRush/pull/163) [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add DX/AX scale, input-guard, and agentic-safety improvements:
  
  - `@nextrush/stage-meta`: add `forwardStageMeta(source, target)` to propagate stage metadata symbols and wrapped origins without overwriting target metadata.
  - `@nextrush/validation`: add `'headers'` validation target (`validated.headers(ctx)`), `ValidationTarget`, `RequestSchemas`, `InferValidated<S>`, and `validatedHandler(schemas, handler, options?)`.
  - `@nextrush/core` / `nextrush`: add `createGuard(check, options?)` with sync fast-path and `ENFORCES_AUTHN | ENFORCES_AUTHZ` defaults; update `peer-guard` install command detection to prefer `npm_config_user_agent`.
  - `@nextrush/ax`: add `WeakMap` sealed-model cache (`{ fresh?: boolean }`), `AX_INVALID_INPUT` input guards, top-K `explain()` candidates on miss, grouped/summary `doctor()` (`nextrush.doctor.v2`), scoped/paginated `inspect()`, `doctor({ baseline, failOn })` ratchet with `doctorFingerprint()`, `diffModels()`, `matrix()`, `effectNames` on `model.routes`, pinpointed `NR_SEC_OPAQUE_GUARD` diagnostics, and `readOnly`/`blockMethods`/`redactPatterns` on `trace()` and `batch()`.

- [#163](https://github.com/0xTanzim/nextRush/pull/163) [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add decoupled multi-tenant identity/auth core (`@nextrush/auth`) and `@nextrush/class` guard/AX parity (`RFC-063` / `ADR-0049`):
  
  - `@nextrush/stage-meta`: register canonical `AUTH_CONTEXT_KEY` and `GUARD_DENY_STATUS_KEY` symbols.
  - `@nextrush/errors`: add opt-in `errorHandler({ logMinStatus })` to suppress expected `4xx` error logs while preserving `5xx` diagnostics.
  - `@nextrush/class`: add `@AuthPolicy()`, `@Public()` (with inheritance precedence and `CLASS_CONFLICTING_AUTH_POLICY` conflict throws), `GuardUnauthorizedError`, `StageEffects`/`SecurityCapabilities` forwarding on constructor/prototype/instance guards and telemetry-observed routes, per-guard named stages, and `401`/`403` guard denial parity across all four mirrored sites.
  - `@nextrush/auth`: introduce pure L1 runtime-independent package (`sideEffects: false`) with progressive `createAuth()` (`auth.optional()`, `auth.protect()`), four separated contracts (`authenticate`/`composeProviders`, `resolveAuthority`/`validateImpersonation`, `authorize`/`validateScopeConstraints`/`buildScopedFilter`, and fail-closed `mandatoryAudit`), plus `./class`, `./cls`, `./better-auth`, `./jwks`, `./webhook`, and `./testing` subpaths.
  - `nextrush`: add optional `nextrush/auth` peer subpath (`AUTH_PEER_MISSING` guard when `@nextrush/auth` is not installed).

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@5.0.0-beta.1
  - @nextrush/http-codec@1.0.0-beta.1

## 1.0.0-beta.0

### Patch Changes

- Updated dependencies [[`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0-beta.0
  - @nextrush/http-codec@1.0.0-beta.0
