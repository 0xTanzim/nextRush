# Design: Tenancy Phase 1 Hardening & Cross-Package Composition Fixes

## Context

This design resolves the ten verified framework-level defects identified in `proposal.md` on `HEAD 70a53e0ba` across five existing Layer 3 packages (`@nextrush/tenancy`, `@nextrush/auth`, `@nextrush/class`, `@nextrush/testing`, `@nextrush/extensions/schedule`). It preserves `ADR-0050` five-layer downward-only boundaries, zero `node:*` imports in portable L1–L3 bundles, and `RFC-064` non-goals (`NG1`–`NG5`: no ORM, no bundled Redis/DB drivers, no SaaS control plane).

---

## Goals / Non-Goals

**Goals:**
- Enforce hard live-resource admission caps, timeouts, shutdown abort, idle TTL, and safe tenant-invalidation drain inside `createTenantResourcePool()`.
- Bound L2 `TenantStore` latency and payload bytes, fix `load({ minVersion })` L2 write-back through the existing invalidation fence, add targeted `invalidateLookup(ref)` for negative-cache onboarding, and guard `cache.clock()` against non-finite values.
- Bring `narrow()` / `resolveScopePath()` to parity with root `enter()` / `lookup()`: sync zero-Promise L1 scope-cache fast path + coalesced cold lookups sharing `maxInFlight` and ref-counted cancellation.
- Close four cross-package composition gaps (`createTestAuthContext` grants, `createTestModule` `imports`, `@nextrush/class` `GUARD_DENY_STATUS_KEY = 404` across all 4 execution paths, `TenantClsStore<TData, K>`, and `ScheduleTenant` structural fields).

**Non-Goals:**
- Creating new workspace packages (`@nextrush/tenancy-redis`, `@nextrush/tenancy-postgres`, `@nextrush/tenant-management`).
- Phase 2 AX introspection (`tenancy.describe()`, `@nextrush/ax` tenancy rules) or `@nextrush/telemetry` ambient bridge.
- Phase 3 live `workerd`, multi-process Redis, or live PostgreSQL RLS conformance infrastructure.

---

## Execution Path Traces & Architecture

### 1. Hardened `createTenantResourcePool()` (`packages/identity/tenancy/src/pool.ts`)

**Execution path:**
```text
pool.use(tenant, fn, { signal })
  ├─ closed check -> throw TENANT_POOL_CLOSED (503)
  ├─ signal?.aborted check -> throw AbortError
  ├─ poolKey = options.key(tenant)
  ├─ HIT in entries:
  │    ├─ cancel idleTimer if scheduled
  │    ├─ refresh LRU order (delete + set)
  │    ├─ entry.tenantIds.add(tenant.tenantId)
  │    └─ acquire lease (activeLeases++) -> awaitEntryReady -> fn(resource) -> finally releaseLease
  └─ MISS in entries:
       ├─ Capacity gate (while entries.size + draining.size >= maxLiveEntries):
       │    ├─ find oldest idle entry in entries (activeLeases === 0 && waitingCount === 0)
       │    ├─ if none -> throw 503 TENANT_POOL_OVERLOADED (retryable: true)
       │    └─ await waitFor(drainEntry(victim), signal)  // frees live slot BEFORE createEntry()
       │       (re-check closed + entries.get(poolKey) after await in case concurrent caller created it!)
       ├─ createEntry(poolKey, tenant) with initController + optional createTimeoutMs timer
       │    ├─ on createTimeoutMs: drainEntry(entry) + initController.abort(err) + onError({ stage: 'create', ... })
       │    ├─ if late create() resolves after drain/timeout: invoke disposeEntry(entry) immediately!
       │    └─ on create() reject: delete from entries, mark disposed, resolve drain, reject waiters
       └─ acquire lease -> awaitEntryReady -> fn(resource) -> finally releaseLease
            └─ releaseLease:
                 ├─ activeLeases--
                 ├─ if draining && activeLeases === 0 && resourceReady -> disposeEntry(entry)
                 ├─ else if activeLeases === 0 && waitingCount === 0:
                 │    ├─ schedule idleTtlMs timer (.unref?.()) if configured
                 │    └─ evictIfNeeded() (idle LRU target maxEntries)
```

