# @nextrush/core

## 5.0.0

### Major Changes

- [#122](https://github.com/0xTanzim/nextRush/pull/122) [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Phase 4A native pipeline model & v5 contract tightening (held under the Phase 4A–4D release freeze before cutting `v5.0.0`):
  
  - **Breaking (`@nextrush/types`):** `Router.compileRoutes()` and `Router.compileMatcher()` are now required members on `Router`, and the exported `Routable` interface in `@nextrush/core` requires them as well. `ROUTER_DIRECT_DISPATCH` is removed.
  - **Breaking (`@nextrush/core`):** `Application.syncDispatchSafe` is removed — read `app.compile().syncDispatchSafe` after `ready()`/boot instead (computed directly from the compiled pipeline plan: `!hasTelemetry && !hasGlobalFallback && !hasPreStages && !hasUnbakedMounts && app.router !== undefined`). Custom router objects lacking `compileRoutes()` or `compileMatcher()` now fail closed at registration, boot, and compilation with `NextRushError` (`code: 'NR_CORE_UNCOMPILABLE_ROUTER'`), deleting the duplicate `structural-matcher.ts` fallback and `compileUnbakedFallback()`. Internal shape: `Application._segments` replaces the JS-visible `middlewareStack` array, and the exported `compileApp`/`CompilableApplication` input now requires `_segments`.
  - **Core Pipeline:** Application registration and boot now record typed internal `PipelineSegment[]` (`stage | baked-mount | unbaked-mount | root | error-marker`) and compile ownership directly via `buildSegmentStackModel()` and `mount-ownership.ts`, eliminating boot-time `createMountGuard()` closures, `_rootRoutesMiddleware`, `_rm = 1`, `MOUNT_GUARD_OWNERSHIP_KEY`, and `nr.mountGuardPrefix`. Standard `optionsDiffer` child routers continue as typed `unbaked-mount` segments. `Application.middlewareCount` now reflects registered middleware stages without synthetic mount-guard or root entries. Unbaked mount isolation is tightened: a throwing unbaked child no longer leaks in-place `ctx.params` mutations to the error handler, a successful unbaked hit preserves child params for outer onion middleware after `next()`, and root-mount misses restore the outer `ctx.path` before downstream runs.
  - **Runtime & Adapters:** `@nextrush/runtime` (`createWebRunner`) and `@nextrush/adapter-node` now determine synchronous dispatch eligibility exclusively from `CompiledApp.syncDispatchSafe`. `WebRunnerApp.syncDispatchSafe` is removed, and `BootableApp` gains an optional `compile()`.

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

### Minor Changes

- [#187](https://github.com/0xTanzim/nextRush/pull/187) [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add `@nextrush/schedule` (portable DST-aware cron and occurrence engine with `claim`/`dispatch`/`execute` seams, broker-safe `Occurrence.id`, multi-tenant binding, and `@nextrush/schedule/testing`), plus `Extension.onServe()` activation across `@nextrush/types`, `@nextrush/core`, and the Node/Bun/Deno server adapters, and generic pre-boot/post-boot extension `[DOCTOR_PROVIDER]`/`[INSPECT_PROVIDER]` collection (including `extensionSnapshots` in `inspect()`/`buildApplicationModel()`) in `@nextrush/ax`.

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

- [#152](https://github.com/0xTanzim/nextRush/pull/152) [`3b932d4`](https://github.com/0xTanzim/nextRush/commit/3b932d4cdcdb64fd3cb0ee878eed7276ef905a40) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix NextRush v5 dogfooding issues across validation, errors, and request-id/logger correlation:
  
  - **BREAKING (`@nextrush/errors`):** `ValidationError` now derives a bounded, control-char-stripped, secret-free summary message from `issues` by default (max 5 issues / 512 chars, excluding `received`), exposes `formatIssues()`, and accepts `abstract new (...args: never[]) => Error` keys in `ErrorHandlerOptions.handlers`.
  - **`@nextrush/errors`:** Add `mapError` (runs before `defaultLogger` and redacts unmapped 5xx in production), `readActiveRequestId()` / `isSafeCorrelationId()`, automatic `requestId` propagation into `errorHandler()` and `notFoundHandler()`, and optional `notFoundHandler({ message?, render? })` (double-response safe).
  - **`@nextrush/logger`:** Check validated `ctx.state[stateKey]` (default `'requestId'`) before incoming headers and generation in both `logger()` and `attachLogger()`, preventing spoofed headers from overriding `requestId({ trustIncoming: false })` without mutating `ctx.headers`. Reject dangerous `stateKey` names at construction.
  - **`@nextrush/schema`:** Add `runStandardSchemaSnapshot()` to execute pre-resolved snapshots without re-walking descriptors per request.
  - **`@nextrush/validation`:** Bump past `1.1.2`, preserve `err.message` in `toRejectedValidation()`, stop hardcoding `'Validation failed'`, and add real `arktype` conformance tests (`devDependency` only).
  - **BREAKING (`@nextrush/class`):** Use `formatValidationIssues()` in `ValidationError` and align short-circuit validation responses with `nextrush.error.v1`.
  - **`@nextrush/core`:** Let `ValidationError` own default message formatting in inline route contracts instead of hardcoding `'Validation failed'`.
  - **Companion upgrade note:** Partial upgrades across `@nextrush/types` `4.1.x -> 4.4.x` (`HttpMethod` `'QUERY'` and `@nextrush/core` structural identity) should upgrade companion packages together and replace removed `@nextrush/timer` with `@nextrush/telemetry` / `@nextrush/observe`.

- [#93](https://github.com/0xTanzim/nextRush/pull/93) [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - IR-first single-engine Phase 0 foundation and hot-path allocation trims:
  
  - **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Build isolated `CompiledDispatchPlan` (`slotsById` + overflow map + root/branch `slotDispatch`) with per-request onion cursor isolation (`OnionFrame`), zero-allocation single-middleware fast runners (`createSingleMiddlewareRunner`), prototype-pollution key rejection (`hasUnsafeStaticKey`), and single-source-of-truth `isBodylessMethod`.
  - **Router (`@nextrush/router`)**: Add `matchRouteId()` and `forEachStaticKey()` on compiled matchers with canonical key resolution, case-preserving param extraction, bounded constraint checks, and query-stripping dispatch alignment.
  - **Runtime (`@nextrush/runtime`)**: Replace repeated `Object.defineProperties` allocations in `LazyHeadersTarget` with constructor-initialized proxy targets + WeakSet freeze tracking, reuse `settleHandlerReturn` in `native-routes.ts` for synchronous parity, and optimize two-param clean query parsing with null-prototype fast paths.
  - **Node Adapter (`@nextrush/adapter-node`)**: Reuse single settle-state container (`settleNodeHandlerResult`), preserve deadline and close-target invariants, and avoid redundant fallback header mutations.

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock Core IR PassManager, StageEffects, and always-on structural verification (RFC-060 Wave 2):
  
  - **Types (`@nextrush/types`)**: Add slim 7-bit `StageEffects` SMI bitmask (`NONE = 0`, `PARSES_IDENTITY`..`READS_BODY`), `STAGE_EFFECTS`, `RouteAuthPolicy`, `IrDiagnostic`, `IrPassAnalysisResult`, discriminated `IrPass` (`TransformIrPass | AnalyzeIrPass`), and optional `Router.matchesMountPrefix`. Remove `CLASS_OBSERVE_PASS_KEY`.
  - **Core (`@nextrush/core`)**: Add `Application.addIrPass(pass)` with duplicate-name protection; partition `PassManager` strictly into `transform` then structurally frozen `analyze` phases with dev-only reference-diffed verification; extend `verifyIR` with `IR-INV-07..11` (mount ownership partition, effect/authPolicy partial-order preservation, mount prefix alignment, trace opt-out, zero-AX metadata acyclicity) and run it always-on before `dispatchPlan` construction. Propagate `authPolicy` and effect tags in `inline-contract`.
  - **Router (`@nextrush/router`)**: Preserve `StageEffects` on tagged handler stages during route compilation.
  - **Telemetry & Class (`@nextrush/telemetry`, `@nextrush/class`)**: Preserve `stage.effects` and `[STAGE_EFFECTS]` across `wrapStageFn` and fused class-observe handlers; register class observation passes via `app.addIrPass()` with unique deterministic names.
  - **Built-in Middleware (`@nextrush/helmet`, `@nextrush/cors`, `@nextrush/csrf`, `@nextrush/rate-limit`, `@nextrush/validation`, `@nextrush/body-parser`)**: Tag exported middleware factories with their declared `StageEffects` bits.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock the compiled IR as a platform contract and rebuild AX intelligence on deterministic semantics (RFC-060 Wave 3):
  
  - **IR semantics and enforcement (`@nextrush/types`, `@nextrush/core`)**: Middleware now declares the security effect it performs through a 7-bit `StageEffects` mask (`PARSES_IDENTITY`, `ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `VALIDATES_INPUT`, `RATE_LIMITS`, `HARDENS_HTTP`, `READS_BODY`) tagged with `tagStageEffects`, and routes declare `RouteAuthPolicy` (`public | authenticated | authorized | webhook-hmac`). IR passes register through `Application.addIrPass` and run in a phase-strict pipeline: `transform` passes may rewrite the IR, `analyze` passes receive a structurally frozen IR. `verifyIR` now runs always-on before the dispatch plan is built, enforcing `IR-INV-01..11` and failing closed if stage effects shrink or a route's auth policy weakens.
  - **Semantic hashing and diagnostics (`@nextrush/ax`, `nextrush`)**: One pure `toSemanticProjection(ir)` and one `canonicalJson` replace per-consumer canonicalizers. `computeSemanticHash`, `computePlanHash` and `computeRouteSemanticHash` derive SHA-256 digests from that projection using a Web-portable, dependency-free synchronous SHA-256 (no `node:crypto`), so the same application hashes identically on Node, Bun, Deno and `workerd`. Compiled apps expose `CompiledApp.diagnostics`, and `IR_COMPILER_VERSION` is carried in the versioned `nextrush.compiler-report.v1` report. The middleware-name security heuristic is gone; `analyzeSecurityPolicy` reads declared effects under `strict-api`, `public-webhook` or `internal-service` profiles and reports unknown posture as `unknown` instead of guessing.
  - **Snapshots (`@nextrush/dev`)**: `nextrush snapshot` now writes a SHA-256 v2 envelope and `nextrush diff` classifies each change as `breaking`, `security-weakened`, `perf-tier-regression` or `non-breaking`.
  
  **Migration:** snapshots written before this release use the legacy FNV-1a format and are rejected with `NR_SNAPSHOT_UNSUPPORTED_VERSION` rather than silently mixed with new semantics. Regenerate once with `nextrush snapshot <entry> > <file>`. Tag any security middleware that is not from a built-in package with `tagStageEffects(fn, StageEffects.…)`, and declare intentional opt-outs with `{ authPolicy: 'public' }` or `{ authPolicy: 'webhook-hmac' }`.

### Patch Changes

- [#187](https://github.com/0xTanzim/nextRush/pull/187) [`ffd1ef7`](https://github.com/0xTanzim/nextRush/commit/ffd1ef745232c820134cd6bb8a24b539f93c5d3f) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix dogfood issues [#176](https://github.com/0xTanzim/nextrush/issues/176), [#182](https://github.com/0xTanzim/nextrush/issues/182), [#183](https://github.com/0xTanzim/nextrush/issues/183), [#184](https://github.com/0xTanzim/nextrush/issues/184), and [#185](https://github.com/0xTanzim/nextrush/issues/185):
  
  - `@nextrush/class`: widen Stage 3 decorator context `metadata` for `exactOptionalPropertyTypes` ([#185](https://github.com/0xTanzim/nextrush/issues/185)); throw `CLASS_METHOD_SHADOWED` with a `.fix` hint when an instance property shadows a singleton route method ([#184](https://github.com/0xTanzim/nextrush/issues/184)).
  - `@nextrush/di`: widen `DualClassDecorator` `context.metadata` for `exactOptionalPropertyTypes` ([#185](https://github.com/0xTanzim/nextrush/issues/185)).
  - `@nextrush/cors`: throw `CorsConfigError('CORS_INVALID_WILDCARD_ORIGIN')` with a credential-aware `.fix` hint when an origin array contains `'*'` ([#182](https://github.com/0xTanzim/nextrush/issues/182)).
  - `@nextrush/openapi`: track `input` vs `output` JSON Schema direction cleanly, guard `JSON.stringify` inside `try/catch` with `onSchemaError`, keep custom `toJsonSchema` converters 1-arg compatible, and apply `defaultErrorResponses` (`400`/`401`/`403`/`500`) after merging sibling routes ([#176](https://github.com/0xTanzim/nextrush/issues/176)).
  - `@nextrush/runtime`: add `AbstractContextBase.toJSON()` returning only `{ method, path, params, status }` using the live `this.status` getter so adapter-private fields never leak on serialization ([#183](https://github.com/0xTanzim/nextrush/issues/183)).
  - `@nextrush/core`: emit default `405 Method Not Allowed` with `Allow` (and `Accept-Query` when present) using the original-case canonical value path when a route path exists for another method ([#177](https://github.com/0xTanzim/nextrush/issues/177)).

- [#115](https://github.com/0xTanzim/nextRush/pull/115) [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Harden and lock in Phase 0 compiled-dispatch, security, and cross-runtime parity:
  
  - **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Single-pass `matchRouteId` evaluation in interleaved mount guards with fail-closed dot-segment `400` rejection and stack-local context restoration on unowned routes, mod-32 static GET/POST length pre-filtering, `CompiledSlot.directHandlerOnly` metadata for lean single-handler routes, and `Accept-Query` / primary-router precedence alignment in the fallback structural matcher.
  - **Runtime (`@nextrush/runtime`)**: Bypass redundant slot wrappers on `directHandlerOnly` Bun native routes while arming the native deadline on synchronous throws, validate native param segments (prior to `#`) against dot-segment normalization while delegating fragment/double-encoded URLs consistently to fallback handling, reclaim unused `WebContextBase._cold[3]` for `cachedUrl`, and simplify `parseQueryRange` into a prototype-safe single `while` loop using `Reflect.set`.

- [#116](https://github.com/0xTanzim/nextRush/pull/116) [`a884b06`](https://github.com/0xTanzim/nextRush/commit/a884b06b29308d293615cef9ebd5d2b4370185f3) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Cut over default application dispatch across all runtime adapters to the unified mode-agnostic compiled dispatch plan:
  
  - **Core (`@nextrush/core`)**: Route `app.callback()` and `app.compileRunnerCallback()` through a single mode-agnostic cached `CompiledApp` (`dispatchRaw` / `dispatchTracked`), eliminate redundant boot-time legacy compilation inside `compileApp()`, invalidate compiled cache on `setTelemetryObserver()`, reset sticky `_routeMiss404` status on matched routes across all compiled dispatch paths, and guard synchronous throws across `dispatchRaw`, `executeRoute`, and `executeFallback` while preserving telemetry-compiler instrumentation and routerless parity.
  - **Router (`@nextrush/router`)**: Reduce boot-time route compiler allocations, defer dynamic DoD table construction until first dynamic match, and align default `CompiledRouteIR.executionTier` with `compileApp()`.
  - **Node Adapter (`@nextrush/adapter-node`)**: Enable runner-managed error delegation (`runnerManagedErrors: true`) invoking `app.formatDispatchError(error, ctx)` with an armed handler deadline (`NODE_RES_ERROR_SETTLING`) during asynchronous `setErrorHandler` execution, destroyed/ended socket guards, single-settle race isolation, and zero `ctx.raw` allocation.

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

- [#89](https://github.com/0xTanzim/nextRush/pull/89) [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Faster error handling and async dispatch: depth-1 cause fast paths and allocation-light envelope construction in `@nextrush/errors`, a single-barrier async error fold in the web runner (identical error bodies preserved), a bounded clone cache for repeated bare-JSON responses, and a path-array sanitizer in the default error response. Measured −4.7% instructions/req on a 100%-error workload (Bun, fixed-rate interleaved A/B); error response shapes unchanged.

- [#142](https://github.com/0xTanzim/nextRush/pull/142) [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#129](https://github.com/0xTanzim/nextrush/issues/129)–[#141](https://github.com/0xTanzim/nextrush/issues/141) across routing, runtime, adapters, middleware, telemetry, and WebSocket:
  
  - Seal and audit `stage`-mounted routers and claim child routers mounted via `app.route()` so post-mount `router.use()` mutations fail fast ([#130](https://github.com/0xTanzim/nextrush/issues/130), [#139](https://github.com/0xTanzim/nextrush/issues/139)).
  - Release WebSocket `maxConnections` upgrade slots on aborted/errored handshakes, wire `WSConnection.off()` listener removal, and enforce `clientTimeout` via `lastPongAt` / `pingSentAt` tracking (note: default dead-client detection shifts from 60s to 90s when `heartbeatInterval` is 30s and `clientTimeout` is 60s) ([#129](https://github.com/0xTanzim/nextrush/issues/129), [#137](https://github.com/0xTanzim/nextrush/issues/137), [#141](https://github.com/0xTanzim/nextrush/issues/141)).
  - Preserve platform `sourceIp` authority over spoofed `X-Forwarded-For` on serverless events and make numeric proxy trust terminal without falling through to `x-real-ip` across runtime and all adapters ([#131](https://github.com/0xTanzim/nextrush/issues/131), [#135](https://github.com/0xTanzim/nextrush/issues/135), [#136](https://github.com/0xTanzim/nextrush/issues/136)).
  - Route streamed static responses through `ctx.send(stream)` so status codes and staged headers reach the wire ([#132](https://github.com/0xTanzim/nextrush/issues/132)).
  - Normalize percent-encoded and Unicode mount prefixes segment-wise during mount-prefix stripping ([#133](https://github.com/0xTanzim/nextrush/issues/133)).
  - Enforce configured `maxBodySize` as a hard ceiling across `buffer()`, `text()`, `json()`, `stream()`, `readTextMappedWithin()`, `readTextIfProvenWithin()`, `bodyParser()`, and Node `serve()` / `createHandler()` validation ([#134](https://github.com/0xTanzim/nextrush/issues/134)).
  - Scrub opaque credentials and URL path segments in `@nextrush/telemetry` while preserving framework metadata and Bearer redaction semantics ([#138](https://github.com/0xTanzim/nextrush/issues/138)).
  - Prevent `MemoryStore` FIFO eviction from resetting active rate-limit quotas under saturation ([#140](https://github.com/0xTanzim/nextrush/issues/140)).

- [#167](https://github.com/0xTanzim/nextRush/pull/167) [`05805b5`](https://github.com/0xTanzim/nextRush/commit/05805b52ab75a7bcb0a7a28b5cb7a1fbe6d432b0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Harden v5 `beta.2` dogfooding findings and Day-Zero auth/body-parser/AX invariants:
  - **`@nextrush/body-parser`**: Stamp `StageEffects.NONE` (instead of `READS_BODY`) when `lazy: true` across `json()`, `text()`, `urlencoded()`, `raw()`, and `bodyParser()` so global `json({ lazy: true })` composes cleanly with route-level auth and `validate({ body })`.
  - **`@nextrush/auth`**: Parameterize `getAuth<TRole, TPermission>()` and `requireAuth<TRole, TPermission>()`; remove erroneous `ENFORCES_AUTHZ` from `auth.optional()`; make `auth.protect()` composable across stacked `auth.optional()`/`auth.protect()` and step-up auth (`reauthenticate`, `refreshAuthority`); add `crossTenantDenialMode: '404'` parity in `resolveAuthority()`; enforce strict canonical scope-identifier validation and fail-closed `requireScope({})`; enforce `>= 16` non-whitespace chars on configured `auditHashSalt`; short-circuit async auth stages on `ctx.signal.aborted`; and add `ctx.rawBody` fallback in `verifyWebhook()`.
  - **`@nextrush/core` & `@nextrush/ax`**: Align `verifyStageList()`, `checkOrder()`, and `NR_SEC_BODY_BEFORE_AUTH` so secondary defense-in-depth / step-up `ENFORCES_AUTHN` and route rate limiting after prior `ENFORCES_AUTHN` are permitted while unguarded inversions remain fail-closed; suppress false `NR_SEC_UNVALIDATED_BODY` on `DELETE` routes when `READS_BODY` comes solely from `skipOnBodyless: true` parsers.
- Updated dependencies [[`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2), [`3b932d4`](https://github.com/0xTanzim/nextRush/commit/3b932d4cdcdb64fd3cb0ee878eed7276ef905a40), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/stage-meta@1.0.0
  - @nextrush/types@5.0.0
  - @nextrush/errors@5.0.0

## 5.0.0-beta.3

### Patch Changes

- [#167](https://github.com/0xTanzim/nextRush/pull/167) [`05805b5`](https://github.com/0xTanzim/nextRush/commit/05805b52ab75a7bcb0a7a28b5cb7a1fbe6d432b0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Harden v5 `beta.2` dogfooding findings and Day-Zero auth/body-parser/AX invariants:
  - **`@nextrush/body-parser`**: Stamp `StageEffects.NONE` (instead of `READS_BODY`) when `lazy: true` across `json()`, `text()`, `urlencoded()`, `raw()`, and `bodyParser()` so global `json({ lazy: true })` composes cleanly with route-level auth and `validate({ body })`.
  - **`@nextrush/auth`**: Parameterize `getAuth<TRole, TPermission>()` and `requireAuth<TRole, TPermission>()`; remove erroneous `ENFORCES_AUTHZ` from `auth.optional()`; make `auth.protect()` composable across stacked `auth.optional()`/`auth.protect()` and step-up auth (`reauthenticate`, `refreshAuthority`); add `crossTenantDenialMode: '404'` parity in `resolveAuthority()`; enforce strict canonical scope-identifier validation and fail-closed `requireScope({})`; enforce `>= 16` non-whitespace chars on configured `auditHashSalt`; short-circuit async auth stages on `ctx.signal.aborted`; and add `ctx.rawBody` fallback in `verifyWebhook()`.
  - **`@nextrush/core` & `@nextrush/ax`**: Align `verifyStageList()`, `checkOrder()`, and `NR_SEC_BODY_BEFORE_AUTH` so secondary defense-in-depth / step-up `ENFORCES_AUTHN` and route rate limiting after prior `ENFORCES_AUTHN` are permitted while unguarded inversions remain fail-closed; suppress false `NR_SEC_UNVALIDATED_BODY` on `DELETE` routes when `READS_BODY` comes solely from `skipOnBodyless: true` parsers.
- Updated dependencies []:
  - @nextrush/errors@5.0.0-beta.3
  - @nextrush/types@5.0.0-beta.3
  - @nextrush/stage@1.0.0-beta.3
  - @nextrush/http-codec@1.0.0-beta.3
  - @nextrush/schema@1.0.0-beta.3
  - @nextrush/stage-meta@1.0.0-beta.3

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
  - @nextrush/stage-meta@1.0.0-beta.2
  - @nextrush/errors@5.0.0-beta.2
  - @nextrush/stage@1.0.0-beta.2
  - @nextrush/types@5.0.0-beta.2
  - @nextrush/http-codec@1.0.0-beta.2
  - @nextrush/schema@1.0.0-beta.2

## 5.0.0-beta.1

### Minor Changes

- [#163](https://github.com/0xTanzim/nextRush/pull/163) [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add DX/AX scale, input-guard, and agentic-safety improvements:
  
  - `@nextrush/stage-meta`: add `forwardStageMeta(source, target)` to propagate stage metadata symbols and wrapped origins without overwriting target metadata.
  - `@nextrush/validation`: add `'headers'` validation target (`validated.headers(ctx)`), `ValidationTarget`, `RequestSchemas`, `InferValidated<S>`, and `validatedHandler(schemas, handler, options?)`.
  - `@nextrush/core` / `nextrush`: add `createGuard(check, options?)` with sync fast-path and `ENFORCES_AUTHN | ENFORCES_AUTHZ` defaults; update `peer-guard` install command detection to prefer `npm_config_user_agent`.
  - `@nextrush/ax`: add `WeakMap` sealed-model cache (`{ fresh?: boolean }`), `AX_INVALID_INPUT` input guards, top-K `explain()` candidates on miss, grouped/summary `doctor()` (`nextrush.doctor.v2`), scoped/paginated `inspect()`, `doctor({ baseline, failOn })` ratchet with `doctorFingerprint()`, `diffModels()`, `matrix()`, `effectNames` on `model.routes`, pinpointed `NR_SEC_OPAQUE_GUARD` diagnostics, and `readOnly`/`blockMethods`/`redactPatterns` on `trace()` and `batch()`.

### Patch Changes

- Updated dependencies [[`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2)]:
  - @nextrush/stage-meta@1.0.0-beta.1
  - @nextrush/errors@5.0.0-beta.1
  - @nextrush/stage@1.0.0-beta.1
  - @nextrush/types@5.0.0-beta.1
  - @nextrush/http-codec@1.0.0-beta.1
  - @nextrush/schema@1.0.0-beta.1

## 5.0.0-beta.0

### Major Changes

- [#122](https://github.com/0xTanzim/nextRush/pull/122) [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Phase 4A native pipeline model & v5 contract tightening (held under the Phase 4A–4D release freeze before cutting `v5.0.0`):
  
  - **Breaking (`@nextrush/types`):** `Router.compileRoutes()` and `Router.compileMatcher()` are now required members on `Router`, and the exported `Routable` interface in `@nextrush/core` requires them as well. `ROUTER_DIRECT_DISPATCH` is removed.
  - **Breaking (`@nextrush/core`):** `Application.syncDispatchSafe` is removed — read `app.compile().syncDispatchSafe` after `ready()`/boot instead (computed directly from the compiled pipeline plan: `!hasTelemetry && !hasGlobalFallback && !hasPreStages && !hasUnbakedMounts && app.router !== undefined`). Custom router objects lacking `compileRoutes()` or `compileMatcher()` now fail closed at registration, boot, and compilation with `NextRushError` (`code: 'NR_CORE_UNCOMPILABLE_ROUTER'`), deleting the duplicate `structural-matcher.ts` fallback and `compileUnbakedFallback()`. Internal shape: `Application._segments` replaces the JS-visible `middlewareStack` array, and the exported `compileApp`/`CompilableApplication` input now requires `_segments`.
  - **Core Pipeline:** Application registration and boot now record typed internal `PipelineSegment[]` (`stage | baked-mount | unbaked-mount | root | error-marker`) and compile ownership directly via `buildSegmentStackModel()` and `mount-ownership.ts`, eliminating boot-time `createMountGuard()` closures, `_rootRoutesMiddleware`, `_rm = 1`, `MOUNT_GUARD_OWNERSHIP_KEY`, and `nr.mountGuardPrefix`. Standard `optionsDiffer` child routers continue as typed `unbaked-mount` segments. `Application.middlewareCount` now reflects registered middleware stages without synthetic mount-guard or root entries. Unbaked mount isolation is tightened: a throwing unbaked child no longer leaks in-place `ctx.params` mutations to the error handler, a successful unbaked hit preserves child params for outer onion middleware after `next()`, and root-mount misses restore the outer `ctx.path` before downstream runs.
  - **Runtime & Adapters:** `@nextrush/runtime` (`createWebRunner`) and `@nextrush/adapter-node` now determine synchronous dispatch eligibility exclusively from `CompiledApp.syncDispatchSafe`. `WebRunnerApp.syncDispatchSafe` is removed, and `BootableApp` gains an optional `compile()`.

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

### Minor Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add AX CLI & Built-In Benchmarking v2: Web-portable `benchmark()`, `compareBenchmarks()`, `validateBenchmarkReport()`, `aggregateProcessRuns()`, and RFC-6265 `CookieJar` `batch()` in `@nextrush/core/ax` and `nextrush/ax`; PID-reuse-safe Git worktrees, atomic temp-file subprocess IPC, `nextrush benchmark` (`inproc-fresh-process`, `--wire`, `--runs`, `--quick`, `--save`/`--baseline`/`--base`), deterministic live `nextrush diff --base`, safe `nextrush snapshot --jsonl | nextrush batch -` piping, unified strict `nextrush check` receipt, multi-runtime `--runtime node|bun|deno|all` execution, structured `CliNextAction` (`next[]`), aligned `--plain` tables, and Quick Start `--help` in `@nextrush/dev`.

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- Fix NextRush v5 dogfooding issues across validation, errors, and request-id/logger correlation:
  
  - **BREAKING (`@nextrush/errors`):** `ValidationError` now derives a bounded, control-char-stripped, secret-free summary message from `issues` by default (max 5 issues / 512 chars, excluding `received`), exposes `formatIssues()`, and accepts `abstract new (...args: never[]) => Error` keys in `ErrorHandlerOptions.handlers`.
  - **`@nextrush/errors`:** Add `mapError` (runs before `defaultLogger` and redacts unmapped 5xx in production), `readActiveRequestId()` / `isSafeCorrelationId()`, automatic `requestId` propagation into `errorHandler()` and `notFoundHandler()`, and optional `notFoundHandler({ message?, render? })` (double-response safe).
  - **`@nextrush/logger`:** Check validated `ctx.state[stateKey]` (default `'requestId'`) before incoming headers and generation in both `logger()` and `attachLogger()`, preventing spoofed headers from overriding `requestId({ trustIncoming: false })` without mutating `ctx.headers`. Reject dangerous `stateKey` names at construction.
  - **`@nextrush/schema`:** Add `runStandardSchemaSnapshot()` to execute pre-resolved snapshots without re-walking descriptors per request.
  - **`@nextrush/validation`:** Bump past `1.1.2`, preserve `err.message` in `toRejectedValidation()`, stop hardcoding `'Validation failed'`, and add real `arktype` conformance tests (`devDependency` only).
  - **BREAKING (`@nextrush/class`):** Use `formatValidationIssues()` in `ValidationError` and align short-circuit validation responses with `nextrush.error.v1`.
  - **`@nextrush/core`:** Let `ValidationError` own default message formatting in inline route contracts instead of hardcoding `'Validation failed'`.
  - **Companion upgrade note:** Partial upgrades across `@nextrush/types` `4.1.x -> 4.4.x` (`HttpMethod` `'QUERY'` and `@nextrush/core` structural identity) should upgrade companion packages together and replace removed `@nextrush/timer` with `@nextrush/telemetry` / `@nextrush/observe`.

- [#93](https://github.com/0xTanzim/nextRush/pull/93) [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - IR-first single-engine Phase 0 foundation and hot-path allocation trims:
  
  - **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Build isolated `CompiledDispatchPlan` (`slotsById` + overflow map + root/branch `slotDispatch`) with per-request onion cursor isolation (`OnionFrame`), zero-allocation single-middleware fast runners (`createSingleMiddlewareRunner`), prototype-pollution key rejection (`hasUnsafeStaticKey`), and single-source-of-truth `isBodylessMethod`.
  - **Router (`@nextrush/router`)**: Add `matchRouteId()` and `forEachStaticKey()` on compiled matchers with canonical key resolution, case-preserving param extraction, bounded constraint checks, and query-stripping dispatch alignment.
  - **Runtime (`@nextrush/runtime`)**: Replace repeated `Object.defineProperties` allocations in `LazyHeadersTarget` with constructor-initialized proxy targets + WeakSet freeze tracking, reuse `settleHandlerReturn` in `native-routes.ts` for synchronous parity, and optimize two-param clean query parsing with null-prototype fast paths.
  - **Node Adapter (`@nextrush/adapter-node`)**: Reuse single settle-state container (`settleNodeHandlerResult`), preserve deadline and close-target invariants, and avoid redundant fallback header mutations.

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock Core IR PassManager, StageEffects, and always-on structural verification (RFC-060 Wave 2):
  
  - **Types (`@nextrush/types`)**: Add slim 7-bit `StageEffects` SMI bitmask (`NONE = 0`, `PARSES_IDENTITY`..`READS_BODY`), `STAGE_EFFECTS`, `RouteAuthPolicy`, `IrDiagnostic`, `IrPassAnalysisResult`, discriminated `IrPass` (`TransformIrPass | AnalyzeIrPass`), and optional `Router.matchesMountPrefix`. Remove `CLASS_OBSERVE_PASS_KEY`.
  - **Core (`@nextrush/core`)**: Add `Application.addIrPass(pass)` with duplicate-name protection; partition `PassManager` strictly into `transform` then structurally frozen `analyze` phases with dev-only reference-diffed verification; extend `verifyIR` with `IR-INV-07..11` (mount ownership partition, effect/authPolicy partial-order preservation, mount prefix alignment, trace opt-out, zero-AX metadata acyclicity) and run it always-on before `dispatchPlan` construction. Propagate `authPolicy` and effect tags in `inline-contract`.
  - **Router (`@nextrush/router`)**: Preserve `StageEffects` on tagged handler stages during route compilation.
  - **Telemetry & Class (`@nextrush/telemetry`, `@nextrush/class`)**: Preserve `stage.effects` and `[STAGE_EFFECTS]` across `wrapStageFn` and fused class-observe handlers; register class observation passes via `app.addIrPass()` with unique deterministic names.
  - **Built-in Middleware (`@nextrush/helmet`, `@nextrush/cors`, `@nextrush/csrf`, `@nextrush/rate-limit`, `@nextrush/validation`, `@nextrush/body-parser`)**: Tag exported middleware factories with their declared `StageEffects` bits.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock the compiled IR as a platform contract and rebuild AX intelligence on deterministic semantics (RFC-060 Wave 3):
  
  - **IR semantics and enforcement (`@nextrush/types`, `@nextrush/core`)**: Middleware now declares the security effect it performs through a 7-bit `StageEffects` mask (`PARSES_IDENTITY`, `ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `VALIDATES_INPUT`, `RATE_LIMITS`, `HARDENS_HTTP`, `READS_BODY`) tagged with `tagStageEffects`, and routes declare `RouteAuthPolicy` (`public | authenticated | authorized | webhook-hmac`). IR passes register through `Application.addIrPass` and run in a phase-strict pipeline: `transform` passes may rewrite the IR, `analyze` passes receive a structurally frozen IR. `verifyIR` now runs always-on before the dispatch plan is built, enforcing `IR-INV-01..11` and failing closed if stage effects shrink or a route's auth policy weakens.
  - **Semantic hashing and diagnostics (`@nextrush/ax`, `nextrush`)**: One pure `toSemanticProjection(ir)` and one `canonicalJson` replace per-consumer canonicalizers. `computeSemanticHash`, `computePlanHash` and `computeRouteSemanticHash` derive SHA-256 digests from that projection using a Web-portable, dependency-free synchronous SHA-256 (no `node:crypto`), so the same application hashes identically on Node, Bun, Deno and `workerd`. Compiled apps expose `CompiledApp.diagnostics`, and `IR_COMPILER_VERSION` is carried in the versioned `nextrush.compiler-report.v1` report. The middleware-name security heuristic is gone; `analyzeSecurityPolicy` reads declared effects under `strict-api`, `public-webhook` or `internal-service` profiles and reports unknown posture as `unknown` instead of guessing.
  - **Snapshots (`@nextrush/dev`)**: `nextrush snapshot` now writes a SHA-256 v2 envelope and `nextrush diff` classifies each change as `breaking`, `security-weakened`, `perf-tier-regression` or `non-breaking`.
  
  **Migration:** snapshots written before this release use the legacy FNV-1a format and are rejected with `NR_SNAPSHOT_UNSUPPORTED_VERSION` rather than silently mixed with new semantics. Regenerate once with `nextrush snapshot <entry> > <file>`. Tag any security middleware that is not from a built-in package with `tagStageEffects(fn, StageEffects.…)`, and declare intentional opt-outs with `{ authPolicy: 'public' }` or `{ authPolicy: 'webhook-hmac' }`.

### Patch Changes

- [#115](https://github.com/0xTanzim/nextRush/pull/115) [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Harden and lock in Phase 0 compiled-dispatch, security, and cross-runtime parity:
  
  - **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Single-pass `matchRouteId` evaluation in interleaved mount guards with fail-closed dot-segment `400` rejection and stack-local context restoration on unowned routes, mod-32 static GET/POST length pre-filtering, `CompiledSlot.directHandlerOnly` metadata for lean single-handler routes, and `Accept-Query` / primary-router precedence alignment in the fallback structural matcher.
  - **Runtime (`@nextrush/runtime`)**: Bypass redundant slot wrappers on `directHandlerOnly` Bun native routes while arming the native deadline on synchronous throws, validate native param segments (prior to `#`) against dot-segment normalization while delegating fragment/double-encoded URLs consistently to fallback handling, reclaim unused `WebContextBase._cold[3]` for `cachedUrl`, and simplify `parseQueryRange` into a prototype-safe single `while` loop using `Reflect.set`.

- [#116](https://github.com/0xTanzim/nextRush/pull/116) [`a884b06`](https://github.com/0xTanzim/nextRush/commit/a884b06b29308d293615cef9ebd5d2b4370185f3) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Cut over default application dispatch across all runtime adapters to the unified mode-agnostic compiled dispatch plan:
  
  - **Core (`@nextrush/core`)**: Route `app.callback()` and `app.compileRunnerCallback()` through a single mode-agnostic cached `CompiledApp` (`dispatchRaw` / `dispatchTracked`), eliminate redundant boot-time legacy compilation inside `compileApp()`, invalidate compiled cache on `setTelemetryObserver()`, reset sticky `_routeMiss404` status on matched routes across all compiled dispatch paths, and guard synchronous throws across `dispatchRaw`, `executeRoute`, and `executeFallback` while preserving telemetry-compiler instrumentation and routerless parity.
  - **Router (`@nextrush/router`)**: Reduce boot-time route compiler allocations, defer dynamic DoD table construction until first dynamic match, and align default `CompiledRouteIR.executionTier` with `compileApp()`.
  - **Node Adapter (`@nextrush/adapter-node`)**: Enable runner-managed error delegation (`runnerManagedErrors: true`) invoking `app.formatDispatchError(error, ctx)` with an armed handler deadline (`NODE_RES_ERROR_SETTLING`) during asynchronous `setErrorHandler` execution, destroyed/ended socket guards, single-settle race isolation, and zero `ctx.raw` allocation.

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

- [#89](https://github.com/0xTanzim/nextRush/pull/89) [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Faster error handling and async dispatch: depth-1 cause fast paths and allocation-light envelope construction in `@nextrush/errors`, a single-barrier async error fold in the web runner (identical error bodies preserved), a bounded clone cache for repeated bare-JSON responses, and a path-array sanitizer in the default error response. Measured −4.7% instructions/req on a 100%-error workload (Bun, fixed-rate interleaved A/B); error response shapes unchanged.

- [#142](https://github.com/0xTanzim/nextRush/pull/142) [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#129](https://github.com/0xTanzim/nextrush/issues/129)–[#141](https://github.com/0xTanzim/nextrush/issues/141) across routing, runtime, adapters, middleware, telemetry, and WebSocket:
  
  - Seal and audit `stage`-mounted routers and claim child routers mounted via `app.route()` so post-mount `router.use()` mutations fail fast ([#130](https://github.com/0xTanzim/nextrush/issues/130), [#139](https://github.com/0xTanzim/nextrush/issues/139)).
  - Release WebSocket `maxConnections` upgrade slots on aborted/errored handshakes, wire `WSConnection.off()` listener removal, and enforce `clientTimeout` via `lastPongAt` / `pingSentAt` tracking (note: default dead-client detection shifts from 60s to 90s when `heartbeatInterval` is 30s and `clientTimeout` is 60s) ([#129](https://github.com/0xTanzim/nextrush/issues/129), [#137](https://github.com/0xTanzim/nextrush/issues/137), [#141](https://github.com/0xTanzim/nextrush/issues/141)).
  - Preserve platform `sourceIp` authority over spoofed `X-Forwarded-For` on serverless events and make numeric proxy trust terminal without falling through to `x-real-ip` across runtime and all adapters ([#131](https://github.com/0xTanzim/nextrush/issues/131), [#135](https://github.com/0xTanzim/nextrush/issues/135), [#136](https://github.com/0xTanzim/nextrush/issues/136)).
  - Route streamed static responses through `ctx.send(stream)` so status codes and staged headers reach the wire ([#132](https://github.com/0xTanzim/nextrush/issues/132)).
  - Normalize percent-encoded and Unicode mount prefixes segment-wise during mount-prefix stripping ([#133](https://github.com/0xTanzim/nextrush/issues/133)).
  - Enforce configured `maxBodySize` as a hard ceiling across `buffer()`, `text()`, `json()`, `stream()`, `readTextMappedWithin()`, `readTextIfProvenWithin()`, `bodyParser()`, and Node `serve()` / `createHandler()` validation ([#134](https://github.com/0xTanzim/nextrush/issues/134)).
  - Scrub opaque credentials and URL path segments in `@nextrush/telemetry` while preserving framework metadata and Bearer redaction semantics ([#138](https://github.com/0xTanzim/nextrush/issues/138)).
  - Prevent `MemoryStore` FIFO eviction from resetting active rate-limit quotas under saturation ([#140](https://github.com/0xTanzim/nextrush/issues/140)).
- Updated dependencies [[`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), `3b932d4`, [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0-beta.0
  - @nextrush/errors@5.0.0-beta.0
  - @nextrush/http-codec@1.0.0-beta.0
  - @nextrush/schema@1.0.0-beta.0
  - @nextrush/stage@1.0.0-beta.0
  - @nextrush/stage-meta@1.0.0-beta.0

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

- [#83](https://github.com/0xTanzim/nextRush/pull/83) [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Core hardening and dispatcher optimization.
  
  - `ctx.next()` called after a route executor or terminal route miss has settled now rejects consistently for every middleware stack length.
  - Reboot and failed-boot cleanup: routers no longer accumulate across `close()`/`ready()` cycles, a failed `ready()` removes the decorations and middleware it added, and a `close()` racing an in-flight boot cannot be undone by it. The telemetry observer is sealed once the app is ready or running.
  - Thrown non-`Error` values keep their `status` and `code`, and errors raised after the response was committed are logged instead of dropped.
  - `use()` validates the whole batch before registering any middleware.
  - Faster middleware dispatch with fewer per-request allocations (about 20-28% less time on Node for 2 to 8 sync middleware; 4-8% on Bun).
- Updated dependencies [[`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860)]:
  - @nextrush/types@4.4.0
  - @nextrush/runtime@4.4.0
  - @nextrush/stream@1.2.0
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

- Core hardening and dispatcher optimization.
  
  - `ctx.next()` called after a route executor or terminal route miss has settled now rejects consistently for every middleware stack length.
  - Reboot and failed-boot cleanup: routers no longer accumulate across `close()`/`ready()` cycles, a failed `ready()` removes the decorations and middleware it added, and a `close()` racing an in-flight boot cannot be undone by it. The telemetry observer is sealed once the app is ready or running.
  - Thrown non-`Error` values keep their `status` and `code`, and errors raised after the response was committed are logged instead of dropped.
  - `use()` validates the whole batch before registering any middleware.
  - Faster middleware dispatch with fewer per-request allocations (about 20-28% less time on Node for 2 to 8 sync middleware; 4-8% on Bun).
- Updated dependencies [[`912323b`](https://github.com/0xTanzim/nextRush/commit/912323b8a706889dbf06b6f2e2b2562fbdfacbcc), `b155646`]:
  - @nextrush/types@4.3.0
  - @nextrush/runtime@4.3.0
  - @nextrush/stream@1.1.0
  - @nextrush/errors@4.3.0

## 4.2.0

### Minor Changes

- [#80](https://github.com/0xTanzim/nextRush/pull/80) [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140) Thanks [@0xTanzim](https://github.com/0xTanzim)! - feat(core,runtime,router): add universal fetch (`app.fetch`) and multi-prefix mounting ([#74](https://github.com/0xTanzim/nextrush/issues/74), [#77](https://github.com/0xTanzim/nextrush/issues/77))

  - **Universal Fetch (`app.fetch`)**: Instance-bound Web standards request handler on `Application` enabling direct zero-boilerplate export (`export default app;` / `export default { fetch: app.fetch }`) across Bun, Cloudflare Workers, Vercel Edge, Deno, and Web standard fetch unit tests without manual adapter imports.
  - **Multi-Runtime Signature Normalization**: `UniversalWebContext` transparently normalizes 5 runtime signatures (1-arg `fetch(req)`, Cloudflare Workers `(req, env, ctx)` with `ctx.env` and `ctx.waitUntil`, Vercel Edge `(req, ctx)` with `ctx.waitUntil`, Bun `(req, server)` with `server.requestIP`, and Deno `(req, info)` with `info.remoteAddr`).
  - **Zero Overhead on Traditional Servers**: Lazily initialized fetch runner ensures Node.js `listen(app, port)` servers incur zero allocations, zero CPU overhead, and zero timer scheduling.
  - **Multi-Prefix Router Mounting**: `app.route(prefixes, router)` and `router.mount(prefixes, subRouter)` accept arrays of path prefixes (e.g. `['/api', '/v1']`), normalizing slashes and deduplicating prefixes automatically.

### Patch Changes

- Updated dependencies [[`4e0169a`](https://github.com/0xTanzim/nextRush/commit/4e0169a111bea817afe45fe330dec076bb4642be), [`914f2de`](https://github.com/0xTanzim/nextRush/commit/914f2de19ffbb4ff1790f5be86eadcc771bb7611), [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140), [`4bb3dbf`](https://github.com/0xTanzim/nextRush/commit/4bb3dbf195cdc67833c598e3db1e70efa02bc93e), [`73fd473`](https://github.com/0xTanzim/nextRush/commit/73fd4736234780455adf95e69cc981d52b84422b)]:
  - @nextrush/runtime@4.2.0
  - @nextrush/types@4.2.0
  - @nextrush/errors@4.2.0

## 4.1.0

### Minor Changes

- [#61](https://github.com/0xTanzim/nextRush/pull/61) [`23e927a`](https://github.com/0xTanzim/nextRush/commit/23e927ae3d41b655da6e6862272356df7a2d481f) Thanks [@0xTanzim](https://github.com/0xTanzim)! - A handler built before the application booted now boots it, instead of dispatching against an empty stack.

  **A `createHandler`-only entry point routes.** `Bun.serve({ fetch: createHandler(app) })`,
  `Deno.serve({ handler: createHandler(app) })`, and `http.createServer(createHandler(app))` are the
  documented forms for a runtime that owns its own server, and none of them has a startup phase to
  await `app.ready()` in. The handler now boots the application on the first request, so declared
  routes and extension-registered middleware are present and an unknown path is a `404` rather than
  an empty `200`.

  The failure this replaces was silent, and that was the worst part of it: the handler composed the
  middleware stack as it stood at construction, so an application's own router — mounted only by
  `ready()` — was simply absent. Every declared route fell through to the finalizer's empty `200`,
  with nothing logged and nothing thrown. `serve()`/`listen()` were unaffected because they boot
  before building a handler.

  The boot barrier is shared: `@nextrush/runtime` exports `createBootGate(app, { label, markRunning })`
  returning `{ handler, ensure() }`. `handler` is resolved synchronously for an application that was
  already booted, so an entry point with an eager startup phase keeps exactly its previous timing, and
  a request in steady state reads `handler` with no promise hop at all. Concurrent first requests share
  one boot; a failed boot clears its memo so the next request retries rather than serving every later
  request from a poisoned barrier.

  `Application.callback()` now fails fast when the application owns a router that boot has not yet
  mounted, naming the router and listing the ways to boot (`listen`, `serve`, `createHandler`). The
  check is deliberately narrow: it fires only when the application has a router, so a bare
  `createApp()` — which has none — is unaffected.

  The boot-reuse warning (a second, different `Application` booting in the same process or isolate)
  moved into the shared gate, so every adapter emits it with its own label. Edge no longer keeps that
  bookkeeping in its own module; the diagnostic behaviour and its cross-platform message are unchanged
  apart from naming the adapter instead of listing each edge factory.

- [#61](https://github.com/0xTanzim/nextRush/pull/61) [`9e6de5f`](https://github.com/0xTanzim/nextRush/commit/9e6de5f81b93401198138d11f6c2eaf5948502ad) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Error bodies are now a stable, runtime-independent contract, and an unparsed `Content-Type` is an
  explicit choice instead of a silent fallthrough.

  **A client error keeps its own code.** `{"code":"INTERNAL_ERROR","status":400}` was what a failed
  body parse sent: a 4xx that read to the client like a server fault, so nothing could branch on the
  failure. A non-`NextRushError` now reports the code it carries, or its status's canonical code when
  it carries none:

  | Error                                   | Body before                              | Body now               |
  | --------------------------------------- | ---------------------------------------- | ---------------------- |
  | `BodyParserError` (`INVALID_JSON`, 400) | `code: 'INTERNAL_ERROR'`                 | `code: 'INVALID_JSON'` |
  | A plain error with `status: 404`        | `code: 'INTERNAL_ERROR'`                 | `code: 'NOT_FOUND'`    |
  | Any 5xx                                 | `code: 'INTERNAL_ERROR'`, masked message | unchanged              |

  Every 5xx body is byte-for-byte what it was — the code and message of an internal failure still
  never reach the client. `@nextrush/errors` exports the derivation both error responses now call,
  `resolveErrorCode(error, status)`, so `app`'s default error response and `errorHandler()` cannot
  drift apart. `errorHandler()` also now reads a plain error's `status` (via the existing
  `getErrorStatus()`) instead of always reporting `500`, which is what made the two surfaces agree.

  **Failure messages are framework constants.** `@nextrush/body-parser` put the JS engine's own parse
  text in the response — `"Invalid JSON: Expected property name or '}' in JSON at position 1"` — which
  differs per runtime for the same bytes, so the body was a function of where the code ran. Every
  response-visible message is now fixed (`'Invalid JSON'`, `'Invalid URL-encoded body'`, `'Error
reading request body'`), and the engine's text is retained as a **non-enumerable**
  `BodyParserError.cause` for server-side logging. It never appears in `toJSON()`, in
  `JSON.stringify(error)`, or in any response. If you matched on a message, read `error.code` or
  `error.cause` instead.

  **`onUnsupportedContentType`.** A `POST` whose `Content-Type` matches no configured parser used to
  answer `200` with `ctx.body === undefined`, so the client's eventual error was whatever validation
  said about a missing field. `bodyParser()` now takes an explicit policy:

  ```ts
  app.use(bodyParser({ onUnsupportedContentType: 'reject' }));
  ```

  `'ignore'` is the default and preserves today's behaviour exactly. `'reject'` answers `415` naming
  the content type **before any handler runs**. Use `'reject'` for a JSON API: the wrong media type is
  the failure, and it should be reported as one. A bodyless method and a request with no
  `Content-Type` at all are never rejected under either policy; `multipart/*` rejects under both, as
  it always has.

  > **Planned for the next major:** the default becomes `'reject'`. Silently accepting an unparsed
  > body is the wrong default for the APIs this package exists to build, but flipping it now would
  > turn previously-accepted requests into errors without a version to carry the change, so it is
  > scheduled rather than shipped. Set the option explicitly to have the future behaviour today.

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

- [#61](https://github.com/0xTanzim/nextRush/pull/61) [`2d0f0c1`](https://github.com/0xTanzim/nextRush/commit/2d0f0c185165d50960e2c66b4a9c714d1463381b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - A request is now always answered, and a body is serialized before it is committed.

  **Nothing can leave a request unanswered.** When the error path itself fails to produce a response,
  the framework answers instead of leaving the socket open. This covers a custom error handler that
  completes without writing (it returned early, or took a path that forgot to respond), an error
  handler that throws while writing, and a handler that set an error status and wrote no body at all:

  | What happened                                         | Body sent now                                   |
  | ----------------------------------------------------- | ----------------------------------------------- |
  | A handler throws and `setErrorHandler` writes nothing | `500` + the default JSON error body             |
  | `setErrorHandler` throws while writing                | `500` + the default JSON error body             |
  | A handler sets an error status and writes nothing     | that status + `{ "error": "<status message>" }` |
  | A handler responds with a success status and no body  | unchanged — the documented empty response       |

  The guarantee holds at three layers — the application error path (`@nextrush/core`), each adapter's
  response finalizer, and the shared Web response builder (`@nextrush/runtime`) — precisely so no
  configuration and no handler bug can reach the client as a hanging request. Previously a custom
  error handler that returned without responding ended the request with whatever status the handler
  had set and an empty body; a handler could also be answered by an adapter finalizer before its own
  error path ran.

  **A body is serialized before the response is marked sent.** `ctx.json()` (and the object branch of
  `ctx.send()`) no longer flips the responded flag before calling `JSON.stringify`. A value JSON has
  no representation for — a `BigInt`, a circular structure, a function, a `Symbol`, or a top-level
  `undefined` — now throws a `TypeError` naming the value class with the response still unwritten, so
  the error path above answers it with a `500`. On Node this was the difference between a `500` and a
  socket that received no bytes at all; on Bun, Deno, and Edge it was the difference between a `500`
  and an empty `200` carrying a success status. A value that serializes to `undefined` is rejected
  the same way instead of producing an empty body.

  Adapters no longer distinguish a body method's failure from a handler's: both are answered. Code
  that currently swallows a serialization failure and sends its own fallback should keep doing that —
  the framework guarantee only applies once nothing has written.

  `@nextrush/runtime` additionally exports the pieces both families now share:
  `serializeJson()`, `prepareBody()`, `PreparedBody`, `measureBodyLength()`,
  `unansweredErrorBody()`, and `LAST_RESORT_ERROR_STATUS`. `assertHeaderSafe()` and
  `isBodylessResponse()` moved to a `header-guards` module with no change to their behavior or to
  their public export path. The response-body classification moved out of the Web response builder,
  so a body is resolved by a pure function and committed afterwards.

- [#63](https://github.com/0xTanzim/nextRush/pull/63) [`a701579`](https://github.com/0xTanzim/nextRush/commit/a701579e7ac52bfeab8a5d8c539e07b40661e885) Thanks [@0xTanzim](https://github.com/0xTanzim)! - **A route that finishes synchronously now answers with a `Response` instead of a promise, so Bun
  stops paying a microtask hop the runtime never needed.**

  **What changes.** `createWebRunner` returns `Response | Promise<Response>`, and `createHandler` in
  the Bun, Deno and edge adapters follows that type. When the application's only middleware is the
  mounted router and the route executor reports that the handler settled without leaving work
  pending, the runner builds the response and returns it directly. Every other shape — application
  middleware, per-route middleware, an async handler, a throw — takes the existing promise path
  unchanged, timeout race included.

  **Why it is safe to answer early.** The new `Application.syncDispatchSafe` getter is true only when
  the middleware stack is exactly one entry _and_ that entry is a router dispatch mounted at the root.
  That middleware returns the executor's promise directly and never resumes after the handler, so
  nothing can mutate the response once the handler returns. A middleware registered ahead of the
  router can resume after `next()`, which is why a stack with two or more entries never takes the
  path — even when every middleware in it happens to be synchronous. The executor sets its marker
  only in the no-per-route-middleware branch, and only when the handler returned without a promise; a
  throw produces a rejection and no marker.

  **Compatibility.** Runtime behaviour is unchanged: callers that `await` the handler still work,
  because a `Response` awaits to itself. The type widening is source-visible for code that stores the
  return value in a `Promise<Response>`-typed variable; annotate it as `Response | Promise<Response>`
  (the adapters' own `BunFetchHandler` and `FetchHandler` types already do). `Bun.serve`, `Deno.serve`
  and the edge runtimes all accept either shape.

  **Measured (`wrk -t2 -c64`, server pinned to one core, paired order-flipped, CPU µs/request from
  `/proc/<pid>/stat`).** Bun GET: 14.86 → 13.20 µs (−11.7 %, 5/5 pairs). Deno GET: 12.75 → 11.44 µs
  (−6.8 %, 3/3). Deno POST: 36.59 → 34.76 µs (−2.9 %, 3/3). Bun POST and Node GET/POST: unchanged
  within noise (Bun POST keeps its `bodyParser` middleware, so the chain is genuinely asynchronous and
  the path does not apply). Node is unaffected because its adapter owns a callback-based runner.

### Patch Changes

- Updated dependencies [[`57d4713`](https://github.com/0xTanzim/nextRush/commit/57d4713e607d071112db9250c9e6e7984214fc15), [`9e6de5f`](https://github.com/0xTanzim/nextRush/commit/9e6de5f81b93401198138d11f6c2eaf5948502ad), [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b), [`4bdf830`](https://github.com/0xTanzim/nextRush/commit/4bdf8303cbeed3bf4351d035935c44d5110f8738), [`a701579`](https://github.com/0xTanzim/nextRush/commit/a701579e7ac52bfeab8a5d8c539e07b40661e885)]:
  - @nextrush/types@4.1.0
  - @nextrush/errors@4.1.0

## 4.0.2

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

- Updated dependencies [[`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8)]:
  - @nextrush/errors@4.0.2
  - @nextrush/types@4.0.2

## 4.0.1

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@4.0.1
  - @nextrush/errors@4.0.1

## 4.0.0

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

- Updated dependencies [[`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9)]:
  - @nextrush/errors@4.0.0
  - @nextrush/types@4.0.0

## 4.0.0-beta.2

### Patch Changes

- Consolidated patch release across all NextRush public packages.

- Updated dependencies []:
  - @nextrush/errors@4.0.0-beta.2
  - @nextrush/types@4.0.0-beta.2

## 4.0.0-beta.1

### Patch Changes

- Updated dependencies [[`207dbca`](https://github.com/0xTanzim/nextRush/commit/207dbca2ee20a0ce7a00fe6ee14615bbb56562a2)]:
  - @nextrush/types@4.0.0-beta.1
  - @nextrush/errors@4.0.0-beta.1

## 4.0.0-beta.0

### Major Changes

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

### Minor Changes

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

### Patch Changes

- Updated dependencies [2820a4c]
- Updated dependencies [793d596]
- Updated dependencies [838367f]
  - @nextrush/types@4.0.0-beta.0
  - @nextrush/errors@4.0.0-beta.0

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
- Updated dependencies [0e2b399]
- Updated dependencies [32a0db6]
  - @nextrush/types@3.1.0
  - @nextrush/errors@3.1.0

## 3.0.7

### Patch Changes

- [#26](https://github.com/0xTanzim/nextRush/pull/26) [`c9723dd`](https://github.com/0xTanzim/nextRush/commit/c9723ddb29e4bf834625f294eadb0c9e1c28432e) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Simplify template code and auto-install dev package

- Updated dependencies []:
  - @nextrush/types@3.0.7
  - @nextrush/errors@3.0.7

## 3.0.6

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@3.0.6
  - @nextrush/errors@3.0.6

## 3.0.5

### Patch Changes

- Updated dependencies [[`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5)]:
  - @nextrush/errors@3.0.5
  - @nextrush/types@3.0.5

## 3.0.4

### Patch Changes

- Updated dependencies []:
  - @nextrush/errors@3.0.4
  - @nextrush/types@3.0.4

## 3.0.3

### Patch Changes

- Updated dependencies []:
  - @nextrush/errors@3.0.3
  - @nextrush/types@3.0.3

## 3.0.1

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@3.0.1
  - @nextrush/errors@3.0.1
