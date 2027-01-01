# @nextrush/validation

## 1.2.0

### Minor Changes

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

### Patch Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#121](https://github.com/0xTanzim/nextRush/pull/121) [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Complete the single-engine dispatch consolidation: move the unified stage/middleware executor from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath (core re-exports its public surface verbatim, and the subpath also exports `toStageIR` so compiled and standalone dispatch derive stage names identically), unify standalone `Router.routes()` and lazy `Router.match()` executors onto `CompiledMatcher` slots compiled by the shared executor with version-based snapshot invalidation, and delete the legacy router executor/dispatch twin plus the legacy application pipeline compiler (replaced by a minimal unbaked-custom-router fallback in `compile-app.ts`). Centralize `isThenable`, the canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and shared protocol symbols in the `@nextrush/types` root while preserving per-site domain error semantics. Standalone routes now skip bodyless-marked middleware on GET exactly like compiled dispatch, and a settled handler `next()` now rejects in standalone dispatch too. Calling `Router.match()` returns a lightweight `RouteMatch` (`{ handler, params, middleware, routeId, routePattern }`) without a per-match `executor` closure. The exported `HandlerEntry` type no longer carries `executor`/`directSyncHandler` fields; use `router.routes()` or `router.compileMatcher()` instead.

- [#91](https://github.com/0xTanzim/nextRush/pull/91) [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add per-package `lint` scripts wired into turbo `verify` (task depends on dependency builds for type-aware lint). Tooling-only change: no runtime code changes in any package.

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

## 1.2.0-beta.3

### Patch Changes

- Updated dependencies []:
  - @nextrush/errors@5.0.0-beta.3
  - @nextrush/types@5.0.0-beta.3
  - @nextrush/http-codec@1.0.0-beta.3
  - @nextrush/schema@1.0.0-beta.3
  - @nextrush/stage-meta@1.0.0-beta.3

## 1.2.0-beta.2

### Patch Changes

- Updated dependencies [[`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0)]:
  - @nextrush/stage-meta@1.0.0-beta.2
  - @nextrush/errors@5.0.0-beta.2
  - @nextrush/types@5.0.0-beta.2
  - @nextrush/http-codec@1.0.0-beta.2
  - @nextrush/schema@1.0.0-beta.2

## 1.2.0-beta.1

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
  - @nextrush/types@5.0.0-beta.1
  - @nextrush/http-codec@1.0.0-beta.1
  - @nextrush/schema@1.0.0-beta.1

## 1.2.0-beta.0

### Minor Changes

- Fix NextRush v5 dogfooding issues across validation, errors, and request-id/logger correlation:
  
  - **BREAKING (`@nextrush/errors`):** `ValidationError` now derives a bounded, control-char-stripped, secret-free summary message from `issues` by default (max 5 issues / 512 chars, excluding `received`), exposes `formatIssues()`, and accepts `abstract new (...args: never[]) => Error` keys in `ErrorHandlerOptions.handlers`.
  - **`@nextrush/errors`:** Add `mapError` (runs before `defaultLogger` and redacts unmapped 5xx in production), `readActiveRequestId()` / `isSafeCorrelationId()`, automatic `requestId` propagation into `errorHandler()` and `notFoundHandler()`, and optional `notFoundHandler({ message?, render? })` (double-response safe).
  - **`@nextrush/logger`:** Check validated `ctx.state[stateKey]` (default `'requestId'`) before incoming headers and generation in both `logger()` and `attachLogger()`, preventing spoofed headers from overriding `requestId({ trustIncoming: false })` without mutating `ctx.headers`. Reject dangerous `stateKey` names at construction.
  - **`@nextrush/schema`:** Add `runStandardSchemaSnapshot()` to execute pre-resolved snapshots without re-walking descriptors per request.
  - **`@nextrush/validation`:** Bump past `1.1.2`, preserve `err.message` in `toRejectedValidation()`, stop hardcoding `'Validation failed'`, and add real `arktype` conformance tests (`devDependency` only).
  - **BREAKING (`@nextrush/class`):** Use `formatValidationIssues()` in `ValidationError` and align short-circuit validation responses with `nextrush.error.v1`.
  - **`@nextrush/core`:** Let `ValidationError` own default message formatting in inline route contracts instead of hardcoding `'Validation failed'`.
  - **Companion upgrade note:** Partial upgrades across `@nextrush/types` `4.1.x -> 4.4.x` (`HttpMethod` `'QUERY'` and `@nextrush/core` structural identity) should upgrade companion packages together and replace removed `@nextrush/timer` with `@nextrush/telemetry` / `@nextrush/observe`.

### Patch Changes

- [#87](https://github.com/0xTanzim/nextRush/pull/87) [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add package-native AX-first platform intelligence (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`), offline `agent-manifest.json` + `llms.txt`/`AGENTS.md`/`errors.json` artifacts, `nextrush.error.v1` branded error contracts across all packages, always-JSON `@nextrush/dev` CLI (`nextrush.project.v1` + `stdout`-isolated loader), `agent-report.v2` `reproStub` enrichment, split `src/app.ts`/`src/index.ts` production-safe scaffolding in `create-nextrush`, and Wave 8.9 reliability/security hardening.

- [#121](https://github.com/0xTanzim/nextRush/pull/121) [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Complete the single-engine dispatch consolidation: move the unified stage/middleware executor from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath (core re-exports its public surface verbatim, and the subpath also exports `toStageIR` so compiled and standalone dispatch derive stage names identically), unify standalone `Router.routes()` and lazy `Router.match()` executors onto `CompiledMatcher` slots compiled by the shared executor with version-based snapshot invalidation, and delete the legacy router executor/dispatch twin plus the legacy application pipeline compiler (replaced by a minimal unbaked-custom-router fallback in `compile-app.ts`). Centralize `isThenable`, the canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and shared protocol symbols in the `@nextrush/types` root while preserving per-site domain error semantics. Standalone routes now skip bodyless-marked middleware on GET exactly like compiled dispatch, and a settled handler `next()` now rejects in standalone dispatch too. Calling `Router.match()` returns a lightweight `RouteMatch` (`{ handler, params, middleware, routeId, routePattern }`) without a per-match `executor` closure. The exported `HandlerEntry` type no longer carries `executor`/`directSyncHandler` fields; use `router.routes()` or `router.compileMatcher()` instead.

- [#91](https://github.com/0xTanzim/nextRush/pull/91) [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add per-package `lint` scripts wired into turbo `verify` (task depends on dependency builds for type-aware lint). Tooling-only change: no runtime code changes in any package.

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
  - @nextrush/schema@1.0.0-beta.0
  - @nextrush/stage-meta@1.0.0-beta.0

## 1.1.2

### Patch Changes

- Updated dependencies [[`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860)]:
  - @nextrush/types@4.4.0
  - @nextrush/errors@4.4.0

## 1.1.1

### Patch Changes

- Updated dependencies [[`912323b`](https://github.com/0xTanzim/nextRush/commit/912323b8a706889dbf06b6f2e2b2562fbdfacbcc), `b155646`]:
  - @nextrush/types@4.3.0
  - @nextrush/errors@4.3.0

## 1.1.0

### Minor Changes

- [#78](https://github.com/0xTanzim/nextRush/pull/78) [`4bb3dbf`](https://github.com/0xTanzim/nextRush/commit/4bb3dbf195cdc67833c598e3db1e70efa02bc93e) Thanks [@0xTanzim](https://github.com/0xTanzim)! - `validate()` exposes coerced query/params and accepts a failure status.

  ```ts
  const Query = z.object({ limit: z.coerce.number().int().min(1).default(50) });

  app.get('/items', validate({ query: Query }, { errorStatus: 422 }), (ctx) => {
    const { query } = validated(ctx); // { limit: number } — coerced
    ctx.json({ limit: query.limit });
  });
  ```

  - **Coerced query/params are no longer discarded.** They are written to `ctx.state.validated` and
    read back with the new `validated(ctx)` accessor, which returns `{}` when no `validate()` ran so a
    destructure never throws. Only targets that were configured _and_ passed appear. Nothing is written
    on failure, so the existing atomicity guarantee holds.
  - **Strict type safety and helpers.** `validated` is fully generic (`validated<{ query: MyQuery }>(ctx)`)
    and provides target-specific helpers (`validated.query<T>(ctx)`, `validated.params<T>(ctx)`, `validated.body<T>(ctx)`)
    for cast-free typing under TypeScript strict mode.
  - `ctx.query` and `ctx.params` are still left unmodified. They are declared as string maps, so writing
    a coerced number back would make the type disagree with the runtime. The coerced values live on
    `ctx.state` (which is `unknown`-valued) instead.
  - **`createValidate()` factory.** For projects where an API specification mandates `422` (or any custom status)
    across dozens of routers, `createValidate({ errorStatus: 422 })` creates a preconfigured `validate` function
    so the status option does not need to be repeated on every route.
  - **`ValidationError` accepts an optional status**, defaulting to `400`, so `new ValidationError(issues)`
    is unchanged for every existing caller. `validate(arg, { errorStatus })` threads it through.
    `ValidationError.fromField` and `fromFields` also accept optional `status`.
  - **`errorHandler({ validationErrorStatus: 422 })`** provides a global fallback in `@nextrush/errors`
    mapping default 400 validation errors to 422.
  - The error `code` stays `VALIDATION_ERROR` at any status: the code names the kind of failure, the
    status names its class. A `422` validation failure still aggregates every issue across every target.

  - **`errorStatus` is validated at construction** and must be an integer 400-499, so a typo throws a
    `RangeError` at startup instead of producing an invalid status at request time. Without this guard an
    out-of-range value reached `res.writeHead()`, whose asynchronous `ERR_HTTP_INVALID_STATUS_CODE` is an
    uncaught exception that takes the whole process down — a config typo became a remote DoS.
  - **Stacking `validate()` on one route merges** the coerced targets instead of the second call
    clobbering the first, so `validate({ params })` then `validate({ query })` keeps both.
  - **A `body` schema without a body parser now names the real cause.** Previously a request that carried
    a body but had no parser installed failed with "expected object, received undefined", which blames the
    schema. It now throws an error naming the missing `bodyParser()`; the client still receives an opaque
    5xx and the developer gets the cause in the log.
  - **A misspelled or unknown schema target is rejected at construction.** `validate({ querys: Schema })`
    used to validate _nothing_ and silently pass every request through — the worst failure mode for a
    validation middleware, because it looks like it works. Unknown keys, and targets whose value is not a
    Standard Schema, now throw a `TypeError` naming the offending key. An empty map stays a documented
    pass-through.

### Patch Changes

- Updated dependencies [[`914f2de`](https://github.com/0xTanzim/nextRush/commit/914f2de19ffbb4ff1790f5be86eadcc771bb7611), [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140), [`4bb3dbf`](https://github.com/0xTanzim/nextRush/commit/4bb3dbf195cdc67833c598e3db1e70efa02bc93e), [`73fd473`](https://github.com/0xTanzim/nextRush/commit/73fd4736234780455adf95e69cc981d52b84422b)]:
  - @nextrush/types@4.2.0
  - @nextrush/errors@4.2.0

## 1.0.3

### Patch Changes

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

- Updated dependencies [[`57d4713`](https://github.com/0xTanzim/nextRush/commit/57d4713e607d071112db9250c9e6e7984214fc15), [`9e6de5f`](https://github.com/0xTanzim/nextRush/commit/9e6de5f81b93401198138d11f6c2eaf5948502ad), [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b), [`4bdf830`](https://github.com/0xTanzim/nextRush/commit/4bdf8303cbeed3bf4351d035935c44d5110f8738), [`a701579`](https://github.com/0xTanzim/nextRush/commit/a701579e7ac52bfeab8a5d8c539e07b40661e885)]:
  - @nextrush/types@4.1.0
  - @nextrush/errors@4.1.0

## 1.0.2

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

- Updated dependencies [[`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8)]:
  - @nextrush/errors@4.0.2
  - @nextrush/types@4.0.2

## 1.0.1

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@4.0.1
  - @nextrush/errors@4.0.1

## 1.0.0

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

- Updated dependencies [[`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9)]:
  - @nextrush/errors@4.0.0
  - @nextrush/types@4.0.0

## 1.0.0-beta.1

### Patch Changes

- Consolidated patch release across all NextRush public packages.

- Updated dependencies []:
  - @nextrush/errors@4.0.0-beta.2
  - @nextrush/types@4.0.0-beta.2

## 1.0.0-beta.0

### Patch Changes

- Updated dependencies [2820a4c]
- Updated dependencies [793d596]
- Updated dependencies [838367f]
  - @nextrush/types@4.0.0-beta.0
  - @nextrush/errors@4.0.0-beta.0

## 3.1.0

### Minor Changes

- 0e2b399: Add `@nextrush/validation` — Standard Schema request validation middleware.

  Bring your own schema library (Zod, Valibot, ArkType, or any [Standard
  Schema](https://standardschema.dev) implementation) and validate `ctx.body`,
  `ctx.query`, and `ctx.params` with one function:

  ```typescript
  import { validate } from '@nextrush/validation';
  import { z } from 'zod';

  const User = z.object({ name: z.string().min(1), email: z.string().email() });

  app.post('/users', validate(User), (ctx) => {
    ctx.json(ctx.body); // validated + coerced
  });
  ```

  - `validate(schema)` validates and coerces the request body, overwriting
    `ctx.body` with the coerced value.
  - `validate({ body, query, params })` validates any combination of targets;
    `query`/`params` are validated but intentionally left unmodified so
    TypeScript's declared types are never wrong about them.
  - Every failure throws the framework's existing `ValidationError` (from
    `@nextrush/errors`), rendered by the existing `errorHandler` — no new error
    shape to learn.
  - Zero runtime dependencies.

  See the [package README](./README.md) for the
  full API and [RFC 004 — Validation](../../../docs/RFC/request-data/004-validation.md)
  for the design rationale.

- 32a0db6: Add the Route Metadata System — the framework-level foundation that lets any tool (OpenAPI, and later SDK/Postman/RPC generators) read a route's request/response shapes and documentation without duplication.
  - **`@nextrush/types`**: new `RouteDefinition` / `RouteMetadata` contracts and the `ROUTE_METADATA` contribution symbol. `StandardSchemaV1` moved here (from `@nextrush/validation`) as a shared contract.
  - **`@nextrush/router`**: new `endpoint()` metadata marker and `getRoutes(): readonly RouteDefinition[]` introspection. The router collects each route's metadata at registration by partitioning entries (functions run; pure markers contribute only) and merging contributions. Metadata lives in a side registry — the request hot path (`match()`, `HandlerEntry`, radix nodes) is byte-identical, and an interleaved A/B benchmark confirmed dispatch throughput is unchanged.
  - **`@nextrush/validation`**: `validate()` now contributes its request schemas via the protocol (non-enumerable internal marker — public API unchanged), so validated routes are documented for free.
  - **`@nextrush/controllers`**: class-based routes now contribute decorator documentation (`@Controller({ tags })`, `@Get/@Post({ description, deprecated })`) into their `RouteDefinition` via the same protocol, so controller routes appear fully documented in the spec alongside functional routes.
  - **`nextrush`**: re-exports `endpoint()` (and the `RouteDefinition` / `RouteMetadata` types) so it sits next to `createRouter` — `import { endpoint } from 'nextrush'`.

  Additive and backward-compatible: existing route registration and dispatch are unaffected.

### Patch Changes

- Updated dependencies [d7eb075]
- Updated dependencies [0e2b399]
- Updated dependencies [32a0db6]
  - @nextrush/types@3.1.0
  - @nextrush/errors@3.1.0