**Key invariants & subtle races solved:**
1. **Re-check after awaiting idle-victim drain:** While Caller A awaits `drainEntry(victim)` to free a live slot for `poolKey`, Caller B might arrive for the same `poolKey` (or `pool.close()` might fire, or another caller might grab the freed slot). Wrapping the capacity check in a `while (entries.size + draining.size >= maxLiveEntries)` loop and re-checking `if (closed)` + `entries.get(poolKey)` after every `await` eliminates TOCTOU slot overshoot and duplicate creation.
2. **Disposal timeout (`disposeTimeoutMs`):** `disposeEntry(entry)` races `options.dispose(resource, key)` against `disposeTimeoutMs` (when configured). On timeout (or error), `disposeEntry` removes `entry` from `draining`, invokes `entry.resolveDrain?.()`, and calls `options.onError?.({ stage: 'dispose', key, error })` inside a `try/catch` (never letting `onError` crash teardown). If the hung `dispose()` eventually rejects later, `.catch(ignore)` prevents unhandled rejections.
3. **`close()` shutdown safety:** `close()` sets `closed = true`, clears every `idleTimer`, calls `entry.initController.abort(poolClosedError())` for every initializing entry, drains every active entry, and awaits all `drainPromise`s (each bounded by `disposeTimeoutMs` / `createTimeoutMs` when set). It also unsubscribes from the tenancy invalidation registry (`WeakMap<Tenancy, Set<InvalidateListener>>`) so closed pools are garbage-collectible immediately.
4. **Safe `_tenancy` invalidation subscription:** `pipeline.ts` registers a `WeakMap<Tenancy, Set<(tenantId: string | undefined) => void>>` (`POOL_INVALIDATE_LISTENERS` in `context.ts` or `isolation.ts`). On both `tenancy.invalidate(tenantId)` and `tenancy.invalidateLocal(tenantId)`, listeners fire synchronously (never throwing out of `invalidate()`). Inside `pool.ts`:
   - If `tenantId === undefined`: drain all entries.
   - If `tenantId !== undefined`: for each entry, drain iff `options.invalidateMatch !== undefined ? options.invalidateMatch(tenantId, entry.key) : (entry.tenantIds.size === 1 && entry.tenantIds.has(tenantId))`.
   - **Why exclusive-owner default:** Per-tenant pools (`key: (t) => t.tenantId`) auto-drain safely; multi-tenant shared shard pools (`key: (t) => t.data.shard`) with >1 tenant never thrash healthy sibling tenants unless explicitly matched by `invalidateMatch`.
5. **Option validation (fail-fast at construction):**
   - `maxEntries`: positive safe integer (default `64`).
   - `maxLiveEntries`: positive safe integer `>= maxEntries` (default `maxEntries`). Reject `< maxEntries` or non-finite with `TENANT_CONFIG_INVALID`.
   - `createTimeoutMs`, `disposeTimeoutMs`, `idleTtlMs`: positive finite number when provided, else `TENANT_CONFIG_INVALID`.
   - `onError`, `invalidateMatch`: function when provided, else `TENANT_CONFIG_INVALID`.

### 2. Bounded L2 Cache I/O, `minVersion` Write-Back & `invalidateLookup(ref)` (`cache.ts`, `lookup.ts`, `pipeline.ts`)

**Execution path changes:**
1. **`readCache` vs `writeL2` split in `LookupCoordinator.lookup()` (`lookup.ts`):**
   - Replace single `bypassCache` behavior in `start()` / `run()` with explicit internal flags:
     - `bypassCache: true` (from `middleware({ bypassCache: true })`) → `readCache = false`, `writeL2 = false`.
     - `load(id, { minVersion })` stale-version retry (`pipeline.ts:710`) → `bypassCache: true, writeL2: true`.
   - In `lookup.ts:276`, gate L2 write on `opts.l2 !== undefined && outcome.status === 'ok' && outcome.envelope !== undefined && writeL2`.
   - Because `writeL2` still registers in `pendingWrites` with `writeGen: attemptStart` and re-checks `attemptStart !== generation`, a concurrent `tenancy.invalidate(tenantId)` still wins cleanly via `drainWrites()`.
