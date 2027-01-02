---
name: nextrush-tenancy
description: Pre-auth multi-tenancy for NextRush (@nextrush/tenancy and nextrush/tenancy). Covers defineTenancy(), standalone selectors, describe() introspection, strict JSON freezing, sync L1 cache hits, raw-envelope L2 TenantStore, fenced invalidate(), two-stage narrow(), defineClassTenancy() with zero-ALS ROUTE_CONTEXT, @nextrush/tenancy/cls, Web Crypto HMAC propagation (./propagation), createTenantResourcePool(), AX diagnostics, opt-in ambient telemetry, and one-way @nextrush/auth binding.
---

# NextRush Tenancy Skill

Use **`@nextrush/tenancy`** (or optional umbrella subpath **`nextrush/tenancy`**) when requests must resolve their owning tenant before authentication runs: subdomain or custom-domain SaaS, header/path APIs, hierarchical ERPs, cross-service signed propagation, and lease-safe per-tenant resource pools.

Combine with [nextrush-auth](../nextrush-auth/SKILL.md) for identity verification and one-way `ScopedGrant` authorization. Full docs: `https://nextrush.dev/docs/tenancy`.

```bash
bun add @nextrush/tenancy
# Add @nextrush/auth when combining with identity & ScopedGrant authorization:
bun add @nextrush/auth
```

## Non-Negotiable Rules

1. **Pure frozen JSON in `Tenant.data`:** Never put `Date`, `Map`, `Set`, `BigInt`, getters, sparse arrays, extra non-index array keys, symbol keys, cycles, or live DB clients inside `Tenant.data`. Non-JSON values fail closed with `500 TENANT_INVALID_RECORD`. Put live clients in `createTenantResourcePool()`.
2. **One-way auth binding & anti-spoofing:** `@nextrush/auth` checks `bindingCoversPath()` strictly one-way. Unscoped principals and empty `grants: []` fail closed with `403` when an ambient tenant exists unless `allowCrossTenantAmbient: true`. When accepting tenant headers on apps that also use cookie sessions, pass `header('x-tenant-id', { forbidWhenCookiePresent: ['better-auth.', '__Secure-better-auth.'] })` (or `true`) to reject spoofed headers on browser-authenticated requests (`403 TENANT_AUTH_MISMATCH`).
3. **Never copy client hints into SQL:** Use `tenant.tenantId` and `tenant.path` for RLS (`SELECT set_config('app.tenant_id', $1, true)`) and `tenantKey(tenant, namespace, key)` for cache/rate-limit keys.
4. **Zero fallback on signed tokens:** Invalid, expired, missing-`jti` (with `replayStore`), or missing-`data` (`mode: 'claims'`) tokens return `401 TENANT_TOKEN_INVALID` and never fall back to subsequent selectors.
5. **Runtime honesty:** Verified on Bun `1.5.0`, Node `>= 24` (`v26.15.1`), and Deno `2.9.9`. Cloudflare Workers (`workerd`), Edge, Lambda, and real multi-process Redis are `UNMEASURED`. Use `coalesce: false` on Workers when requests cannot safely share upstream abort lifetimes.

## Functional Golden Path (`nextrush`)

```typescript
import { createApp, errorHandler } from 'nextrush';
import {
  customDomain,
  defineTenancy,
  okTenant,
  subdomain,
  tenantDenied,
  tenantKey,
  tenantNotFound,
} from '@nextrush/tenancy';

export const tenancy = defineTenancy('app')
  .from(subdomain({ rootDomain: 'example.com' }), customDomain({ ignoreDomains: ['example.com'] }))
  .cache({
    ttlMs: 30_000,
    negativeTtlMs: 5_000,
    onInvalidate: (tenantId) => redisPub.publish('tenant:invalidate', tenantId ?? '*'),
  })
  .cacheStore(redisTenantStore, { onStoreError: 'bypass-to-resolve' })
  .limits({ timeoutMs: 2_000 })
  .denyMode('404')
  .skip('/health')
  .resolve(async ({ source, value, signal }) => {
    const row = await db.findTenant(source, value, { signal });
    if (!row) return tenantNotFound();
    if (row.suspended) return tenantDenied('TENANT_SUSPENDED', 423);
    return okTenant(row.id, { plan: row.plan }, { version: row.version });
  })
  .build();

const app = createApp();
app.use(errorHandler());
app.use(tenancy.middleware());

app.get('/whoami', (ctx) => {
  const tenant = tenancy.require(ctx);
  ctx.json({ tenantId: tenant.tenantId, plan: tenant.data.plan, key: tenantKey(tenant, 'cache', 'home') });
});
```

## Class-Based Golden Path (`nextrush/class`)

```typescript
import { Controller, Get, Module, UseGuard } from 'nextrush/class';
import { header } from '@nextrush/tenancy';
import { defineClassTenancy } from '@nextrush/tenancy/class';

export const erp = defineClassTenancy('erp')
  .from(header('x-tenant-id'))
  .scopes('company', 'branch')
  .inject(DbService)
  .resolve((db) => ({ value, signal }) => db.findTenant(value, { signal }))
  .resolveScope((db) => ({ tenant, kind, value }) => db.resolveScope(tenant, kind, value))
  .build();

@Module({ imports: [DatabaseModule, erp.module({ imports: [DatabaseModule] })] })
export class AppModule {}

@Controller('/companies/:companyId')
@UseGuard(erp.Guard)
@erp.Narrow('company', 'companyId')
export class PayrollController {
  @Get('/branches/:branchId/runs')
  @erp.Narrow('branch', 'branchId')
  list(@erp.CurrentTenant() tenant: ReturnType<typeof erp.require>) {
    return { tenantId: tenant.tenantId, path: tenant.path };
  }

  @Get('/health')
  @erp.Skip()
  health() {
    return { ok: true };
  }
}
```

