# @nextrush/adapter-edge

## 2.0.0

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

### Patch Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#170](https://github.com/0xTanzim/nextRush/pull/170) [`16816dd`](https://github.com/0xTanzim/nextRush/commit/16816dda955f35a4652b5bbb670d56cb46e0c69b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Hot-path performance improvements across Node, Bun, Edge, Next.js, body-parser, and `@nextrush/class` (keeping beta prerelease channel active), plus 5-layer independent versioning alignment in `create-nextrush`:
  
  - **`@nextrush/runtime`:** inline Promise settlement, deferred retire tracking, shared runner hooks, two-slot inline response headers, Bun `staticKindInit` Headers clone for multi-header responses, batched deferred `settleDispatch` microtasks, and `hasTelemetry` guards in `web-runner.ts`.
  - **`@nextrush/adapter-node`:** two-slot inline response headers, reused flat `writeHead` arrays, extended `CONTENT_LENGTH_STR` cache (`0..512`), and optimized UTF-8 byte-length check.
  - **`@nextrush/adapter-edge`:** hoisted `EdgeContext` constructor options, direct `new EdgeContext(...)` instantiation, internal `CACHED_EDGE_PLATFORM` export, and direct `run` fetch handler in `createCloudflareHandler`.
  - **`@nextrush/adapter-nextjs`:** streamlined warm dispatch path.
  - **`@nextrush/body-parser` & `@nextrush/http-codec`:** unlocked `bodyParser` JSON fast-path, extended guarded post-parse JSON checks up to 128 KB, inlined proto-key check and indexed array traversal, and zero-array `readStreamBounded`.
  - **`@nextrush/class`:** unrolled `param-invoker`, skipped redundant `finishPlain` wrapper for interceptor-only routes on compilable hosts, and fused 4-to-6 sync parameter singleton actions in `buildFusedAction`.
  - **`create-nextrush`:** updated fallback version map for 5-layer independent versioning.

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
- Updated dependencies [[`ffd1ef7`](https://github.com/0xTanzim/nextRush/commit/ffd1ef745232c820134cd6bb8a24b539f93c5d3f), [`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`16816dd`](https://github.com/0xTanzim/nextRush/commit/16816dda955f35a4652b5bbb670d56cb46e0c69b), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2), [`3b932d4`](https://github.com/0xTanzim/nextRush/commit/3b932d4cdcdb64fd3cb0ee878eed7276ef905a40), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`a884b06`](https://github.com/0xTanzim/nextRush/commit/a884b06b29308d293615cef9ebd5d2b4370185f3), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`05805b5`](https://github.com/0xTanzim/nextRush/commit/05805b52ab75a7bcb0a7a28b5cb7a1fbe6d432b0), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/core@5.0.0
  - @nextrush/runtime@5.0.0
  - @nextrush/types@5.0.0
  - @nextrush/errors@5.0.0

## 2.0.0-beta.1

### Patch Changes

- [#170](https://github.com/0xTanzim/nextRush/pull/170) [`16816dd`](https://github.com/0xTanzim/nextRush/commit/16816dda955f35a4652b5bbb670d56cb46e0c69b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Hot-path performance improvements across Node, Bun, Edge, Next.js, body-parser, and `@nextrush/class` (keeping beta prerelease channel active), plus 5-layer independent versioning alignment in `create-nextrush`:
  
  - **`@nextrush/runtime`:** inline Promise settlement, deferred retire tracking, shared runner hooks, two-slot inline response headers, Bun `staticKindInit` Headers clone for multi-header responses, batched deferred `settleDispatch` microtasks, and `hasTelemetry` guards in `web-runner.ts`.
  - **`@nextrush/adapter-node`:** two-slot inline response headers, reused flat `writeHead` arrays, extended `CONTENT_LENGTH_STR` cache (`0..512`), and optimized UTF-8 byte-length check.
  - **`@nextrush/adapter-edge`:** hoisted `EdgeContext` constructor options, direct `new EdgeContext(...)` instantiation, internal `CACHED_EDGE_PLATFORM` export, and direct `run` fetch handler in `createCloudflareHandler`.
  - **`@nextrush/adapter-nextjs`:** streamlined warm dispatch path.
  - **`@nextrush/body-parser` & `@nextrush/http-codec`:** unlocked `bodyParser` JSON fast-path, extended guarded post-parse JSON checks up to 128 KB, inlined proto-key check and indexed array traversal, and zero-array `readStreamBounded`.
  - **`@nextrush/class`:** unrolled `param-invoker`, skipped redundant `finishPlain` wrapper for interceptor-only routes on compilable hosts, and fused 4-to-6 sync parameter singleton actions in `buildFusedAction`.
  - **`create-nextrush`:** updated fallback version map for 5-layer independent versioning.

## 2.0.0-beta.0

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

### Patch Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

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
- Updated dependencies [[`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), `3b932d4`, [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`a884b06`](https://github.com/0xTanzim/nextRush/commit/a884b06b29308d293615cef9ebd5d2b4370185f3), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0-beta.0
  - @nextrush/core@5.0.0-beta.0
  - @nextrush/errors@5.0.0-beta.0
  - @nextrush/runtime@5.0.0-beta.0

## 1.1.3

### Patch Changes

- [#83](https://github.com/0xTanzim/nextRush/pull/83) [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add NextRush's multi-runtime observability stack (RFC-055, ADR-0041) across telemetry, OpenTelemetry export, and sampled profiling, and remove the deprecated `@nextrush/timer` package:
  
  - **New `@nextrush/telemetry`**: Pure-Web L1 core (`0` runtime deps) with dense `HistogramBank`, optional `HdrHistogram`, `CardinalityGuard` (`maxSeries: 1000`), fail-closed W3C `traceparent`/`baggage`, header/query redaction, `100/s` error-storm token bucket, Prometheus/OpenMetrics/JSON `/_nextrush/metrics`, `/_nextrush/traces/stream`, `injectTraceHeaders()`, `createTracedFetch()`, `getLogCorrelation()`, absorbed `responseTime()`/`serverTiming()` middleware, plus `./cls`, `./diagnostics`, and `./worker` (`SharedArrayBuffer` SPSC ring, `cgroup v2`/`smaps_rollup` PSS reader, `N:1` hub) subpaths.
  - **New `@nextrush/otel`**: Zero-dependency hybrid OTLP/HTTP (`application/x-protobuf` & `application/json`) wire codec with sticky `415` downgrade, `gzip` compression, `OTEL_DENO=true` enrich bridge, and lazy `@opentelemetry/api` bridge.
  - **New `@nextrush/profiler`**: Capability-negotiated multi-runtime CPU/heap profiler (`node-v8`, `bun-jsc`, `deno-v8`, `none` edge stub), memory leak watchdog (`healthCheck()`), 3-snapshot heap diff, and single-flight/cooldown-guarded `POST /_nextrush/profile`.
  - **Core, Class, Stream & Adapters**: Compile-time `TelemetryObserver` seam in `@nextrush/core`, `@Span`/`@Metric` decorators & 11-stage instrumentation in `@nextrush/class` (re-exported from `nextrush/class`), streaming TTFT & abort `inFlight` tracking in `@nextrush/stream`, `onShed` 503 reporting in `@nextrush/adapter-node`, and `waitUntil` telemetry flush in `@nextrush/adapter-edge` / `@nextrush/adapter-serverless`.
  - **Removed `@nextrush/timer`**: Hard-removed `packages/middleware/timer/`; use `responseTime()` and `serverTiming()` from `@nextrush/telemetry` instead.
- Updated dependencies [[`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860)]:
  - @nextrush/core@4.4.0
  - @nextrush/types@4.4.0
  - @nextrush/runtime@4.4.0
  - @nextrush/stream@1.2.0
  - @nextrush/errors@4.4.0

## 1.1.2

### Patch Changes

- Add NextRush's multi-runtime observability stack (RFC-055, ADR-0041) across telemetry, OpenTelemetry export, and sampled profiling, and remove the deprecated `@nextrush/timer` package:
  
  - **New `@nextrush/telemetry`**: Pure-Web L1 core (`0` runtime deps) with dense `HistogramBank`, optional `HdrHistogram`, `CardinalityGuard` (`maxSeries: 1000`), fail-closed W3C `traceparent`/`baggage`, header/query redaction, `100/s` error-storm token bucket, Prometheus/OpenMetrics/JSON `/_nextrush/metrics`, `/_nextrush/traces/stream`, `injectTraceHeaders()`, `createTracedFetch()`, `getLogCorrelation()`, absorbed `responseTime()`/`serverTiming()` middleware, plus `./cls`, `./diagnostics`, and `./worker` (`SharedArrayBuffer` SPSC ring, `cgroup v2`/`smaps_rollup` PSS reader, `N:1` hub) subpaths.
  - **New `@nextrush/otel`**: Zero-dependency hybrid OTLP/HTTP (`application/x-protobuf` & `application/json`) wire codec with sticky `415` downgrade, `gzip` compression, `OTEL_DENO=true` enrich bridge, and lazy `@opentelemetry/api` bridge.
  - **New `@nextrush/profiler`**: Capability-negotiated multi-runtime CPU/heap profiler (`node-v8`, `bun-jsc`, `deno-v8`, `none` edge stub), memory leak watchdog (`healthCheck()`), 3-snapshot heap diff, and single-flight/cooldown-guarded `POST /_nextrush/profile`.
  - **Core, Class, Stream & Adapters**: Compile-time `TelemetryObserver` seam in `@nextrush/core`, `@Span`/`@Metric` decorators & 11-stage instrumentation in `@nextrush/class` (re-exported from `nextrush/class`), streaming TTFT & abort `inFlight` tracking in `@nextrush/stream`, `onShed` 503 reporting in `@nextrush/adapter-node`, and `waitUntil` telemetry flush in `@nextrush/adapter-edge` / `@nextrush/adapter-serverless`.
  - **Removed `@nextrush/timer`**: Hard-removed `packages/middleware/timer/`; use `responseTime()` and `serverTiming()` from `@nextrush/telemetry` instead.
- Updated dependencies [`faaf886`, [`912323b`](https://github.com/0xTanzim/nextRush/commit/912323b8a706889dbf06b6f2e2b2562fbdfacbcc), `b155646`]:
  - @nextrush/core@4.3.0
  - @nextrush/types@4.3.0
  - @nextrush/runtime@4.3.0
  - @nextrush/stream@1.1.0
  - @nextrush/errors@4.3.0

## 1.1.1

### Patch Changes

- [#80](https://github.com/0xTanzim/nextRush/pull/80) [`d87f80e`](https://github.com/0xTanzim/nextRush/commit/d87f80e31e27c04bb7e2bbf1adcbe33f12850afc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - fix(serverless,edge,stream,dev): harden multi-runtime handlers, streaming cancellation, and packaging

  - **AWS Lambda & ALB Hardening**: Injected `statusDescription` and broadened detection for AWS Application Load Balancer (ALB) single-value and multi-value headers; fixed negative timeout inversion in task drainage; unref'd timer in `Promise.race`; added unhandled rejection shield on tracked tasks; set `callbackWaitsForEmptyEventLoop = false`.
  - **Azure Functions v4 & GCF**: Added RFC-compliant Set-Cookie parsing (`Domain`, `Path`, `Expires`, `Max-Age`, `Secure`, `HttpOnly`, `SameSite`) for Azure Functions v4 structured cookies; wrapped GCF handlers in top-level error boundaries.
  - **Base64 Body Parsing**: Added null and empty string guards before base64 body decoding to prevent `atob("null")` ghost bytes in API Gateway v2 and GCF mappers.
  - **Streaming Cancellation & Abort Safety**: Added `controller.onCancel()` to `StreamController` and guarded `enqueue()` against client disconnects so consumer stream cancellation safely swallows `StreamAbortedError` without throwing unhandled `TypeError` exceptions.
  - **Packaging Dual-Entry Bridge**: Exported `import * as _mod from './index.js'; export * from './index.js'; export default _mod.default;` in serverless artifacts to support both named handler exports (`export const handler = ...`) and default exports without link-time syntax errors.
  - **Cold-Start Boot Gate**: Memoized application boot with error resets in Cloudflare Workers and Vercel Edge handlers to eliminate initialization stampedes.

- Updated dependencies [[`4e0169a`](https://github.com/0xTanzim/nextRush/commit/4e0169a111bea817afe45fe330dec076bb4642be), [`914f2de`](https://github.com/0xTanzim/nextRush/commit/914f2de19ffbb4ff1790f5be86eadcc771bb7611), [`d87f80e`](https://github.com/0xTanzim/nextRush/commit/d87f80e31e27c04bb7e2bbf1adcbe33f12850afc), [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140), [`4bb3dbf`](https://github.com/0xTanzim/nextRush/commit/4bb3dbf195cdc67833c598e3db1e70efa02bc93e), [`73fd473`](https://github.com/0xTanzim/nextRush/commit/73fd4736234780455adf95e69cc981d52b84422b)]:
  - @nextrush/runtime@4.2.0
  - @nextrush/types@4.2.0
  - @nextrush/stream@1.0.4
  - @nextrush/core@4.2.0
  - @nextrush/errors@4.2.0

## 1.1.0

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

- [#63](https://github.com/0xTanzim/nextRush/pull/63) [`fbb8b93`](https://github.com/0xTanzim/nextRush/commit/fbb8b93fed819bea9ae6bcb3907b54f7b84fa8ee) Thanks [@0xTanzim](https://github.com/0xTanzim)! - **A request whose handler never reads `ctx.query` no longer pays to parse it.**

  `WebContextBase` (Bun/Deno/Edge) and `NodeContext` parsed the query string in the constructor,
  before any handler could ask for it. Many query-bearing requests never read the bag, and middleware
  that does read it (logging, validation) is enabled per app rather than per request. The parse is now
  deferred to the first read of `ctx.query` and memoized: a request that reads the bag performs
  exactly the parse it performed before, and one that never reads it performs none. A query-less
  context still returns the shared frozen empty bag on first read.

  Measured same-process, paired and order-flipped, server CPU per request (negative is faster):

  | Workload                                      |      Change | Pairs |
  | --------------------------------------------- | ----------: | ----: |
  | Bun full request, `?limit=10&offset=0` unread | **−947 ns** |   9/9 |
  | Node context, query unread                    | **−720 ns** |   9/9 |
  | Deno full request, query unread               | **−816 ns** |   9/9 |
  | Bun request, query read                       |     −105 ns |   5/9 |
  | Node context, query read                      |      −24 ns |   6/9 |

  The query-less control arm moved −11 ns on Bun (6/9) and +10 ns on Node (2/9), inside each run's
  noise. Values, decoding, the 256-parameter/2048-character limits, denied keys and the shared frozen
  empty bag are byte-identical to the eager implementation across a 25-target differential corpus on
  both context classes.

  `ctx.query` keeps its typed read-only contract, exposes the same memoized bag on every read, and is
  now a prototype accessor instead of an own data property; assigning to it was outside that contract.

- [#63](https://github.com/0xTanzim/nextRush/pull/63) [`d21a453`](https://github.com/0xTanzim/nextRush/commit/d21a4534d4e352617ad2e9e3ff06907926342c9e) Thanks [@0xTanzim](https://github.com/0xTanzim)! - **A request that declares a non-empty body arms its handler deadline immediately instead of
  spinning four microtask turns first; a bodyless request keeps the window.**

  **Why the window was there, and why it no longer helps this shape.** The Web runner gives a dispatch
  a bounded number of microtask turns (`SETTLE_TURNS = 4`) before registering a deadline, so a handler
  that settles quickly never pays for the shared timer. A body read cannot settle inside that window:
  it waits on I/O, which is a macrotask on every supported runtime. The turns therefore only delay the
  deadline arm; they cannot avoid it. With one shared deadline timer the trade has flipped — register
  plus cancel costs about 0.2–0.3 µs, while four turns cost about 1.5 µs of server CPU on a POST on the
  wire. The window was measured when every request armed its own timer, and its cost was justified
  then; that premise no longer holds for body-bearing requests.

  **What changes.** `WebContextBase` now exposes `ctx.bodyLength` — the `content-length` the body
  source already parses — and `createWebRunner` passes it through the new `settleTurnsFor()` helper:
  a declared, non-empty body means zero turns, anything else keeps `SETTLE_TURNS`. Asking
  `request.body` for the same answer would initialise the body stream and cost more than the window
  saves (measured: about +0.6–0.8 µs on Bun before the body is read). A POST that declares
  `content-length: 0`, a chunked body with no declared length, and every bodyless method keep the
  window. `timeout: 0` still disables the race entirely.

  **Compatibility.** `bodyLength` is additive: a `readonly number | undefined` on `WebContextBase`
  and an optional member of `WebRunnerContext`. Timeout semantics are unchanged — 504 when nothing was
  committed, a committed response still wins, and a settled dispatch still cancels its deadline. The
  only observable difference is that a body-bearing request's timeout clock starts at dispatch rather
  than after four microtask turns (microseconds earlier, on a window measured in seconds). The Node
  adapter is untouched: it owns a callback runner with per-request timers, so arming remains the
  expensive outcome there and it keeps the window for every request.

  **Measured (Bun 1.4.3, JSON POST 1 KB through `bodyParser`, `wrk -t2 -c64`, server pinned, CPU per
  request from `/proc/<pid>/stat`, 5 interleaved rounds).** Paired median **−2.7 % server CPU per
  request (4/5 pairs)** against the same bundle with `SETTLE_TURNS = 4`; level medians 28.08 → 26.47 µs,
  and 27.05 → 25.51 µs with 30.5 → 32.5 k rps in an earlier window (5/5). The Bun POST gap to Hono
  measured in the same run narrowed from 1.31× to **1.23×**. A GET/async shape is unchanged by construction; always-arming it
  was measured at about +3.5 % CPU, which is why the rule is shape-scoped rather than global.

- [#61](https://github.com/0xTanzim/nextRush/pull/61) [`836dd6a`](https://github.com/0xTanzim/nextRush/commit/836dd6a55312f20f2a9dbaef480f4e962e37b941) Thanks [@0xTanzim](https://github.com/0xTanzim)! - **One shared Web request runner, and no timeout timer for a handler that already settled.**

  Bun, Deno, and Edge each owned a copy of the same per-request flow — boot
  barrier, dispatch, timeout race, not-found finalize, error handling — so every
  fix to it had to be made three times. `@nextrush/runtime` now exports
  `createWebRunner`, which owns that flow once; each adapter supplies only its
  context factory (which decides how the client address is resolved) and its
  timeout policy. Next.js and serverless already route through the Edge handler,
  so they get the same runner.

  The race also stopped paying for a timer it does not need: a dispatch that
  settles within a few microtasks — the common case — is awaited without ever
  calling `setTimeout`, and a timer is armed only when the handler is still
  pending. Timeout interval, 504 body, cooperative cancellation via `ctx.signal`,
  the not-found body, and the Edge timeout warning are unchanged.

  Measured on the committed `dev-check` stages (same machine, same run, versus the
  previous commit): in-process cost 5.9 → 4.05 µs/request on Bun (-31%) and
  17.9 → 13.3 µs/request on Node (-25%), with no probe regression. Most of that
  comes from the two laziness changes in this group; the runner removes the
  triplication that made the third fix necessary.

- Updated dependencies [[`23e927a`](https://github.com/0xTanzim/nextRush/commit/23e927ae3d41b655da6e6862272356df7a2d481f), [`57d4713`](https://github.com/0xTanzim/nextRush/commit/57d4713e607d071112db9250c9e6e7984214fc15), [`9e6de5f`](https://github.com/0xTanzim/nextRush/commit/9e6de5f81b93401198138d11f6c2eaf5948502ad), [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b), [`fbb8b93`](https://github.com/0xTanzim/nextRush/commit/fbb8b93fed819bea9ae6bcb3907b54f7b84fa8ee), [`2d0f0c1`](https://github.com/0xTanzim/nextRush/commit/2d0f0c185165d50960e2c66b4a9c714d1463381b), [`4bdf830`](https://github.com/0xTanzim/nextRush/commit/4bdf8303cbeed3bf4351d035935c44d5110f8738), [`d21a453`](https://github.com/0xTanzim/nextRush/commit/d21a4534d4e352617ad2e9e3ff06907926342c9e), [`836dd6a`](https://github.com/0xTanzim/nextRush/commit/836dd6a55312f20f2a9dbaef480f4e962e37b941), [`a701579`](https://github.com/0xTanzim/nextRush/commit/a701579e7ac52bfeab8a5d8c539e07b40661e885), [`81211bc`](https://github.com/0xTanzim/nextRush/commit/81211bc61e68fe437cbcd57e313c4e22a0f9d780)]:
  - @nextrush/runtime@4.1.0
  - @nextrush/core@4.1.0
  - @nextrush/types@4.1.0
  - @nextrush/errors@4.1.0
  - @nextrush/stream@1.0.3

## 1.0.1

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

- Updated dependencies [[`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8)]:
  - @nextrush/runtime@4.0.2
  - @nextrush/errors@4.0.2
  - @nextrush/stream@1.0.2
  - @nextrush/types@4.0.2
  - @nextrush/core@4.0.2

## 1.0.0

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

- Updated dependencies [[`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9)]:
  - @nextrush/core@4.0.0
  - @nextrush/errors@4.0.0
  - @nextrush/runtime@4.0.0
  - @nextrush/stream@1.0.0
  - @nextrush/types@4.0.0

## 1.0.0-beta.2

### Patch Changes

- Consolidated patch release across all NextRush public packages.

- Updated dependencies []:
  - @nextrush/core@4.0.0-beta.2
  - @nextrush/errors@4.0.0-beta.2
  - @nextrush/runtime@4.0.0-beta.2
  - @nextrush/stream@1.0.0-beta.2
  - @nextrush/types@4.0.0-beta.2

## 1.0.0-beta.1

### Patch Changes

- [`207dbca`](https://github.com/0xTanzim/nextRush/commit/207dbca2ee20a0ce7a00fe6ee14615bbb56562a2) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Adds `ctx.platform` (`PlatformId | undefined`) across `@nextrush/adapter-edge` and
  `@nextrush/adapter-serverless`, orthogonal to the unchanged `ctx.runtime` (RFC-026). Each
  serverless Tier-1 handler (`createLambdaHandler`/`createGoogleHandler`/`createAzureHandler`) sets
  it explicitly to its own known platform; `@nextrush/adapter-edge`'s Cloudflare/Vercel/Netlify
  handlers detect it via the new `detectPlatform()` in `@nextrush/runtime`. Fully additive — no
  existing type or value changes.
- Updated dependencies [[`207dbca`](https://github.com/0xTanzim/nextRush/commit/207dbca2ee20a0ce7a00fe6ee14615bbb56562a2)]:
  - @nextrush/runtime@4.0.0-beta.1
  - @nextrush/types@4.0.0-beta.1
  - @nextrush/core@4.0.0-beta.1
  - @nextrush/errors@4.0.0-beta.1
  - @nextrush/stream@1.0.0-beta.1

## 1.0.0-beta.0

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

### Patch Changes

- 2820a4c: Enforce the two-tier adapter contract (RFC-NEXTRUSH-ADAPTER-CONTRACT).

  - **`@nextrush/types`**: add the `AdapterContextFactory<Args, Ctx>` type, formalizing the shared "adapters build `Context` via a factory and run `app.callback()`" invariant at the type level. Additive — the existing `ServerAdapter`/`FetchAdapter`/`ServerHandle` contracts are unchanged.
  - **Adapters**: add a compile-time context-factory conformance guard to the node (ServerAdapter tier) and edge (FetchAdapter tier) adapters, so a drift in the context factory's return type stops compiling. The pre-existing shape guards (`serve`/`createHandler`/`createFetchHandler`) remain. Internal, non-exported — no public surface change.

  Also adds negative type-enforcement tests to `@nextrush/types` proving a malformed adapter (missing method, wrong return type) fails to satisfy the contract.

- Updated dependencies [2820a4c]
- Updated dependencies [eee4462]
- Updated dependencies [793d596]
- Updated dependencies [838367f]
  - @nextrush/types@4.0.0-beta.0
  - @nextrush/core@4.0.0-beta.0
  - @nextrush/runtime@4.0.0-beta.0
  - @nextrush/errors@4.0.0-beta.0
  - @nextrush/stream@4.0.0-beta.0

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
  - @nextrush/core@3.1.0
  - @nextrush/errors@3.1.0
  - @nextrush/runtime@3.1.0
  - @nextrush/stream@3.1.0

## 3.0.5

### Patch Changes

- [#21](https://github.com/0xTanzim/nextRush/pull/21) [`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies [[`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5)]:
  - @nextrush/errors@3.0.5
  - @nextrush/runtime@3.0.5
  - @nextrush/types@3.0.5
  - @nextrush/core@3.0.5

## 3.0.4

### Patch Changes

- Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies []:
  - @nextrush/errors@3.0.4
  - @nextrush/runtime@3.0.4
  - @nextrush/types@3.0.4
  - @nextrush/core@3.0.4

## 3.0.3

### Patch Changes

- Patch **3.0.3**: **`nextrush`** ships the **`nextrush`** CLI via **`@nextrush/dev`**; **`@nextrush/dev`** skips false-positive decorator `tsconfig` warnings on functional scaffolds; **`create-nextrush`** / docs / plugin metadata aligned to **3.0.3**.

- Updated dependencies []:
  - @nextrush/errors@3.0.3
  - @nextrush/runtime@3.0.3
  - @nextrush/types@3.0.3
  - @nextrush/core@3.0.3

## 3.0.1

### Patch Changes

- [#15](https://github.com/0xTanzim/nextRush/pull/15) [`6c37c2f`](https://github.com/0xTanzim/nextRush/commit/6c37c2f1a60c24eda5fba50c7543627104fb776c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Sync package metadata and documentation URLs, and ensure package-level homepage/readme publishing metadata is consistent across released packages.

- Updated dependencies []:
  - @nextrush/types@3.0.1
  - @nextrush/errors@3.0.1
  - @nextrush/core@3.0.1
  - @nextrush/runtime@3.0.1