2. **L2 deadline & byte cap (`cache.ts` + `lookup.ts`):**
   - `TenantCacheStoreOptions` gains `readonly maxRecordBytes?: number` (default `DEFAULT_MAX_RECORD_BYTES = 65_536`, validated positive safe integer via `readCount()`).
   - In `createL2Coordinator()` (`cache.ts`):
     - Pass `timeoutMs` into `createL2Coordinator` (from `limits.timeoutMs`, default `2_000`).
     - `get(key, owner, validateData, onError, signal)`: wrap `store.get(prefix + key)` in `withDeadline(..., timeoutMs, signal)`. On caller `AbortError` (`signal?.aborted`), rethrow `abortedError(signal.reason)` (`499`) directly without swallowing as store miss! On timeout or store throw, wrap in `cacheFailedError(cause)`, call `onError(err)`, and obey `onStoreError` (`'fail-closed'` throws `503`; `'bypass-to-resolve'` returns `undefined`).
     - Before `JSON.parse(serialized)`: fast-path check `serialized.length > maxRecordBytes` (UTF-8 byte length is always `>= serialized.length`, so `> maxRecordBytes` immediately rejects without encoding!) and if `serialized.length * 3 > maxRecordBytes`, compute exact `ENCODER.encode(serialized).byteLength > maxRecordBytes`. Oversized L2 strings emit `cacheFailedError` via `onError` and obey `onStoreError` (never calling `JSON.parse()`).
     - `set(key, tenantId, envelope, onError)`: check serialized UTF-8 byte length against `maxRecordBytes` before calling `store.set()`; wrap `store.set(...)` in `withDeadline(..., timeoutMs, undefined)` so a hung store write cannot hang `drainWrites()` / `invalidate()` forever.
3. **`invalidateLookup(ref)` and `invalidateLookupLocal(ref)` (`types.ts`, `cache.ts`, `pipeline.ts`):**
   - Validate `ref` via `readRef(ref)` (throws `400 TENANT_INVALID_IDENTIFIER` on malformed ref), compute `key = frameRef(checked)`.
   - `MemoryCache.invalidateKey(key)`: deletes `key` from `positive` (cleaning `byTenantId`) AND `negative` (preserving all other negative entries!).
   - `LookupCoordinator.clearInFlightKey(key)`: removes only `key` from `inFlight` and bumps `generation`.
   - `invalidateLookup(ref)` and `invalidateLookupLocal(ref)` clear local positive + negative entry for `key` (and `invalidateLookup` does not break `TenantStore` signature — stores remain keyed by `tenantId` for tenant-wide invalidation; local negative entries are L1-only anyway because L2 never stores `not_found`).
4. **`cache.ts` finite clock & zero-alloc negative write:**
   - Guard `const ts = now(); if (typeof ts !== 'number' || !Number.isFinite(ts)) ...`: on `read()`, non-finite `ts` treats entry as expired and deletes it; on `set()` / `setScope()`, non-finite `ts` skips caching (fail-closed).
   - Change `setIndexedLru()` `index` parameter to `Map<string, Set<string>> | undefined` so negative cache writes pass `undefined` instead of allocating `new Map()`.

### 3. Coalesced, Backpressured & Sync-Fast-Path `narrow()` (`pipeline.ts`, `lookup.ts`)

