---
"@nextrush/tenancy": minor
"@nextrush/auth": patch
"@nextrush/class": minor
"@nextrush/testing": minor
"@nextrush/schedule": patch
---

Harden `@nextrush/tenancy` Phase 1 and close cross-package composition gaps:

- **`@nextrush/tenancy`:** Enforce hard `maxLiveEntries` admission cap (`503 TENANT_POOL_OVERLOADED`) with awaited idle-victim drain, add `createTimeoutMs`/`disposeTimeoutMs`/`idleTtlMs`/`onError`/`invalidateMatch`, abort in-flight initializers on `close()`, and auto-drain exclusively-owned pools on `tenancy.invalidate(tenantId)` / `invalidateLocal(tenantId)`. Bound L2 `TenantStore` `get()`/`set()` by `limits.timeoutMs` and `maxRecordBytes` (`65_536` UTF-8 bytes) before `JSON.parse()`, refresh L2 on `load({ minVersion })` through the pending-write fence, add `invalidateLookup(ref)` / `invalidateLookupLocal(ref)`, guard `cache.clock()` with `Number.isFinite()`, coalesce and backpressure `narrow()` with a zero-Promise sync L1 fast path, and preserve scope-kind generic `K` on `TenantClsStore<TData, K>`.
- **`@nextrush/class`:** Propagate `GUARD_DENY_STATUS_KEY = 404` (`GuardNotFoundError` / `DEFAULT_NOT_FOUND_BODY`) across direct, async, composed, and telemetry-observed guard execution paths.
- **`@nextrush/auth`:** Forward `overrides.grants` in `createTestAuthContext()`.
- **`@nextrush/testing`:** Add `imports?: readonly ModuleInput[]` to `TestModuleConfig` with `.override()` precedence over imported module providers.
- **`@nextrush/schedule`:** Add optional `path`, `version`, `region`, and `cell` fields to `ScheduleTenant` for direct structural compatibility with L1 `Tenant`.
