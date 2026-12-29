---
"@nextrush/errors": major
"@nextrush/class": major
"@nextrush/validation": minor
"@nextrush/logger": minor
"@nextrush/core": minor
---

Fix NextRush v5 dogfooding issues across validation, errors, and request-id/logger correlation:

- **BREAKING (`@nextrush/errors`):** `ValidationError` now derives a bounded, control-char-stripped, secret-free summary message from `issues` by default (max 5 issues / 512 chars, excluding `received`), exposes `formatIssues()`, and accepts `abstract new (...args: never[]) => Error` keys in `ErrorHandlerOptions.handlers`.
- **`@nextrush/errors`:** Add `mapError` (runs before `defaultLogger` and redacts unmapped 5xx in production), `readActiveRequestId()` / `isSafeCorrelationId()`, automatic `requestId` propagation into `errorHandler()` and `notFoundHandler()`, and optional `notFoundHandler({ message?, render? })` (double-response safe).
- **`@nextrush/logger`:** Check validated `ctx.state[stateKey]` (default `'requestId'`) before incoming headers and generation in both `logger()` and `attachLogger()`, preventing spoofed headers from overriding `requestId({ trustIncoming: false })` without mutating `ctx.headers`. Reject dangerous `stateKey` names at construction.
- **`@nextrush/schema`:** Add `runStandardSchemaSnapshot()` to execute pre-resolved snapshots without re-walking descriptors per request.
- **`@nextrush/validation`:** Bump past `1.1.2`, preserve `err.message` in `toRejectedValidation()`, stop hardcoding `'Validation failed'`, and add real `arktype` conformance tests (`devDependency` only).
- **BREAKING (`@nextrush/class`):** Use `formatValidationIssues()` in `ValidationError` and align short-circuit validation responses with `nextrush.error.v1`.
- **`@nextrush/core`:** Let `ValidationError` own default message formatting in inline route contracts instead of hardcoding `'Validation failed'`.
- **Companion upgrade note:** Partial upgrades across `@nextrush/types` `4.1.x -> 4.4.x` (`HttpMethod` `'QUERY'` and `@nextrush/core` structural identity) should upgrade companion packages together and replace removed `@nextrush/timer` with `@nextrush/telemetry` / `@nextrush/observe`.