**Execution path:**
```text
tenancy.narrow(kind, paramOrSelector, opts)(ctx, next)
  ├─ readOwned(ctx, owner) + !isTenantDiSealed(ctx) + extract & validate rawValue
  ├─ scopeKey = frameScopeKey(root.tenantId, root.version, root.path, kind, rawValue)
  ├─ FAST PATH (!bypassCache && cfg.memory !== undefined):
  │    ├─ hit = cfg.memory.getScopeSync(scopeKey)
  │    └─ if hit !== undefined -> applyNarrowedSyncOrAsync(ctx, root, hit, 'scope', startedAt, next)
  │         ├─ buildNarrowedTenant(root, hit, owner)
  │         ├─ if cfg.admit === undefined -> rebindAuthIfPresent + enforceAuth + storeNarrowedTenant + announce + return next()  [0 Promises!]
  │         ├─ decision = cfg.admit(narrowed, ctx)
  │         ├─ if !isThenable(decision) -> verify + rebind + enforce + store + announce + return next()  [0 Promises!]
  │         └─ else -> finishNarrowAfterAdmit(...) (async)
  └─ COLD PATH:
       └─ coordinator.lookupScope(scopeKey, root, kind, rawValue, ctx.signal, bypassCache)
            ├─ shares coordinator's `active` / `maxInFlight` slot counter -> 503 TENANT_RESOLVER_OVERLOADED if saturated
            ├─ when coalesce && !bypassCache: coalesces on `scopeInFlight.get(scopeKey)` with ref-counted waiter cancel
            ├─ runs with single `AbortController` + `timeoutMs` timer (no dummy controller per call)
            ├─ on timeout/full-abort with hung resolveScope: emits TENANT_RESOLVER_STALE_ABANDONED, keeps `active` pinned until settle
            ├─ validates strict monotonic extension via readPath + isStrictPathExtension
            └─ caches in cfg.memory.setScope(scopeKey, root.tenantId, nextPath) -> applyNarrowedSyncOrAsync(...)
```

- **Important security detail:** `resolveScope` can return `{ status: 'not_found' }` or `{ status: 'denied', code, httpStatus }` (or `null`/`undefined`). The coalesced scope entry caches the **raw validated outcome** (only storing `ok` paths in `cfg.memory.setScope`, never caching `not_found`/`denied` in `scopes`), and each waiter applies its own `ctx` denial/event formatting (`refuse(...)` respecting `denyMode`).
- `clearInFlight()` on `invalidate()` / `invalidateLocal()` also clears `scopeInFlight`, and `generation` fencing prevents a stale in-flight `resolveScope()` from writing into `scopes` after invalidation.

### 4. Cross-Package Composition Fixes

1. **`@nextrush/class` `GUARD_DENY_STATUS_KEY = 404`:**
   - Widen internal `GuardDenyStatus = 401 | 403 | 404` across all four twins:
     - `packages/class/src/pipeline-stages.ts`: add `DEFAULT_NOT_FOUND_BODY = Object.freeze(toErrorEnvelope(new NotFoundError('Not Found')))`, export `GuardNotFoundError extends NotFoundError`, update `denyGuardResponse()` and `extractGuardSecurityMeta()` (`rawDeny === 401 || rawDeny === 403 || rawDeny === 404`).
     - `packages/class/src/route-async-helpers.ts`: widen `denyStatus: 401 | 403 | 404 = 403`.
     - `packages/class/src/direct-handler-compiler.ts` & `packages/class/src/telemetry-stages.ts`: propagate `401 | 403 | 404` cleanly to `denyGuardResponse()`.
   - Preserve exact existing `401`/`403` behavior when `GUARD_DENY_STATUS_KEY` is absent or `401`/`403`.
2. **`@nextrush/auth/testing` `createTestAuthContext()`:**
   - In `packages/identity/auth/src/testing.ts:79-97`, forward `...(overrides.grants !== undefined ? { grants: overrides.grants } : {})` into `auth` before `normalizeAuthContext(auth)`. `normalizeAuthContext()` already validates and deep-freezes `grants`!
