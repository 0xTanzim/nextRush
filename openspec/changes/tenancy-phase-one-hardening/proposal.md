# Proposal: Tenancy Phase 1 Hardening & Cross-Package Composition Fixes

## Why

An independent 3-model framework-level architecture & security audit (Claude Sonnet 5.5, 0x Grok, Gemini Helium — cross-examined directly against `main@70a53e0ba`) confirmed that while `@nextrush/tenancy@0.1.0` establishes a hardened Day-Zero request data plane (RFC-064 `6/6` milestones + red-team fixes `F-01`–`F-18`), **ten concrete framework-level defects and overload gaps remain** inside `@nextrush/tenancy` and four sibling composition seams (`@nextrush/auth/testing`, `@nextrush/testing`, `@nextrush/class`, `@nextrush/extensions/schedule`).

None of these defects require building a SaaS control plane or spawning premature packages. Every single one is an actionable runtime, overload, cache-consistency, shutdown, or testing-composition flaw inside the existing Layer 3 packages that breaks real multi-tenant production workloads under concurrent bursts, L2 Redis stalls, tenant onboarding/rotation, graceful shutdown, or automated testing. Fixing them now — before expanding into AX introspection (Phase 2) and live `workerd`/Redis/Postgres conformance (Phase 3) — closes the remaining failure modes while `@nextrush/tenancy` is still pre-`1.0`.

## Problem Statement & Verified Evidence

All findings below are **SOURCE-CONFIRMED** on `HEAD 70a53e0ba` (prior baseline tests `394/394` pass across `tenancy`, `auth`, and `config`; `tsc --noEmit` passes with `0` errors).

### 1. Pool Overload, Shutdown Hang, and Disconnected Invalidation (`@nextrush/tenancy`)
- **Affected consumers:** Applications using `createTenantResourcePool()` for per-tenant or per-shard DB pools and SDK clients.
- **SOURCE facts:**
  - `packages/identity/tenancy/src/pool.ts:127-134`: `evictIfNeeded()` skips every entry with `activeLeases > 0 || waitingCount > 0`. `use()` (`pool.ts:255-264`) always calls `createEntry()` on a miss with no admission cap. Under a burst of 500 concurrent distinct tenants with `maxEntries: 64`, the pool opens 500 live underlying DB pools simultaneously, exhausting Postgres `max_connections` or OS file descriptors.
  - `packages/identity/tenancy/src/pool.ts:62`: `_tenancy` is accepted in the signature but completely ignored. Calling `tenancy.invalidate(tenantId)` or `tenancy.invalidateLocal(tenantId)` never drains entries belonging to that tenant.
  - `packages/identity/tenancy/src/pool.ts:289-300`: `close()` calls `drainEntry(entry)` on active entries, but **never calls `entry.initController.abort()`**. A hung `create()` hangs `pool.close()` indefinitely.
  - `packages/identity/tenancy/src/pool.ts:95-103,168-193`: Neither `create()` nor `dispose()` has a timeout (`createTimeoutMs` / `disposeTimeoutMs`), idle pools have no `idleTtlMs`, and `dispose()` errors are silently swallowed with no `onError` diagnostic callback.

