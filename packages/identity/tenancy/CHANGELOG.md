# @nextrush/tenancy

## 0.3.0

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

## 0.2.0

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

- [#196](https://github.com/0xTanzim/nextRush/pull/196) [`1e4ca1f`](https://github.com/0xTanzim/nextRush/commit/1e4ca1fc647c31874792c733299cc9229e81f262) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Keep timed-out create and dispose work counted against `maxLiveEntries` after the same pool key is replaced.
- Updated dependencies [[`1299a24`](https://github.com/0xTanzim/nextRush/commit/1299a249c9c882727da5d5531dd5985f735f274a)]:
  - @nextrush/stage-meta@1.1.0

## 0.1.0

### Patch Changes

- Updated dependencies [[`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2), [`3b932d4`](https://github.com/0xTanzim/nextRush/commit/3b932d4cdcdb64fd3cb0ee878eed7276ef905a40), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/stage-meta@1.0.0
  - @nextrush/types@5.0.0
  - @nextrush/errors@5.0.0
