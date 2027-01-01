# @nextrush/router

## 5.0.0

### Major Changes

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

- [#93](https://github.com/0xTanzim/nextRush/pull/93) [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - IR-first single-engine Phase 0 foundation and hot-path allocation trims:
  
  - **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Build isolated `CompiledDispatchPlan` (`slotsById` + overflow map + root/branch `slotDispatch`) with per-request onion cursor isolation (`OnionFrame`), zero-allocation single-middleware fast runners (`createSingleMiddlewareRunner`), prototype-pollution key rejection (`hasUnsafeStaticKey`), and single-source-of-truth `isBodylessMethod`.
  - **Router (`@nextrush/router`)**: Add `matchRouteId()` and `forEachStaticKey()` on compiled matchers with canonical key resolution, case-preserving param extraction, bounded constraint checks, and query-stripping dispatch alignment.
  - **Runtime (`@nextrush/runtime`)**: Replace repeated `Object.defineProperties` allocations in `LazyHeadersTarget` with constructor-initialized proxy targets + WeakSet freeze tracking, reuse `settleHandlerReturn` in `native-routes.ts` for synchronous parity, and optimize two-param clean query parsing with null-prototype fast paths.
  - **Node Adapter (`@nextrush/adapter-node`)**: Reuse single settle-state container (`settleNodeHandlerResult`), preserve deadline and close-target invariants, and avoid redundant fallback header mutations.

- [#121](https://github.com/0xTanzim/nextRush/pull/121) [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Complete the single-engine dispatch consolidation: move the unified stage/middleware executor from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath (core re-exports its public surface verbatim, and the subpath also exports `toStageIR` so compiled and standalone dispatch derive stage names identically), unify standalone `Router.routes()` and lazy `Router.match()` executors onto `CompiledMatcher` slots compiled by the shared executor with version-based snapshot invalidation, and delete the legacy router executor/dispatch twin plus the legacy application pipeline compiler (replaced by a minimal unbaked-custom-router fallback in `compile-app.ts`). Centralize `isThenable`, the canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and shared protocol symbols in the `@nextrush/types` root while preserving per-site domain error semantics. Standalone routes now skip bodyless-marked middleware on GET exactly like compiled dispatch, and a settled handler `next()` now rejects in standalone dispatch too. Calling `Router.match()` returns a lightweight `RouteMatch` (`{ handler, params, middleware, routeId, routePattern }`) without a per-match `executor` closure. The exported `HandlerEntry` type no longer carries `executor`/`directSyncHandler` fields; use `router.routes()` or `router.compileMatcher()` instead.

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

- [#92](https://github.com/0xTanzim/nextRush/pull/92) [`dbc49cf`](https://github.com/0xTanzim/nextRush/commit/dbc49cfc43aa7dd4af276e987e94b7179a7272d2) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix `router.mount()` for non-ASCII routes and matching-options mismatches. Mounting a child router whose routes contain non-ASCII static segments (for example `/café`) previously threw a spurious `NR_RTR_ROUTE_CONFLICT`; the mount copy now deduplicates trie nodes that registration aliases under raw and percent-encoded keys. `router.mount()` also baked child routes while silently ignoring child `caseSensitive`/`strict`/`decode` options that differed from the parent; it now fails fast with `NR_RTR_MOUNT_OPTIONS_MISMATCH` naming the differing options. To preserve differing child matching options, mount through `app.route()`, which keeps child semantics, or create both routers with the same matching options.

### Patch Changes

- [#128](https://github.com/0xTanzim/nextRush/pull/128) [`085c194`](https://github.com/0xTanzim/nextRush/commit/085c194d270f3b78a173dd8a2881122b6a5c92bb) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Register percent-encoded aliases for static path segments that contain spaces so `/a b` matches `/a%20b` request targets (GitHub [#82](https://github.com/0xTanzim/nextrush/issues/82) residual).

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

- [#122](https://github.com/0xTanzim/nextRush/pull/122) [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Phase 4A native pipeline model & v5 contract tightening (held under the Phase 4A–4D release freeze before cutting `v5.0.0`):
  
  - **Breaking (`@nextrush/types`):** `Router.compileRoutes()` and `Router.compileMatcher()` are now required members on `Router`, and the exported `Routable` interface in `@nextrush/core` requires them as well. `ROUTER_DIRECT_DISPATCH` is removed.
  - **Breaking (`@nextrush/core`):** `Application.syncDispatchSafe` is removed — read `app.compile().syncDispatchSafe` after `ready()`/boot instead (computed directly from the compiled pipeline plan: `!hasTelemetry && !hasGlobalFallback && !hasPreStages && !hasUnbakedMounts && app.router !== undefined`). Custom router objects lacking `compileRoutes()` or `compileMatcher()` now fail closed at registration, boot, and compilation with `NextRushError` (`code: 'NR_CORE_UNCOMPILABLE_ROUTER'`), deleting the duplicate `structural-matcher.ts` fallback and `compileUnbakedFallback()`. Internal shape: `Application._segments` replaces the JS-visible `middlewareStack` array, and the exported `compileApp`/`CompilableApplication` input now requires `_segments`.
  - **Core Pipeline:** Application registration and boot now record typed internal `PipelineSegment[]` (`stage | baked-mount | unbaked-mount | root | error-marker`) and compile ownership directly via `buildSegmentStackModel()` and `mount-ownership.ts`, eliminating boot-time `createMountGuard()` closures, `_rootRoutesMiddleware`, `_rm = 1`, `MOUNT_GUARD_OWNERSHIP_KEY`, and `nr.mountGuardPrefix`. Standard `optionsDiffer` child routers continue as typed `unbaked-mount` segments. `Application.middlewareCount` now reflects registered middleware stages without synthetic mount-guard or root entries. Unbaked mount isolation is tightened: a throwing unbaked child no longer leaks in-place `ctx.params` mutations to the error handler, a successful unbaked hit preserves child params for outer onion middleware after `next()`, and root-mount misses restore the outer `ctx.path` before downstream runs.
  - **Runtime & Adapters:** `@nextrush/runtime` (`createWebRunner`) and `@nextrush/adapter-node` now determine synchronous dispatch eligibility exclusively from `CompiledApp.syncDispatchSafe`. `WebRunnerApp.syncDispatchSafe` is removed, and `BootableApp` gains an optional `compile()`.

- [#127](https://github.com/0xTanzim/nextRush/pull/127) [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#94](https://github.com/0xTanzim/nextrush/issues/94)–[#114](https://github.com/0xTanzim/nextrush/issues/114) (except [#100](https://github.com/0xTanzim/nextrush/issues/100) closed and [#110](https://github.com/0xTanzim/nextrush/issues/110) deferred): canonicalize paths before global guards, contain static/form-data symlink escapes, serialize async rate-limit consume per key, harden template attribute escaping and production error envelopes, enforce strict class guard boolean semantics, wake stream abort waiters, require CORS boot audit coverage, reject unauthorized Edge WebSocket upgrades, keep express-bridge response header store parity, canonicalize IPv6 rate-limit keys, validate wildcard registrations, pad compressible bodies against BREACH length oracles, and refuse create-nextrush scaffold writes that escape the target directory or overwrite symlinks. Also own response-header Symbol.for keys in `@nextrush/types` and drop Scorecard job-level env that broke `publish_results`.

- [#91](https://github.com/0xTanzim/nextRush/pull/91) [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add per-package `lint` scripts wired into turbo `verify` (task depends on dependency builds for type-aware lint). Tooling-only change: no runtime code changes in any package.

- [#142](https://github.com/0xTanzim/nextRush/pull/142) [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#129](https://github.com/0xTanzim/nextrush/issues/129)–[#141](https://github.com/0xTanzim/nextrush/issues/141) across routing, runtime, adapters, middleware, telemetry, and WebSocket:
  
  - Seal and audit `stage`-mounted routers and claim child routers mounted via `app.route()` so post-mount `router.use()` mutations fail fast ([#130](https://github.com/0xTanzim/nextrush/issues/130), [#139](https://github.com/0xTanzim/nextrush/issues/139)).
  - Release WebSocket `maxConnections` upgrade slots on aborted/errored handshakes, wire `WSConnection.off()` listener removal, and enforce `clientTimeout` via `lastPongAt` / `pingSentAt` tracking (note: default dead-client detection shifts from 60s to 90s when `heartbeatInterval` is 30s and `clientTimeout` is 60s) ([#129](https://github.com/0xTanzim/nextrush/issues/129), [#137](https://github.com/0xTanzim/nextrush/issues/137), [#141](https://github.com/0xTanzim/nextrush/issues/141)).
  - Preserve platform `sourceIp` authority over spoofed `X-Forwarded-For` on serverless events and make numeric proxy trust terminal without falling through to `x-real-ip` across runtime and all adapters ([#131](https://github.com/0xTanzim/nextrush/issues/131), [#135](https://github.com/0xTanzim/nextrush/issues/135), [#136](https://github.com/0xTanzim/nextrush/issues/136)).
  - Route streamed static responses through `ctx.send(stream)` so status codes and staged headers reach the wire ([#132](https://github.com/0xTanzim/nextrush/issues/132)).
  - Normalize percent-encoded and Unicode mount prefixes segment-wise during mount-prefix stripping ([#133](https://github.com/0xTanzim/nextrush/issues/133)).
  - Enforce configured `maxBodySize` as a hard ceiling across `buffer()`, `text()`, `json()`, `stream()`, `readTextMappedWithin()`, `readTextIfProvenWithin()`, `bodyParser()`, and Node `serve()` / `createHandler()` validation ([#134](https://github.com/0xTanzim/nextrush/issues/134)).
  - Scrub opaque credentials and URL path segments in `@nextrush/telemetry` while preserving framework metadata and Bearer redaction semantics ([#138](https://github.com/0xTanzim/nextrush/issues/138)).
  - Prevent `MemoryStore` FIFO eviction from resetting active rate-limit quotas under saturation ([#140](https://github.com/0xTanzim/nextrush/issues/140)).

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock Core IR PassManager, StageEffects, and always-on structural verification (RFC-060 Wave 2):
  
  - **Types (`@nextrush/types`)**: Add slim 7-bit `StageEffects` SMI bitmask (`NONE = 0`, `PARSES_IDENTITY`..`READS_BODY`), `STAGE_EFFECTS`, `RouteAuthPolicy`, `IrDiagnostic`, `IrPassAnalysisResult`, discriminated `IrPass` (`TransformIrPass | AnalyzeIrPass`), and optional `Router.matchesMountPrefix`. Remove `CLASS_OBSERVE_PASS_KEY`.
  - **Core (`@nextrush/core`)**: Add `Application.addIrPass(pass)` with duplicate-name protection; partition `PassManager` strictly into `transform` then structurally frozen `analyze` phases with dev-only reference-diffed verification; extend `verifyIR` with `IR-INV-07..11` (mount ownership partition, effect/authPolicy partial-order preservation, mount prefix alignment, trace opt-out, zero-AX metadata acyclicity) and run it always-on before `dispatchPlan` construction. Propagate `authPolicy` and effect tags in `inline-contract`.
  - **Router (`@nextrush/router`)**: Preserve `StageEffects` on tagged handler stages during route compilation.
  - **Telemetry & Class (`@nextrush/telemetry`, `@nextrush/class`)**: Preserve `stage.effects` and `[STAGE_EFFECTS]` across `wrapStageFn` and fused class-observe handlers; register class observation passes via `app.addIrPass()` with unique deterministic names.
  - **Built-in Middleware (`@nextrush/helmet`, `@nextrush/cors`, `@nextrush/csrf`, `@nextrush/rate-limit`, `@nextrush/validation`, `@nextrush/body-parser`)**: Tag exported middleware factories with their declared `StageEffects` bits.
- Updated dependencies [[`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2), [`3b932d4`](https://github.com/0xTanzim/nextRush/commit/3b932d4cdcdb64fd3cb0ee878eed7276ef905a40), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/stage-meta@1.0.0
  - @nextrush/types@5.0.0
  - @nextrush/errors@5.0.0

## 5.0.0-beta.3

### Patch Changes

- Updated dependencies []:
  - @nextrush/errors@5.0.0-beta.3
  - @nextrush/types@5.0.0-beta.3
  - @nextrush/stage@1.0.0-beta.3
  - @nextrush/http-codec@1.0.0-beta.3
  - @nextrush/stage-meta@1.0.0-beta.3

## 5.0.0-beta.2

### Patch Changes

- Updated dependencies [[`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0)]:
  - @nextrush/stage-meta@1.0.0-beta.2
  - @nextrush/errors@5.0.0-beta.2
  - @nextrush/stage@1.0.0-beta.2
  - @nextrush/types@5.0.0-beta.2
  - @nextrush/http-codec@1.0.0-beta.2

## 5.0.0-beta.1

### Patch Changes

- Updated dependencies [[`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2)]:
  - @nextrush/stage-meta@1.0.0-beta.1
  - @nextrush/errors@5.0.0-beta.1
  - @nextrush/stage@1.0.0-beta.1
  - @nextrush/types@5.0.0-beta.1
  - @nextrush/http-codec@1.0.0-beta.1

## 5.0.0-beta.0

### Major Changes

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

- [#93](https://github.com/0xTanzim/nextRush/pull/93) [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - IR-first single-engine Phase 0 foundation and hot-path allocation trims:
  
  - **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Build isolated `CompiledDispatchPlan` (`slotsById` + overflow map + root/branch `slotDispatch`) with per-request onion cursor isolation (`OnionFrame`), zero-allocation single-middleware fast runners (`createSingleMiddlewareRunner`), prototype-pollution key rejection (`hasUnsafeStaticKey`), and single-source-of-truth `isBodylessMethod`.
  - **Router (`@nextrush/router`)**: Add `matchRouteId()` and `forEachStaticKey()` on compiled matchers with canonical key resolution, case-preserving param extraction, bounded constraint checks, and query-stripping dispatch alignment.
  - **Runtime (`@nextrush/runtime`)**: Replace repeated `Object.defineProperties` allocations in `LazyHeadersTarget` with constructor-initialized proxy targets + WeakSet freeze tracking, reuse `settleHandlerReturn` in `native-routes.ts` for synchronous parity, and optimize two-param clean query parsing with null-prototype fast paths.
  - **Node Adapter (`@nextrush/adapter-node`)**: Reuse single settle-state container (`settleNodeHandlerResult`), preserve deadline and close-target invariants, and avoid redundant fallback header mutations.

- [#121](https://github.com/0xTanzim/nextRush/pull/121) [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Complete the single-engine dispatch consolidation: move the unified stage/middleware executor from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath (core re-exports its public surface verbatim, and the subpath also exports `toStageIR` so compiled and standalone dispatch derive stage names identically), unify standalone `Router.routes()` and lazy `Router.match()` executors onto `CompiledMatcher` slots compiled by the shared executor with version-based snapshot invalidation, and delete the legacy router executor/dispatch twin plus the legacy application pipeline compiler (replaced by a minimal unbaked-custom-router fallback in `compile-app.ts`). Centralize `isThenable`, the canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and shared protocol symbols in the `@nextrush/types` root while preserving per-site domain error semantics. Standalone routes now skip bodyless-marked middleware on GET exactly like compiled dispatch, and a settled handler `next()` now rejects in standalone dispatch too. Calling `Router.match()` returns a lightweight `RouteMatch` (`{ handler, params, middleware, routeId, routePattern }`) without a per-match `executor` closure. The exported `HandlerEntry` type no longer carries `executor`/`directSyncHandler` fields; use `router.routes()` or `router.compileMatcher()` instead.

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

- [#92](https://github.com/0xTanzim/nextRush/pull/92) [`dbc49cf`](https://github.com/0xTanzim/nextRush/commit/dbc49cfc43aa7dd4af276e987e94b7179a7272d2) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix `router.mount()` for non-ASCII routes and matching-options mismatches. Mounting a child router whose routes contain non-ASCII static segments (for example `/café`) previously threw a spurious `NR_RTR_ROUTE_CONFLICT`; the mount copy now deduplicates trie nodes that registration aliases under raw and percent-encoded keys. `router.mount()` also baked child routes while silently ignoring child `caseSensitive`/`strict`/`decode` options that differed from the parent; it now fails fast with `NR_RTR_MOUNT_OPTIONS_MISMATCH` naming the differing options. To preserve differing child matching options, mount through `app.route()`, which keeps child semantics, or create both routers with the same matching options.

### Patch Changes

- [#128](https://github.com/0xTanzim/nextRush/pull/128) [`085c194`](https://github.com/0xTanzim/nextRush/commit/085c194d270f3b78a173dd8a2881122b6a5c92bb) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Register percent-encoded aliases for static path segments that contain spaces so `/a b` matches `/a%20b` request targets (GitHub [#82](https://github.com/0xTanzim/nextrush/issues/82) residual).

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

- [#122](https://github.com/0xTanzim/nextRush/pull/122) [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Phase 4A native pipeline model & v5 contract tightening (held under the Phase 4A–4D release freeze before cutting `v5.0.0`):
  
  - **Breaking (`@nextrush/types`):** `Router.compileRoutes()` and `Router.compileMatcher()` are now required members on `Router`, and the exported `Routable` interface in `@nextrush/core` requires them as well. `ROUTER_DIRECT_DISPATCH` is removed.
  - **Breaking (`@nextrush/core`):** `Application.syncDispatchSafe` is removed — read `app.compile().syncDispatchSafe` after `ready()`/boot instead (computed directly from the compiled pipeline plan: `!hasTelemetry && !hasGlobalFallback && !hasPreStages && !hasUnbakedMounts && app.router !== undefined`). Custom router objects lacking `compileRoutes()` or `compileMatcher()` now fail closed at registration, boot, and compilation with `NextRushError` (`code: 'NR_CORE_UNCOMPILABLE_ROUTER'`), deleting the duplicate `structural-matcher.ts` fallback and `compileUnbakedFallback()`. Internal shape: `Application._segments` replaces the JS-visible `middlewareStack` array, and the exported `compileApp`/`CompilableApplication` input now requires `_segments`.
  - **Core Pipeline:** Application registration and boot now record typed internal `PipelineSegment[]` (`stage | baked-mount | unbaked-mount | root | error-marker`) and compile ownership directly via `buildSegmentStackModel()` and `mount-ownership.ts`, eliminating boot-time `createMountGuard()` closures, `_rootRoutesMiddleware`, `_rm = 1`, `MOUNT_GUARD_OWNERSHIP_KEY`, and `nr.mountGuardPrefix`. Standard `optionsDiffer` child routers continue as typed `unbaked-mount` segments. `Application.middlewareCount` now reflects registered middleware stages without synthetic mount-guard or root entries. Unbaked mount isolation is tightened: a throwing unbaked child no longer leaks in-place `ctx.params` mutations to the error handler, a successful unbaked hit preserves child params for outer onion middleware after `next()`, and root-mount misses restore the outer `ctx.path` before downstream runs.
  - **Runtime & Adapters:** `@nextrush/runtime` (`createWebRunner`) and `@nextrush/adapter-node` now determine synchronous dispatch eligibility exclusively from `CompiledApp.syncDispatchSafe`. `WebRunnerApp.syncDispatchSafe` is removed, and `BootableApp` gains an optional `compile()`.

- [#127](https://github.com/0xTanzim/nextRush/pull/127) [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#94](https://github.com/0xTanzim/nextrush/issues/94)–[#114](https://github.com/0xTanzim/nextrush/issues/114) (except [#100](https://github.com/0xTanzim/nextrush/issues/100) closed and [#110](https://github.com/0xTanzim/nextrush/issues/110) deferred): canonicalize paths before global guards, contain static/form-data symlink escapes, serialize async rate-limit consume per key, harden template attribute escaping and production error envelopes, enforce strict class guard boolean semantics, wake stream abort waiters, require CORS boot audit coverage, reject unauthorized Edge WebSocket upgrades, keep express-bridge response header store parity, canonicalize IPv6 rate-limit keys, validate wildcard registrations, pad compressible bodies against BREACH length oracles, and refuse create-nextrush scaffold writes that escape the target directory or overwrite symlinks. Also own response-header Symbol.for keys in `@nextrush/types` and drop Scorecard job-level env that broke `publish_results`.

- [#91](https://github.com/0xTanzim/nextRush/pull/91) [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add per-package `lint` scripts wired into turbo `verify` (task depends on dependency builds for type-aware lint). Tooling-only change: no runtime code changes in any package.

- [#142](https://github.com/0xTanzim/nextRush/pull/142) [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#129](https://github.com/0xTanzim/nextrush/issues/129)–[#141](https://github.com/0xTanzim/nextrush/issues/141) across routing, runtime, adapters, middleware, telemetry, and WebSocket:
  
  - Seal and audit `stage`-mounted routers and claim child routers mounted via `app.route()` so post-mount `router.use()` mutations fail fast ([#130](https://github.com/0xTanzim/nextrush/issues/130), [#139](https://github.com/0xTanzim/nextrush/issues/139)).
  - Release WebSocket `maxConnections` upgrade slots on aborted/errored handshakes, wire `WSConnection.off()` listener removal, and enforce `clientTimeout` via `lastPongAt` / `pingSentAt` tracking (note: default dead-client detection shifts from 60s to 90s when `heartbeatInterval` is 30s and `clientTimeout` is 60s) ([#129](https://github.com/0xTanzim/nextrush/issues/129), [#137](https://github.com/0xTanzim/nextrush/issues/137), [#141](https://github.com/0xTanzim/nextrush/issues/141)).
  - Preserve platform `sourceIp` authority over spoofed `X-Forwarded-For` on serverless events and make numeric proxy trust terminal without falling through to `x-real-ip` across runtime and all adapters ([#131](https://github.com/0xTanzim/nextrush/issues/131), [#135](https://github.com/0xTanzim/nextrush/issues/135), [#136](https://github.com/0xTanzim/nextrush/issues/136)).
  - Route streamed static responses through `ctx.send(stream)` so status codes and staged headers reach the wire ([#132](https://github.com/0xTanzim/nextrush/issues/132)).
  - Normalize percent-encoded and Unicode mount prefixes segment-wise during mount-prefix stripping ([#133](https://github.com/0xTanzim/nextrush/issues/133)).
  - Enforce configured `maxBodySize` as a hard ceiling across `buffer()`, `text()`, `json()`, `stream()`, `readTextMappedWithin()`, `readTextIfProvenWithin()`, `bodyParser()`, and Node `serve()` / `createHandler()` validation ([#134](https://github.com/0xTanzim/nextrush/issues/134)).
  - Scrub opaque credentials and URL path segments in `@nextrush/telemetry` while preserving framework metadata and Bearer redaction semantics ([#138](https://github.com/0xTanzim/nextrush/issues/138)).
  - Prevent `MemoryStore` FIFO eviction from resetting active rate-limit quotas under saturation ([#140](https://github.com/0xTanzim/nextrush/issues/140)).

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock Core IR PassManager, StageEffects, and always-on structural verification (RFC-060 Wave 2):
  
  - **Types (`@nextrush/types`)**: Add slim 7-bit `StageEffects` SMI bitmask (`NONE = 0`, `PARSES_IDENTITY`..`READS_BODY`), `STAGE_EFFECTS`, `RouteAuthPolicy`, `IrDiagnostic`, `IrPassAnalysisResult`, discriminated `IrPass` (`TransformIrPass | AnalyzeIrPass`), and optional `Router.matchesMountPrefix`. Remove `CLASS_OBSERVE_PASS_KEY`.
  - **Core (`@nextrush/core`)**: Add `Application.addIrPass(pass)` with duplicate-name protection; partition `PassManager` strictly into `transform` then structurally frozen `analyze` phases with dev-only reference-diffed verification; extend `verifyIR` with `IR-INV-07..11` (mount ownership partition, effect/authPolicy partial-order preservation, mount prefix alignment, trace opt-out, zero-AX metadata acyclicity) and run it always-on before `dispatchPlan` construction. Propagate `authPolicy` and effect tags in `inline-contract`.
  - **Router (`@nextrush/router`)**: Preserve `StageEffects` on tagged handler stages during route compilation.
  - **Telemetry & Class (`@nextrush/telemetry`, `@nextrush/class`)**: Preserve `stage.effects` and `[STAGE_EFFECTS]` across `wrapStageFn` and fused class-observe handlers; register class observation passes via `app.addIrPass()` with unique deterministic names.
  - **Built-in Middleware (`@nextrush/helmet`, `@nextrush/cors`, `@nextrush/csrf`, `@nextrush/rate-limit`, `@nextrush/validation`, `@nextrush/body-parser`)**: Tag exported middleware factories with their declared `StageEffects` bits.
- Updated dependencies [[`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), `3b932d4`, [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0-beta.0
  - @nextrush/errors@5.0.0-beta.0
  - @nextrush/http-codec@1.0.0-beta.0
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

## 4.2.0

### Minor Changes

- [#80](https://github.com/0xTanzim/nextRush/pull/80) [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140) Thanks [@0xTanzim](https://github.com/0xTanzim)! - feat(core,runtime,router): add universal fetch (`app.fetch`) and multi-prefix mounting ([#74](https://github.com/0xTanzim/nextrush/issues/74), [#77](https://github.com/0xTanzim/nextrush/issues/77))

  - **Universal Fetch (`app.fetch`)**: Instance-bound Web standards request handler on `Application` enabling direct zero-boilerplate export (`export default app;` / `export default { fetch: app.fetch }`) across Bun, Cloudflare Workers, Vercel Edge, Deno, and Web standard fetch unit tests without manual adapter imports.
  - **Multi-Runtime Signature Normalization**: `UniversalWebContext` transparently normalizes 5 runtime signatures (1-arg `fetch(req)`, Cloudflare Workers `(req, env, ctx)` with `ctx.env` and `ctx.waitUntil`, Vercel Edge `(req, ctx)` with `ctx.waitUntil`, Bun `(req, server)` with `server.requestIP`, and Deno `(req, info)` with `info.remoteAddr`).
  - **Zero Overhead on Traditional Servers**: Lazily initialized fetch runner ensures Node.js `listen(app, port)` servers incur zero allocations, zero CPU overhead, and zero timer scheduling.
  - **Multi-Prefix Router Mounting**: `app.route(prefixes, router)` and `router.mount(prefixes, subRouter)` accept arrays of path prefixes (e.g. `['/api', '/v1']`), normalizing slashes and deduplicating prefixes automatically.

### Patch Changes

- Updated dependencies [[`914f2de`](https://github.com/0xTanzim/nextRush/commit/914f2de19ffbb4ff1790f5be86eadcc771bb7611), [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140), [`73fd473`](https://github.com/0xTanzim/nextRush/commit/73fd4736234780455adf95e69cc981d52b84422b)]:
  - @nextrush/types@4.2.0

## 4.1.0

### Minor Changes

- [#61](https://github.com/0xTanzim/nextRush/pull/61) [`57d4713`](https://github.com/0xTanzim/nextRush/commit/57d4713e607d071112db9250c9e6e7984214fc15) Thanks [@0xTanzim](https://github.com/0xTanzim)! - **A dot segment is rejected in every spelling, and the path a Web adapter publishes is no longer
  reshaped by a `URL` parser.**

  `GET /files/%2e%2e/admin` was matched literally: `canonicalizePath()` treats `%2e` as three ordinary
  characters, so that traversal spelling slipped past the rejection the literal `/files/../admin`
  already received and was routed (or answered `404`) instead of `400`. Every percent-encoded dot
  spelling — `%2e`, `%2E`, mixed case, either end of a segment — is now a dot segment, decided in one
  linear scan as the path is canonicalized. A name that merely _contains_ a dot is still not a segment:
  `..hidden`, `archive.tar.gz`, and `%252e%252e` (a double-encoded dot, which is a literal `%` to every
  parser in the chain) all route as before.

  The Web context also stops deriving `ctx.path` through `new URL()`. That call parsed, percent-encoded,
  and **resolved dot segments**, so on Deno — which hands the request target over unparsed — a target of
  `/files/../admin` became `/admin` and dispatched to a route the client never named, while Node
  rejected the same target with `400`. The two now agree: the published path is the bytes the platform
  delivered, with no decoding and no resolution, and a request that names a traversal is rejected on
  both.

  One consequence is worth stating plainly: a target whose bytes `URL.pathname` would percent-encode (a
  non-ASCII character, a space, `"`, `<`, `` ` ``, `{`, `}`) is now published **as delivered** rather
  than re-encoded. Re-encoding would publish a form the client never sent and then match routes and
  mounts against it — the same class of reshaping as resolving a segment.

  **The platform decides first, and now says so.** Whether a dot segment survives to the application at
  all belongs to the HTTP front end: `Bun.serve`, the edge isolates, and the serverless event mapping
  parse the target into a `URL` before any framework code runs, so the original bytes are already gone
  and the rejection cannot fire there. That fact is now a capability —
  `RuntimeCapabilities.rawRequestTarget`, `true` on Node and Deno, `false` on the parsing platforms and
  wherever it cannot be proven — and the adapter conformance suite derives its expectation from it over
  a real socket instead of asserting one answer for every runtime. Nothing in the request path branches
  on the flag.

  `RuntimeCapabilities` gained a required property, so code that constructs one must include it; reading
  it is unchanged. The behavior, the per-platform matrix, and where to enforce a path ACL are documented
  in the security guide and on each adapter page.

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

- [#61](https://github.com/0xTanzim/nextRush/pull/61) [`ca01a63`](https://github.com/0xTanzim/nextRush/commit/ca01a63205e3bfec5fe4b85f5daad57383d1be8e) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Parameter and wildcard values keep the casing the client sent. Route matching is unchanged — still
  case-insensitive by default — but a value is no longer read out of the case-folded path the lookup
  runs on: `GET /users/ABC123` binds `{ id: 'ABC123' }` where dispatch previously bound
  `{ id: 'abc123' }`. The package README already documented this behavior ("parameter names and
  values always preserve their original case"), so this closes the gap between the documented
  contract and dispatch.

  The mechanism is one canonicalization yielding both strings a match needs. `canonicalizePath()`
  now returns a case-preserved `valuePath` alongside the folded `path`, and the trie walk folds each
  segment individually for its child lookup rather than folding the whole path first. Because a bound
  value and its position come from the same string, a fold that changes a character's length no
  longer risks shifting a later binding. When nothing folded, the two paths are the same string, so
  an all-lowercase request allocates nothing extra; measured per-request allocation on the match and
  dispatch paths is unchanged.

  `canonicalizePath()` additionally exports the `CanonicalPaths` type, and
  `Router.matchesMountPrefix()` now returns the case-preserved remainder, so a mounted router binds
  the client's casing too. `Router.match(method, path)` is unchanged: still two arguments, still
  normalizes its own input.

  Consumers that relied on a folded identifier must fold it themselves
  (`ctx.params.id.toLowerCase()`); everything that treats a parameter as an opaque value is
  unaffected.

### Patch Changes

- [#63](https://github.com/0xTanzim/nextRush/pull/63) [`b882dc8`](https://github.com/0xTanzim/nextRush/commit/b882dc8677b60c1b0f5f5cf62bdf099cabcd3153) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Widen the optional peer ranges to match the rest of the workspace: `@nextrush/router` now accepts
  `@nextrush/core` at `^` rather than an exact version, and `nextrush` accepts
  `@nextrush/adapter-nextjs`, `@nextrush/class`, and `@nextrush/di` the same way. The published
  ranges now admit compatible minors instead of pinning the version they were developed against, so
  a dependency's minor release no longer forces a major release of the dependent package. No runtime
  behavior changes.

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

- Updated dependencies [[`57d4713`](https://github.com/0xTanzim/nextRush/commit/57d4713e607d071112db9250c9e6e7984214fc15), [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b), [`4bdf830`](https://github.com/0xTanzim/nextRush/commit/4bdf8303cbeed3bf4351d035935c44d5110f8738), [`a701579`](https://github.com/0xTanzim/nextRush/commit/a701579e7ac52bfeab8a5d8c539e07b40661e885)]:
  - @nextrush/types@4.1.0

## 4.0.2

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

- [`b2a5e2c`](https://github.com/0xTanzim/nextRush/commit/b2a5e2c6d399f4ed6453df412652a8abf8ea55fd) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Routes mounted via `mount()`/`use(prefix, router)` now preserve their route metadata: request schemas from `validate()` and inline docs from `endpoint()` survive the copy, so `getRoutes()` (and `@nextrush/openapi`) documents mounted routes exactly like directly registered ones. Internal representation change only — no public API change, and the dispatch hot path is unaffected (verified by the hot-path guard suite and a CPU-pinned interleaved A/B benchmark). Implements the RFC-002 v5 amendment (mount-time metadata preservation).

- Updated dependencies [[`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8)]:
  - @nextrush/types@4.0.2
  - @nextrush/core@4.0.2

## 4.0.1

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@4.0.1
  - @nextrush/core@4.0.1

## 4.0.0

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

- Updated dependencies [[`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9)]:
  - @nextrush/core@4.0.0
  - @nextrush/types@4.0.0

## 4.0.0-beta.2

### Patch Changes

- Consolidated patch release across all NextRush public packages.

- Updated dependencies []:
  - @nextrush/core@4.0.0-beta.2
  - @nextrush/types@4.0.0-beta.2

## 4.0.0-beta.1

### Patch Changes

- Updated dependencies [[`207dbca`](https://github.com/0xTanzim/nextRush/commit/207dbca2ee20a0ce7a00fe6ee14615bbb56562a2)]:
  - @nextrush/types@4.0.0-beta.1
  - @nextrush/core@4.0.0-beta.1

## 4.0.0-beta.0

### Patch Changes

- 838367f: Router documentation accuracy, an internal `router.ts` split, and audit-flagged deduplication —
  all non-breaking (public-surface snapshot byte-identical; 212/212 behavioral tests green).

  - **`@nextrush/router`**: finished splitting `router.ts` so every shipping source file is now
    under the 300-line ceiling (`router.ts` is 298 lines; the remaining logic moved into focused
    internal modules `dispatch.ts`, `state.ts`, and `constants.ts` plus existing siblings, along the
    same seams the earlier modularity split used — no new structural pattern). Resolved the router
    audit's flagged duplications: `EMPTY_PARAMS` now has a single definition in a leaf `constants.ts`
    module, and the route-matching / allowed-methods path-normalization logic is consolidated into
    one shared `normalizePathForMatch` helper. Corrected the residual "radix tree" wording to
    "segment trie" across the README and the `TrieNode.children` JSDoc (which now accurately states
    children are keyed by whole path segment, not by first character). No exported symbol, signature,
    or runtime behavior changed — confirmed by the package's public-surface snapshot test and full
    suite.

  - **`@nextrush/types`**: documentation-comment-only correction. The `router.ts` type header no
    longer claims the router "uses a radix tree for efficient route matching"; it now accurately
    describes the segment trie keyed by whole path segments (O(k) lookups). No type, signature, or
    export change.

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
  - @nextrush/types@4.0.0-beta.0
  - @nextrush/core@4.0.0-beta.0

## 3.1.0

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
- Updated dependencies [32a0db6]
  - @nextrush/types@3.1.0
  - @nextrush/core@3.1.0

## 3.0.7

### Patch Changes

- Updated dependencies [[`c9723dd`](https://github.com/0xTanzim/nextRush/commit/c9723ddb29e4bf834625f294eadb0c9e1c28432e)]:
  - @nextrush/core@3.0.7
  - @nextrush/types@3.0.7

## 3.0.6

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@3.0.6
  - @nextrush/core@3.0.6

## 3.0.5

### Patch Changes

- [#21](https://github.com/0xTanzim/nextRush/pull/21) [`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies [[`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5)]:
  - @nextrush/types@3.0.5
  - @nextrush/core@3.0.5

## 3.0.4

### Patch Changes

- Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies []:
  - @nextrush/types@3.0.4
  - @nextrush/core@3.0.4

## 3.0.3

### Patch Changes

- Patch **3.0.3**: **`nextrush`** ships the **`nextrush`** CLI via **`@nextrush/dev`**; **`@nextrush/dev`** skips false-positive decorator `tsconfig` warnings on functional scaffolds; **`create-nextrush`** / docs / plugin metadata aligned to **3.0.3**.

- Updated dependencies []:
  - @nextrush/types@3.0.3
  - @nextrush/core@3.0.3

## 3.0.1

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@3.0.1
  - @nextrush/core@3.0.1
