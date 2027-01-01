# @nextrush/rate-limit

## 2.0.0

### Major Changes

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

- [#127](https://github.com/0xTanzim/nextRush/pull/127) [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#94](https://github.com/0xTanzim/nextrush/issues/94)–[#114](https://github.com/0xTanzim/nextrush/issues/114) (except [#100](https://github.com/0xTanzim/nextrush/issues/100) closed and [#110](https://github.com/0xTanzim/nextrush/issues/110) deferred): canonicalize paths before global guards, contain static/form-data symlink escapes, serialize async rate-limit consume per key, harden template attribute escaping and production error envelopes, enforce strict class guard boolean semantics, wake stream abort waiters, require CORS boot audit coverage, reject unauthorized Edge WebSocket upgrades, keep express-bridge response header store parity, canonicalize IPv6 rate-limit keys, validate wildcard registrations, pad compressible bodies against BREACH length oracles, and refuse create-nextrush scaffold writes that escape the target directory or overwrite symlinks. Also own response-header Symbol.for keys in `@nextrush/types` and drop Scorecard job-level env that broke `publish_results`.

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

## 2.0.0-beta.3

### Patch Changes

- Updated dependencies []:
  - @nextrush/errors@5.0.0-beta.3
  - @nextrush/types@5.0.0-beta.3
  - @nextrush/http-codec@1.0.0-beta.3
  - @nextrush/stage-meta@1.0.0-beta.3

## 2.0.0-beta.2

### Patch Changes

- Updated dependencies [[`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0)]:
  - @nextrush/stage-meta@1.0.0-beta.2
  - @nextrush/errors@5.0.0-beta.2
  - @nextrush/types@5.0.0-beta.2
  - @nextrush/http-codec@1.0.0-beta.2

## 2.0.0-beta.1

### Patch Changes

- Updated dependencies [[`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2)]:
  - @nextrush/stage-meta@1.0.0-beta.1
  - @nextrush/errors@5.0.0-beta.1
  - @nextrush/types@5.0.0-beta.1
  - @nextrush/http-codec@1.0.0-beta.1

## 2.0.0-beta.0

### Major Changes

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

- [#127](https://github.com/0xTanzim/nextRush/pull/127) [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#94](https://github.com/0xTanzim/nextrush/issues/94)–[#114](https://github.com/0xTanzim/nextrush/issues/114) (except [#100](https://github.com/0xTanzim/nextrush/issues/100) closed and [#110](https://github.com/0xTanzim/nextrush/issues/110) deferred): canonicalize paths before global guards, contain static/form-data symlink escapes, serialize async rate-limit consume per key, harden template attribute escaping and production error envelopes, enforce strict class guard boolean semantics, wake stream abort waiters, require CORS boot audit coverage, reject unauthorized Edge WebSocket upgrades, keep express-bridge response header store parity, canonicalize IPv6 rate-limit keys, validate wildcard registrations, pad compressible bodies against BREACH length oracles, and refuse create-nextrush scaffold writes that escape the target directory or overwrite symlinks. Also own response-header Symbol.for keys in `@nextrush/types` and drop Scorecard job-level env that broke `publish_results`.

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
  - @nextrush/stage-meta@1.0.0-beta.0

## 1.0.2

### Patch Changes

- [#83](https://github.com/0xTanzim/nextRush/pull/83) [`37eb3d3`](https://github.com/0xTanzim/nextRush/commit/37eb3d31e0601c60c2786c76ff9c0579f3540ba7) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Include all remaining modified v4 workspace packages (adapters, middleware, extensions, observability, dev, and scaffolder) in the release with patch bumps for code cleanup, type hardening, and build/test alignment.
- Updated dependencies [[`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860)]:
  - @nextrush/types@4.4.0

## 1.0.1

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

- Updated dependencies [[`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8)]:
  - @nextrush/types@4.0.2

## 1.0.0

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

- Updated dependencies [[`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9)]:
  - @nextrush/types@4.0.0

## 1.0.0-beta.1

### Patch Changes

- Consolidated patch release across all NextRush public packages.

- Updated dependencies []:
  - @nextrush/types@4.0.0-beta.2

## 1.0.0-beta.0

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
- Updated dependencies [838367f]
  - @nextrush/types@4.0.0-beta.0

## 3.0.6

### Patch Changes

- Updated dependencies [d7eb075]
- Updated dependencies [32a0db6]
  - @nextrush/types@3.1.0

## 3.0.5

### Patch Changes

- [#21](https://github.com/0xTanzim/nextRush/pull/21) [`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies [[`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5)]:
  - @nextrush/types@3.0.5

## 3.0.4

### Patch Changes

- Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies []:
  - @nextrush/types@3.0.4

## 3.0.3

### Patch Changes

- Patch **3.0.3**: **`nextrush`** ships the **`nextrush`** CLI via **`@nextrush/dev`**; **`@nextrush/dev`** skips false-positive decorator `tsconfig` warnings on functional scaffolds; **`create-nextrush`** / docs / plugin metadata aligned to **3.0.3**.

- Updated dependencies []:
  - @nextrush/types@3.0.3

## 3.0.1

### Patch Changes

- [#15](https://github.com/0xTanzim/nextRush/pull/15) [`6c37c2f`](https://github.com/0xTanzim/nextRush/commit/6c37c2f1a60c24eda5fba50c7543627104fb776c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Sync package metadata and documentation URLs, and ensure package-level homepage/readme publishing metadata is consistent across released packages.

- Updated dependencies []:
  - @nextrush/types@3.0.1
