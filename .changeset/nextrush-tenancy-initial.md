---
"@nextrush/tenancy": minor
"@nextrush/types": minor
"@nextrush/stage-meta": minor
"@nextrush/auth": minor
"@nextrush/class": patch
"nextrush": minor
---

Implement the Day-Zero multi-tenant architecture (`RFC-064` v1.1) across `@nextrush/types`, `@nextrush/stage-meta`, `@nextrush/auth` (`0.3.0-beta.0` clean-break), `@nextrush/class`, `@nextrush/tenancy`, and the optional `nextrush/tenancy` umbrella subpath:

- `@nextrush/tenancy` (`0.1.0-beta.1` initial): stutter-free `defineTenancy()` builder with standalone selectors (`subdomain`, `customDomain`, `header`, `pathParam`, `pathSegment`, `customSource`), result helpers (`okTenant`, `tenantNotFound`, `tenantDenied`), strict JSON freeze, synchronous L1 fast path (`middleware()` returns `undefined` on sync hit + sync `admit`), ref-counted coalesced cancellation with honest `maxInFlight` tracking, two-stage monotonic `narrow()`, O(1) `byTenantId` L1 cache preserving negative LRU entries, raw-envelope L2 `TenantStore` (`onStoreError`, `onInvalidate`, `invalidateLocal`, `bypassCache`, `minVersion`), scoped `tenantKey()`, `createTenantResourcePool()` with active-lease eviction protection, Web Crypto HMAC-SHA256 `@nextrush/tenancy/propagation` (`createTenantSigner`, `createTenantVerifier`, `trustSigned`, queue envelopes), `defineClassTenancy()` (`./class`, zero-ALS `ROUTE_CONTEXT` DI + `@Narrow`/`@Skip`/`@Optional` + `/cls` bridge), and `./testing` (`createTestTenant`, `seedTestTenant`, `createMemoryTenantStore`).
- `@nextrush/types`: strict JSON `Tenant<TData, K>` (`region?`, `cell?`, `version?`; removes `source` and `TenantContext` alias) and `ScopedGrant<TRole, TPermission, K>`.
- `@nextrush/stage-meta`: export `MAX_TENANT_ID_LENGTH`, `MAX_SCOPE_DEPTH`, `TENANCY_STAGE_KEY`, `AUTH_REBIND_HOOK_KEY`, `ALLOW_CROSS_TENANT_AMBIENT_KEY`, and strictly one-way `bindingCoversPath()`. Remove `isLegacyCompatible()` and two-way `isPrefixCompatible()`. Reject inherited legacy keys (`orgId`, `branchId`, `workspaceId`).
- `@nextrush/auth` (**pre-1.0 clean-break `0.2.x -> 0.3.0-beta.0`**):
  - Removed `orgId`, `branchId`, and `workspaceId` from `TenantScope`; migrate to `path: ScopeNode[]`.
  - Replaced multi-tenant flat `roles`/`permissions` with `grants: readonly ScopedGrant[]` (`<= 256` cap; forbids mixing top-level `roles`/`permissions` with `grants`). Single-tenant apps without `@nextrush/tenancy` continue using top-level `roles`/`permissions`.
  - Unscoped authenticated principals now fail closed (`403 AUTHZ_SCOPE_DENIED` / masked `404`) when an ambient tenant is present unless `allowCrossTenantAmbient: true`.
  - Added `grantedScopes(auth, filter?)`, `AUTH_REBIND_HOOK_KEY` synchronous rebind on `narrow()`, symmetric `ALLOW_CROSS_TENANT_AMBIENT_KEY`, and `scopeClaims` mapping in JWKS claim mappers.
- `@nextrush/class`: widen `@UseMiddleware` to accept `MiddlewareFn | Middleware` and reject auth guards registered ahead of `TENANCY_STAGE_KEY` guards at compile time with `TENANT_CONFIG_INVALID`.
- `nextrush`: re-export the Day-Zero `@nextrush/tenancy` root API from the optional `nextrush/tenancy` peer subpath (`0 B` core impact).
