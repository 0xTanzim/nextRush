# @nextrush/tenancy

Runtime-independent request-time multi-tenant data plane for NextRush: pre-auth resolution, hierarchical narrowing, strict JSON caching, admission, Class DI parity, signed cross-service propagation, and admission-bounded active-lease resource pooling. Pair with database-level isolation (e.g., PostgreSQL RLS with `FORCE ROW LEVEL SECURITY` and `NOBYPASSRLS`) for storage enforcement and your own control plane for provisioning/migrations.

## Install

```bash
bun add @nextrush/tenancy
# Optional peers, only for ./class or ./cls:
bun add @nextrush/class @nextrush/cls
```

## Quick Start

```ts
import { createApp, errorHandler } from 'nextrush';
import { defineTenancy, okTenant, subdomain, tenantNotFound } from '@nextrush/tenancy';

export const tenancy = defineTenancy()
  .from(subdomain({ rootDomain: 'example.com' }))
  .resolve(async ({ value, signal }) => {
    const row = await db.findTenant(value, { signal });
    return row ? okTenant(row.id, { plan: row.plan }) : tenantNotFound();
  })
  .cache({ ttlMs: 30_000 })
  .build();

const app = createApp();
app.use(errorHandler());
app.use(tenancy.middleware());

app.get('/whoami', (ctx) => {
  const tenant = tenancy.require(ctx);
  ctx.json({ tenantId: tenant.tenantId, plan: tenant.data.plan });
});
```

A `Tenant<TData, K>` holds `{ tenantId, path, data, region?, cell?, version? }`. `data` is validated as strict JSON (no `Date`, `Map`, `Set`, `BigInt`, getters, `NaN`/`Infinity`, sparse arrays, or cycles) and deeply frozen.

## Selectors

| Selector | Reads | Default `source` |
|---|---|---|
| `subdomain({ rootDomain, reserved?, allowNestedSubdomains?, trustProxy? })` | Label before `rootDomain` | `subdomain` |
| `customDomain({ ignoreDomains?, trustProxy? })` | Full hostname | `custom-domain` |
| `header(name?, { maxLength? })` | HTTP header (default `x-tenant-id`) | `header:<lower>` |
| `pathParam(param, { maxLength? })` | Route param | `path:<param>` |
| `pathSegment(index?, { prefix?, maxLength? })` | Path segment after `prefix` | `path:/<prefix>:<index>` or `path:<index>` |
| `customSource(name, fn)` | Custom string or `TenantRef` | `name` |

Pass multiple selectors to `.from(a, b)`. Malformed hosts, non-canonical IPs, Kelvin-sign Unicode hosts, mixed-case multi-value headers, and path traversal segments fail with `400 TENANT_INVALID_IDENTIFIER`.

## Hierarchical Narrowing and Enterprise ERP

```ts
import {
  customDomain,
  defineTenancy,
  okTenant,
  subdomain,
  tenantDenied,
  tenantNotFound,
  type InferTenant,
} from '@nextrush/tenancy';

export const erp = defineTenancy('erp')
  .from(subdomain({ rootDomain: 'erp.com', reserved: ['api'] }), customDomain())
  .scopes('holding', 'company', 'branch', 'department')
  .schema(ErpTenantSchema)
  .regions('eu')
  .cells('eu-cell-1')
  .resolve(async ({ source, value, signal }) => {
    const row = await db.findTenant(source, value, { signal });
    if (!row) return tenantNotFound();
    if (row.suspended) return tenantDenied('TENANT_SUSPENDED', 423);
    return okTenant(row.id, row.config, {
      region: row.region,
      cell: row.cell,
      version: row.rev,
    });
  })
  .resolveScope(({ tenant, kind, value, signal }) =>
    db.resolveCanonicalPath(tenant, kind, value, { signal })
  )
  .admit((tenant) =>
    tenant.data.maintenance ? tenantDenied('TENANT_MAINTENANCE', 503) : true
  )
  .cache({ ttlMs: 30_000, negativeTtlMs: 5_000, maxEntries: 5_000 })
  .cacheStore(redisStore, { onStoreError: 'bypass-to-resolve' })
  .limits({ timeoutMs: 2_000, maxInFlight: 500, coalesce: true })
  .denyMode('404')
  .skip('/health', '/webhooks/*')
  .onEvent((event) => metrics.record(event))
  .build();

export type ErpTenant = InferTenant<typeof erp>;

app.use(erp.middleware());
hrRouter.use(erp.narrow('company', 'companyId'));
hrRouter.use(erp.narrow('branch', 'branchId'));
```

