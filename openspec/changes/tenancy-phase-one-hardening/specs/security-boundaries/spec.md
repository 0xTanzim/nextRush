## MODIFIED Requirements

### Requirement: `@nextrush/class` guards propagate security metadata and enforce 401/403 parity across all paths
`@nextrush/class` guard compilation SHALL propagate `StageEffects` and `SecurityCapabilities` from constructors, `prototype.canActivate`, and instances across singleton, request-scoped, lowered, and non-lowered paths. Returning `false` SHALL emit `401` (`GuardUnauthorizedError`) for `ENFORCES_AUTHN`-only or `[GUARD_DENY_STATUS_KEY] = 401` guards, `404` (`GuardNotFoundError`) for `[GUARD_DENY_STATUS_KEY] = 404`, and `403` (`GuardForbiddenError`) otherwise across all four execution paths.

#### Scenario: Request-scoped AuthN class guard and webhook capability guard behave identically across unobserved and telemetry-observed paths
- **GIVEN** a request-scoped `CanActivate` class tagged on its constructor with `StageEffects.ENFORCES_AUTHN` returning `false`, and a route with a guard tagged `['webhook-hmac']` alongside an interceptor (`!lowerToStageIr`)
- **WHEN** both routes execute with and without telemetry observation enabled
- **THEN** the AuthN-only guard SHALL return HTTP `401` on all four execution paths (`direct`, `async`, `composed`, `telemetry-observed`), and the compiled route IR SHALL expose both `ENFORCES_AUTHN` and `webhook-hmac` to `@nextrush/ax`

#### Scenario: Masked tenancy guard (`GUARD_DENY_STATUS_KEY = 404`) returning `false` emits uniform `404` envelope across all four class execution paths
- **GIVEN** a controller guard tagged with `[GUARD_DENY_STATUS_KEY] = 404` (such as `TenancyGuard` configured with `denyMode('404')`) returning `false` synchronously and asynchronously on routes with and without interceptors or telemetry observation
- **WHEN** requests execute through all four class dispatch paths (`direct`, `async`, `composed`, `telemetry-observed`)
- **THEN** every path SHALL emit HTTP `404` with the canonical `nextrush.error.v1` `NOT_FOUND` envelope (`GuardNotFoundError` when an exception filter catches it, or `DEFAULT_NOT_FOUND_BODY` when short-circuited), never downgrading `404` to `403`

## ADDED Requirements

### Requirement: Tenant resource pools enforce hard live-entry admission, lifecycle timeouts, shutdown abort, and safe invalidation drain
`createTenantResourcePool()` SHALL bound total live resources (`entries` + `draining`) by `maxLiveEntries` (default `maxEntries`), awaiting idle LRU victim disposal before rejecting active saturation with `503 TENANT_POOL_OVERLOADED`. It SHALL support `createTimeoutMs`, `disposeTimeoutMs`, `idleTtlMs`, `onError`, and `invalidateMatch`, abort active initializers on `close()`, dispose late-created resources, and auto-drain exclusively-owned entries on `Tenancy` invalidation.

#### Scenario: Concurrent tenant burst respects hard `maxLiveEntries` cap, awaits idle victim disposal, and rejects active saturation with `503 TENANT_POOL_OVERLOADED`
- **GIVEN** `createTenantResourcePool(tenancy, { maxEntries: 2, key: (t) => t.tenantId, create, dispose })` where `maxLiveEntries` defaults to `2`
- **WHEN** (a) Tenants A and B hold active leases in `use()` and Tenant C concurrently calls `use()`, (b) Tenant A finishes its lease (becoming idle) and Tenant C retries `use()` while `dispose` is async, and (c) 10 concurrent cold misses for distinct tenants arrive while 2 entries are initializing
- **THEN** in (a) Tenant C rejects immediately with `503 TENANT_POOL_OVERLOADED` without invoking `create()` for C; in (b) Tenant A's idle entry is evicted and disposed before C's `create()` runs so peak live resources never exceed `2`; and in (c) at most `2` `create()` calls run concurrently while the remaining 8 callers reject with `503 TENANT_POOL_OVERLOADED`

