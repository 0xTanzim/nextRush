# @nextrush/dev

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

### Minor Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add AX CLI & Built-In Benchmarking v2: Web-portable `benchmark()`, `compareBenchmarks()`, `validateBenchmarkReport()`, `aggregateProcessRuns()`, and RFC-6265 `CookieJar` `batch()` in `@nextrush/core/ax` and `nextrush/ax`; PID-reuse-safe Git worktrees, atomic temp-file subprocess IPC, `nextrush benchmark` (`inproc-fresh-process`, `--wire`, `--runs`, `--quick`, `--save`/`--baseline`/`--base`), deterministic live `nextrush diff --base`, safe `nextrush snapshot --jsonl | nextrush batch -` piping, unified strict `nextrush check` receipt, multi-runtime `--runtime node|bun|deno|all` execution, structured `CliNextAction` (`next[]`), aligned `--plain` tables, and Quick Start `--help` in `@nextrush/dev`.

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`59ccaea`](https://github.com/0xTanzim/nextRush/commit/59ccaea1a9af2e72be19a4123a44780abe6263de) Thanks [@0xTanzim](https://github.com/0xTanzim)! - `RegisteredApplication` now exposes the core application it was registered on as `application`, so `nextrush` AX commands (`tree`, `routes`, `request`, and others) work on entries that export only the `registerModuleAsync()` result. Shutdown errors from module bootstrap are reported to stderr instead of being dropped.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock the compiled IR as a platform contract and rebuild AX intelligence on deterministic semantics (RFC-060 Wave 3):
  
  - **IR semantics and enforcement (`@nextrush/types`, `@nextrush/core`)**: Middleware now declares the security effect it performs through a 7-bit `StageEffects` mask (`PARSES_IDENTITY`, `ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `VALIDATES_INPUT`, `RATE_LIMITS`, `HARDENS_HTTP`, `READS_BODY`) tagged with `tagStageEffects`, and routes declare `RouteAuthPolicy` (`public | authenticated | authorized | webhook-hmac`). IR passes register through `Application.addIrPass` and run in a phase-strict pipeline: `transform` passes may rewrite the IR, `analyze` passes receive a structurally frozen IR. `verifyIR` now runs always-on before the dispatch plan is built, enforcing `IR-INV-01..11` and failing closed if stage effects shrink or a route's auth policy weakens.
  - **Semantic hashing and diagnostics (`@nextrush/ax`, `nextrush`)**: One pure `toSemanticProjection(ir)` and one `canonicalJson` replace per-consumer canonicalizers. `computeSemanticHash`, `computePlanHash` and `computeRouteSemanticHash` derive SHA-256 digests from that projection using a Web-portable, dependency-free synchronous SHA-256 (no `node:crypto`), so the same application hashes identically on Node, Bun, Deno and `workerd`. Compiled apps expose `CompiledApp.diagnostics`, and `IR_COMPILER_VERSION` is carried in the versioned `nextrush.compiler-report.v1` report. The middleware-name security heuristic is gone; `analyzeSecurityPolicy` reads declared effects under `strict-api`, `public-webhook` or `internal-service` profiles and reports unknown posture as `unknown` instead of guessing.
  - **Snapshots (`@nextrush/dev`)**: `nextrush snapshot` now writes a SHA-256 v2 envelope and `nextrush diff` classifies each change as `breaking`, `security-weakened`, `perf-tier-regression` or `non-breaking`.
  
  **Migration:** snapshots written before this release use the legacy FNV-1a format and are rejected with `NR_SNAPSHOT_UNSUPPORTED_VERSION` rather than silently mixed with new semantics. Regenerate once with `nextrush snapshot <entry> > <file>`. Tag any security middleware that is not from a built-in package with `tagStageEffects(fn, StageEffects.…)`, and declare intentional opt-outs with `{ authPolicy: 'public' }` or `{ authPolicy: 'webhook-hmac' }`.

### Patch Changes

- [#88](https://github.com/0xTanzim/nextRush/pull/88) [`5250ca1`](https://github.com/0xTanzim/nextRush/commit/5250ca1bf31f23157322f48e3ec74c3ad3248c13) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Document the AX CLI commands (`doctor`, `tree`, `routes`, `middleware`, `explain`, `context`, `request`, `batch`, `snapshot`, `diff`, `benchmark`, `check`, `docs`, `search`, `schema`, `agent-init`) and correct the documentation link printed by `nextrush --help`.

- [#91](https://github.com/0xTanzim/nextRush/pull/91) [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add per-package `lint` scripts wired into turbo `verify` (task depends on dependency builds for type-aware lint). Tooling-only change: no runtime code changes in any package.
- Updated dependencies [[`ffd1ef7`](https://github.com/0xTanzim/nextRush/commit/ffd1ef745232c820134cd6bb8a24b539f93c5d3f), [`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`16816dd`](https://github.com/0xTanzim/nextRush/commit/16816dda955f35a4652b5bbb670d56cb46e0c69b), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2), [`3b932d4`](https://github.com/0xTanzim/nextRush/commit/3b932d4cdcdb64fd3cb0ee878eed7276ef905a40), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/runtime@5.0.0
  - @nextrush/stage-meta@1.0.0
  - @nextrush/types@5.0.0
  - @nextrush/errors@5.0.0

## 2.0.0-beta.3

### Patch Changes

- Updated dependencies []:
  - @nextrush/errors@5.0.0-beta.3
  - @nextrush/runtime@5.0.0-beta.3
  - @nextrush/types@5.0.0-beta.3
  - @nextrush/http-codec@1.0.0-beta.3
  - @nextrush/stage-meta@1.0.0-beta.3

## 2.0.0-beta.2

### Patch Changes

- Updated dependencies [[`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0)]:
  - @nextrush/stage-meta@1.0.0-beta.2
  - @nextrush/errors@5.0.0-beta.2
  - @nextrush/runtime@5.0.0-beta.2
  - @nextrush/types@5.0.0-beta.2
  - @nextrush/http-codec@1.0.0-beta.2

## 2.0.0-beta.1

### Patch Changes

- Updated dependencies [[`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2)]:
  - @nextrush/stage-meta@1.0.0-beta.1
  - @nextrush/errors@5.0.0-beta.1
  - @nextrush/runtime@5.0.0-beta.1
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

### Minor Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add AX CLI & Built-In Benchmarking v2: Web-portable `benchmark()`, `compareBenchmarks()`, `validateBenchmarkReport()`, `aggregateProcessRuns()`, and RFC-6265 `CookieJar` `batch()` in `@nextrush/core/ax` and `nextrush/ax`; PID-reuse-safe Git worktrees, atomic temp-file subprocess IPC, `nextrush benchmark` (`inproc-fresh-process`, `--wire`, `--runs`, `--quick`, `--save`/`--baseline`/`--base`), deterministic live `nextrush diff --base`, safe `nextrush snapshot --jsonl | nextrush batch -` piping, unified strict `nextrush check` receipt, multi-runtime `--runtime node|bun|deno|all` execution, structured `CliNextAction` (`next[]`), aligned `--plain` tables, and Quick Start `--help` in `@nextrush/dev`.

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`59ccaea`](https://github.com/0xTanzim/nextRush/commit/59ccaea1a9af2e72be19a4123a44780abe6263de) Thanks [@0xTanzim](https://github.com/0xTanzim)! - `RegisteredApplication` now exposes the core application it was registered on as `application`, so `nextrush` AX commands (`tree`, `routes`, `request`, and others) work on entries that export only the `registerModuleAsync()` result. Shutdown errors from module bootstrap are reported to stderr instead of being dropped.

- [#148](https://github.com/0xTanzim/nextRush/pull/148) [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Lock the compiled IR as a platform contract and rebuild AX intelligence on deterministic semantics (RFC-060 Wave 3):
  
  - **IR semantics and enforcement (`@nextrush/types`, `@nextrush/core`)**: Middleware now declares the security effect it performs through a 7-bit `StageEffects` mask (`PARSES_IDENTITY`, `ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `VALIDATES_INPUT`, `RATE_LIMITS`, `HARDENS_HTTP`, `READS_BODY`) tagged with `tagStageEffects`, and routes declare `RouteAuthPolicy` (`public | authenticated | authorized | webhook-hmac`). IR passes register through `Application.addIrPass` and run in a phase-strict pipeline: `transform` passes may rewrite the IR, `analyze` passes receive a structurally frozen IR. `verifyIR` now runs always-on before the dispatch plan is built, enforcing `IR-INV-01..11` and failing closed if stage effects shrink or a route's auth policy weakens.
  - **Semantic hashing and diagnostics (`@nextrush/ax`, `nextrush`)**: One pure `toSemanticProjection(ir)` and one `canonicalJson` replace per-consumer canonicalizers. `computeSemanticHash`, `computePlanHash` and `computeRouteSemanticHash` derive SHA-256 digests from that projection using a Web-portable, dependency-free synchronous SHA-256 (no `node:crypto`), so the same application hashes identically on Node, Bun, Deno and `workerd`. Compiled apps expose `CompiledApp.diagnostics`, and `IR_COMPILER_VERSION` is carried in the versioned `nextrush.compiler-report.v1` report. The middleware-name security heuristic is gone; `analyzeSecurityPolicy` reads declared effects under `strict-api`, `public-webhook` or `internal-service` profiles and reports unknown posture as `unknown` instead of guessing.
  - **Snapshots (`@nextrush/dev`)**: `nextrush snapshot` now writes a SHA-256 v2 envelope and `nextrush diff` classifies each change as `breaking`, `security-weakened`, `perf-tier-regression` or `non-breaking`.
  
  **Migration:** snapshots written before this release use the legacy FNV-1a format and are rejected with `NR_SNAPSHOT_UNSUPPORTED_VERSION` rather than silently mixed with new semantics. Regenerate once with `nextrush snapshot <entry> > <file>`. Tag any security middleware that is not from a built-in package with `tagStageEffects(fn, StageEffects.…)`, and declare intentional opt-outs with `{ authPolicy: 'public' }` or `{ authPolicy: 'webhook-hmac' }`.

### Patch Changes

- [#88](https://github.com/0xTanzim/nextRush/pull/88) [`5250ca1`](https://github.com/0xTanzim/nextRush/commit/5250ca1bf31f23157322f48e3ec74c3ad3248c13) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Document the AX CLI commands (`doctor`, `tree`, `routes`, `middleware`, `explain`, `context`, `request`, `batch`, `snapshot`, `diff`, `benchmark`, `check`, `docs`, `search`, `schema`, `agent-init`) and correct the documentation link printed by `nextrush --help`.

- [#91](https://github.com/0xTanzim/nextRush/pull/91) [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add per-package `lint` scripts wired into turbo `verify` (task depends on dependency builds for type-aware lint). Tooling-only change: no runtime code changes in any package.
- Updated dependencies [[`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), `3b932d4`, [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`88403f3`](https://github.com/0xTanzim/nextRush/commit/88403f3a20d86c0527efb534530a5615848e516d), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0-beta.0
  - @nextrush/errors@5.0.0-beta.0
  - @nextrush/runtime@5.0.0-beta.0
  - @nextrush/http-codec@1.0.0-beta.0
  - @nextrush/stage-meta@1.0.0-beta.0

## 1.1.5

### Patch Changes

- [#83](https://github.com/0xTanzim/nextRush/pull/83) [`37eb3d3`](https://github.com/0xTanzim/nextRush/commit/37eb3d31e0601c60c2786c76ff9c0579f3540ba7) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Include all remaining modified v4 workspace packages (adapters, middleware, extensions, observability, dev, and scaffolder) in the release with patch bumps for code cleanup, type hardening, and build/test alignment.

## 1.1.4

### Patch Changes

- [#80](https://github.com/0xTanzim/nextRush/pull/80) [`d87f80e`](https://github.com/0xTanzim/nextRush/commit/d87f80e31e27c04bb7e2bbf1adcbe33f12850afc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - fix(serverless,edge,stream,dev): harden multi-runtime handlers, streaming cancellation, and packaging

  - **AWS Lambda & ALB Hardening**: Injected `statusDescription` and broadened detection for AWS Application Load Balancer (ALB) single-value and multi-value headers; fixed negative timeout inversion in task drainage; unref'd timer in `Promise.race`; added unhandled rejection shield on tracked tasks; set `callbackWaitsForEmptyEventLoop = false`.
  - **Azure Functions v4 & GCF**: Added RFC-compliant Set-Cookie parsing (`Domain`, `Path`, `Expires`, `Max-Age`, `Secure`, `HttpOnly`, `SameSite`) for Azure Functions v4 structured cookies; wrapped GCF handlers in top-level error boundaries.
  - **Base64 Body Parsing**: Added null and empty string guards before base64 body decoding to prevent `atob("null")` ghost bytes in API Gateway v2 and GCF mappers.
  - **Streaming Cancellation & Abort Safety**: Added `controller.onCancel()` to `StreamController` and guarded `enqueue()` against client disconnects so consumer stream cancellation safely swallows `StreamAbortedError` without throwing unhandled `TypeError` exceptions.
  - **Packaging Dual-Entry Bridge**: Exported `import * as _mod from './index.js'; export * from './index.js'; export default _mod.default;` in serverless artifacts to support both named handler exports (`export const handler = ...`) and default exports without link-time syntax errors.
  - **Cold-Start Boot Gate**: Memoized application boot with error resets in Cloudflare Workers and Vercel Edge handlers to eliminate initialization stampedes.

## 1.1.3

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

## 1.1.1

### Patch Changes

- [`ba8c309`](https://github.com/0xTanzim/nextRush/commit/ba8c309) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix `nextrush dev` on Deno: the Deno dev-server spawn now passes `--unstable-sloppy-imports`, so `.js`-specifier relative imports (which every generated project uses) resolve to `.ts` — matching the framework's own conformance runner. Previously `nextrush dev` failed on Deno with "Module not found .../health.js".

- [`54476d8`](https://github.com/0xTanzim/nextRush/commit/54476d8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Harden the Deno build path: the native-fallback run hint now carries `--unstable-sloppy-imports` (the copied `.ts` sources keep `.js` specifiers) and scoped permissions instead of blanket `-A`; the internal declaration tsc spawn uses `--allow-read --allow-write` instead of `-A`.

## 1.1.0

### Minor Changes

- [#47](https://github.com/0xTanzim/nextRush/pull/47) [`508d2b4`](https://github.com/0xTanzim/nextRush/commit/508d2b4ab192aa489f793abf46209466674d41f0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - feat(generate): align generators with the create-nextrush scaffolds — new `module` generator type, module-aware placement for controllers/services, DI-connected controller and HttpError service templates, named-export route template. Fix `rootDir` in tsconfig for TS 6 typecheck.

## 1.0.2

### Patch Changes

- [#45](https://github.com/0xTanzim/nextRush/pull/45) [`6e9e28b`](https://github.com/0xTanzim/nextRush/commit/6e9e28b8a2d5e4a97e6b79f866a937d7c12d6508) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Make the `dev` and `build` CLI commands completion-aware (issue [#40](https://github.com/0xTanzim/nextrush/issues/40)): `cli()` now
  resolves only after the routed command's work has finished, the dev server child is
  awaited before the process exits, and the bin entry points surface an unexpected
  rejection as a non-zero exit instead of exiting 0 silently.

  Fix `.d.ts` declaration generation for projects whose tsconfig omits
  `compilerOptions.types` (issue [#40](https://github.com/0xTanzim/nextrush/issues/40)). TypeScript >= 6 no longer auto-includes
  `@types/*` when `types` is absent, so the local declaration pass now injects
  `--types node` (or `bun-types`) for the detected runtime when the project does not
  pin its own `types` list — resolving TS2591 ("Cannot find name 'process'") on
  scaffolded projects.

- [#45](https://github.com/0xTanzim/nextRush/pull/45) [`10e2887`](https://github.com/0xTanzim/nextRush/commit/10e28873efadb6a5547ee425c0e09f60d08c7dfe) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix `nextrush build` leaking test/spec files into `dist/` as empty `export {}`
  modules (issue2). The declaration pass ran bare `tsc` with no file list, so
  tsconfig `include` globs pulled `*.test.ts`/`*.spec.ts` into the declaration emit —
  and a test file with any unused import failed the entire build with TS6133.

  Both build paths (Node/SWC and Deno) now run `tsc` through a generated temp
  tsconfig that extends the project config and pins `files` to the same
  test-filtered, srcDir-scoped source set the SWC transform compiled, so the two
  steps can never disagree on "what is project source". The Deno path no longer
  depends on `npx tsc` finding TypeScript in the project's `node_modules`; it
  resolves the bundled compiler deterministically and runs it via the Deno binary.

## 1.0.1

### Patch Changes

- [#35](https://github.com/0xTanzim/nextRush/pull/35) [`f5a8e95`](https://github.com/0xTanzim/nextRush/commit/f5a8e9525a88ede7abf26f3694b498aa325d6c14) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix dev CLI lint/typecheck failures: template-literal error in `formatSize`, async
  spawn handlers with no await, and fixture `nextrush` module resolution (declare
  `nextrush` as a workspace devDependency so its dist is built before dev tests run).

## 1.0.0

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

## 1.0.0-beta.2

### Patch Changes

- Consolidated patch release across all NextRush public packages.

## 1.0.0-beta.0

### Minor Changes

- 6f1d4a5: Two additive `@nextrush/dev` CLI improvements (gap-checklist T043/T044):

  **Configurable Deno permissions.** `nextrush dev` under Deno previously spawned with a
  hardcoded, fixed permission set (`--allow-net --allow-read --allow-env`) — a Deno app
  needing anything more (`--allow-write`, `--allow-ffi`, `--allow-run`, scoped forms like
  `--allow-read=./data`) simply could not run under the CLI. `nextrush.config.ts` now
  accepts `dev.deno.permissions: string[]`, which is **merged into** the default set,
  deduplicated — it never replaces it, so the defaults are byte-identical when nothing is
  configured. Each configured value must begin with `--allow-` or `--deny-`; an invalid
  value fails the command before Deno is ever spawned, naming the offending value.

  **Workspace-aware build scoping.** `nextrush build`'s recursive TypeScript file scan now
  resolves its scan root to the nearest enclosing `package.json` directory (walking upward
  from the entry file's own directory) and excludes any subdirectory inside that tree that
  carries its own `package.json` — a nested or vendored package is never pulled into the
  current package's build output, and a sibling package in a pnpm/npm/Turborepo workspace
  is excluded because the scan never ascends above the resolved boundary. Single-package
  projects, and projects with no `package.json` anywhere above the entry, are unaffected
  (falls back to the entry-directory-rooted scan used before this feature).

  Both changes are additive and non-breaking: no new runtime dependency, no change to
  existing defaults, no change to the SWC transpile path.

### Patch Changes

- 7379be6: `nextrush build` now validates decorator-metadata emission configuration
  (`experimentalDecorators` / `emitDecoratorMetadata` in `tsconfig.json`) before completing, and
  fails fast with remediation text when the two flags are mismatched — instead of silently shipping
  a build that would only fail later, at DI-resolution time, with a `TypeInfo not known for X`
  error.

  A project with neither flag set (functional, decorator-free) is unaffected. A project with both
  flags correctly set is unaffected. Only a project that already had a broken decorator-metadata
  config — previously a silent, deferred failure — now fails at build time instead, with the same
  remediation text `nextrush dev`'s existing warning already used. `nextrush dev` itself is
  unchanged: it still warns and continues rather than exiting, since an active dev session
  shouldn't hard-stop on a config warning.

  See `packages/di/README.md`'s "TypeInfo not known for X" troubleshooting entry for the full
  before/after behavior.

- e791384: `nextrush dev` no longer fails immediately with `ERR_MODULE_NOT_FOUND` when invoked through the
  package's real CLI entry point (`bin/nextrush.js` → `dist/cli.js`).

  The SWC-loader path resolution used by `nextrush dev` assumed a fixed directory depth relative to
  its own module's `import.meta.url` (one directory under `dist/`), which was only ever correct for
  the pre-bundle source layout. Because `tsup.config.ts` builds each CLI entry point as a separate,
  non-split bundle, the resolution code ends up inlined directly into `dist/cli.js` — zero
  directories under `dist/` — and the old hardcoded relative climb landed at a directory that
  doesn't exist. `nextrush dev` now resolves the loader relative to the package root instead of
  assuming a specific bundle depth, so it works correctly regardless of which entry point's bundle
  the resolution code is inlined into.

  The existing dev-mode (non-`dist`) source fallback path is unchanged.

## 3.0.7

### Patch Changes

- [#26](https://github.com/0xTanzim/nextRush/pull/26) [`c9723dd`](https://github.com/0xTanzim/nextRush/commit/c9723ddb29e4bf834625f294eadb0c9e1c28432e) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Simplify template code and auto-install dev package

## 3.0.6

### Patch Changes

- [#23](https://github.com/0xTanzim/nextRush/pull/23) [`9f1d44e`](https://github.com/0xTanzim/nextRush/commit/9f1d44ebc7807955a5d218c2b52a228911a06236) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix CLI install reliability:
  - Ensure the `nextrush` meta-package never declares a `bin` entry (prevents pnpm bin-link conflicts).
  - Ensure `@nextrush/dev` always builds before publish so `nextrush`/`nextrush-dev` binaries work.
  - Add a repo-wide bin validator to catch missing `bin` targets during verification.
  - Scaffold projects with `nextrush dev` / `nextrush build` scripts (no `npx`).
  - Include `@nextrush/dev` in scaffolded dev dependencies so fresh installs expose the local CLI.

## 3.0.5

### Patch Changes

- [#21](https://github.com/0xTanzim/nextRush/pull/21) [`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

## 3.0.4

### Patch Changes

- Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

## 3.0.3

### Patch Changes

- Patch **3.0.3**: **`nextrush`** ships the **`nextrush`** CLI via **`@nextrush/dev`**; **`@nextrush/dev`** skips false-positive decorator `tsconfig` warnings on functional scaffolds; **`create-nextrush`** / docs / plugin metadata aligned to **3.0.3**.

## 3.0.1

### Patch Changes

- [#15](https://github.com/0xTanzim/nextRush/pull/15) [`6c37c2f`](https://github.com/0xTanzim/nextRush/commit/6c37c2f1a60c24eda5fba50c7543627104fb776c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Sync package metadata and documentation URLs, and ensure package-level homepage/readme publishing metadata is consistent across released packages.