### 2. L2 Cache Consistency, Unbounded I/O, and Negative-Cache Onboarding Trap (`@nextrush/tenancy`)
- **Affected consumers:** Multi-pod deployments using L2 `TenantStore` (e.g., Redis/Valkey/KV), queue workers calling `load(id, { minVersion })`, and onboarding flows provisioning new subdomains.
- **SOURCE facts:**
  - `packages/identity/tenancy/src/pipeline.ts:710-716` & `packages/identity/tenancy/src/lookup.ts:276`: When `load(id, { minVersion })` sees a stale version, it forces a reload with `{ bypassCache: true }`. Inside `lookup.ts:276`, `!bypassCache` suppresses `opts.l2.set(...)`. Result: the reloading pod updates its own L1 cache, while every sibling pod keeps reading the stale L2 entry until TTL expires.
  - `packages/identity/tenancy/src/lookup.ts:354-358` & `packages/identity/tenancy/src/cache.ts:240-243,294-334`: Origin `resolve()` is bounded by `limits.timeoutMs`, `admit()` and `resolveScope()` use `withDeadline()`, **but L2 `store.get()` and `store.set()` have no timeout** and `parseRawEnvelope()` calls `JSON.parse()` with **no payload byte cap**. A hung Redis stalls requests and `drainWrites()` indefinitely; an oversized L2 payload is parsed unbounded.
  - `packages/identity/tenancy/src/cache.ts:119-168`: Targeted `invalidate(tenantId)` intentionally preserves the negative LRU (`RFC-064 INV-7`, preventing DDoS negative-cache wipes), **but** there is no `invalidateLookup(ref)` API to clear a single cached `404` when a newly provisioned subdomain (`shop-new.example.com`) was probed seconds earlier. Additionally, `cache.ts:154` allocates a throwaway `new Map()` on every negative write, and `cache.clock()` lacks a `Number.isFinite()` fail-closed guard (non-finite `now()` prevents entries from expiring).