#### Scenario: `close()` aborts hung initializers, bounds hung disposers via `disposeTimeoutMs`, reports errors via `onError`, and disposes late-resolving resources
- **GIVEN** a resource pool configured with `createTimeoutMs: 50`, `disposeTimeoutMs: 50`, and an `onError` callback
- **WHEN** (a) Tenant A's `create()` ignores `signal` and stays pending until 100 ms, (b) Tenant B's active entry has a `dispose()` that hangs past 50 ms (or throws an error), and (c) `pool.close()` is called while both are in flight
- **THEN** `close()` immediately aborts Tenant A's `initController.signal`, resolves within bounded timeout rather than deadlocking, invokes `onError` with the timeout/dispose failures, and when Tenant A's late `create()` resolves at 100 ms the pool invokes `dispose()` on that late resource immediately so zero handles leak

#### Scenario: `tenancy.invalidate(tenantId)` drains exclusively-owned pools without thrashing shared multi-tenant shard pools and detaches cleanly on `pool.close()`
- **GIVEN** a `Tenancy` instance wired to two pools: Pool 1 keyed per tenant (`t.tenantId`) and Pool 2 keyed by shared shard (`t.data.shard`), where Tenant A and Tenant B both used `shard-1` in Pool 2 and Tenant A used `tenant-a` in Pool 1
- **WHEN** `tenancy.invalidate('tenant-a')` (or `tenancy.invalidateLocal('tenant-a')`) is called, followed later by `pool1.close()` and another `tenancy.invalidate('tenant-a')`
- **THEN** Pool 1 drains and disposes `tenant-a` automatically once its leases drop to `0`, Pool 2 leaves `shard-1` active because multiple tenants share it (unless `invalidateMatch('tenant-a', 'shard-1')` explicitly returns `true`), full `tenancy.invalidate()` drains both pools, and after `pool1.close()` the tenancy holds no strong reference to the closed pool

#### Scenario: Idle TTL drains unused pool entries without blocking process exit and cancels when re-acquired
- **GIVEN** a pool configured with `idleTtlMs: 40`
- **WHEN** Tenant A completes `use()` and stays idle for 50 ms while Tenant B completes `use()` and is re-acquired at 20 ms before its idle timer fires
- **THEN** Tenant A's entry is evicted and disposed after the idle TTL elapses, Tenant B's timer is canceled on re-acquire so Tenant B is NOT evicted while active, and any scheduled idle timer is cleared on `pool.close()`

### Requirement: Tenant L2 cache I/O is deadline-bounded, byte-capped, finite-clock guarded, and version-refreshed across pods
L2 `TenantStore` `get()`/`set()` calls SHALL be bounded by `limits.timeoutMs` and `maxRecordBytes` (`65_536` UTF-8 bytes default) before `JSON.parse()`. `load(tenantId, { minVersion })` SHALL write refreshed envelopes back to L2 through the pending-write fence. `Tenancy` SHALL expose `invalidateLookup(ref)` / `invalidateLookupLocal(ref)` to clear one lookup key without wiping the negative LRU, and `cache.clock()` SHALL fail closed on non-finite timestamps.

#### Scenario: `load({ minVersion })` refreshes L2 for sibling pods while concurrent `invalidate()` still wins the write fence
- **GIVEN** Pod A and Pod B sharing an L2 `TenantStore` containing tenant `acme` at `version: 3`, while the origin DB now holds `version: 4`
- **WHEN** (a) Pod A calls `load('acme', { minVersion: 4 })` and Pod B subsequently calls `load('acme')`, and (b) during a second `minVersion: 5` reload whose L2 `set()` is paused in flight, `tenancy.invalidate('acme')` is called
- **THEN** in (a) Pod A refreshes origin (`v4`), writes `v4` back to L2, and Pod B reads `v4` from L2 without hitting origin; in (b) `invalidate('acme')` waits for the pre-invalidation L2 write to settle (bounded by `timeoutMs`) and then deletes `acme` from L2 so stale data is never resurrected