3. **`@nextrush/testing` `createTestModule({ imports })`:**
   - Add `imports?: readonly ModuleImport[]` (`ModuleImport` imported from `@nextrush/class`) to `TestModuleConfig`.
   - Reuse `@nextrush/class` module resolution rather than duplicating module-graph flattening: check whether `@nextrush/class` exports a module-resolution helper or can cleanly expose a small internal/package helper or build a transient root `DynamicModule` passed through `@nextrush/class`'s resolver (`registerModule` currently calls `container.bootstrap()` immediately — so we must register imported module providers + controllers into `container` **before** applying `this.overrides` and calling `container.bootstrap()`!).
   - **Cleanest zero-duplication design:** Extract or export `collectModuleGraph(imports)` from `packages/class/src/module-bootstrap.ts` (reused by both `registerModule()` and `TestModuleBuilder.compile()`) returning `{ providers, controllers }` in exact topological/global order, rejecting invalid/cyclic modules identically. Then `TestModuleBuilder.compile()` registers:
     1. Imported module providers (from `collectModuleGraph(this.config.imports)`),
     2. Direct `this.config.providers`,
     3. `this.overrides` (highest precedence, overriding any imported or local provider!),
     4. `await container.bootstrap()`,
     5. Controllers = `[...importedControllers, ...(this.config.controllers ?? [])]` (deduplicated preserving order).
   - Check `@nextrush/class` public-surface lock test (`public-surface.test.ts`) if exporting any new symbol, OR check if `@nextrush/class` already exports `resolveModuleGraph` / internal helper! (Verify during implementation; update public-surface lock deliberately only if public.)
4. **`@nextrush/tenancy/cls` generic `K`:**
   - Update `TenantClsStore<TData = Record<string, unknown>, K extends string = string>`, `createTenantClsStore<TData, K>()`, `tenantClsMiddleware<TData, K>()`, and `ClassTenancyHandle.CURRENT` in `packages/identity/tenancy/src/class.ts` to thread `K`.
5. **`@nextrush/extensions/schedule` `ScheduleTenant`:**
   - Import `type { ScopeNode } from '@nextrush/types'` (already a direct dependency of `@nextrush/schedule`) in `packages/extensions/schedule/src/types.ts` and add optional `readonly path?: readonly ScopeNode[]`, `readonly version?: number`, `readonly region?: string`, `readonly cell?: string`. Zero runtime code change, zero new dependencies.

---

## Alternatives Considered & Trade-offs

| Decision | Chosen Design | Simplest Alternative / Status Quo | Why Chosen Wins |
|---|---|---|---|
| **Pool `maxLiveEntries` default** | Default `maxLiveEntries = maxEntries` (fail-closed) + await idle victim disposal before creating; callers needing burst headroom set `maxLiveEntries > maxEntries`. | Keep `maxLiveEntries` optional/unbounded (status quo) or reject even when idle entries exist. | Status quo allows 500-tenant FD exhaustion with `maxEntries: 64`. Rejecting when idle entries exist causes false `503`s during async disposal. Awaiting idle victim drain guarantees `live <= maxLiveEntries` strictly without false `503`s. |
| **Pool `_tenancy` invalidation matching** | Auto-drain entries exclusively owned by `tenantId` (`tenantIds.size === 1`), plus optional `invalidateMatch(tenantId, poolKey)` predicate; full `invalidate()` drains all. | Drain any entry `tenantId` ever touched, OR remove `_tenancy` parameter. | Draining any touched entry thrashes shared multi-tenant shard pools; removing `_tenancy` breaks API signature and leaves per-tenant pools stale on credential/DSN rotation. |
| **`minVersion` L2 write-back** | Separate `readCache` vs `writeL2` flag so `minVersion` reload writes through `pendingWrites` fence while `middleware({ bypassCache: true })` still skips L2 write. | Make `bypassCache: true` always write L2, or leave L2 stale. | Leaving L2 stale breaks multi-pod consistency; writing on every sensitive `bypassCache` route adds unnecessary L2 write latency. |
| **Negative cache onboarding** | Add `invalidateLookup(ref)` / `invalidateLookupLocal(ref)` targeting one framed selector key. | Make `invalidate(tenantId)` clear entire negative LRU. | Clearing entire negative LRU reopens the DDoS cache-wipe bug (`RFC-064 INV-7`). Targeted lookup invalidation fixes onboarding cleanly with zero security regression. |
| **`createTestModule` `imports`** | Share module-graph collection logic with `@nextrush/class` (`registerModule`). | Re-implement recursive `imports` walking inside `@nextrush/testing`. | Avoids twin-implementation drift (cyclic detection, `DynamicModule`, `global`, `exports` visibility). |

