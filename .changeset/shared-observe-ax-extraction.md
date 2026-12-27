---
'@nextrush/types': minor
'@nextrush/core': major
'@nextrush/telemetry': major
'nextrush': major
---

Extract portable stage helpers into `@nextrush/stage` (and metadata tagging into `@nextrush/stage-meta`), Agent Experience into `@nextrush/ax`, and the observability meta-API into `@nextrush/observe` (first publish via package.json version; not listed here because they have no npm baseline yet).

**Breaking:**
- Import AX from `@nextrush/ax` or `nextrush/ax` — `@nextrush/core/ax` is removed (no shim).
- Import `observe()` from `@nextrush/observe` — it is no longer exported from `@nextrush/telemetry`.
- Import the stage executor from `@nextrush/stage/exec` (or continue using `@nextrush/core` re-exports). `@nextrush/types/executor` is removed; `@nextrush/types` stays tokens/types-only.
