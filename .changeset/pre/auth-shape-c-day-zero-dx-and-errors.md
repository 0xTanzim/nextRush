---
'@nextrush/stage-meta': minor
'@nextrush/core': minor
'@nextrush/ax': patch
'@nextrush/auth': minor
'nextrush': minor
---

Ship Modified Shape C day-zero DX, canonical error hierarchy, audit pseudonymization, and stage-meta forwarding upgrades across auth and core packages:

- `@nextrush/stage-meta`: export canonical `WEBHOOK_CONTEXT_KEY` (`Symbol.for('nextrush.auth.webhookContext')`) and extend `forwardStageMeta()` to preserve `GUARD_DENY_STATUS_KEY` and `STAGE_SECURITY_CAPABILITIES`.
- `@nextrush/core` and `nextrush`: re-export `forwardStageMeta` for brownfield middleware wrappers.
- `@nextrush/auth`:
  - Add `okAuth()`, `unauthenticated()`, `abstain()`, and `isAuthenticated()` helpers.
  - Add `<TRole, TPermission>` generics across `createAuth()`, providers, resolvers, evaluators, and helpers plus 2-arg `auth.protect(evaluator, options)`.
  - Return canonical `@nextrush/errors` subclasses (`UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `ServiceUnavailableError`, `InternalServerError`) with `AUTH_*`/`AUTHZ_*` `.code` values and export `isAuthError(err)`.
  - Add `auditHashSalt` (synchronous pure-JS SHA-256 `redacted:<32-hex>`), `hashIdentifier`, default `'[REDACTED]'` redaction, `durationMs`, and `requestId` on `AuthAuditEvent`.
  - Reuse canonical `WEBHOOK_CONTEXT_KEY` from `@nextrush/stage-meta`.
- `@nextrush/ax`: update `NR_SEC_BODY_BEFORE_AUTH` remediation hint to recommend mounting `auth.protect()` before body parsing.