---

## Risk-Ranked Failure Analysis

| Risk | Trigger & Interacting State | Blast Radius | Severity / Likelihood | Detection / Containment / Recovery | Catching Requirement / Test |
|---|---|---|---|---|---|
| **R1: Pool live-slot race after `await drainEntry(victim)`** | Caller A awaits idle victim drain while Caller B grabs the freed slot or `pool.close()` runs. | Live count exceeds `maxLiveEntries` or creates entry on closed pool. | High / Medium | `while` re-check loop + `closed` check + `entries.get(poolKey)` re-check after every `await`. | Pool burst + concurrent close race tests (`pool-hardening.test.ts`). |
| **R2: Stale `minVersion` L2 write resurrects invalidated tenant** | `load({ minVersion })` L2 `set()` races with `tenancy.invalidate('acme')`. | Suspended tenant survives in L2 on sibling pods. | High / Medium | `pendingWrites` tracking + `attemptStart !== generation` check + `drainWrites()` bounded by `timeoutMs`. | Dual-pod `minVersion` + racing `invalidate()` test (`l2-bounds-and-refresh.test.ts`). |
| **R3: Hung `dispose()` or `create()` hangs `pool.close()`** | Broken DB driver ignores `AbortSignal` or blocks forever in `pool.end()`. | Pod fails graceful shutdown (`SIGKILL`). | High / Medium | `close()` aborts all `initController`s; `createTimeoutMs` & `disposeTimeoutMs` settle drain + emit `onError`; late `create()` still calls `dispose()`. | Hung create/dispose shutdown tests (`pool-hardening.test.ts`). |
| **R4: Oversized L2 string blocks event loop / OOMs worker** | Corrupted or attacker-influenced L2 entry > 64 KiB read on hot path. | Worker latency spike / OOM across all tenants. | High / Low-Med | Length check before `JSON.parse()` (`serialized.length > maxRecordBytes` fast path + UTF-8 check); obeys `onStoreError`. | Adversarial oversized L2 payload test asserting `JSON.parse` is never called (`l2-bounds-and-refresh.test.ts`). |
| **R5: `narrow()` cold-miss stampede bypasses `maxInFlight`** | 50 concurrent requests hit cold ERP branch route. | DB connection exhaustion on `resolveScope()`. | Medium / High | Coalesce on `scopeInFlight` + share coordinator `active`/`maxInFlight` counter + ref-counted cancel. | Concurrent `narrow()` coalescing + saturation test (`narrow-coalescing-and-fastpath.test.ts`). |
| **R6: `createTestModule` override applied before imported module registration** | Imported module overwrites test `.override(DbService)` binding. | Silent real-DB hits in unit tests. | Medium / Medium | Strict registration order: imported module providers → direct `providers` → `overrides` → `bootstrap()`. | `createTestModule({ imports: [erp.module()] }).override(...)` test (`test-module-imports.test.ts`). |
| **R7: `@nextrush/class` `404` guard status diverges across 4 dispatch paths** | Fixing `pipeline-stages.ts` while missing `direct-handler-compiler.ts`, `route-async-helpers.ts`, or `telemetry-stages.ts`. | Masked `denyMode('404')` leaks `403` on fastpath or telemetry routes. | Medium / High | Shared `GuardDenyStatus = 401 \| 403 \| 404` across all 4 compilers + 4-path parity test. | 4-path guard `404` parity test (`guard-ax-parity.test.ts`). |

---

## Risk-Based Scenario Matrix