#### Scenario: Hung or oversized L2 `TenantStore` responses fail safely according to `onStoreError` before `JSON.parse()`
- **GIVEN** two tenancy instances with `limits({ timeoutMs: 40 })` and `cacheStore(store, { maxRecordBytes: 1024, onStoreError })` — Instance A with `'bypass-to-resolve'` and Instance B with `'fail-closed'`
- **WHEN** (a) `store.get()` never resolves (or caller `AbortSignal` aborts at 10 ms), (b) `store.get()` returns a 10 KiB string, and (c) `store.set()` hangs during `invalidate()`
- **THEN** in (a) both instances abort within ~40 ms (or immediately on caller abort with `499`), Instance A falls back to origin while Instance B throws `503 TENANT_CACHE_FAILED`; in (b) the 10 KiB string is rejected before `JSON.parse()` runs, emitting a store error event and obeying `onStoreError`; and in (c) `store.set()` times out cleanly so `drainWrites()` never hangs `invalidate()`

#### Scenario: `invalidateLookup(ref)` clears a newly provisioned subdomain's negative cache entry without wiping DDoS negative cache entries
- **GIVEN** a tenancy with `cache({ ttlMs: 30_000, negativeTtlMs: 10_000 })` holding 200 unknown subdomains in its negative LRU plus a cached `404` for `{ source: 'subdomain', value: 'shop-new' }`
- **WHEN** `shop-new` is provisioned in origin and the app calls `tenancy.invalidateLookup({ source: 'subdomain', value: 'shop-new' })`
- **THEN** the very next request for `shop-new` bypasses the cleared negative entry and resolves `200`, while all 200 unrelated unknown subdomains remain negatively cached with zero origin calls

#### Scenario: Non-finite `cache.clock()` fails closed instead of making cached entries immortal
- **GIVEN** a tenancy configured with `cache({ ttlMs: 30_000, clock })` where `clock()` returns `Number.NaN` or `Number.POSITIVE_INFINITY`
- **WHEN** a request reads or writes L1 positive, negative, or scope caches
- **THEN** cached entries are treated as expired/uncacheable rather than staying valid indefinitely, and requests fall through to live resolution

### Requirement: Route-level scope narrowing coalesces concurrent cold lookups, honors shared `maxInFlight` backpressure, and preserves the sync L1 fast path
On an L1 scope-cache hit with sync or absent `admit()`, `tenancy.narrow(...)(ctx, next)` SHALL return `next()` directly without allocating a `Promise`. Cold `resolveScope()` misses SHALL coalesce per scope key when `limits.coalesce` is `true`, share the coordinator's `maxInFlight` cap (`503 TENANT_RESOLVER_OVERLOADED`), honor ref-counted waiter cancellation, and emit `TENANT_RESOLVER_STALE_ABANDONED` if hung.

#### Scenario: Concurrent cold `narrow()` misses coalesce into one `resolveScope()` call, enforce `maxInFlight`, and preserve zero-Promise sync L1 hits
- **GIVEN** an ERP tenancy with `.scopes('company', 'branch')`, `.cache({ ttlMs: 30_000 })`, `.limits({ timeoutMs: 200, maxInFlight: 2, coalesce: true })`, and synchronous `admit()`
- **WHEN** (a) 20 concurrent requests hit cold `/companies/c1/branches/b1` and 1 caller aborts early, (b) 3 distinct cold branch lookups arrive simultaneously exceeding `maxInFlight: 2`, and (c) after cache warm-up, a subsequent request invokes `narrow('branch', 'branchId')(ctx, () => undefined)`
- **THEN** in (a) `resolveScope()` executes exactly once, the aborted caller rejects with `499 TENANT_REQUEST_ABORTED`, and the remaining 19 succeed; in (b) the 3rd distinct lookup rejects immediately with `503 TENANT_RESOLVER_OVERLOADED`; and in (c) `narrow()` returns `undefined` (not a `Promise`/thenable) while applying `admit()`, auth rebind, and narrowed tenant storage
