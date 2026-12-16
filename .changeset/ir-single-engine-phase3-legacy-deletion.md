---
"@nextrush/types": minor
"@nextrush/router": minor
"@nextrush/core": patch
"@nextrush/errors": patch
"@nextrush/di": patch
"@nextrush/telemetry": patch
"@nextrush/class": patch
"@nextrush/runtime": patch
"@nextrush/adapter-node": patch
"@nextrush/validation": patch
"@nextrush/compression": patch
"@nextrush/body-parser": patch
---

Complete the single-engine dispatch consolidation: move the unified stage/middleware executor from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath (core re-exports its public surface verbatim, and the subpath also exports `toStageIR` so compiled and standalone dispatch derive stage names identically), unify standalone `Router.routes()` and lazy `Router.match()` executors onto `CompiledMatcher` slots compiled by the shared executor with version-based snapshot invalidation, and delete the legacy router executor/dispatch twin plus the legacy application pipeline compiler (replaced by a minimal unbaked-custom-router fallback in `compile-app.ts`). Centralize `isThenable`, the canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and shared protocol symbols in the `@nextrush/types` root while preserving per-site domain error semantics. Standalone routes now skip bodyless-marked middleware on GET exactly like compiled dispatch, and a settled handler `next()` now rejects in standalone dispatch too. Calling `Router.match().executor` directly now behaves exactly like `routes()` dispatch for that route (mount-prefixed path stripping and current router middleware included). The exported `HandlerEntry` type no longer carries `executor`/`directSyncHandler` fields; use `RouteMatch.executor` or `routes()` instead.