| Dimension | Applicable? | Covered Scenarios |
|---|---|---|
| **Normal** | Yes | Pool reuse under `maxLiveEntries`; `minVersion` L2 refresh across Pod A/B; sync L1 `narrow()` hit; `createTestModule({ imports: [erp.module()] })`; `createTestAuthContext({ grants })`. |
| **Boundary values** | Yes | `maxLiveEntries === maxEntries` exact boundary; `maxRecordBytes` exact limit vs `+1` byte (incl. multi-byte UTF-8); `idleTtlMs` re-acquire just before expiry. |
| **Invalid / untrusted input** | Yes | `maxLiveEntries < maxEntries`, `NaN` timeouts/limits, malformed `invalidateLookup(ref)`, non-finite `cache.clock()`, oversized L2 payload, invalid/cyclic `createTestModule` imports. |
| **Ordering / state interaction** | Yes | `load({ minVersion })` racing `invalidate()`; `createTestModule` `imports` vs `.override()` precedence; `tenancy.invalidate(id)` on exclusive vs shared-shard pool; `narrow()` + `admit()` + auth rebind. |
| **Concurrency** | Yes | 10-tenant pool burst vs `maxLiveEntries: 2`; 20 concurrent cold `narrow()` misses coalescing to 1 `resolveScope()`; concurrent `use()` awaiting idle victim drain. |
| **Retries / duplicates** | Yes | Retrying `pool.use()` after `503 TENANT_POOL_OVERLOADED` once lease releases; repeated `pool.close()` idempotency. |
| **Timeout / cancellation** | Yes | Caller `AbortSignal` during idle-victim drain, L2 `store.get()`, and coalesced `resolveScope()`; `createTimeoutMs`; `disposeTimeoutMs`; hung `store.set()` during `invalidate()`. |
| **Partial failure** | Yes | `dispose()` throwing while other entries drain cleanly (`onError` called); L2 outage under `'bypass-to-resolve'` vs `'fail-closed'`. |
| **Resource exhaustion** | Yes | Pool FD/connection cap (`503 TENANT_POOL_OVERLOADED`); `resolveScope()` sharing `maxInFlight` (`503 TENANT_RESOLVER_OVERLOADED`); L2 byte cap. |
| **Startup / shutdown / cleanup** | Yes | `pool.close()` aborting in-flight `create()`, clearing `idleTtlMs` timers, detaching tenancy invalidation listener, disposing late-resolving resources. |
| **Runtime differences** | Partial (Node 26 / Bun 1.5; `workerd`/Edge `UNMEASURED`) | No `node:*` imports; `.unref?.()` feature-checked on timers; verified via `validate:v5-invariants` + Node/Bun tests (`workerd` deferred to Phase 3). |
| **Streaming / backpressure** | N/A | Phase 1 changes touch control-plane metadata/pool/guard paths, not HTTP response/request body streaming. |

---

## Scenario-to-Test Verification Map

