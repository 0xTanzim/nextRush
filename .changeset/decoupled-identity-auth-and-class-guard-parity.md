---
'@nextrush/stage-meta': minor
'@nextrush/errors': minor
'@nextrush/class': minor
'@nextrush/auth': minor
'nextrush': minor
---

Add decoupled multi-tenant identity/auth core (`@nextrush/auth`) and `@nextrush/class` guard/AX parity (`RFC-063` / `ADR-0049`):

- `@nextrush/stage-meta`: register canonical `AUTH_CONTEXT_KEY` and `GUARD_DENY_STATUS_KEY` symbols.
- `@nextrush/errors`: add opt-in `errorHandler({ logMinStatus })` to suppress expected `4xx` error logs while preserving `5xx` diagnostics.
- `@nextrush/class`: add `@AuthPolicy()`, `@Public()` (with inheritance precedence and `CLASS_CONFLICTING_AUTH_POLICY` conflict throws), `GuardUnauthorizedError`, `StageEffects`/`SecurityCapabilities` forwarding on constructor/prototype/instance guards and telemetry-observed routes, per-guard named stages, and `401`/`403` guard denial parity across all four mirrored sites.
- `@nextrush/auth`: introduce pure L1 runtime-independent package (`sideEffects: false`) with progressive `createAuth()` (`auth.optional()`, `auth.protect()`), four separated contracts (`authenticate`/`composeProviders`, `resolveAuthority`/`validateImpersonation`, `authorize`/`validateScopeConstraints`/`buildScopedFilter`, and fail-closed `mandatoryAudit`), plus `./class`, `./cls`, `./better-auth`, `./jwks`, `./webhook`, and `./testing` subpaths.
- `nextrush`: add optional `nextrush/auth` peer subpath (`AUTH_PEER_MISSING` guard when `@nextrush/auth` is not installed).