- `narrow()` extends `tenant.path` monotonically, reuses the exact root `tenant.data` reference, uses a separate bounded scope LRU, and invokes the `@nextrush/auth` rebind hook if auth already ran.
- On synchronous L1 cache hits with sync or absent `admit()`, `middleware(ctx, next)` invokes `next()` directly without allocating a `Promise`.
- Coalesced lookups use ref-counted waiter cancellation: aborting one caller returns `499 TENANT_REQUEST_ABORTED`; aborting the last waiter aborts the shared `AbortController`. Hung resolvers retain their `maxInFlight` slot and emit `TENANT_RESOLVER_STALE_ABANDONED`.

## Cache Consistency Contract

External L2 stores implement `TenantStore`: `{ namespace, get(key), set(key, value, { ttlMs, tenantId }), invalidate({ namespace, tenantId? }) }`.

- L2 stores raw pre-schema JSON envelopes (`{ v: 1, tenantId, path, rawData, region?, cell?, version? }`), so transforming schemas run once in the input-to-output direction across pods.
- Targeted `invalidate(tenantId)` removes only that tenant's entries via an O(1) `byTenantId` index and never clears the negative LRU. When an L2 store is configured, `invalidate()` waits for matching in-flight pre-invalidation `set()` writes to settle before deleting from L2 and invoking `onInvalidate`.
- Call `invalidateLocal(tenantId)` on sibling pods receiving pub/sub events from `onInvalidate`.
- Call `invalidateLookup(ref)` (or `invalidateLookupLocal(ref)`) to clear a single cached selector lookup (including negative-cached `404`s during tenant onboarding) without wiping unrelated negative-cache entries.
- Use `middleware({ bypassCache: true })` for sensitive billing or suspension routes, and `load(tenantId, { minVersion })` to fail stale caches with `503 TENANT_STALE` (and write refreshed envelopes back to L2 through the pending-write fence).
- L2 `get()` and `set()` calls are bounded by `limits.timeoutMs` and `maxRecordBytes` (default `65_536` UTF-8 bytes) before `JSON.parse()`.
- `onStoreError` defaults to `'bypass-to-resolve'` (or set `'fail-closed'`). `invalidate()` store errors always throw `503 TENANT_CACHE_FAILED`.

## Class DI (`@nextrush/tenancy/class`)

```ts
import { Controller, Get, Module, UseGuard } from 'nextrush/class';
import { defineClassTenancy } from '@nextrush/tenancy/class';
import { header, okTenant } from '@nextrush/tenancy';

export const erp = defineClassTenancy('erp')
  .from(header('x-tenant-id'))
  .scopes('company', 'branch')
  .inject(DbService, ConfigService)
  .resolve((db, cfg) => ({ source, value, signal }) => db.findTenant(cfg.env, source, value, { signal }))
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
  @UseGuard(AuthGuard)
  list(@erp.CurrentTenant() tenant: ErpTenant) {
    return { tenantId: tenant.tenantId, path: tenant.path };
  }
}
```

- `erp.TENANT` uses request-scoped `ROUTE_CONTEXT` DI (zero `AsyncLocalStorage`). Use `erp.CURRENT` + `erp.clsMiddleware()` for singleton services needing CLS read-through.
- Registering an auth guard before `erp.Guard` fails at compile time with `TENANT_CONFIG_INVALID`.
- Request-scoped resolver dependencies in `.inject(...)` fail at boot with `TENANT_CONFIG_INVALID`.

## Signed Propagation (`@nextrush/tenancy/propagation`)

- `createTenantSigner({ issuer, activeKeyId, keys, ttlMs })` mints HMAC-SHA256 `v1.<kid>.<claims>.<mac>` tokens via Web Crypto (`<= 4,096 B`).
- `createTenantVerifier({ audience, allowedIssuers, keys, clockSkewMs?, allowedRegions?, replayStore? })` validates signature, issuer, audience, timestamps, region, path depth, and optional replay claims.
- `trustSigned(verifier, { header?, mode? })` defaults to verify + local `load()`. Set `mode: 'claims'` only for read-only non-billing paths. Any invalid token returns `401 TENANT_TOKEN_INVALID` with zero fallback to subsequent selectors.
- Queue workers use `packTenantEnvelope()` / `unpackTenantEnvelope()` and `tenancy.load(tenantId, { path, minVersion, actorId })` (`409 TENANT_SCOPE_MOVED`, `503 TENANT_STALE`).

## Shared Resource Pool (`createTenantResourcePool`)

```ts
import { createTenantResourcePool } from '@nextrush/tenancy';

const pools = createTenantResourcePool(erp, {
  maxEntries: 64,
  maxLiveEntries: 64, // hard cap including leased/initializing/draining (default = maxEntries)
  createTimeoutMs: 5_000,
  disposeTimeoutMs: 5_000,
  idleTtlMs: 300_000,
  onError: ({ stage, key, error }) => logger.error({ stage, key, error }),
  key: (tenant) => `${tenant.region}:${tenant.data.shard}:${tenant.version ?? 0}`,
  create: (tenant, { signal }) => createDbPool(tenant.data.shard, { signal }),
  dispose: (pool) => pool.end(),
});

await pools.use(tenant, (pool) => pool.query('SELECT 1'));
```

