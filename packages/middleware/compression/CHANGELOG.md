# @nextrush/compression

## 3.1.2

### Patch Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`dc53617`](https://github.com/0xTanzim/nextRush/commit/dc53617e1f8af757fefcb00559c25a0f4fc224c2) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Use RFC 1950 zlib-wrapped deflate instead of raw RFC 1951 `Bun.deflateSync` on Bun, align async `CompressionInfo.ratio` with `compressedSize / originalSize`, and reject unsupported Brotli upfront in `compressData` / `compressToBuffer` before running fallback gzip compression.

- [#121](https://github.com/0xTanzim/nextRush/pull/121) [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Complete the single-engine dispatch consolidation: move the unified stage/middleware executor from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath (core re-exports its public surface verbatim, and the subpath also exports `toStageIR` so compiled and standalone dispatch derive stage names identically), unify standalone `Router.routes()` and lazy `Router.match()` executors onto `CompiledMatcher` slots compiled by the shared executor with version-based snapshot invalidation, and delete the legacy router executor/dispatch twin plus the legacy application pipeline compiler (replaced by a minimal unbaked-custom-router fallback in `compile-app.ts`). Centralize `isThenable`, the canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and shared protocol symbols in the `@nextrush/types` root while preserving per-site domain error semantics. Standalone routes now skip bodyless-marked middleware on GET exactly like compiled dispatch, and a settled handler `next()` now rejects in standalone dispatch too. Calling `Router.match()` returns a lightweight `RouteMatch` (`{ handler, params, middleware, routeId, routePattern }`) without a per-match `executor` closure. The exported `HandlerEntry` type no longer carries `executor`/`directSyncHandler` fields; use `router.routes()` or `router.compileMatcher()` instead.

- [#127](https://github.com/0xTanzim/nextRush/pull/127) [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#94](https://github.com/0xTanzim/nextrush/issues/94)–[#114](https://github.com/0xTanzim/nextrush/issues/114) (except [#100](https://github.com/0xTanzim/nextrush/issues/100) closed and [#110](https://github.com/0xTanzim/nextrush/issues/110) deferred): canonicalize paths before global guards, contain static/form-data symlink escapes, serialize async rate-limit consume per key, harden template attribute escaping and production error envelopes, enforce strict class guard boolean semantics, wake stream abort waiters, require CORS boot audit coverage, reject unauthorized Edge WebSocket upgrades, keep express-bridge response header store parity, canonicalize IPv6 rate-limit keys, validate wildcard registrations, pad compressible bodies against BREACH length oracles, and refuse create-nextrush scaffold writes that escape the target directory or overwrite symlinks. Also own response-header Symbol.for keys in `@nextrush/types` and drop Scorecard job-level env that broke `publish_results`.
- Updated dependencies [[`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/stage-meta@1.0.0
  - @nextrush/types@5.0.0

## 3.1.2-beta.3

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@5.0.0-beta.3
  - @nextrush/http-codec@1.0.0-beta.3
  - @nextrush/stage-meta@1.0.0-beta.3

## 3.1.2-beta.2

### Patch Changes

- Updated dependencies [[`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0)]:
  - @nextrush/stage-meta@1.0.0-beta.2
  - @nextrush/types@5.0.0-beta.2
  - @nextrush/http-codec@1.0.0-beta.2

## 3.1.2-beta.1

### Patch Changes

- Updated dependencies [[`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2)]:
  - @nextrush/stage-meta@1.0.0-beta.1
  - @nextrush/types@5.0.0-beta.1
  - @nextrush/http-codec@1.0.0-beta.1

## 3.1.2-beta.0

### Patch Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`dc53617`](https://github.com/0xTanzim/nextRush/commit/dc53617e1f8af757fefcb00559c25a0f4fc224c2) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Use RFC 1950 zlib-wrapped deflate instead of raw RFC 1951 `Bun.deflateSync` on Bun, align async `CompressionInfo.ratio` with `compressedSize / originalSize`, and reject unsupported Brotli upfront in `compressData` / `compressToBuffer` before running fallback gzip compression.

- [#121](https://github.com/0xTanzim/nextRush/pull/121) [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Complete the single-engine dispatch consolidation: move the unified stage/middleware executor from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath (core re-exports its public surface verbatim, and the subpath also exports `toStageIR` so compiled and standalone dispatch derive stage names identically), unify standalone `Router.routes()` and lazy `Router.match()` executors onto `CompiledMatcher` slots compiled by the shared executor with version-based snapshot invalidation, and delete the legacy router executor/dispatch twin plus the legacy application pipeline compiler (replaced by a minimal unbaked-custom-router fallback in `compile-app.ts`). Centralize `isThenable`, the canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and shared protocol symbols in the `@nextrush/types` root while preserving per-site domain error semantics. Standalone routes now skip bodyless-marked middleware on GET exactly like compiled dispatch, and a settled handler `next()` now rejects in standalone dispatch too. Calling `Router.match()` returns a lightweight `RouteMatch` (`{ handler, params, middleware, routeId, routePattern }`) without a per-match `executor` closure. The exported `HandlerEntry` type no longer carries `executor`/`directSyncHandler` fields; use `router.routes()` or `router.compileMatcher()` instead.

- [#127](https://github.com/0xTanzim/nextRush/pull/127) [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Remediate Red Team findings [#94](https://github.com/0xTanzim/nextrush/issues/94)–[#114](https://github.com/0xTanzim/nextrush/issues/114) (except [#100](https://github.com/0xTanzim/nextrush/issues/100) closed and [#110](https://github.com/0xTanzim/nextrush/issues/110) deferred): canonicalize paths before global guards, contain static/form-data symlink escapes, serialize async rate-limit consume per key, harden template attribute escaping and production error envelopes, enforce strict class guard boolean semantics, wake stream abort waiters, require CORS boot audit coverage, reject unauthorized Edge WebSocket upgrades, keep express-bridge response header store parity, canonicalize IPv6 rate-limit keys, validate wildcard registrations, pad compressible bodies against BREACH length oracles, and refuse create-nextrush scaffold writes that escape the target directory or overwrite symlinks. Also own response-header Symbol.for keys in `@nextrush/types` and drop Scorecard job-level env that broke `publish_results`.
- Updated dependencies [[`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0-beta.0
  - @nextrush/http-codec@1.0.0-beta.0
  - @nextrush/stage-meta@1.0.0-beta.0

## 3.1.1

### Patch Changes

- [#83](https://github.com/0xTanzim/nextRush/pull/83) [`37eb3d3`](https://github.com/0xTanzim/nextRush/commit/37eb3d31e0601c60c2786c76ff9c0579f3540ba7) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Include all remaining modified v4 workspace packages (adapters, middleware, extensions, observability, dev, and scaffolder) in the release with patch bumps for code cleanup, type hardening, and build/test alignment.
- Updated dependencies [[`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860)]:
  - @nextrush/types@4.4.0

## 3.1.0

### Minor Changes

- [#61](https://github.com/0xTanzim/nextRush/pull/61) [`ed8d225`](https://github.com/0xTanzim/nextRush/commit/ed8d2255a69f46ec58e5e6751567a27d5a0dc8b1) Thanks [@0xTanzim](https://github.com/0xTanzim)! - **Response-aware middleware reads one response shape, never the parsed request body, and the timer's
  documented default now matches what it does.**

  `@nextrush/compression` had two sources for the response it wanted to compress: `ctx.body` and
  `raw.res.body`. The first is the **parsed request body**. So on a request whose response type was
  already visible when the middleware resumed — a middleware that declares `Content-Type` before
  `await next()` — a 20 KB POST was gzipped once as if it were the response, and the write that followed
  failed because the response had already been sent. The second source is a slot no adapter fills, which
  is why every shipped adapter compressed nothing and said nothing.

  Both reads are replaced by a single declared shape: the outgoing response the adapter still exposes
  (`raw.res`, marked by `getHeader`), from which the middleware reads headers and the buffered body — and
  only that. When no outgoing body exists, it does **not** substitute the request body; it returns and
  reports the situation **once per process**:

  ```
  [@nextrush/compression] no outgoing body available: a response written with
  ctx.json()/send()/html() is committed before this middleware runs, so it cannot
  be compressed. ...
  ```

  There is nothing compression can act on today: the Node adapter writes and ends the response inside the
  handler, and the Web adapters record it privately and build the `Response` after the chain unwinds. No
  longer silent, and no longer capable of touching a request body. The package README states the
  limitation and the real-adapter tests pin it.

  `@nextrush/timer` keeps `exposeHeader` defaulting to `false`, and its JSDoc and README examples now pass
  `exposeHeader: true` — the earlier examples showed a header the default does not produce. The reason the
  default is `false` is now stated plainly: the header is written after the handler has responded, which
  lands on the Web adapters and cannot land on the Node adapter, where the response is already on the wire.
  `serverTiming()` is documented the same way, and a real-adapter test locks both behaviours.

  For adapter authors, `ConformanceDriver` gains `honorsPostHandlerHeaderWrite` — `false` for Node, `true`
  for the Web family, serverless, and Next.js — and conformance scenario `[#29](https://github.com/0xTanzim/nextrush/issues/29)` asserts the **observed**
  behaviour agrees with the declared value, so an adapter that changes under the framework fails
  conformance instead of silently flipping. A driver implementation must declare the new flag.

### Patch Changes

- Updated dependencies [[`57d4713`](https://github.com/0xTanzim/nextRush/commit/57d4713e607d071112db9250c9e6e7984214fc15), [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b), [`4bdf830`](https://github.com/0xTanzim/nextRush/commit/4bdf8303cbeed3bf4351d035935c44d5110f8738), [`a701579`](https://github.com/0xTanzim/nextRush/commit/a701579e7ac52bfeab8a5d8c539e07b40661e885)]:
  - @nextrush/types@4.1.0

## 3.0.7

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

- Updated dependencies [[`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8)]:
  - @nextrush/types@4.0.2

## 3.0.6

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

- Updated dependencies [[`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9)]:
  - @nextrush/types@4.0.0

## 3.0.6-beta.0

### Patch Changes

- Consolidated patch release across all NextRush public packages.

- Updated dependencies []:
  - @nextrush/types@4.0.0-beta.2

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