- `erp.TENANT` is request-scoped via `ROUTE_CONTEXT` (zero ALS). Injecting it into a singleton fails boot via `TenancyScopeValidator`.
- Route compilation throws `TENANT_CONFIG_INVALID` if an auth guard precedes a `TENANCY_STAGE_KEY` guard.
- Use `@nextrush/tenancy/cls` (`createTenantClsStore`, `tenantClsMiddleware`) only when Node/Bun/Deno singletons need ambient access.

## Caching, Fenced Invalidation, Propagation & Pools

- **Sync L1 fast path:** L1 hit with absent/sync `admit()` returns `undefined` directly (zero `Promise`).
- **Fenced `invalidate(tenantId?)`:** bumps `generation`, clears `inFlight`, evicts only `tenantId` from L1 via O(1) `byTenantId` (preserving negative LRU entries), drains matching in-flight pre-invalidation L2 `set()` writes (`writeGen < cutoff`), calls `store.invalidate()`, then calls `onInvalidate(tenantId)`. Sibling pods call `tenancy.invalidateLocal(tenantId)`.
- **Sensitive routes:** pass `middleware({ bypassCache: true })` or call `load(tenantId, { minVersion })` (`503 TENANT_STALE` if unmet).
- **Introspection (`describe()`):** `tenancy.describe()` (and `handle.describe()` on `defineClassTenancy()`) returns a pre-computed, deeply frozen, secret-free JSON snapshot (`schema: 'nextrush.tenancy.v1'`) built once in `.build()`. Handles created with `.inject(...)` require DI boot first (`TENANT_CONFIG_INVALID` if called before `handle.module()` initializes).
- **AX diagnostics (`@nextrush/ax`):** `isTenancyStage()` from `@nextrush/stage-meta` (preserved across `forwardStageMeta()` and both lowered `StageKind.GUARD` and fused `StageKind.HANDLER` Class routes) drives `matrix().summary.tenantScoped`, `matrix().rows[].tenantScoped`, `securityHash`, and `doctor()` rule `NR_SEC_AUTH_BEFORE_TENANCY` (warning default, error under `strict: true`).
- **Rate limiting & telemetry:** mount `tenancy.middleware()` before `rateLimit({ max: 120, window: '1m', keyGenerator: (ctx) => getTenant(ctx)?.tenantId ?? ctx.ip ?? 'unknown' })`. Pass `readAmbientTenant: true` to `createTelemetry()` to attach `nextrush.tenant.{id,region,cell}` to sampled spans and `nextrush.event.v1` wide events inside `finalizeRequest()` with zero Prometheus metric labels; explicit `getTelemetryInternal(telemetry)?.setUserContext({ tenantId })` takes precedence without mixing ambient `region`/`cell`.
- **Propagation (`@nextrush/tenancy/propagation`):** `createTenantSigner`, `createTenantVerifier`, `trustSigned` (defaults to `mode: 'load'`; opt-in `mode: 'claims'` requires `data`), `packTenantEnvelope`, `unpackTenantEnvelope`. `sign()` emits UUID `jti` by default; `verify()` requires `jti` when `replayStore` is set. Region/cell mismatch returns `421` (or `404` under `denyMode: '404'`).
- **Resource pools:** `createTenantResourcePool(tenancy, { key, create, dispose, maxEntries? })` coalesces cold `create()` calls and delays `dispose()` until `activeLeases === 0`.
- **Testing (`@nextrush/tenancy/testing`):** `createTestTenant`, `seedTestTenant`, `createMemoryTenantStore`.
- **Operational caveats:** data-plane only (pair with database RLS + control plane); `load()`/`resolve()` skip `admit()`; HMAC keys are symmetric shared secrets (rotate via `kid`); set `limits: { coalesce: false }` on `workerd`.

## Key Error Codes

| Code | Status | Meaning |
|---|---|---|
| `TENANT_INVALID_IDENTIFIER` | 400 | Malformed subdomain, non-canonical IP host, conflicting header, or path traversal |
| `TENANT_TOKEN_INVALID` | 401 | Invalid/expired signed token, missing `jti` (with `replayStore`), or missing `data` (claims mode) |
| `TENANT_AUTH_MISMATCH` | 403 | Authenticated principal scope or grants do not cover ambient tenant |
| `TENANT_NOT_FOUND` | 404 | Unknown tenant or masked denial (`denyMode: '404'`) |
| `TENANT_SCOPE_MOVED` | 409 | `load({ path })` could not reproduce canonical path |
| `TENANT_WRONG_REGION` / `TENANT_WRONG_CELL` | 421 | Residency or cell mismatch (masked to `404` under `denyMode: '404'`) |
| `TENANT_CONFIG_INVALID` | 500 | Invalid config or auth guard placed before `TENANCY_STAGE_KEY` guard |
| `TENANT_INVALID_RECORD` | 500 | Non-JSON `Tenant.data` or invalid path returned by resolver |
| `TENANT_CACHE_FAILED` | 503 | `store.invalidate()` failed or `fail-closed` L2 `get()`/`set()` failed |
| `TENANT_STALE` | 503 | Origin reload stayed below `load({ minVersion })` |
