# nextrush

## 5.2.0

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
  - @nextrush/auth@0.3.0
  - @nextrush/tenancy@0.3.0

## 5.1.0

### Minor Changes

- [#196](https://github.com/0xTanzim/nextRush/pull/196) [`1299a24`](https://github.com/0xTanzim/nextRush/commit/1299a249c9c882727da5d5531dd5985f735f274a) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add Phase 2 multi-tenant AX introspection, diagnostics, and opt-in observability:
  
  - **`@nextrush/stage-meta`:** Forward `TENANCY_STAGE_KEY` inside `forwardStageMeta()`, export cycle-safe `isTenancyStage()`, and expose optional validated own-property `region` and `cell` on `AmbientTenantBinding` via `readAmbientTenantBinding()`.
  - **`@nextrush/class`:** Propagate `TENANCY_STAGE_KEY` onto lowered `StageKind.GUARD` wrappers and non-lowered fused route handlers carrying tenancy guards or tenancy middleware; use `isTenancyStage()` in `extractGuardSecurityMeta()`.
  - **`@nextrush/tenancy` & `nextrush/tenancy`:** Add pre-computed, deeply frozen, secret-free `describe(): TenancyDescription` (`schema: 'nextrush.tenancy.v1'`) on `Tenancy` and `ClassTenancyHandle`, with selector `kind` metadata and exported description types.
  - **`@nextrush/ax`:** Project `tenantScoped` onto `ApplicationModel` routes, `securityHash`, `SecurityMatrixRow`, and `SecurityMatrixSummary` (`nextrush.matrix.v1` JSON), and emit `NR_SEC_AUTH_BEFORE_TENANCY` from `analyzeSecurityPolicy()` (`doctor()`) with strict `i > firstAuthIdx` ordering so valid fused Class routes produce zero false positives.
  - **`@nextrush/telemetry`:** Add opt-in `TelemetryOptions.readAmbientTenant` (default `false`) enriching sampled SERVER spans and `nextrush.event.v1` wide events from `readAmbientTenantBinding(token.ctx.state)` inside `finalizeRequest()` with zero Prometheus metric labels, and allowlist `nextrush.tenant.{id,region,cell}` in `OPAQUE_ALLOWED_KEYS` while preserving secret scrubbing and custom `redactAttribute` hooks.

### Patch Changes

- Updated dependencies [[`77c9629`](https://github.com/0xTanzim/nextRush/commit/77c96297df1875dcc8694a8acc2f8adcbe70bcf7), [`1299a24`](https://github.com/0xTanzim/nextRush/commit/1299a249c9c882727da5d5531dd5985f735f274a), [`1e4ca1f`](https://github.com/0xTanzim/nextRush/commit/1e4ca1fc647c31874792c733299cc9229e81f262)]:
  - @nextrush/tenancy@0.2.0

## 5.0.0

### Major Changes

- [#126](https://github.com/0xTanzim/nextRush/pull/126) [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa) Thanks [@0xTanzim](https://github.com/0xTanzim)! - IR Single-Engine Wave 5A (`ir-single-engine-phase5a-pass-manager-ax-ir`):
  
  - **Single-Owner Telemetry Contract & `TELEMETRY_CARRIER_KEY` Consolidation:** `@nextrush/types` is now the sole owner of `TelemetryObserver` (with typed `irPass?`, `shutdown?`, `flush?`, `mountEndpoints?`, `runInContext?`, `emitLog?`, `onMetricSnapshot?`, `onProfile?`), `TELEMETRY_CARRIER_KEY`, `CLASS_OBSERVED_KEY`, and `MiddlewareMeta`. Removed `TELEMETRY_CONTEXT_KEY` (`nr.telemetry`) and ad-hoc symbol backdoors (`nr.telemetryIrPass`, `nr.telemetryObserver`, `nr.telemetryShutdown`, `nr.telemetryFlush`, `nr.telemetryMountEndpoints`, `nr.telemetryContext`, `nr.telemetryRunInContext`).
  - **Deterministic `PASS_REGISTRY`, `irSchemaVersion: 1`, & `verifyIR()`:** `CompiledAppIR` now stamps `irSchemaVersion: 1` and removes eager boot `modelHash` (along with `CompiledIRDiagnostic.modelHash`). `compileApp()` executes `PASS_REGISTRY` via `runIrPasses()` and runs `verifyIR()` (`IR-INV-01`..`IR-INV-06`) in non-production builds, failing closed with `NR_IR_SCHEMA_MISMATCH`, `NR_IR_PASS_FAILED`, or `NR_IR_INVARIANT_VIOLATION`.
  - **Single Route Truth (`CompiledRouteIR` Only):** Deleted `RouteDefinition`, `Router.getRoutes()`, `routeDefinitions`, `registrations`, `pushAnyMethodDefinition`, `packages/router/src/ax-ledger.ts`, `_mwLedger`, `_mountLedger`, and `packages/core/src/ax-ledger.ts`. `CompiledRouteIR` is now the single source of truth for router introspection, child-router sealing from `PipelineSegment[]`, and `@nextrush/openapi`.
  - **AX Trace IR Pass & `AppIntrospection`:** Deleted `packages/core/src/middleware-trace.ts` and `composeTracedPipeline`; `trace()` now runs through `compileApp(app, { extraPasses: [createAxTracePass(sink)] })`. Added typed `app.introspect(): AppIntrospection` and pure `computeModelHash(ir)` in `@nextrush/core/ax`.

- [#126](https://github.com/0xTanzim/nextRush/pull/126) [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Extract portable stage helpers into `@nextrush/stage` (and metadata tagging into `@nextrush/stage-meta`), Agent Experience into `@nextrush/ax`, and the observability meta-API into `@nextrush/observe` (first publish via package.json version; not listed here because they have no npm baseline yet).
  
  **Breaking:**
  - Import AX from `@nextrush/ax` or `nextrush/ax` — `@nextrush/core/ax` is removed (no shim).
  - Import `observe()` from `@nextrush/observe` — it is no longer exported from `@nextrush/telemetry`.
  - Import the stage executor from `@nextrush/stage/exec` (or continue using `@nextrush/core` re-exports). `@nextrush/types/executor` is removed; `@nextrush/types` stays tokens/types-only.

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

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add AX CLI & Built-In Benchmarking v2: Web-portable `benchmark()`, `compareBenchmarks()`, `validateBenchmarkReport()`, `aggregateProcessRuns()`, and RFC-6265 `CookieJar` `batch()` in `@nextrush/core/ax` and `nextrush/ax`; PID-reuse-safe Git worktrees, atomic temp-file subprocess IPC, `nextrush benchmark` (`inproc-fresh-process`, `--wire`, `--runs`, `--quick`, `--save`/`--baseline`/`--base`), deterministic live `nextrush diff --base`, safe `nextrush snapshot --jsonl | nextrush batch -` piping, unified strict `nextrush check` receipt, multi-runtime `--runtime node|bun|deno|all` execution, structured `CliNextAction` (`next[]`), aligned `--plain` tables, and Quick Start `--help` in `@nextrush/dev`.

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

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

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock the compiled IR as a platform contract and rebuild AX intelligence on deterministic semantics (RFC-060 Wave 3):
  
  - **IR semantics and enforcement (`@nextrush/types`, `@nextrush/core`)**: Middleware now declares the security effect it performs through a 7-bit `StageEffects` mask (`PARSES_IDENTITY`, `ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `VALIDATES_INPUT`, `RATE_LIMITS`, `HARDENS_HTTP`, `READS_BODY`) tagged with `tagStageEffects`, and routes declare `RouteAuthPolicy` (`public | authenticated | authorized | webhook-hmac`). IR passes register through `Application.addIrPass` and run in a phase-strict pipeline: `transform` passes may rewrite the IR, `analyze` passes receive a structurally frozen IR. `verifyIR` now runs always-on before the dispatch plan is built, enforcing `IR-INV-01..11` and failing closed if stage effects shrink or a route's auth policy weakens.
  - **Semantic hashing and diagnostics (`@nextrush/ax`, `nextrush`)**: One pure `toSemanticProjection(ir)` and one `canonicalJson` replace per-consumer canonicalizers. `computeSemanticHash`, `computePlanHash` and `computeRouteSemanticHash` derive SHA-256 digests from that projection using a Web-portable, dependency-free synchronous SHA-256 (no `node:crypto`), so the same application hashes identically on Node, Bun, Deno and `workerd`. Compiled apps expose `CompiledApp.diagnostics`, and `IR_COMPILER_VERSION` is carried in the versioned `nextrush.compiler-report.v1` report. The middleware-name security heuristic is gone; `analyzeSecurityPolicy` reads declared effects under `strict-api`, `public-webhook` or `internal-service` profiles and reports unknown posture as `unknown` instead of guessing.
  - **Snapshots (`@nextrush/dev`)**: `nextrush snapshot` now writes a SHA-256 v2 envelope and `nextrush diff` classifies each change as `breaking`, `security-weakened`, `perf-tier-regression` or `non-breaking`.
  
  **Migration:** snapshots written before this release use the legacy FNV-1a format and are rejected with `NR_SNAPSHOT_UNSUPPORTED_VERSION` rather than silently mixed with new semantics. Regenerate once with `nextrush snapshot <entry> > <file>`. Tag any security middleware that is not from a built-in package with `tagStageEffects(fn, StageEffects.…)`, and declare intentional opt-outs with `{ authPolicy: 'public' }` or `{ authPolicy: 'webhook-hmac' }`.

### Patch Changes

- [#127](https://github.com/0xTanzim/nextRush/pull/127) [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#94](https://github.com/0xTanzim/nextrush/issues/94)–[#114](https://github.com/0xTanzim/nextrush/issues/114) (except [#100](https://github.com/0xTanzim/nextrush/issues/100) closed and [#110](https://github.com/0xTanzim/nextrush/issues/110) deferred): canonicalize paths before global guards, contain static/form-data symlink escapes, serialize async rate-limit consume per key, harden template attribute escaping and production error envelopes, enforce strict class guard boolean semantics, wake stream abort waiters, require CORS boot audit coverage, reject unauthorized Edge WebSocket upgrades, keep express-bridge response header store parity, canonicalize IPv6 rate-limit keys, validate wildcard registrations, pad compressible bodies against BREACH length oracles, and refuse create-nextrush scaffold writes that escape the target directory or overwrite symlinks. Also own response-header Symbol.for keys in `@nextrush/types` and drop Scorecard job-level env that broke `publish_results`.
- Updated dependencies [[`ffd1ef7`](https://github.com/0xTanzim/nextRush/commit/ffd1ef745232c820134cd6bb8a24b539f93c5d3f), [`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`16816dd`](https://github.com/0xTanzim/nextRush/commit/16816dda955f35a4652b5bbb670d56cb46e0c69b), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2), [`3b932d4`](https://github.com/0xTanzim/nextRush/commit/3b932d4cdcdb64fd3cb0ee878eed7276ef905a40), [`085c194`](https://github.com/0xTanzim/nextRush/commit/085c194d270f3b78a173dd8a2881122b6a5c92bb), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`a884b06`](https://github.com/0xTanzim/nextRush/commit/a884b06b29308d293615cef9ebd5d2b4370185f3), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`dbc49cf`](https://github.com/0xTanzim/nextRush/commit/dbc49cfc43aa7dd4af276e987e94b7179a7272d2), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`05805b5`](https://github.com/0xTanzim/nextRush/commit/05805b52ab75a7bcb0a7a28b5cb7a1fbe6d432b0), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/core@5.0.0
  - @nextrush/runtime@5.0.0
  - @nextrush/types@5.0.0
  - @nextrush/adapter-node@5.0.0
  - @nextrush/errors@5.0.0
  - @nextrush/router@5.0.0

## 5.0.0-beta.3

### Patch Changes

- Updated dependencies [[`05805b5`](https://github.com/0xTanzim/nextRush/commit/05805b52ab75a7bcb0a7a28b5cb7a1fbe6d432b0)]:
  - @nextrush/core@5.0.0-beta.3
  - @nextrush/adapter-node@5.0.0-beta.3
  - @nextrush/errors@5.0.0-beta.3
  - @nextrush/router@5.0.0-beta.3
  - @nextrush/runtime@5.0.0-beta.3
  - @nextrush/types@5.0.0-beta.3

## 5.0.0-beta.2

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

- Updated dependencies [[`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0)]:
  - @nextrush/core@5.0.0-beta.2
  - @nextrush/auth@0.2.0-beta.1
  - @nextrush/adapter-node@5.0.0-beta.2
  - @nextrush/errors@5.0.0-beta.2
  - @nextrush/router@5.0.0-beta.2
  - @nextrush/runtime@5.0.0-beta.2
  - @nextrush/types@5.0.0-beta.2

## 5.0.0-beta.1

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

- Updated dependencies [[`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2)]:
  - @nextrush/core@5.0.0-beta.1
  - @nextrush/errors@5.0.0-beta.1
  - @nextrush/adapter-node@5.0.0-beta.1
  - @nextrush/auth@0.1.1-beta.0
  - @nextrush/router@5.0.0-beta.1
  - @nextrush/runtime@5.0.0-beta.1
  - @nextrush/types@5.0.0-beta.1

## 5.0.0-beta.0

### Major Changes

- [#126](https://github.com/0xTanzim/nextRush/pull/126) [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa) Thanks [@0xTanzim](https://github.com/0xTanzim)! - IR Single-Engine Wave 5A (`ir-single-engine-phase5a-pass-manager-ax-ir`):
  
  - **Single-Owner Telemetry Contract & `TELEMETRY_CARRIER_KEY` Consolidation:** `@nextrush/types` is now the sole owner of `TelemetryObserver` (with typed `irPass?`, `shutdown?`, `flush?`, `mountEndpoints?`, `runInContext?`, `emitLog?`, `onMetricSnapshot?`, `onProfile?`), `TELEMETRY_CARRIER_KEY`, `CLASS_OBSERVED_KEY`, and `MiddlewareMeta`. Removed `TELEMETRY_CONTEXT_KEY` (`nr.telemetry`) and ad-hoc symbol backdoors (`nr.telemetryIrPass`, `nr.telemetryObserver`, `nr.telemetryShutdown`, `nr.telemetryFlush`, `nr.telemetryMountEndpoints`, `nr.telemetryContext`, `nr.telemetryRunInContext`).
  - **Deterministic `PASS_REGISTRY`, `irSchemaVersion: 1`, & `verifyIR()`:** `CompiledAppIR` now stamps `irSchemaVersion: 1` and removes eager boot `modelHash` (along with `CompiledIRDiagnostic.modelHash`). `compileApp()` executes `PASS_REGISTRY` via `runIrPasses()` and runs `verifyIR()` (`IR-INV-01`..`IR-INV-06`) in non-production builds, failing closed with `NR_IR_SCHEMA_MISMATCH`, `NR_IR_PASS_FAILED`, or `NR_IR_INVARIANT_VIOLATION`.
  - **Single Route Truth (`CompiledRouteIR` Only):** Deleted `RouteDefinition`, `Router.getRoutes()`, `routeDefinitions`, `registrations`, `pushAnyMethodDefinition`, `packages/router/src/ax-ledger.ts`, `_mwLedger`, `_mountLedger`, and `packages/core/src/ax-ledger.ts`. `CompiledRouteIR` is now the single source of truth for router introspection, child-router sealing from `PipelineSegment[]`, and `@nextrush/openapi`.
  - **AX Trace IR Pass & `AppIntrospection`:** Deleted `packages/core/src/middleware-trace.ts` and `composeTracedPipeline`; `trace()` now runs through `compileApp(app, { extraPasses: [createAxTracePass(sink)] })`. Added typed `app.introspect(): AppIntrospection` and pure `computeModelHash(ir)` in `@nextrush/core/ax`.

- [#126](https://github.com/0xTanzim/nextRush/pull/126) [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Extract portable stage helpers into `@nextrush/stage` (and metadata tagging into `@nextrush/stage-meta`), Agent Experience into `@nextrush/ax`, and the observability meta-API into `@nextrush/observe` (first publish via package.json version; not listed here because they have no npm baseline yet).
  
  **Breaking:**
  - Import AX from `@nextrush/ax` or `nextrush/ax` — `@nextrush/core/ax` is removed (no shim).
  - Import `observe()` from `@nextrush/observe` — it is no longer exported from `@nextrush/telemetry`.
  - Import the stage executor from `@nextrush/stage/exec` (or continue using `@nextrush/core` re-exports). `@nextrush/types/executor` is removed; `@nextrush/types` stays tokens/types-only.

- [#126](https://github.com/0xTanzim/nextRush/pull/126) [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remove legacy v4 compatibility shims and `@deprecated` surfaces for NextRush v5:
  
  - **`@nextrush/di` / `@nextrush/class` / `nextrush/class`:** Removed the global singleton `container` export and legacy `reflect-metadata` `design:paramtypes` reader. Use `createContainer()` (or `app.container`) and `static readonly inject` / Stage 3 `@inject(Token)`.
  - **`@nextrush/router` / `@nextrush/types`:** Removed `RouteMatch.executor` and `MatchState.matchExecutorCache`; use `router.routes()` or `router.compileMatcher()`. Removed `ServerAddress.hostname`; use `ServerAddress.host`.
  - **`@nextrush/adapter-bun` & `@nextrush/adapter-deno`:** Removed `isBunRuntime` and `isDenoRuntime` aliases; use `isBun()` and `isDeno()`. Removed Deno flat `cert`/`key` TLS options; use `tls: { cert, key }`.
  - **`@nextrush/adapter-edge`:** Removed `createHandler` alias; use `createFetchHandler`.
  - **`@nextrush/dev`:** Removed `legacyDevCli`; use the `nextrush` CLI (`@nextrush/dev/cli`).
  - **`@nextrush/helmet` & `@nextrush/request-id`:** Removed local `Middleware` / `HelmetMiddleware` type aliases; import `Middleware` from `@nextrush/types`.
  - **`@nextrush/rate-limit`:** Removed `LEGACY_RATE_LIMIT_HEADERS`; use `STANDARD_RATE_LIMIT_HEADERS`.

### Minor Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add AX CLI & Built-In Benchmarking v2: Web-portable `benchmark()`, `compareBenchmarks()`, `validateBenchmarkReport()`, `aggregateProcessRuns()`, and RFC-6265 `CookieJar` `batch()` in `@nextrush/core/ax` and `nextrush/ax`; PID-reuse-safe Git worktrees, atomic temp-file subprocess IPC, `nextrush benchmark` (`inproc-fresh-process`, `--wire`, `--runs`, `--quick`, `--save`/`--baseline`/`--base`), deterministic live `nextrush diff --base`, safe `nextrush snapshot --jsonl | nextrush batch -` piping, unified strict `nextrush check` receipt, multi-runtime `--runtime node|bun|deno|all` execution, structured `CliNextAction` (`next[]`), aligned `--plain` tables, and Quick Start `--help` in `@nextrush/dev`.

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock the compiled IR as a platform contract and rebuild AX intelligence on deterministic semantics (RFC-060 Wave 3):
  
  - **IR semantics and enforcement (`@nextrush/types`, `@nextrush/core`)**: Middleware now declares the security effect it performs through a 7-bit `StageEffects` mask (`PARSES_IDENTITY`, `ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `VALIDATES_INPUT`, `RATE_LIMITS`, `HARDENS_HTTP`, `READS_BODY`) tagged with `tagStageEffects`, and routes declare `RouteAuthPolicy` (`public | authenticated | authorized | webhook-hmac`). IR passes register through `Application.addIrPass` and run in a phase-strict pipeline: `transform` passes may rewrite the IR, `analyze` passes receive a structurally frozen IR. `verifyIR` now runs always-on before the dispatch plan is built, enforcing `IR-INV-01..11` and failing closed if stage effects shrink or a route's auth policy weakens.
  - **Semantic hashing and diagnostics (`@nextrush/ax`, `nextrush`)**: One pure `toSemanticProjection(ir)` and one `canonicalJson` replace per-consumer canonicalizers. `computeSemanticHash`, `computePlanHash` and `computeRouteSemanticHash` derive SHA-256 digests from that projection using a Web-portable, dependency-free synchronous SHA-256 (no `node:crypto`), so the same application hashes identically on Node, Bun, Deno and `workerd`. Compiled apps expose `CompiledApp.diagnostics`, and `IR_COMPILER_VERSION` is carried in the versioned `nextrush.compiler-report.v1` report. The middleware-name security heuristic is gone; `analyzeSecurityPolicy` reads declared effects under `strict-api`, `public-webhook` or `internal-service` profiles and reports unknown posture as `unknown` instead of guessing.
  - **Snapshots (`@nextrush/dev`)**: `nextrush snapshot` now writes a SHA-256 v2 envelope and `nextrush diff` classifies each change as `breaking`, `security-weakened`, `perf-tier-regression` or `non-breaking`.
  
  **Migration:** snapshots written before this release use the legacy FNV-1a format and are rejected with `NR_SNAPSHOT_UNSUPPORTED_VERSION` rather than silently mixed with new semantics. Regenerate once with `nextrush snapshot <entry> > <file>`. Tag any security middleware that is not from a built-in package with `tagStageEffects(fn, StageEffects.…)`, and declare intentional opt-outs with `{ authPolicy: 'public' }` or `{ authPolicy: 'webhook-hmac' }`.

### Patch Changes

- [#127](https://github.com/0xTanzim/nextRush/pull/127) [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#94](https://github.com/0xTanzim/nextrush/issues/94)–[#114](https://github.com/0xTanzim/nextrush/issues/114) (except [#100](https://github.com/0xTanzim/nextrush/issues/100) closed and [#110](https://github.com/0xTanzim/nextrush/issues/110) deferred): canonicalize paths before global guards, contain static/form-data symlink escapes, serialize async rate-limit consume per key, harden template attribute escaping and production error envelopes, enforce strict class guard boolean semantics, wake stream abort waiters, require CORS boot audit coverage, reject unauthorized Edge WebSocket upgrades, keep express-bridge response header store parity, canonicalize IPv6 rate-limit keys, validate wildcard registrations, pad compressible bodies against BREACH length oracles, and refuse create-nextrush scaffold writes that escape the target directory or overwrite symlinks. Also own response-header Symbol.for keys in `@nextrush/types` and drop Scorecard job-level env that broke `publish_results`.
- Updated dependencies [[`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`59ccaea`](https://github.com/0xTanzim/nextRush/commit/59ccaea1a9af2e72be19a4123a44780abe6263de), `3b932d4`, [`085c194`](https://github.com/0xTanzim/nextRush/commit/085c194d270f3b78a173dd8a2881122b6a5c92bb), [`efeb74e`](https://github.com/0xTanzim/nextRush/commit/efeb74e669abca5b9d5daad9e31c3ae5d323043a), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`a884b06`](https://github.com/0xTanzim/nextRush/commit/a884b06b29308d293615cef9ebd5d2b4370185f3), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), `aabfdf9`, [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`dbc49cf`](https://github.com/0xTanzim/nextRush/commit/dbc49cfc43aa7dd4af276e987e94b7179a7272d2), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0-beta.0
  - @nextrush/core@5.0.0-beta.0
  - @nextrush/errors@5.0.0-beta.0
  - @nextrush/router@5.0.0-beta.0
  - @nextrush/runtime@5.0.0-beta.0
  - @nextrush/di@5.0.0-beta.0
  - @nextrush/adapter-node@5.0.0-beta.0
  - @nextrush/class@2.0.0-beta.0
  - @nextrush/adapter-nextjs@1.2.2-beta.0
  - @nextrush/cls@1.0.3-beta.0
  - @nextrush/ax@1.0.0-beta.0

## 4.4.0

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
  - @nextrush/core@4.4.0
  - @nextrush/router@4.4.0
  - @nextrush/types@4.4.0
  - @nextrush/adapter-node@4.4.0
  - @nextrush/errors@4.4.0

## 4.3.0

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
  - @nextrush/core@4.3.0
  - @nextrush/router@4.3.0
  - @nextrush/types@4.3.0
  - @nextrush/adapter-node@4.3.0
  - @nextrush/errors@4.3.0

## 4.2.0

### Minor Changes

- [#78](https://github.com/0xTanzim/nextRush/pull/78) [`d3cfdbf`](https://github.com/0xTanzim/nextRush/commit/d3cfdbf33375362e143d588e02d2c58cd673d9a1) Thanks [@0xTanzim](https://github.com/0xTanzim)! - `handle()` now returns a callable handler set, so a route module can assign each method directly
  instead of destructuring one call. Repeated calls with the same app source and equivalent options
  share one initialized engine.

  ```ts
  // app/api/[[...route]]/route.ts
  export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } = handle(app); // unchanged

  // or, one export per method — still one engine
  export const GET = handle(app);
  export const POST = handle(app);
  ```

  - `handle()` returns `NextRouteHandlerSet` — a function that also carries `GET`…`OPTIONS` as
    properties. All seven names are the same dispatcher reference.
  - Handler sets are cached per app source in a `WeakMap`, matched on `timeout` value and `onError`
    identity. A different timeout or error handler gets its own set and engine.
  - The cache is weakly keyed, so a discarded app (including a route-module reload under HMR) does
    not leak its engine.
  - A failed boot still retries on the next request; the failure is not cached permanently.
  - Destructuring is unchanged and remains the recommended single-call form.

  `NextRouteHandlerSet` is also re-exported from `nextrush/nextjs`.

- [#80](https://github.com/0xTanzim/nextRush/pull/80) [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140) Thanks [@0xTanzim](https://github.com/0xTanzim)! - feat(core,runtime,router): add universal fetch (`app.fetch`) and multi-prefix mounting ([#74](https://github.com/0xTanzim/nextrush/issues/74), [#77](https://github.com/0xTanzim/nextrush/issues/77))

  - **Universal Fetch (`app.fetch`)**: Instance-bound Web standards request handler on `Application` enabling direct zero-boilerplate export (`export default app;` / `export default { fetch: app.fetch }`) across Bun, Cloudflare Workers, Vercel Edge, Deno, and Web standard fetch unit tests without manual adapter imports.
  - **Multi-Runtime Signature Normalization**: `UniversalWebContext` transparently normalizes 5 runtime signatures (1-arg `fetch(req)`, Cloudflare Workers `(req, env, ctx)` with `ctx.env` and `ctx.waitUntil`, Vercel Edge `(req, ctx)` with `ctx.waitUntil`, Bun `(req, server)` with `server.requestIP`, and Deno `(req, info)` with `info.remoteAddr`).
  - **Zero Overhead on Traditional Servers**: Lazily initialized fetch runner ensures Node.js `listen(app, port)` servers incur zero allocations, zero CPU overhead, and zero timer scheduling.
  - **Multi-Prefix Router Mounting**: `app.route(prefixes, router)` and `router.mount(prefixes, subRouter)` accept arrays of path prefixes (e.g. `['/api', '/v1']`), normalizing slashes and deduplicating prefixes automatically.

### Patch Changes

- Updated dependencies [[`914f2de`](https://github.com/0xTanzim/nextRush/commit/914f2de19ffbb4ff1790f5be86eadcc771bb7611), [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140), [`4bb3dbf`](https://github.com/0xTanzim/nextRush/commit/4bb3dbf195cdc67833c598e3db1e70efa02bc93e), [`73fd473`](https://github.com/0xTanzim/nextRush/commit/73fd4736234780455adf95e69cc981d52b84422b)]:
  - @nextrush/types@4.2.0
  - @nextrush/adapter-node@4.2.0
  - @nextrush/core@4.2.0
  - @nextrush/router@4.2.0
  - @nextrush/errors@4.2.0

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

- [#63](https://github.com/0xTanzim/nextRush/pull/63) [`81211bc`](https://github.com/0xTanzim/nextRush/commit/81211bc61e68fe437cbcd57e313c4e22a0f9d780) Thanks [@0xTanzim](https://github.com/0xTanzim)! - **The framework's default text media type is now written `text/plain;charset=UTF-8`** — no space
  after the separator, upper-case charset value — instead of `text/plain; charset=utf-8`.

  **What changes.** Exactly one header value, on the responses the framework types for you: `ctx.send()`
  with a string or primitive, and the `text/plain` body `ctx.redirect()` sends by default. It is the
  same value on every adapter, including Node's native response path, so cross-adapter output stays
  byte-identical to itself.

  **Why.** Deno's `Response` constructor has a static fast path for a small set of exact literals.
  `text/plain;charset=UTF-8` is one of them; the conventional `text/plain; charset=utf-8` spelling is
  not, and pays for header-list validation plus a native re-map on every response. Priced in isolation
  on Deno 2.9.7, constructing the response costs **612 ns with the old spelling and 197 ns with this
  one**. `application/json` is corrected in the pending JSON media-type changeset for the same reason;
  `text/plain` was the remaining common media type outside the fast path.

  **Migration.** Applications that _parse_ the media type are unaffected. RFC 9110 §5.6.1 makes the
  whitespace around `;` insignificant, and the charset value was already case-insensitive, so this is
  the same media type — not a new one. Only an **exact-string** comparison needs updating:

  ```diff
  - expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  + expect(res.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
  ```

  One assertion update covers every adapter, because they all emit the same value.

  **What does not change.** The status, the body bytes, `Content-Length`, the header set and ordering,
  multi-value `Set-Cookie`, `application/json`, `text/html`, the redirect status and `Location`, and
  `ctx.stream()`/SSE/NDJSON defaults (the stream package sets its own media types and is untouched).
  Request parsing, routing, middleware ordering, `ctx.next()`, body limits, raw-body bytes, UTF-8
  handling, response commitment, caching, streaming, timeouts, and error mapping are all untouched.
  `text/html` keeps the conventional spelling deliberately: it has no fast path to enter (measured 622
  vs 602 ns on Deno — noise), so changing it would be wire churn with nothing behind it.

  **Why the bump is minor, not major.** Semantically the two spellings are the same media type, so no
  client that parses `Content-Type` can observe a difference. The bump signals a wire-visible byte
  change in case a consumer asserts the exact string — the same class of change as the pending
  `application/json` one, which is also classified as a minor: it removes a parameter, but no client
  that parses the media type can observe that, and only an exact-string assertion needs updating.

  **Measured.** Deno text workload, paired A/B on server CPU per request: median **−2.3 %** over 7
  pairs (mean −4.3 %, 5/7 pairs faster), consistent with the −415 ns at the `Response` boundary.
  Bun neutral (median +0.1 %, 2/4) and Node neutral (+0.8 %, 1/2) — neither has a matching fast path,
  and neither is expected to move. Full numbers, harness, and the rejected alternatives are in
  `report/performance/campaign-scoreboard.md` §9.

### Patch Changes

- [#63](https://github.com/0xTanzim/nextRush/pull/63) [`b882dc8`](https://github.com/0xTanzim/nextRush/commit/b882dc8677b60c1b0f5f5cf62bdf099cabcd3153) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Widen the optional peer ranges to match the rest of the workspace: `@nextrush/router` now accepts
  `@nextrush/core` at `^` rather than an exact version, and `nextrush` accepts
  `@nextrush/adapter-nextjs`, `@nextrush/class`, and `@nextrush/di` the same way. The published
  ranges now admit compatible minors instead of pinning the version they were developed against, so
  a dependency's minor release no longer forces a major release of the dependent package. No runtime
  behavior changes.
- Updated dependencies [[`23e927a`](https://github.com/0xTanzim/nextRush/commit/23e927ae3d41b655da6e6862272356df7a2d481f), [`57d4713`](https://github.com/0xTanzim/nextRush/commit/57d4713e607d071112db9250c9e6e7984214fc15), [`9e6de5f`](https://github.com/0xTanzim/nextRush/commit/9e6de5f81b93401198138d11f6c2eaf5948502ad), [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b), [`fbb8b93`](https://github.com/0xTanzim/nextRush/commit/fbb8b93fed819bea9ae6bcb3907b54f7b84fa8ee), [`2d0f0c1`](https://github.com/0xTanzim/nextRush/commit/2d0f0c185165d50960e2c66b4a9c714d1463381b), [`4bdf830`](https://github.com/0xTanzim/nextRush/commit/4bdf8303cbeed3bf4351d035935c44d5110f8738), [`b882dc8`](https://github.com/0xTanzim/nextRush/commit/b882dc8677b60c1b0f5f5cf62bdf099cabcd3153), [`ca01a63`](https://github.com/0xTanzim/nextRush/commit/ca01a63205e3bfec5fe4b85f5daad57383d1be8e), [`d170a14`](https://github.com/0xTanzim/nextRush/commit/d170a14551f0259eed0f0ce9eb450432657daaf9), [`a701579`](https://github.com/0xTanzim/nextRush/commit/a701579e7ac52bfeab8a5d8c539e07b40661e885), [`81211bc`](https://github.com/0xTanzim/nextRush/commit/81211bc61e68fe437cbcd57e313c4e22a0f9d780)]:
  - @nextrush/core@4.1.0
  - @nextrush/adapter-node@4.1.0
  - @nextrush/router@4.1.0
  - @nextrush/types@4.1.0
  - @nextrush/errors@4.1.0

## 4.0.2

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

- Updated dependencies [[`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8), [`b2a5e2c`](https://github.com/0xTanzim/nextRush/commit/b2a5e2c6d399f4ed6453df412652a8abf8ea55fd)]:
  - @nextrush/adapter-nextjs@1.0.1
  - @nextrush/adapter-node@4.0.2
  - @nextrush/errors@4.0.2
  - @nextrush/router@4.0.2
  - @nextrush/class@1.0.2
  - @nextrush/types@4.0.2
  - @nextrush/core@4.0.2
  - @nextrush/di@4.0.2

## 4.0.1

### Patch Changes

- [#45](https://github.com/0xTanzim/nextRush/pull/45) [`6e9e28b`](https://github.com/0xTanzim/nextRush/commit/6e9e28b8a2d5e4a97e6b79f866a937d7c12d6508) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix the `nextrush` launcher exiting 0 before the delegated `@nextrush/dev` CLI has
  finished its async work (issue [#40](https://github.com/0xTanzim/nextrush/issues/40)). The launcher now awaits the delegated `cli()`
  promise and only then applies its own exit handling, so `nextrush dev`/`nextrush
build` no longer get killed by a fire-and-forget `process.exit(0)` mid-flight; a
  rejected `cli()` is also surfaced as an error exit instead of a silent 0.
- Updated dependencies []:
  - @nextrush/types@4.0.1
  - @nextrush/errors@4.0.1
  - @nextrush/core@4.0.1
  - @nextrush/router@4.0.1
  - @nextrush/di@4.0.1
  - @nextrush/adapter-node@4.0.1
  - @nextrush/class@1.0.1

## 4.0.0

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

- Updated dependencies [[`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9)]:
  - @nextrush/adapter-nextjs@1.0.0
  - @nextrush/adapter-node@4.0.0
  - @nextrush/class@1.0.0
  - @nextrush/core@4.0.0
  - @nextrush/di@4.0.0
  - @nextrush/errors@4.0.0
  - @nextrush/router@4.0.0
  - @nextrush/types@4.0.0

## 4.0.0-beta.2

### Patch Changes

- Consolidated patch release across all NextRush public packages.

- Updated dependencies []:
  - @nextrush/adapter-nextjs@1.0.0-beta.1
  - @nextrush/adapter-node@4.0.0-beta.2
  - @nextrush/class@1.0.0-beta.2
  - @nextrush/core@4.0.0-beta.2
  - @nextrush/di@4.0.0-beta.2
  - @nextrush/errors@4.0.0-beta.2
  - @nextrush/router@4.0.0-beta.2
  - @nextrush/types@4.0.0-beta.2

## 4.0.0-beta.1

### Patch Changes

- Updated dependencies [[`207dbca`](https://github.com/0xTanzim/nextRush/commit/207dbca2ee20a0ce7a00fe6ee14615bbb56562a2)]:
  - @nextrush/types@4.0.0-beta.1
  - @nextrush/adapter-node@4.0.0-beta.1
  - @nextrush/class@1.0.0-beta.1
  - @nextrush/core@4.0.0-beta.1
  - @nextrush/di@4.0.0-beta.1
  - @nextrush/errors@4.0.0-beta.1
  - @nextrush/router@4.0.0-beta.1

## 4.0.0-beta.0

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

- 1b9cf72: Ratified and documented NextRush's module-format policy: **ESM-only, permanently.**

  No `@nextrush/*` package's `exports` map will ever declare a `require` condition — this was
  already the de facto state, and is now a stated, non-negotiable architectural decision, not a
  default. Dual-publish (ESM + CommonJS) was formally evaluated and explicitly rejected (dual-
  package hazard risk on the `@nextrush/di` `reflect-metadata`/`tsyringe` path; the Node ≥22
  engine floor already covers the strongest historical case for dual-publishing via native
  `require(esm)`; the doubled, permanent build/test/publish cost across ~35 packages).

  No packaging change — this documents and enforces the existing state. CommonJS consumers use
  dynamic `import()`, or native `require(esm)` on Node ≥22.12 for synchronous import graphs.

  A new `pnpm validate:esm-only` check, wired into `pnpm verify`, fails CI if any package ever
  gains a `require` condition or drops `"type": "module"`.

- Updated dependencies [4ad3066]
- Updated dependencies [4231f6e]
- Updated dependencies [2820a4c]
- Updated dependencies [eee4462]
- Updated dependencies [793d596]
- Updated dependencies [7a05218]
- Updated dependencies [838367f]
- Updated dependencies [70197bb]
  - @nextrush/adapter-node@4.0.0-beta.0
  - @nextrush/class@4.0.0-beta.0
  - @nextrush/types@4.0.0-beta.0
  - @nextrush/core@4.0.0-beta.0
  - @nextrush/errors@4.0.0-beta.0
  - @nextrush/router@4.0.0-beta.0
  - @nextrush/di@4.0.0-beta.0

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

### Minor Changes

- 32a0db6: Add the Route Metadata System — the framework-level foundation that lets any tool (OpenAPI, and later SDK/Postman/RPC generators) read a route's request/response shapes and documentation without duplication.
  - **`@nextrush/types`**: new `RouteDefinition` / `RouteMetadata` contracts and the `ROUTE_METADATA` contribution symbol. `StandardSchemaV1` moved here (from `@nextrush/validation`) as a shared contract.
  - **`@nextrush/router`**: new `endpoint()` metadata marker and `getRoutes(): readonly RouteDefinition[]` introspection. The router collects each route's metadata at registration by partitioning entries (functions run; pure markers contribute only) and merging contributions. Metadata lives in a side registry — the request hot path (`match()`, `HandlerEntry`, trie nodes) is byte-identical, and an interleaved A/B benchmark confirmed dispatch throughput is unchanged.
  - **`@nextrush/validation`**: `validate()` now contributes its request schemas via the protocol (non-enumerable internal marker — public API unchanged), so validated routes are documented for free.
  - **`@nextrush/controllers`**: class-based routes now contribute decorator documentation (`@Controller({ tags })`, `@Get/@Post({ description, deprecated })`) into their `RouteDefinition` via the same protocol, so controller routes appear fully documented in the spec alongside functional routes.
  - **`nextrush`**: re-exports `endpoint()` (and the `RouteDefinition` / `RouteMetadata` types) so it sits next to `createRouter` — `import { endpoint } from 'nextrush'`.

  Additive and backward-compatible: existing route registration and dispatch are unaffected.

### Patch Changes

- Updated dependencies [d7eb075]
- Updated dependencies [0e2b399]
- Updated dependencies [32a0db6]
  - @nextrush/types@3.1.0
  - @nextrush/core@3.1.0
  - @nextrush/adapter-node@3.1.0
  - @nextrush/di@3.1.0
  - @nextrush/controllers@3.1.0
  - @nextrush/errors@3.1.0
  - @nextrush/router@3.1.0
  - @nextrush/decorators@3.1.0

## 3.0.7

### Patch Changes

- [#26](https://github.com/0xTanzim/nextRush/pull/26) [`c9723dd`](https://github.com/0xTanzim/nextRush/commit/c9723ddb29e4bf834625f294eadb0c9e1c28432e) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Simplify template code and auto-install dev package

- Updated dependencies [[`c9723dd`](https://github.com/0xTanzim/nextRush/commit/c9723ddb29e4bf834625f294eadb0c9e1c28432e)]:
  - @nextrush/core@3.0.7
  - @nextrush/adapter-node@3.0.7
  - @nextrush/controllers@3.0.7
  - @nextrush/router@3.0.7
  - @nextrush/types@3.0.7
  - @nextrush/errors@3.0.7
  - @nextrush/di@3.0.7
  - @nextrush/decorators@3.0.7

## 3.0.6

### Patch Changes

- [#23](https://github.com/0xTanzim/nextRush/pull/23) [`9f1d44e`](https://github.com/0xTanzim/nextRush/commit/9f1d44ebc7807955a5d218c2b52a228911a06236) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix CLI install reliability:
  - Ensure the `nextrush` meta-package never declares a `bin` entry (prevents pnpm bin-link conflicts).
  - Ensure `@nextrush/dev` always builds before publish so `nextrush`/`nextrush-dev` binaries work.
  - Add a repo-wide bin validator to catch missing `bin` targets during verification.
  - Scaffold projects with `nextrush dev` / `nextrush build` scripts (no `npx`).
  - Include `@nextrush/dev` in scaffolded dev dependencies so fresh installs expose the local CLI.

- Updated dependencies []:
  - @nextrush/types@3.0.6
  - @nextrush/errors@3.0.6
  - @nextrush/core@3.0.6
  - @nextrush/router@3.0.6
  - @nextrush/di@3.0.6
  - @nextrush/decorators@3.0.6
  - @nextrush/controllers@3.0.6
  - @nextrush/adapter-node@3.0.6

## 3.0.5

### Patch Changes

- [#21](https://github.com/0xTanzim/nextRush/pull/21) [`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies [[`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5)]:
  - @nextrush/adapter-node@3.0.5
  - @nextrush/controllers@3.0.5
  - @nextrush/decorators@3.0.5
  - @nextrush/dev@3.0.5
  - @nextrush/di@3.0.5
  - @nextrush/errors@3.0.5
  - @nextrush/router@3.0.5
  - @nextrush/types@3.0.5
  - @nextrush/core@3.0.5

## 3.0.4

### Patch Changes

- Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies []:
  - @nextrush/adapter-node@3.0.4
  - @nextrush/controllers@3.0.4
  - @nextrush/decorators@3.0.4
  - @nextrush/dev@3.0.4
  - @nextrush/di@3.0.4
  - @nextrush/errors@3.0.4
  - @nextrush/router@3.0.4
  - @nextrush/types@3.0.4
  - @nextrush/core@3.0.4

## 3.0.3

### Patch Changes

- Patch **3.0.3**: **`nextrush`** ships the **`nextrush`** CLI via **`@nextrush/dev`**; **`@nextrush/dev`** skips false-positive decorator `tsconfig` warnings on functional scaffolds; **`create-nextrush`** / docs / plugin metadata aligned to **3.0.3**.

- Updated dependencies []:
  - @nextrush/adapter-node@3.0.3
  - @nextrush/controllers@3.0.3
  - @nextrush/decorators@3.0.3
  - @nextrush/dev@3.0.3
  - @nextrush/di@3.0.3
  - @nextrush/errors@3.0.3
  - @nextrush/router@3.0.3
  - @nextrush/types@3.0.3
  - @nextrush/core@3.0.3

## 3.0.1

### Patch Changes

- [#15](https://github.com/0xTanzim/nextRush/pull/15) [`6c37c2f`](https://github.com/0xTanzim/nextRush/commit/6c37c2f1a60c24eda5fba50c7543627104fb776c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Sync package metadata and documentation URLs, and ensure package-level homepage/readme publishing metadata is consistent across released packages.

- Updated dependencies []:
  - @nextrush/types@3.0.1
  - @nextrush/errors@3.0.1
  - @nextrush/core@3.0.1
  - @nextrush/router@3.0.1
  - @nextrush/di@3.0.1
  - @nextrush/decorators@3.0.1
  - @nextrush/controllers@3.0.1
  - @nextrush/adapter-node@3.0.1
