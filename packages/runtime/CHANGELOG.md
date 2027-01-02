# @nextrush/runtime

## 5.0.1

### Patch Changes

- [#195](https://github.com/0xTanzim/nextRush/pull/195) [`fddca35`](https://github.com/0xTanzim/nextRush/commit/fddca352c94d8f05dd0b7332f67a81c5b69a73d9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Walk `x-forwarded-for` hop count before consulting `cf-connecting-ip` when `trust` is numeric and `cloudflare: true` is enabled, while keeping `cf-connecting-ip` precedence for explicit CIDR peer allowlists and `x-forwarded-for`-absent edge requests. Closes [#110](https://github.com/0xTanzim/nextrush/issues/110).
- Updated dependencies [[`1299a24`](https://github.com/0xTanzim/nextRush/commit/1299a249c9c882727da5d5531dd5985f735f274a)]:
  - @nextrush/stage-meta@1.1.0

## 5.0.0

### Minor Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#93](https://github.com/0xTanzim/nextRush/pull/93) [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - IR-first single-engine Phase 0 foundation and hot-path allocation trims:
  
  - **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Build isolated `CompiledDispatchPlan` (`slotsById` + overflow map + root/branch `slotDispatch`) with per-request onion cursor isolation (`OnionFrame`), zero-allocation single-middleware fast runners (`createSingleMiddlewareRunner`), prototype-pollution key rejection (`hasUnsafeStaticKey`), and single-source-of-truth `isBodylessMethod`.
  - **Router (`@nextrush/router`)**: Add `matchRouteId()` and `forEachStaticKey()` on compiled matchers with canonical key resolution, case-preserving param extraction, bounded constraint checks, and query-stripping dispatch alignment.
  - **Runtime (`@nextrush/runtime`)**: Replace repeated `Object.defineProperties` allocations in `LazyHeadersTarget` with constructor-initialized proxy targets + WeakSet freeze tracking, reuse `settleHandlerReturn` in `native-routes.ts` for synchronous parity, and optimize two-param clean query parsing with null-prototype fast paths.
  - **Node Adapter (`@nextrush/adapter-node`)**: Reuse single settle-state container (`settleNodeHandlerResult`), preserve deadline and close-target invariants, and avoid redundant fallback header mutations.

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

### Patch Changes

- [#187](https://github.com/0xTanzim/nextRush/pull/187) [`ffd1ef7`](https://github.com/0xTanzim/nextRush/commit/ffd1ef745232c820134cd6bb8a24b539f93c5d3f) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix dogfood issues [#176](https://github.com/0xTanzim/nextrush/issues/176), [#182](https://github.com/0xTanzim/nextrush/issues/182), [#183](https://github.com/0xTanzim/nextrush/issues/183), [#184](https://github.com/0xTanzim/nextrush/issues/184), and [#185](https://github.com/0xTanzim/nextrush/issues/185):
  
  - `@nextrush/class`: widen Stage 3 decorator context `metadata` for `exactOptionalPropertyTypes` ([#185](https://github.com/0xTanzim/nextrush/issues/185)); throw `CLASS_METHOD_SHADOWED` with a `.fix` hint when an instance property shadows a singleton route method ([#184](https://github.com/0xTanzim/nextrush/issues/184)).
  - `@nextrush/di`: widen `DualClassDecorator` `context.metadata` for `exactOptionalPropertyTypes` ([#185](https://github.com/0xTanzim/nextrush/issues/185)).
  - `@nextrush/cors`: throw `CorsConfigError('CORS_INVALID_WILDCARD_ORIGIN')` with a credential-aware `.fix` hint when an origin array contains `'*'` ([#182](https://github.com/0xTanzim/nextrush/issues/182)).
  - `@nextrush/openapi`: track `input` vs `output` JSON Schema direction cleanly, guard `JSON.stringify` inside `try/catch` with `onSchemaError`, keep custom `toJsonSchema` converters 1-arg compatible, and apply `defaultErrorResponses` (`400`/`401`/`403`/`500`) after merging sibling routes ([#176](https://github.com/0xTanzim/nextrush/issues/176)).
  - `@nextrush/runtime`: add `AbstractContextBase.toJSON()` returning only `{ method, path, params, status }` using the live `this.status` getter so adapter-private fields never leak on serialization ([#183](https://github.com/0xTanzim/nextrush/issues/183)).
  - `@nextrush/core`: emit default `405 Method Not Allowed` with `Allow` (and `Accept-Query` when present) using the original-case canonical value path when a route path exists for another method ([#177](https://github.com/0xTanzim/nextrush/issues/177)).

- [#170](https://github.com/0xTanzim/nextRush/pull/170) [`16816dd`](https://github.com/0xTanzim/nextRush/commit/16816dda955f35a4652b5bbb670d56cb46e0c69b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Hot-path performance improvements across Node, Bun, Edge, Next.js, body-parser, and `@nextrush/class` (keeping beta prerelease channel active), plus 5-layer independent versioning alignment in `create-nextrush`:
  
  - **`@nextrush/runtime`:** inline Promise settlement, deferred retire tracking, shared runner hooks, two-slot inline response headers, Bun `staticKindInit` Headers clone for multi-header responses, batched deferred `settleDispatch` microtasks, and `hasTelemetry` guards in `web-runner.ts`.
  - **`@nextrush/adapter-node`:** two-slot inline response headers, reused flat `writeHead` arrays, extended `CONTENT_LENGTH_STR` cache (`0..512`), and optimized UTF-8 byte-length check.
  - **`@nextrush/adapter-edge`:** hoisted `EdgeContext` constructor options, direct `new EdgeContext(...)` instantiation, internal `CACHED_EDGE_PLATFORM` export, and direct `run` fetch handler in `createCloudflareHandler`.
  - **`@nextrush/adapter-nextjs`:** streamlined warm dispatch path.
  - **`@nextrush/body-parser` & `@nextrush/http-codec`:** unlocked `bodyParser` JSON fast-path, extended guarded post-parse JSON checks up to 128 KB, inlined proto-key check and indexed array traversal, and zero-array `readStreamBounded`.
  - **`@nextrush/class`:** unrolled `param-invoker`, skipped redundant `finishPlain` wrapper for interceptor-only routes on compilable hosts, and fused 4-to-6 sync parameter singleton actions in `buildFusedAction`.
  - **`create-nextrush`:** updated fallback version map for 5-layer independent versioning.

- [#115](https://github.com/0xTanzim/nextRush/pull/115) [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Harden and lock in Phase 0 compiled-dispatch, security, and cross-runtime parity:
  
  - **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Single-pass `matchRouteId` evaluation in interleaved mount guards with fail-closed dot-segment `400` rejection and stack-local context restoration on unowned routes, mod-32 static GET/POST length pre-filtering, `CompiledSlot.directHandlerOnly` metadata for lean single-handler routes, and `Accept-Query` / primary-router precedence alignment in the fallback structural matcher.
  - **Runtime (`@nextrush/runtime`)**: Bypass redundant slot wrappers on `directHandlerOnly` Bun native routes while arming the native deadline on synchronous throws, validate native param segments (prior to `#`) against dot-segment normalization while delegating fragment/double-encoded URLs consistently to fallback handling, reclaim unused `WebContextBase._cold[3]` for `cachedUrl`, and simplify `parseQueryRange` into a prototype-safe single `while` loop using `Reflect.set`.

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

- [#122](https://github.com/0xTanzim/nextRush/pull/122) [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Phase 4A native pipeline model & v5 contract tightening (held under the Phase 4A–4D release freeze before cutting `v5.0.0`):
  
  - **Breaking (`@nextrush/types`):** `Router.compileRoutes()` and `Router.compileMatcher()` are now required members on `Router`, and the exported `Routable` interface in `@nextrush/core` requires them as well. `ROUTER_DIRECT_DISPATCH` is removed.
  - **Breaking (`@nextrush/core`):** `Application.syncDispatchSafe` is removed — read `app.compile().syncDispatchSafe` after `ready()`/boot instead (computed directly from the compiled pipeline plan: `!hasTelemetry && !hasGlobalFallback && !hasPreStages && !hasUnbakedMounts && app.router !== undefined`). Custom router objects lacking `compileRoutes()` or `compileMatcher()` now fail closed at registration, boot, and compilation with `NextRushError` (`code: 'NR_CORE_UNCOMPILABLE_ROUTER'`), deleting the duplicate `structural-matcher.ts` fallback and `compileUnbakedFallback()`. Internal shape: `Application._segments` replaces the JS-visible `middlewareStack` array, and the exported `compileApp`/`CompilableApplication` input now requires `_segments`.
  - **Core Pipeline:** Application registration and boot now record typed internal `PipelineSegment[]` (`stage | baked-mount | unbaked-mount | root | error-marker`) and compile ownership directly via `buildSegmentStackModel()` and `mount-ownership.ts`, eliminating boot-time `createMountGuard()` closures, `_rootRoutesMiddleware`, `_rm = 1`, `MOUNT_GUARD_OWNERSHIP_KEY`, and `nr.mountGuardPrefix`. Standard `optionsDiffer` child routers continue as typed `unbaked-mount` segments. `Application.middlewareCount` now reflects registered middleware stages without synthetic mount-guard or root entries. Unbaked mount isolation is tightened: a throwing unbaked child no longer leaks in-place `ctx.params` mutations to the error handler, a successful unbaked hit preserves child params for outer onion middleware after `next()`, and root-mount misses restore the outer `ctx.path` before downstream runs.
  - **Runtime & Adapters:** `@nextrush/runtime` (`createWebRunner`) and `@nextrush/adapter-node` now determine synchronous dispatch eligibility exclusively from `CompiledApp.syncDispatchSafe`. `WebRunnerApp.syncDispatchSafe` is removed, and `BootableApp` gains an optional `compile()`.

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
- Updated dependencies [[`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2), [`3b932d4`](https://github.com/0xTanzim/nextRush/commit/3b932d4cdcdb64fd3cb0ee878eed7276ef905a40), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/stage-meta@1.0.0
  - @nextrush/types@5.0.0
  - @nextrush/errors@5.0.0

## 5.0.0-beta.4

### Patch Changes

- [#170](https://github.com/0xTanzim/nextRush/pull/170) [`16816dd`](https://github.com/0xTanzim/nextRush/commit/16816dda955f35a4652b5bbb670d56cb46e0c69b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Hot-path performance improvements across Node, Bun, Edge, Next.js, body-parser, and `@nextrush/class` (keeping beta prerelease channel active), plus 5-layer independent versioning alignment in `create-nextrush`:
  
  - **`@nextrush/runtime`:** inline Promise settlement, deferred retire tracking, shared runner hooks, two-slot inline response headers, Bun `staticKindInit` Headers clone for multi-header responses, batched deferred `settleDispatch` microtasks, and `hasTelemetry` guards in `web-runner.ts`.
  - **`@nextrush/adapter-node`:** two-slot inline response headers, reused flat `writeHead` arrays, extended `CONTENT_LENGTH_STR` cache (`0..512`), and optimized UTF-8 byte-length check.
  - **`@nextrush/adapter-edge`:** hoisted `EdgeContext` constructor options, direct `new EdgeContext(...)` instantiation, internal `CACHED_EDGE_PLATFORM` export, and direct `run` fetch handler in `createCloudflareHandler`.
  - **`@nextrush/adapter-nextjs`:** streamlined warm dispatch path.
  - **`@nextrush/body-parser` & `@nextrush/http-codec`:** unlocked `bodyParser` JSON fast-path, extended guarded post-parse JSON checks up to 128 KB, inlined proto-key check and indexed array traversal, and zero-array `readStreamBounded`.
  - **`@nextrush/class`:** unrolled `param-invoker`, skipped redundant `finishPlain` wrapper for interceptor-only routes on compilable hosts, and fused 4-to-6 sync parameter singleton actions in `buildFusedAction`.
  - **`create-nextrush`:** updated fallback version map for 5-layer independent versioning.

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

### Minor Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#93](https://github.com/0xTanzim/nextRush/pull/93) [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - IR-first single-engine Phase 0 foundation and hot-path allocation trims:
  
  - **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Build isolated `CompiledDispatchPlan` (`slotsById` + overflow map + root/branch `slotDispatch`) with per-request onion cursor isolation (`OnionFrame`), zero-allocation single-middleware fast runners (`createSingleMiddlewareRunner`), prototype-pollution key rejection (`hasUnsafeStaticKey`), and single-source-of-truth `isBodylessMethod`.
  - **Router (`@nextrush/router`)**: Add `matchRouteId()` and `forEachStaticKey()` on compiled matchers with canonical key resolution, case-preserving param extraction, bounded constraint checks, and query-stripping dispatch alignment.
  - **Runtime (`@nextrush/runtime`)**: Replace repeated `Object.defineProperties` allocations in `LazyHeadersTarget` with constructor-initialized proxy targets + WeakSet freeze tracking, reuse `settleHandlerReturn` in `native-routes.ts` for synchronous parity, and optimize two-param clean query parsing with null-prototype fast paths.
  - **Node Adapter (`@nextrush/adapter-node`)**: Reuse single settle-state container (`settleNodeHandlerResult`), preserve deadline and close-target invariants, and avoid redundant fallback header mutations.

- [#90](https://github.com/0xTanzim/nextRush/pull/90) [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - RFC-058: unified dispatch with compiled route tables. One compiled AppIR (sealed per-route stage tables, vetted param constraints, baked mount prefixes) drives a single stage executor shared by the core pipeline, the compiled matcher, and adapter fast paths; mounts bake at registration instead of per-request prefix middleware. Includes a single shared handler-return settler (`settleHandlerReturn` in `@nextrush/types`), case-insensitive param binding that preserves client casing on both matcher paths, mount-prefix path stripping parity for baked routes, boot-position mount dispatch, and AX trace/doctor fixes for baked mounts. Response shapes, error bodies, and public route APIs are unchanged.

### Patch Changes

- [#115](https://github.com/0xTanzim/nextRush/pull/115) [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Harden and lock in Phase 0 compiled-dispatch, security, and cross-runtime parity:
  
  - **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Single-pass `matchRouteId` evaluation in interleaved mount guards with fail-closed dot-segment `400` rejection and stack-local context restoration on unowned routes, mod-32 static GET/POST length pre-filtering, `CompiledSlot.directHandlerOnly` metadata for lean single-handler routes, and `Accept-Query` / primary-router precedence alignment in the fallback structural matcher.
  - **Runtime (`@nextrush/runtime`)**: Bypass redundant slot wrappers on `directHandlerOnly` Bun native routes while arming the native deadline on synchronous throws, validate native param segments (prior to `#`) against dot-segment normalization while delegating fragment/double-encoded URLs consistently to fallback handling, reclaim unused `WebContextBase._cold[3]` for `cachedUrl`, and simplify `parseQueryRange` into a prototype-safe single `while` loop using `Reflect.set`.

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

- [#122](https://github.com/0xTanzim/nextRush/pull/122) [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Phase 4A native pipeline model & v5 contract tightening (held under the Phase 4A–4D release freeze before cutting `v5.0.0`):
  
  - **Breaking (`@nextrush/types`):** `Router.compileRoutes()` and `Router.compileMatcher()` are now required members on `Router`, and the exported `Routable` interface in `@nextrush/core` requires them as well. `ROUTER_DIRECT_DISPATCH` is removed.
  - **Breaking (`@nextrush/core`):** `Application.syncDispatchSafe` is removed — read `app.compile().syncDispatchSafe` after `ready()`/boot instead (computed directly from the compiled pipeline plan: `!hasTelemetry && !hasGlobalFallback && !hasPreStages && !hasUnbakedMounts && app.router !== undefined`). Custom router objects lacking `compileRoutes()` or `compileMatcher()` now fail closed at registration, boot, and compilation with `NextRushError` (`code: 'NR_CORE_UNCOMPILABLE_ROUTER'`), deleting the duplicate `structural-matcher.ts` fallback and `compileUnbakedFallback()`. Internal shape: `Application._segments` replaces the JS-visible `middlewareStack` array, and the exported `compileApp`/`CompilableApplication` input now requires `_segments`.
  - **Core Pipeline:** Application registration and boot now record typed internal `PipelineSegment[]` (`stage | baked-mount | unbaked-mount | root | error-marker`) and compile ownership directly via `buildSegmentStackModel()` and `mount-ownership.ts`, eliminating boot-time `createMountGuard()` closures, `_rootRoutesMiddleware`, `_rm = 1`, `MOUNT_GUARD_OWNERSHIP_KEY`, and `nr.mountGuardPrefix`. Standard `optionsDiffer` child routers continue as typed `unbaked-mount` segments. `Application.middlewareCount` now reflects registered middleware stages without synthetic mount-guard or root entries. Unbaked mount isolation is tightened: a throwing unbaked child no longer leaks in-place `ctx.params` mutations to the error handler, a successful unbaked hit preserves child params for outer onion middleware after `next()`, and root-mount misses restore the outer `ctx.path` before downstream runs.
  - **Runtime & Adapters:** `@nextrush/runtime` (`createWebRunner`) and `@nextrush/adapter-node` now determine synchronous dispatch eligibility exclusively from `CompiledApp.syncDispatchSafe`. `WebRunnerApp.syncDispatchSafe` is removed, and `BootableApp` gains an optional `compile()`.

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
  - @nextrush/stage@1.0.0-beta.0
  - @nextrush/stage-meta@1.0.0-beta.0

## 4.4.0

### Minor Changes

- [#83](https://github.com/0xTanzim/nextRush/pull/83) [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add NextRush's multi-runtime observability stack (RFC-055, ADR-0041) across telemetry, OpenTelemetry export, and sampled profiling, and remove the deprecated `@nextrush/timer` package:
  
  - **New `@nextrush/telemetry`**: Pure-Web L1 core (`0` runtime deps) with dense `HistogramBank`, optional `HdrHistogram`, `CardinalityGuard` (`maxSeries: 1000`), fail-closed W3C `traceparent`/`baggage`, header/query redaction, `100/s` error-storm token bucket, Prometheus/OpenMetrics/JSON `/_nextrush/metrics`, `/_nextrush/traces/stream`, `injectTraceHeaders()`, `createTracedFetch()`, `getLogCorrelation()`, absorbed `responseTime()`/`serverTiming()` middleware, plus `./cls`, `./diagnostics`, and `./worker` (`SharedArrayBuffer` SPSC ring, `cgroup v2`/`smaps_rollup` PSS reader, `N:1` hub) subpaths.
  - **New `@nextrush/otel`**: Zero-dependency hybrid OTLP/HTTP (`application/x-protobuf` & `application/json`) wire codec with sticky `415` downgrade, `gzip` compression, `OTEL_DENO=true` enrich bridge, and lazy `@opentelemetry/api` bridge.
  - **New `@nextrush/profiler`**: Capability-negotiated multi-runtime CPU/heap profiler (`node-v8`, `bun-jsc`, `deno-v8`, `none` edge stub), memory leak watchdog (`healthCheck()`), 3-snapshot heap diff, and single-flight/cooldown-guarded `POST /_nextrush/profile`.
  - **Core, Class, Stream & Adapters**: Compile-time `TelemetryObserver` seam in `@nextrush/core`, `@Span`/`@Metric` decorators & 11-stage instrumentation in `@nextrush/class` (re-exported from `nextrush/class`), streaming TTFT & abort `inFlight` tracking in `@nextrush/stream`, `onShed` 503 reporting in `@nextrush/adapter-node`, and `waitUntil` telemetry flush in `@nextrush/adapter-edge` / `@nextrush/adapter-serverless`.
  - **Removed `@nextrush/timer`**: Hard-removed `packages/middleware/timer/`; use `responseTime()` and `serverTiming()` from `@nextrush/telemetry` instead.

### Patch Changes

- Updated dependencies [[`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860)]:
  - @nextrush/types@4.4.0
  - @nextrush/errors@4.4.0

## 4.3.0

### Minor Changes

- Add NextRush's multi-runtime observability stack (RFC-055, ADR-0041) across telemetry, OpenTelemetry export, and sampled profiling, and remove the deprecated `@nextrush/timer` package:
  
  - **New `@nextrush/telemetry`**: Pure-Web L1 core (`0` runtime deps) with dense `HistogramBank`, optional `HdrHistogram`, `CardinalityGuard` (`maxSeries: 1000`), fail-closed W3C `traceparent`/`baggage`, header/query redaction, `100/s` error-storm token bucket, Prometheus/OpenMetrics/JSON `/_nextrush/metrics`, `/_nextrush/traces/stream`, `injectTraceHeaders()`, `createTracedFetch()`, `getLogCorrelation()`, absorbed `responseTime()`/`serverTiming()` middleware, plus `./cls`, `./diagnostics`, and `./worker` (`SharedArrayBuffer` SPSC ring, `cgroup v2`/`smaps_rollup` PSS reader, `N:1` hub) subpaths.
  - **New `@nextrush/otel`**: Zero-dependency hybrid OTLP/HTTP (`application/x-protobuf` & `application/json`) wire codec with sticky `415` downgrade, `gzip` compression, `OTEL_DENO=true` enrich bridge, and lazy `@opentelemetry/api` bridge.
  - **New `@nextrush/profiler`**: Capability-negotiated multi-runtime CPU/heap profiler (`node-v8`, `bun-jsc`, `deno-v8`, `none` edge stub), memory leak watchdog (`healthCheck()`), 3-snapshot heap diff, and single-flight/cooldown-guarded `POST /_nextrush/profile`.
  - **Core, Class, Stream & Adapters**: Compile-time `TelemetryObserver` seam in `@nextrush/core`, `@Span`/`@Metric` decorators & 11-stage instrumentation in `@nextrush/class` (re-exported from `nextrush/class`), streaming TTFT & abort `inFlight` tracking in `@nextrush/stream`, `onShed` 503 reporting in `@nextrush/adapter-node`, and `waitUntil` telemetry flush in `@nextrush/adapter-edge` / `@nextrush/adapter-serverless`.
  - **Removed `@nextrush/timer`**: Hard-removed `packages/middleware/timer/`; use `responseTime()` and `serverTiming()` from `@nextrush/telemetry` instead.

### Patch Changes

- Updated dependencies [[`912323b`](https://github.com/0xTanzim/nextRush/commit/912323b8a706889dbf06b6f2e2b2562fbdfacbcc), `b155646`]:
  - @nextrush/types@4.3.0
  - @nextrush/errors@4.3.0

## 4.2.0

### Minor Changes

- [#80](https://github.com/0xTanzim/nextRush/pull/80) [`4e0169a`](https://github.com/0xTanzim/nextRush/commit/4e0169a111bea817afe45fe330dec076bb4642be) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Hardens Bun and Deno adapters against runtime mismatches, eliminates mandatory second dummy server arguments, and exports runtime checking utilities ([#72](https://github.com/0xTanzim/nextrush/issues/72), [#77](https://github.com/0xTanzim/nextrush/issues/77)).

  ### What's new
  - **Defensive Runtime Guarding**: Calling `serve(app)` in `@nextrush/adapter-bun` or `@nextrush/adapter-deno` outside their target runtimes (e.g., executing Bun adapter on Node.js or in a Vercel Serverless Function without `"bunVersion"`) throws a descriptive `ServerStartError` with code `'ERR_RUNTIME_NOT_DETECTED'` and actionable migration guidance rather than crashing with an unhandled `ReferenceError: Bun is not defined` or `ReferenceError: Deno is not defined`.
  - **Optional Server / Info Parameter**: `createHandler(app)` in `@nextrush/adapter-bun` and `@nextrush/adapter-deno` now marks the secondary server/connection info parameter as optional (`(request: Request, server?: ...) => Response | Promise<Response>`), enabling clean direct calling `await handler(request)` without supplying dummy mock server or connection info objects.
  - **Exported Runtime Detection**: Both `@nextrush/adapter-bun` and `@nextrush/adapter-deno` re-export `isBun` / `isDeno` (and `isBunRuntime` / `isDenoRuntime`) and `ServerStartError` for straightforward runtime inspection.
  - **Runtime Error Hierarchy**: Adds `'ERR_RUNTIME_NOT_DETECTED'` to `ServerStartErrorCode` in `@nextrush/runtime`.

- [#78](https://github.com/0xTanzim/nextRush/pull/78) [`914f2de`](https://github.com/0xTanzim/nextRush/commit/914f2de19ffbb4ff1790f5be86eadcc771bb7611) Thanks [@0xTanzim](https://github.com/0xTanzim)! - `ctx.json()`, `ctx.html()` and `ctx.send()` accept a second argument: a numeric status or a
  `ResponseOptions` object.

  ```ts
  ctx.json({ users }); // unchanged
  ctx.json({ id: 'u_123' }, 201);
  ctx.json({ id: 'u_123' }, { status: 201, headers: { Location: '/users/u_123' } });
  ```

  - An explicit status overrides the carried `ctx.status` for that response and is recorded back onto
    it, so post-handler middleware (logging, metrics) sees the status that was actually sent.
  - Accepted statuses are integers 200-599; anything else throws a `RangeError` before the response is
    committed.
  - Supplied headers merge with recorded headers: an ordinary field overrides its earlier value,
    `Set-Cookie` accumulates, an array replaces then appends, and a supplied `Content-Type` wins over
    the helper's automatic media type. `Content-Length` is derived from the body and is rejected.
  - `ctx.status = code` is unchanged and remains supported.

  Behavior fix included: an explicitly recorded `Content-Type` now wins over a body method's default
  media type in both orders, which is the behavior the adapter contract already documented.

- [#80](https://github.com/0xTanzim/nextRush/pull/80) [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140) Thanks [@0xTanzim](https://github.com/0xTanzim)! - feat(core,runtime,router): add universal fetch (`app.fetch`) and multi-prefix mounting ([#74](https://github.com/0xTanzim/nextrush/issues/74), [#77](https://github.com/0xTanzim/nextrush/issues/77))

  - **Universal Fetch (`app.fetch`)**: Instance-bound Web standards request handler on `Application` enabling direct zero-boilerplate export (`export default app;` / `export default { fetch: app.fetch }`) across Bun, Cloudflare Workers, Vercel Edge, Deno, and Web standard fetch unit tests without manual adapter imports.
  - **Multi-Runtime Signature Normalization**: `UniversalWebContext` transparently normalizes 5 runtime signatures (1-arg `fetch(req)`, Cloudflare Workers `(req, env, ctx)` with `ctx.env` and `ctx.waitUntil`, Vercel Edge `(req, ctx)` with `ctx.waitUntil`, Bun `(req, server)` with `server.requestIP`, and Deno `(req, info)` with `info.remoteAddr`).
  - **Zero Overhead on Traditional Servers**: Lazily initialized fetch runner ensures Node.js `listen(app, port)` servers incur zero allocations, zero CPU overhead, and zero timer scheduling.
  - **Multi-Prefix Router Mounting**: `app.route(prefixes, router)` and `router.mount(prefixes, subRouter)` accept arrays of path prefixes (e.g. `['/api', '/v1']`), normalizing slashes and deduplicating prefixes automatically.

### Patch Changes

- Updated dependencies [[`914f2de`](https://github.com/0xTanzim/nextRush/commit/914f2de19ffbb4ff1790f5be86eadcc771bb7611), [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140), [`4bb3dbf`](https://github.com/0xTanzim/nextRush/commit/4bb3dbf195cdc67833c598e3db1e70efa02bc93e), [`73fd473`](https://github.com/0xTanzim/nextRush/commit/73fd4736234780455adf95e69cc981d52b84422b)]:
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

- [`207dbca`](https://github.com/0xTanzim/nextRush/commit/207dbca2ee20a0ce7a00fe6ee14615bbb56562a2) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Adds `ctx.platform` (`PlatformId | undefined`) across `@nextrush/adapter-edge` and
  `@nextrush/adapter-serverless`, orthogonal to the unchanged `ctx.runtime` (RFC-026). Each
  serverless Tier-1 handler (`createLambdaHandler`/`createGoogleHandler`/`createAzureHandler`) sets
  it explicitly to its own known platform; `@nextrush/adapter-edge`'s Cloudflare/Vercel/Netlify
  handlers detect it via the new `detectPlatform()` in `@nextrush/runtime`. Fully additive — no
  existing type or value changes.
- Updated dependencies [[`207dbca`](https://github.com/0xTanzim/nextRush/commit/207dbca2ee20a0ce7a00fe6ee14615bbb56562a2)]:
  - @nextrush/types@4.0.0-beta.1
  - @nextrush/errors@4.0.0-beta.1

## 4.0.0-beta.0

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

- Updated dependencies [2820a4c]
- Updated dependencies [793d596]
- Updated dependencies [838367f]
  - @nextrush/types@4.0.0-beta.0
  - @nextrush/errors@4.0.0-beta.0

## 3.1.0

### Patch Changes

- Updated dependencies [d7eb075]
- Updated dependencies [0e2b399]
- Updated dependencies [32a0db6]
  - @nextrush/types@3.1.0
  - @nextrush/errors@3.1.0

## 3.0.7

### Patch Changes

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

- [#21](https://github.com/0xTanzim/nextRush/pull/21) [`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies [[`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5)]:
  - @nextrush/errors@3.0.5
  - @nextrush/types@3.0.5

## 3.0.4

### Patch Changes

- Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies []:
  - @nextrush/errors@3.0.4
  - @nextrush/types@3.0.4

## 3.0.3

### Patch Changes

- Patch **3.0.3**: **`nextrush`** ships the **`nextrush`** CLI via **`@nextrush/dev`**; **`@nextrush/dev`** skips false-positive decorator `tsconfig` warnings on functional scaffolds; **`create-nextrush`** / docs / plugin metadata aligned to **3.0.3**.

- Updated dependencies []:
  - @nextrush/errors@3.0.3
  - @nextrush/types@3.0.3

## 3.0.1

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@3.0.1
  - @nextrush/errors@3.0.1