Evicted or invalidated entries enter `draining` and delay `dispose()` until `activeLeases === 0`. At `maxLiveEntries`, the pool drains an idle LRU victim before creating a new entry, or rejects active saturation with retryable `503 TENANT_POOL_OVERLOADED`. `tenancy.invalidate(tenantId)` automatically drains exclusively-owned entries while preserving shared multi-tenant shard pools (override with `invalidateMatch`). Failed `create()` calls are never cached. `close()` rejects new `use()` calls, aborts in-flight initializers, detaches from tenancy invalidation, and drains active leases before disposing all entries.

## Introspection (`describe()`), Rate Limiting, and Telemetry

- `tenancy.describe()` (and `handle.describe()` on `defineClassTenancy()`) returns a pre-computed, deeply frozen, secret-free JSON snapshot (`schema: 'nextrush.tenancy.v1'`) with selectors (`name` and `kind`), scopes, placement allowlists, skip pattern/predicate counts, normalized cache/L2 settings, limits, and `errorCodes`. Calling it twice returns the exact same reference with zero store credentials or closures. Handles created with `.inject(...)` require DI boot first (`TENANT_CONFIG_INVALID` if called before `handle.module()` initializes).
- `@nextrush/ax` reads `isTenancyStage()` from `@nextrush/stage-meta` (preserved across `forwardStageMeta()` and both lowered and fused `@nextrush/class` routes) to expose `tenantScoped` in `matrix()` / `ApplicationModel` / `securityHash` and flag `NR_SEC_AUTH_BEFORE_TENANCY` in `doctor()`.
- Per-tenant rate limiting: mount `tenancy.middleware()` before `rateLimit({ max: 120, window: '1m', keyGenerator: (ctx) => getTenant(ctx)?.tenantId ?? ctx.ip ?? 'unknown' })`.
- Cardinality-safe telemetry: pass `readAmbientTenant: true` to `createTelemetry()` to attach `nextrush.tenant.id`, `nextrush.tenant.region`, and `nextrush.tenant.cell` to sampled spans and `nextrush.event.v1` wide events inside `finalizeRequest()` without adding tenant labels to Prometheus metrics. Explicit `getTelemetryInternal(telemetry)?.setUserContext({ tenantId })` takes precedence without mixing ambient `region`/`cell`.

## Operational Boundary Caveats

- Data-plane only: pair with database-level RLS (`FORCE ROW LEVEL SECURITY`, `NOBYPASSRLS`) and your own control plane for provisioning and migrations.
- `load()` and `resolve()` skip `admit()`: enforce suspension/maintenance checks explicitly in queue workers and internal callers.
- Never export raw ambient tenant IDs as Prometheus metric labels.
- `@nextrush/tenancy/propagation` uses symmetric HMAC-SHA256 keys; rotate keys via `kid`.
- On Cloudflare Workers (`workerd`), set `limits: { coalesce: false }`.

## Auth Binding and Scoped Keys

- `@nextrush/auth` (`0.3.0-beta.0+`) enforces strictly one-way `ScopedGrant` containment against the active tenant path. Unscoped authenticated principals fail closed unless `allowCrossTenantAmbient: true`.
- `tenantKey(tenantIdOrTenant, namespace, key)` frames `tenantId`, optional `path`, and `namespace` by length to prevent key collisions.

## Entrypoints

- `@nextrush/tenancy`: `defineTenancy`, selectors (`subdomain`, `customDomain`, `header`, `pathParam`, `pathSegment`, `customSource`), `okTenant`, `tenantNotFound`, `tenantDenied`, `createTenantResourcePool`, `tenantKey`, `getTenant`, `requireTenant`, `TenantError`, `isTenantError`, `TENANT_CONTEXT_KEY`, types `TenancyDescription` / `TenancySelectorDescription` / `TenantErrorCode` (`tenancy.describe()` instance method)
- `@nextrush/tenancy/class`: `defineClassTenancy`, `createTenantGuard`, `CurrentTenant`
- `@nextrush/tenancy/propagation`: `createTenantSigner`, `createTenantVerifier`, `trustSigned`, `packTenantEnvelope`, `unpackTenantEnvelope`
- `@nextrush/tenancy/cls`: `createTenantClsStore`, `tenantClsMiddleware`
- `@nextrush/tenancy/testing`: `createTestTenant`, `seedTestTenant`, `createMemoryTenantStore`

## License

MIT
