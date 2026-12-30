# @nextrush/auth

## 0.2.0-beta.1

### Minor Changes

- [#165](https://github.com/0xTanzim/nextRush/pull/165) [`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Ship Modified Shape C day-zero DX, canonical error hierarchy, audit pseudonymization, and stage-meta forwarding upgrades across auth and core packages:
  
  - `@nextrush/stage-meta`: export canonical `WEBHOOK_CONTEXT_KEY` (`Symbol.for('nextrush.auth.webhookContext')`) and extend `forwardStageMeta()` to preserve `GUARD_DENY_STATUS_KEY` and `STAGE_SECURITY_CAPABILITIES`.
  - `@nextrush/core` and `nextrush`: re-export `forwardStageMeta` for brownfield middleware wrappers.
  - `@nextrush/auth`:
    - Add `okAuth()`, `unauthenticated()`, `abstain()`, and `isAuthenticated()` helpers.
    - Add `<TRole, TPermission>` generics across `createAuth()`, providers, resolvers, evaluators, and helpers plus 2-arg `auth.protect(evaluator, options)`.
    - Return canonical `@nextrush/errors` subclasses (`UnauthorizedError`, `ForbiddenError`, `NotFoundError`, `ConflictError`, `ServiceUnavailableError`, `InternalServerError`) with `AUTH_*`/`AUTHZ_*` `.code` values and export `isAuthError(err)`.
    - Add `auditHashSalt` (synchronous pure-JS SHA-256 `redacted:<32-hex>`), `hashIdentifier`, default `'[REDACTED]'` redaction, `durationMs`, and `requestId` on `AuthAuditEvent`.
    - Reuse canonical `WEBHOOK_CONTEXT_KEY` from `@nextrush/stage-meta`.
  - `@nextrush/ax`: update `NR_SEC_BODY_BEFORE_AUTH` remediation hint to recommend mounting `auth.protect()` before body parsing.

### Patch Changes

- Updated dependencies [[`984f939`](https://github.com/0xTanzim/nextRush/commit/984f9391ab36e9896cdfe4e550af2aae577d26a0)]:
  - @nextrush/stage-meta@1.0.0-beta.2
  - @nextrush/class@2.0.0-beta.4
  - @nextrush/cls@1.0.3-beta.2
  - @nextrush/errors@5.0.0-beta.2
  - @nextrush/types@5.0.0-beta.2
  - @nextrush/http-codec@1.0.0-beta.2

## 0.1.1-beta.0

### Patch Changes

- Updated dependencies [[`0406ead`](https://github.com/0xTanzim/nextRush/commit/0406ead40548d4cc59f2b48851c1ee06f001a960), [`c45766d`](https://github.com/0xTanzim/nextRush/commit/c45766d38b7481a3cd49b4a17d9c5e3219bf07c2)]:
  - @nextrush/stage-meta@1.0.0-beta.1
  - @nextrush/errors@5.0.0-beta.1
  - @nextrush/class@2.0.0-beta.3
  - @nextrush/cls@1.0.3-beta.1
  - @nextrush/types@5.0.0-beta.1
  - @nextrush/http-codec@1.0.0-beta.1