| Scenario Group | Test Layer & Real Boundary | Realistic Fixture & Independent Oracle | Observable Assertions | Planned / Existing Test Target |
|---|---|---|---|---|
| **Pool admission cap, timeouts, `close()` abort, idle TTL, `_tenancy` drain** | Lifecycle & concurrency unit/integration tests against real `createTenantResourcePool` + `defineTenancy` | Deferred promises for `create`/`dispose`, fake/real timers, counter oracle tracking `liveCount` & `peakLiveCount` | `peakLiveCount <= maxLiveEntries`, `503 TENANT_POOL_OVERLOADED`, `initSignal.aborted === true` on `close()`, late `create()` triggers `dispose()`, `onError` payload, exclusive vs shared-shard drain counts | Planned: `packages/identity/tenancy/src/__tests__/pool-hardening.test.ts` + reconcile `grant-path-load-cache-and-lru.test.ts` (`maxLiveEntries: 2`) |
| **L2 bounds (`timeoutMs`, `maxRecordBytes`), `minVersion` write-back, `invalidateLookup`, finite `clock()`** | Integration & adversarial tests against real `defineTenancy` + fault-injecting `TenantStore` across 2 `Tenancy` pods | Two `Tenancy` instances sharing one `TenantStore` (Pod A/B), spy wrapping `JSON.parse` or payload-size probe, deferred L2 `get`/`set`, `NaN` clock | Pod B reads `v4` from L2 (`resolveCalls === 1`); racing `invalidate()` leaves L2 empty; hung `store.get()` settles within `timeoutMs`; oversized payload fails before `JSON.parse()`; `invalidateLookup` clears only target `404` while 200 negatives survive; `NaN` clock forces live origin read | Planned: `packages/identity/tenancy/src/__tests__/l2-bounds-and-refresh.test.ts` |
| **`narrow()` coalescing, `maxInFlight`, sync L1 fast path** | Concurrency + fast-path tests against real `defineTenancy` + `app.fetch` | Deferred `resolveScope()`, 20 concurrent requests + 1 early `AbortController`, sync `next = () => undefined` | `resolveScopeCalls === 1`, partial abort returns `499` while siblings get `200`, overflow returns `503 TENANT_RESOLVER_OVERLOADED`, warm L1 `narrow()` returns `undefined` (not thenable) | Planned: `packages/identity/tenancy/src/__tests__/narrow-coalescing-and-fastpath.test.ts` |
| **Class `GUARD_DENY_STATUS_KEY = 404` 4-path parity** | End-to-end `@nextrush/class` + `toFetchHandler(app)` across all 4 execution paths | Real `createApp()` + `@Controller` + `[GUARD_DENY_STATUS_KEY] = 404` guard (sync/async, with/without interceptor & telemetry) | HTTP `404` + `code: 'NOT_FOUND'` + `schema: 'nextrush.error.v1'` on all 4 paths; existing `401`/`403` tests untouched and green | Existing: `packages/class/src/__tests__/guard-ax-parity.test.ts` |
| **`createTestAuthContext({ grants })` fail-closed parity** | Integration test against real `@nextrush/auth` + ambient `TENANT_CONTEXT_KEY` | Narrowed tenant `acme:c1/b1` with ancestor grant `c1` vs sibling grant `c2` | `auth.grants` frozen and length 1; `c1` passes, `c2` fails closed `403` | Existing: `packages/identity/auth/src/__tests__/testing-helpers.test.ts` (or new focused test if absent) |
| **`createTestModule({ imports })` + `erp.module()` + `.override()`** | Real DI + HTTP E2E via `createTestModule` + `ref.get(...)` | `defineClassTenancy('erp').inject(DbService)` + `PayrollController` + `.override(DbService).useValue(fakeDb)` + cyclic module negative test | `fakeDb` called (not real `DbService`), `200` with isolated tenant, cyclic/invalid `imports` rejects fail-fast | Planned: `packages/testing/src/__tests__/test-module-imports.test.ts` |
| **`TenantClsStore<TData, K>` & `ScheduleTenant` strict types** | Typecheck (`tsc --noEmit`) + runtime schedule execution test | ERP scopes `'company' \| 'branch'` + `ScheduleTenant` binding `erp.load` | Strict `tsc` passes with literal kind assertion (`expectTypeOf` / type check); zero runtime dep added to `@nextrush/schedule` | Existing: `packages/identity/tenancy/src/__tests__/class-tenancy.test.ts` + `packages/extensions/schedule/src/__tests__/` |

---

## Performance & Bundle Considerations

- **Hot-path impact:** `narrow()` on warm L1 scope hits moves from 1+ `Promise` allocation per request to **0 `Promise` allocations** (parity with `enter()`). Removing the per-write `new Map()` in `cache.ts` eliminates unnecessary GC pressure under unknown-subdomain scans.
- **Bundle budgets:** Measure via `pnpm validate:bundle-size` after implementation (`0 B` impact on `nextrush` root, `core-only`, `node-adapter`, `edge-adapter`; zero `node:*` imports verified via `pnpm validate:v5-invariants`).
- **Rollback:** All changes are localized to L3 packages with clean commit boundaries; reverting any individual commit restores prior behavior with no schema/storage migrations.
