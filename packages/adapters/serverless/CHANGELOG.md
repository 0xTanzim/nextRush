# @nextrush/adapter-serverless

## 1.2.3

### Patch Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#86](https://github.com/0xTanzim/nextRush/pull/86) [`8960cae`](https://github.com/0xTanzim/nextRush/commit/8960caec1b44da3ed9f82984e41a533069f85082) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Include `src/packaging.ts` in `tsdown.config.ts` build entries so the `./prepare` export (`dist/packaging.js` and `dist/packaging.d.ts`) is emitted.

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
  - @nextrush/adapter-edge@2.0.0

## 1.2.3-beta.3

### Patch Changes

- Updated dependencies [[`05805b5`](https://github.com/0xTanzim/nextRush/commit/05805b52ab75a7bcb0a7a28b5cb7a1fbe6d432b0)]:
  - @nextrush/core@5.0.0-beta.3
  - @nextrush/errors@5.0.0-beta.3
  - @nextrush/runtime@5.0.0-beta.3
  - @nextrush/types@5.0.0-beta.3
  - @nextrush/http-codec@1.0.0-beta.3

## 1.2.3-beta.2

### Patch Changes

- Updated dependencies [[`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0)]:
  - @nextrush/core@5.0.0-beta.2
  - @nextrush/errors@5.0.0-beta.2
  - @nextrush/runtime@5.0.0-beta.2
  - @nextrush/types@5.0.0-beta.2
  - @nextrush/http-codec@1.0.0-beta.2

## 1.2.3-beta.1

### Patch Changes

- Updated dependencies [[`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2)]:
  - @nextrush/core@5.0.0-beta.1
  - @nextrush/errors@5.0.0-beta.1
  - @nextrush/runtime@5.0.0-beta.1
  - @nextrush/types@5.0.0-beta.1
  - @nextrush/http-codec@1.0.0-beta.1

## 1.2.3-beta.0

### Patch Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#86](https://github.com/0xTanzim/nextRush/pull/86) [`8960cae`](https://github.com/0xTanzim/nextRush/commit/8960caec1b44da3ed9f82984e41a533069f85082) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Include `src/packaging.ts` in `tsdown.config.ts` build entries so the `./prepare` export (`dist/packaging.js` and `dist/packaging.d.ts`) is emitted.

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
  - @nextrush/adapter-edge@2.0.0-beta.0
  - @nextrush/http-codec@1.0.0-beta.0

## 1.2.2

### Patch Changes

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
- Updated dependencies [[`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860)]:
  - @nextrush/core@4.4.0
  - @nextrush/types@4.4.0
  - @nextrush/runtime@4.4.0
  - @nextrush/stream@1.2.0
  - @nextrush/adapter-edge@1.1.3
  - @nextrush/errors@4.4.0

## 1.2.1

### Patch Changes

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
- Updated dependencies [`faaf886`, [`912323b`](https://github.com/0xTanzim/nextRush/commit/912323b8a706889dbf06b6f2e2b2562fbdfacbcc), `b155646`]:
  - @nextrush/core@4.3.0
  - @nextrush/types@4.3.0
  - @nextrush/runtime@4.3.0
  - @nextrush/stream@1.1.0
  - @nextrush/adapter-edge@1.1.2
  - @nextrush/errors@4.3.0

## 1.2.0

### Minor Changes

- [#80](https://github.com/0xTanzim/nextRush/pull/80) [`73fd473`](https://github.com/0xTanzim/nextRush/commit/73fd4736234780455adf95e69cc981d52b84422b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Adds first-class `createVercelHandler` for Node.js Serverless runtime on Vercel (Fluid Compute) and hybrid standalone runner support ([#71](https://github.com/0xTanzim/nextrush/issues/71)).

  ### What's new
  - **Universal Dual-Protocol Dispatch**: `createVercelHandler(app, options?)` returns a callable handler set accepting both Web standard `Request` (Route Handlers) and Node.js `(IncomingMessage, ServerResponse)` invocations.
  - **Node.js HTTP Bridge**: Efficiently adapts Node incoming messages into Web standard `Request` without external dependencies, and streams the Web `Response` with chunk backpressure (`drain`), multi-cookie preservation via `response.headers.getSetCookie()`, and client disconnect cancellation (`reader.cancel()`).
  - **Callable Handler Set**: The returned handler carries named HTTP method exports (`GET`, `POST`, `PUT`, `DELETE`, `PATCH`, `HEAD`, `OPTIONS`, `fetch`) and `.listenIfStandalone()`, supporting both universal default export and named destructuring.
  - **Standalone Runner Support**: `listenIfStandalone(handler, options?)`, `isServerlessEnvironment()`, and `isStandaloneEnvironment()` enable running the identical handler in local dev, Docker, or standalone VMs without wrapping code in environment guards.
  - **Platform Identity**: Adds `'vercel'` to `PlatformId`, declared on `ctx.platform === 'vercel'`.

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
  - @nextrush/adapter-edge@1.1.1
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

- Updated dependencies [[`23e927a`](https://github.com/0xTanzim/nextRush/commit/23e927ae3d41b655da6e6862272356df7a2d481f), [`57d4713`](https://github.com/0xTanzim/nextRush/commit/57d4713e607d071112db9250c9e6e7984214fc15), [`9e6de5f`](https://github.com/0xTanzim/nextRush/commit/9e6de5f81b93401198138d11f6c2eaf5948502ad), [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b), [`fbb8b93`](https://github.com/0xTanzim/nextRush/commit/fbb8b93fed819bea9ae6bcb3907b54f7b84fa8ee), [`2d0f0c1`](https://github.com/0xTanzim/nextRush/commit/2d0f0c185165d50960e2c66b4a9c714d1463381b), [`4bdf830`](https://github.com/0xTanzim/nextRush/commit/4bdf8303cbeed3bf4351d035935c44d5110f8738), [`d21a453`](https://github.com/0xTanzim/nextRush/commit/d21a4534d4e352617ad2e9e3ff06907926342c9e), [`836dd6a`](https://github.com/0xTanzim/nextRush/commit/836dd6a55312f20f2a9dbaef480f4e962e37b941), [`a701579`](https://github.com/0xTanzim/nextRush/commit/a701579e7ac52bfeab8a5d8c539e07b40661e885), [`81211bc`](https://github.com/0xTanzim/nextRush/commit/81211bc61e68fe437cbcd57e313c4e22a0f9d780)]:
  - @nextrush/runtime@4.1.0
  - @nextrush/core@4.1.0
  - @nextrush/adapter-edge@1.1.0
  - @nextrush/types@4.1.0
  - @nextrush/errors@4.1.0
  - @nextrush/stream@1.0.3

## 1.0.1

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

- Updated dependencies [[`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8)]:
  - @nextrush/adapter-edge@1.0.1
  - @nextrush/runtime@4.0.2
  - @nextrush/errors@4.0.2
  - @nextrush/stream@1.0.2
  - @nextrush/types@4.0.2
  - @nextrush/core@4.0.2

## 1.0.0

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

- Updated dependencies [[`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9)]:
  - @nextrush/adapter-edge@1.0.0
  - @nextrush/core@4.0.0
  - @nextrush/errors@4.0.0
  - @nextrush/runtime@4.0.0
  - @nextrush/stream@1.0.0
  - @nextrush/types@4.0.0

## 1.0.0-beta.1

### Patch Changes

- Consolidated patch release across all NextRush public packages.

- Updated dependencies []:
  - @nextrush/adapter-edge@1.0.0-beta.2
  - @nextrush/core@4.0.0-beta.2
  - @nextrush/errors@4.0.0-beta.2
  - @nextrush/runtime@4.0.0-beta.2
  - @nextrush/stream@1.0.0-beta.2
  - @nextrush/types@4.0.0-beta.2

## 1.0.0-beta.0

### Minor Changes

- bec1c1d: New package: `@nextrush/adapter-serverless`.

  Brings classic serverless (AWS Lambda / API Gateway, Google Cloud Functions, Azure Functions)
  onto the shared `Context` pipeline. The execution model (per-invocation, stateless, warm
  `ready()` reuse, per-invocation timeout→504) is shared with the edge adapter; the provider event
  format is a generic, adapter-scoped `EventMapper<Event, Result, Ctx>` supplied as an immutable
  per-adapter list (no global mutable registry). A new platform is a new mapper — the adapter never
  grows a provider `switch`.

  **Minimal DX (tiered public API):**

  - **Tier 1** — per-provider one-liners: `createLambdaHandler(app)` (Function URL + API Gateway
    v1/v2, auto-detected), `createGoogleHandler(app)`, `createAzureHandler(app)`, and
    `createLambdaStreamingHandler(app)` for true Function URL response streaming
    (`awslambda.streamifyResponse`). Cloudflare's `createCloudflareHandler` ships in
    `@nextrush/adapter-edge`.
  - **Tier 2** — the same handlers accept `{ timeout }`.
  - **Tier 3 (runtime authors)** — `createServerlessAdapter({ mappers })` + the `EventMapper`
    interface, marked `@advanced`, for adding an unsupported platform (Oracle/Fly.io/OpenFaaS).

  Built-in mappers: `lambda-function-url`, `apigw-v2`, `apigw-v1`, `gcf`, `azure` — with base64
  bodies, multi-value headers/query, and Set-Cookie handling. Committed golden fixtures exercise the
  full `event → mapper → app → mapper → result` chain per provider, and the adapter is a first-class
  target in the cross-adapter conformance suite. Ratified in RFC-NEXTRUSH-ADAPTER-SERVERLESS and
  ADR-0007.

### Patch Changes

- Updated dependencies [2820a4c]
- Updated dependencies [eee4462]
- Updated dependencies [793d596]
- Updated dependencies [838367f]
  - @nextrush/types@4.0.0-beta.0
  - @nextrush/adapter-edge@2.0.0-beta.0
  - @nextrush/core@4.0.0-beta.0
  - @nextrush/runtime@4.0.0-beta.0
  - @nextrush/errors@4.0.0-beta.0
  - @nextrush/stream@4.0.0-beta.0