### 3. Narrowing Stampede & Unconditional Promise Allocation (`@nextrush/tenancy`)
- **Affected consumers:** Multi-level ERP routes using `narrow()` (`Holding -> Company -> Branch -> Department`).
- **SOURCE facts:**
  - `packages/identity/tenancy/src/pipeline.ts:563-605`: `applyNarrowed()` is `async`, so every L1 scope-cache hit still allocates a `Promise` (breaking parity with `enter()`'s sync L1 fast path). On cold misses, `resolveScopePath()` invokes `cfg.resolveScope()` directly with **no single-flight coalescing**, **no `maxInFlight` backpressure**, and allocates a dummy `new AbortController()` when `ctx.signal` is undefined.

### 4. Four Cross-Package Composition & Testing Defects (`auth`, `testing`, `class`, `cls`, `schedule`)
- **SOURCE facts:**
  - `packages/identity/auth/src/testing.ts:79-97`: `createTestAuthContext(overrides)` omits `overrides.grants`, silently creating unscoped auth contexts that fail closed whenever an ambient tenant is present.
  - `packages/testing/src/test-module.ts:31-41,196-225`: `TestModuleConfig` has no `imports` field, making `createTestModule({ imports: [erp.module()], controllers: [...] })` impossible for `defineClassTenancy()` users.
  - `packages/class/src/pipeline-stages.ts:70-125` (+ `route-async-helpers.ts:16`, `direct-handler-compiler.ts:164,240,266`, `telemetry-stages.ts:250`): `@nextrush/class` only honors `GUARD_DENY_STATUS_KEY` values `401 | 403`, dropping the `404` stamped by `TenancyGuard` (`packages/identity/tenancy/src/class.ts:304`) under `denyMode('404')` (even though `@nextrush/stage-meta` already tests forwarding `404`).
  - `packages/identity/tenancy/src/cls.ts:17-55`: `TenantClsStore<TData>` drops the `K extends string = string` generic, widening `erp.CURRENT.require().path` kinds back to `string`.
  - `packages/extensions/schedule/src/types.ts:23-25`: `ScheduleTenant` declares only `{ tenantId: string }`, omitting optional `path`, `version`, `region`, and `cell` fields needed for structural compatibility with L1 `Tenant`.

### Unknowns / Explicitly Deferred
- Live multi-process Redis (`UNMEASURED`), live Cloudflare `workerd` (`UNMEASURED`), and live PostgreSQL RLS leak tests (`UNMEASURED`) belong to Phase 3 and remain explicitly `UNMEASURED` in Phase 1.
- Whether `createTenantResourcePool` stays on `@nextrush/tenancy` root vs a `./pool` subpath remains tracked under RFC-064 §18 Q1 and will be measured via `validate:bundle-size`.

---

## What Changes

1. **Harden `createTenantResourcePool()` (`@nextrush/tenancy`):**
   - **BREAKING (pre-`1.0` security tightening):** Enforce a hard live-entry admission cap **`maxLiveEntries`** (defaults to `maxEntries`; configurable `>= maxEntries`). Before rejecting a cache-miss request when `entries.size + draining.size >= maxLiveEntries`, evict and await disposal of an idle LRU victim if one exists; if all live slots are actively leased, initializing, or draining, reject immediately with retryable `503 TENANT_POOL_OVERLOADED`.
   - Add **`createTimeoutMs`** (aborts hung `create()` via `initController`, cleans up slot, and disposes late-resolving resources in the background), **`disposeTimeoutMs`** (prevents hung `dispose()` from hanging `close()` or idle eviction forever), **`idleTtlMs`** (timer with `.unref?.()` auto-draining idle entries), and **`onError`** callback (surfaces `create` / `dispose` / timeout errors without breaking shutdown resilience).
   - Make `close()` abort all in-flight `initController`s immediately and clear all idle timers.
   - Connect `_tenancy` via an internal `WeakMap` listener registry (cleaned up on `pool.close()`): `tenancy.invalidate(tenantId)` / `invalidateLocal(tenantId)` automatically drains pool entries **exclusively owned by that `tenantId`** (preserving shared multi-tenant shard pools!) or matched by an optional `invalidateMatch(tenantId, poolKey)` predicate; full `invalidate()` drains all entries.
2. **Harden L2 Cache I/O, `minVersion` Refresh, Negative-Cache Lookup Invalidation & `narrow()` (`@nextrush/tenancy`):**
   - Split lookup cache read vs L2 write (`readCache` vs `writeL2`) so `load(id, { minVersion })` writes the refreshed version back to L2 through the existing `pendingWrites` invalidation fence, updating sibling pods.
   - Bound L2 `store.get()` and `store.set()` by `limits.timeoutMs` (honoring caller `signal` on `get`) and enforce `maxRecordBytes` (default `65_536` UTF-8 bytes, configurable via `cacheStore({ maxRecordBytes })`) **before** `JSON.parse()` and on `set()`.
   - Add `invalidateLookup(ref)` / `invalidateLookupLocal(ref)` to clear a single negative/positive lookup key cleanly after tenant onboarding without wiping the negative LRU.
   - Guard `cache.clock()` with `Number.isFinite()` (fail-closed expiry) and remove the per-write `new Map()` allocation in `setIndexedLru()`.
   - Add single-flight coalescing + shared `maxInFlight` backpressure to `resolveScopePath()` (honoring `coalesce` and ref-counted waiter cancellation), remove the dummy `new AbortController()`, and restore a zero-Promise sync fast path in `narrow()` on L1 scope hits with sync/absent `admit()`.
3. **Fix Cross-Package Composition & Testing Parity (`auth`, `testing`, `class`, `cls`, `schedule`):**
   - `@nextrush/auth/testing`: Forward `overrides.grants` in `createTestAuthContext()`.
   - `@nextrush/testing`: Add `imports?: readonly ModuleImport[]` to `TestModuleConfig`, resolving imported modules via `@nextrush/class` module resolution before applying `.override(...)` and `container.bootstrap()`.
   - `@nextrush/class`: Support `GUARD_DENY_STATUS_KEY = 404` (`GuardNotFoundError` / `DEFAULT_NOT_FOUND_BODY`) across all four guard execution paths (`direct`, `async`, `composed`, `telemetry-observed`).
   - `@nextrush/tenancy/cls`: Preserve generic `K extends string = string` on `TenantClsStore<TData, K>` and `createTenantClsStore<TData, K>()`.
   - `@nextrush/extensions/schedule`: Widen `ScheduleTenant` with optional `path?: readonly ScopeNode[]`, `version?: number`, `region?: string`, `cell?: string`.

### Non-Goals
- No new workspace packages (`@nextrush/tenant-management`, `@nextrush/tenancy-redis`, `@nextrush/tenancy-postgres` are explicitly out of scope).
- No AX introspection (`tenancy.describe()`, `@nextrush/ax` tenancy matrix/doctor) or `@nextrush/telemetry` ambient bridge (Phase 2).
- No live `workerd` / multi-process Redis / PostgreSQL RLS test infrastructure (Phase 3).
- No Ed25519 asymmetric propagation or built-in ORM / SQL query helpers.
- No edits to `docs/roadmap/packages-directory-reorganization-plan.md`.

---

## Capabilities

### New Capabilities
*(None — all requirements fit cleanly within existing living capability owners per `openspec/README.md`.)*

### Modified Capabilities
- `security-boundaries`:
  - **MODIFIED:** `@nextrush/class` guards propagate security metadata and enforce `401/403/404` parity across all execution paths.
  - **ADDED:** Hard admission-bounded tenant resource pools (`maxLiveEntries`, timeouts, `close()` abort, exclusive-tenant auto-drain), bounded L2 `TenantStore` I/O (`timeoutMs`, `maxRecordBytes`, finite `clock()`, `minVersion` L2 write-back, `invalidateLookup`), and coalesced/backpressured scope narrowing (`resolveScopePath` + sync L1 fast path).
- `framework-composition`:
  - **ADDED:** Cross-package multi-tenant testing, CLS generic preservation, and scheduler structural tenant compatibility (`createTestAuthContext` grants forwarding, `createTestModule` `imports` support, `TenantClsStore<TData, K>`, and `ScheduleTenant` optional metadata).

*(Note: The completed unarchived change `multi-tenant-architecture-day-zero` owns the Day-Zero `multi-tenancy` capability draft. Once that change is archived into `openspec/specs/`, these requirements stay non-overlapping with it.)*

---

## Impact & Governance

- **Affected packages (all Layer 3, zero dependency direction changes, zero new workspace deps):**
  - `@nextrush/tenancy` (`0.1.0` → minor `0.2.0` pre-`1.0` due to strict `maxLiveEntries` default + new pool/cache options + `invalidateLookup` + `TenantClsStore<TData, K>`)
  - `@nextrush/auth` (patch — `createTestAuthContext` `grants` forwarding)
  - `@nextrush/class` (minor/patch — `GUARD_DENY_STATUS_KEY = 404` + `GuardNotFoundError`)
  - `@nextrush/testing` (minor — additive `TestModuleConfig.imports`)
  - `@nextrush/extensions/schedule` (`@nextrush/schedule`, patch — additive optional fields on `ScheduleTenant`)
- **Bundle & portability impact:** `0 B` on `nextrush` root, `core-only`, `node-adapter`, `edge-adapter`; `0` `node:*` imports in L1–L3 portable code (`setTimeout` `.unref?.()` guarded cleanly via feature check, never importing `node:timers`).
- **RFC / ADR impact:** Update `docs/RFC/framework-composition/064-multi-tenant-architecture.md` in place (bump v1.1 → v1.2 per `AGENTS.md §8`) to record the pool admission cap (`INV-8` tightening), L2 bounds (`INV-7`), and `narrow()` coalescing parity (`INV-5`/`INV-6`). No new ADR needed.
- **Compatibility & migration:** Existing `createTenantResourcePool` callers relying on temporary burst overflow above `maxEntries` (including `grant-path-load-cache-and-lru.test.ts`) can pass explicit `maxLiveEntries` > `maxEntries`. All other changes are strictly additive or bug fixes.

---

## Failure-Oriented Pre-Mortem (Status Quo vs Hardened Phase 1)

| # | Production Failure Mode | Trigger & Interacting Conditions | Blast Radius & Propagation | Detection / Containment / Recovery | Verification Scenario |
|---|---|---|---|---|---|
| **PM-1** | **FD / DB-connection exhaustion under tenant burst** *(exists in status quo)* | 500 distinct tenants arrive concurrently when `maxEntries: 64` and each query takes 200 ms. | Pool opens 500 DB pools simultaneously; Postgres hits `max_connections` and crashes unrelated tenants. | Hard `maxLiveEntries` cap (default `maxEntries`). Idle victims drain synchronously-awaited before creating; if all slots live/draining, reject immediately with retryable `503 TENANT_POOL_OVERLOADED`. | Burst concurrency test: `maxEntries: 2` rejects 3rd distinct concurrent tenant with `503 TENANT_POOL_OVERLOADED` while 2 hold leases; succeeds immediately after 1 lease drops. |
| **PM-2** | **Shared shard pool thrashed by single-tenant invalidation** *(risk introduced if `_tenancy` wiring is naive)* | Tenant A and Tenant B share composite key `eu:shard-1`; Tenant A is suspended and `tenancy.invalidate('tenant-a')` runs. | Naive tenant-to-key drain kills `eu:shard-1`, forcing reconnect storm for Tenant B and all other tenants on that shard. | Drain automatically ONLY for entries exclusively owned by `tenantId` (`tenantIds.size === 1 && tenantIds.has(tenantId)`), unless caller supplies explicit `invalidateMatch(tenantId, poolKey)`. | Composite test: exclusive per-tenant pool auto-drains on `invalidate('a')`, while shared shard pool (`a` + `b`) remains active until `invalidate()` or `invalidateMatch`. |
| **PM-3** | **Graceful shutdown deadlock on hung `create()` or `dispose()`** *(exists in status quo)* | Driver ignores `AbortSignal` or deadlocks during TCP teardown when `SIGTERM` calls `pool.close()`. | Pod never exits cleanly; orchestrator `SIGKILL`s pod mid-request. | `close()` immediately aborts every `initController`; `createTimeoutMs` and `disposeTimeoutMs` settle draining promises deterministically, emit `onError`, and dispose late-resolving resources in background. | Concurrency test: hung `create()` + hung `dispose()` with short timeouts settle `close()` cleanly, fire `onError`, and still call `dispose()` if late `create()` resolves later. |
| **PM-4** | **Stale L2 cache serves suspended/older tenant on sibling pods after `minVersion` reload** *(exists in status quo)* | Queue worker on Pod A calls `load('acme', { minVersion: 4 })`, hits origin (`v4`), but `bypassCache: true` skips L2 write-back; Pod B still reads `v3` from L2. | Split-brain tenancy across pods for up to full L2 TTL; races with concurrent `invalidate('acme')`. | Separate `readCache: false` from `writeL2: true` on `minVersion` reload, routed through `pendingWrites` + `generation` fence so concurrent `invalidate()` still wins. | Dual-pod L2 test: Pod A `load({ minVersion: 4 })` updates L2 so Pod B reads `v4`; racing `invalidate('acme')` mid-write still clears L2 cleanly. |
| **PM-5** | **Hung or poisoned L2 Redis stalls requests & parses multi-MB payload** *(exists in status quo)* | Redis socket hangs or contains a corrupted 2 MB string under `onStoreError: 'bypass-to-resolve'` or `'fail-closed'`. | Request worker pool saturates waiting on unbounded `store.get()`; `JSON.parse()` blocks event loop; `drainWrites()` hangs `invalidate()`. | Bound `store.get()` / `store.set()` with `withDeadline(..., timeoutMs, signal)` and reject strings exceeding `maxRecordBytes` (`65_536 B` default) *before* `JSON.parse()`. | Adversarial L2 test: hung `store.get()` times out within `timeoutMs` and follows `onStoreError`; oversized payload rejects before `JSON.parse()` without OOM/CPU spike. |
| **PM-6** | **Sub-scope stampede on cold ERP `narrow()`** *(exists in status quo)* | 50 concurrent requests hit `/companies/c1/branches/b1` on cold scope cache while `maxInFlight: 5`. | Status quo fires 50 simultaneous DB queries bypassing `maxInFlight`, saturating DB. | Coalesce cold `resolveScopePath()` per `scopeKey` using shared `active`/`maxInFlight` budget and ref-counted waiter cancellation; sync L1 scope hit returns without `Promise`. | Concurrency + fast-path test: 20 concurrent misses invoke `resolveScope` once; excess unique scopes return `503 TENANT_RESOLVER_OVERLOADED`; warm L1 hit returns non-Promise. |
| **PM-7** | **Status quo alternative (doing nothing)** | Keep current `0.1.0` unchanged and move straight to Phase 2/3. | Leaves 3 P1 production failure modes (pool FD exhaustion, stale L2 on `minVersion`, broken Class/Auth testing ergonomics) plus 404 guard parity defect in the wild during early v5 adoption. | Rejected: fixing these inside existing L3 packages is small, surgical, and prevents locking broken contracts before `1.0`. | — |
