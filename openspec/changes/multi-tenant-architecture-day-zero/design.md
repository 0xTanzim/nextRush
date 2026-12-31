# Design

## Context

See [`proposal.md`](proposal.md) for observed defects and motivation, and [`RFC-064` v1.1](../../../docs/RFC/framework-composition/064-multi-tenant-architecture.md) for durable architectural decisions (`D-01`–`D-09`), invariants (`INV-1`–`INV-9`), and package topology.

Current live constraints verified in the workspace:
- **5-layer dependency graph (`ADR-0050`):** `@nextrush/types` & `@nextrush/stage-meta` (L1) → `@nextrush/auth`, `@nextrush/class`, `@nextrush/tenancy` (L3, same-layer peer optional only, zero runtime edge between `@nextrush/tenancy` and `@nextrush/auth`) → `nextrush` (L4 optional peer subpath).
- **Zero-`reflect-metadata` Class DI (`packages/class/src/module-bootstrap.ts`, `packages/di`):** Dependencies declare `static readonly inject = [...] as const`. `ROUTE_CONTEXT` (`packages/class/src/types.ts:35`) auto-registers `{ scope: 'request' }` whenever any provider references it, enabling request-scoped DI without `AsyncLocalStorage`.
- **Stage compilation (`packages/class/src/route-compiler.ts`, `packages/stage-meta`):** `composeMiddlewares` runs before `composeGuards`, which runs before `composeValidators`, `composeInterceptors`, and `runDirect`. Method metadata overwrites identical controller keys, so per-kind symbols are required for hierarchical `@Narrow`.

## Goals / Non-Goals

**Goals:**
- Trace exact execution, ownership, state machines, and teardown paths for Phase 1 (`M-01`–`M-03` Core) and Phase 2 (`M-04`–`M-06` Extensions).
- Eliminate the 512-line 12-closure god-function in `packages/identity/tenancy/src/tenancy.ts` by separating cohesive modules (`builder.ts`, `lookup.ts`, `pipeline.ts`, `cache.ts`, `selectors.ts`, `context.ts`, `json-freeze.ts`, `errors.ts`, `isolation.ts`, `class.ts`, `propagation.ts`, `pool.ts`).
- Lock concrete state transitions, bounds, error codes, and test-layer boundaries before any implementation task starts.

**Non-Goals:**
- Re-justifying rejected alternatives already recorded in `RFC-064 §§9–10` (e.g., `composite()`, `Date`/`Map` in `Tenant.data`, separate workspace packages, unified `.derive()`).
- Implementing vendor-specific Redis, Kafka, BullMQ, or ORM/RLS clients.

## Execution Paths & Module Architecture

### 1. L1 Shared Contracts (`@nextrush/types` & `@nextrush/stage-meta`)

- **`packages/types/src/tenancy.ts`:** Pure data interfaces only: `ScopeNode<K>`, `TenantScopePath<K>`, `Tenant<TData, K>` (`{ tenantId, path, data, region?, cell?, version? }`), `ScopedGrant<TRole, TPermission, K>` (`{ tenantId, path, roles, permissions, inherit? }`). Delete `TenantContext` alias and remove `source` from `Tenant`.
- **`packages/stage-meta/src/symbols.ts` & `tenancy-binding.ts`:**
  - Export `MAX_TENANT_ID_LENGTH = 128`, `MAX_SCOPE_DEPTH = 16`, `TENANT_CONTEXT_KEY`, `TENANCY_STAGE_KEY`, `AUTH_REBIND_HOOK_KEY`, `ALLOW_CROSS_TENANT_AMBIENT_KEY`.
  - Delete `isLegacyCompatible()` and two-way `isPrefixCompatible()`.
  - Implement strictly one-way `bindingCoversPath(grant, targetTenantId, targetPath)`:
    1. Own-key validate `grant.tenantId === targetTenantId` (non-empty, `<= 128`, no CTL/whitespace/proto key).
    2. Require `Array.isArray(grant.path)` (`<= 16` valid `ScopeNode`s; `undefined` fails closed).
    3. If `grant.inherit === false`: `grant.path.length === targetPath.length` and every `(kind, id)` equals.
    4. Else (`inherit !== false`): `grant.path.length <= targetPath.length` and every `grant.path[i]` equals `targetPath[i]`.

### 2. `@nextrush/auth` (`0.3.0-beta.0` Clean-Break) & `@nextrush/class` Guard Order

- **Scope & Grants Normalization (`packages/identity/auth/src/{types,context,authority,facade,helpers,jwks}.ts`):**
  - `TenantScope` shrinks to `{ tenantId: string; path: readonly ScopeNode[]; metadata?: Readonly<Record<string, unknown>> }`.
  - Reject any unknown/legacy keys (`orgId`, `branchId`, `workspaceId`) or inherited keys during `normalizeScope()`.
  - `AuthenticatedAuthContext` & `'active'` `AuthorityResolution`:
    - **Multi-tenant mode (`grants` present):** Validate `1 <= grants.length <= 256` (empty `grants: []` produces zero effective roles/permissions; `> 256` fails closed with `AUTH_CONFIG_INVALID`), freeze every grant, forbid combining top-level `roles`/`permissions` with `grants` (`AUTH_CONFIG_INVALID`). Project `auth.roles` and `auth.permissions` strictly from grants satisfying `bindingCoversPath(grant, activeTenantId, activePath)`.
    - **Single-tenant mode (`grants` absent):** Top-level `roles`/`permissions` remain valid **only** when `ctx.state[TENANT_CONTEXT_KEY]` is absent OR `ctx.state[ALLOW_CROSS_TENANT_AMBIENT_KEY]` / `allowCrossTenantAmbient: true` is active; otherwise fail closed (`403 AUTHZ_SCOPE_DENIED` / masked `404`).
  - `grantedScopes(auth, { role?, permission? })`: Scans frozen `auth.grants` and returns deduplicated `TenantScopePath[]` matching the filter.
  - **Auth Rebind Hook:** When `resolveAuthority` / `setAuth` stores a `grants`-backed auth context, it writes a non-enumerable callback at `ctx.state[AUTH_REBIND_HOOK_KEY](nextTenant)`. When `narrow()` deepens `tenant.path` after auth ran, it invokes the hook synchronously to recompute projected `roles`/`permissions` and replace the frozen auth slot (or throws `500` fail-closed if an authenticated context has no rebind hook).
  - **Symmetric `allowCrossTenantAmbient`:** Sets `ctx.state[ALLOW_CROSS_TENANT_AMBIENT_KEY] = true` so `@nextrush/tenancy`'s `enforceAuth()` skips mismatch denial when auth ran first, matching tenancy-first behavior.
  - **JWKS (`packages/identity/auth/src/jwks.ts`):** Replace hardcoded `orgId` mapping with configurable `scopeClaims?: readonly { claim: string; kind: string }[]` emitting `path: ScopeNode[]` and `grants` when `tenantClaim` is configured.
- **`@nextrush/class` (`packages/class/src/{types,decorators,route-compiler}.ts`):**
  - Widen `@UseMiddleware` parameter type to `MiddlewareFn | Middleware`.
  - During `route-compiler.ts` guard-list assembly, inspect `TENANCY_STAGE_KEY` vs auth `StageEffects` (`ENFORCES_AUTHN | ENFORCES_AUTHZ`): if any auth guard appears before a tenancy guard on the same route, throw `TENANT_CONFIG_INVALID` at compile/boot time before serving requests.

### 3. `@nextrush/tenancy` Core Pipeline & State Machines

```text
Request -> middleware(ctx, next) [NON-ASYNC]
  1. skip(ctx)? -> markMounted -> return next()
  2. select(ctx) -> malformed: throw 400 | absent: optional ? markMounted + next() : throw 404
  3. L1 memoryCache.get(key) [SYNC, skipped if bypassCache]
     ├─ SYNC HIT -> checkRegionCell -> sync admit? -> enforceAuth -> storeTenant -> return next() [0 PROMISES]
     └─ MISS / ASYNC STORE / ASYNC ADMIT -> continueAsync(ctx, next, ...)
          a. L2 TenantStore.get(prefixedKey) [raw pre-schema JSON envelope; onStoreError policy]
             └─ HIT -> schema(rawData) -> strictJsonFreeze -> populate L1
          b. MISS -> single-flight Lookup (waiters++, ref-counted AbortController, timeoutMs, maxInFlight)
             └─ resolve({ source, value, signal }) -> schema -> strictJsonFreeze -> write L2 raw + L1
          c. checkRegionCell -> admit(tenant, req) -> enforceAuth -> storeTenant -> emit(durationMs) -> next()
```

- **Strict JSON Validator & Freezer (`json-freeze.ts`):** Single recursive pass (`MAX_DEPTH = 32`, `activeStack` cycle check, own property descriptors checked via `Object.getOwnPropertyDescriptor` to reject getters/setters):
  - Accepts ONLY: `string`, `boolean`, `null`, `typeof v === 'number' && Number.isFinite(v)`, dense `Array` (`i in arr` for every `0..len-1`), and plain `Object` (`proto === Object.prototype || proto === null`, stripping forbidden proto keys).
  - Rejects: `undefined` object values or non-JSON types (`Date`, `Map`, `Set`, `BigInt`, `RegExp`, `Uint8Array`, `function`, `symbol`, `NaN`, `Infinity`, sparse array, getter/setter, cycle) with `500 TENANT_INVALID_RECORD`.
  - Freezes every object and array bottom-up (`Object.freeze`).
- **Ref-Counted Single-Flight Cancellation (`lookup.ts`):**
  - Each `Lookup` holds `{ promise, controller, waiters: number, settled: boolean, abandoned: boolean }`.
  - Joining waiter increments `waiters++`. If caller's `signal` aborts: immediately reject caller with `499 TENANT_REQUEST_ABORTED`, decrement `waiters--`; if `waiters === 0 && !settled`, delete from `inFlight`, mark `abandoned`, and call `controller.abort(err)`.
  - A caller without a `signal` pins `waiters` (cannot drop to 0 while it waits).
  - `active++` on start; `active--` **only** inside `run().finally(...)`. If `timer` fires or `waiters === 0` aborts and `run()` is still unsettled, emit `onEvent({ type: 'error', stage: 'resolve', code: 'TENANT_RESOLVER_STALE_ABANDONED', ... })` so hung DB drivers surface immediately while `maxInFlight` remains honest.
- **Two-Stage `narrow()` & Separate Scope Cache (`pipeline.ts`, `cache.ts`):**
  - `erp.narrow(kind, paramOrSelector, opts?)` verifies root tenant exists on `ctx.state[TENANT_CONTEXT_KEY]` (same owner; else `500 TENANT_NOT_MOUNTED`) and verifies `DI_SEALED_KEY` is not set (else `500 TENANT_STATE_CONFLICT`).
  - Reads param/selector (missing route param -> `500 TENANT_CONFIG_INVALID`).
  - Looks up `(tenant.tenantId, tenant.version ?? 0, framePath(tenant.path), kind, value)` in a dedicated bounded scope LRU (never touches root tenant cache).
  - On miss, calls `resolveScope({ tenant, kind, value, signal })`, validates strictly monotonic extension (`nextPath.length > tenant.path.length`, exact prefix match, `nextPath.at(-1).kind === kind`, `nextPath.length <= 16`; else `500 TENANT_INVALID_RECORD`).
  - Constructs lightweight frozen child `Tenant` reusing the exact root `tenant.data` reference (`===`), runs route `admit()`, invokes `AUTH_REBIND_HOOK_KEY` if auth already ran (or fails closed `500` if auth exists without rebind hook), runs `enforceAuth()`, and stores narrowed `Tenant`.
- **Cache Invalidation (`cache.ts`):**
  - L1 maintains `positive: Map<string, Entry>`, `byTenantId: Map<string, Set<string>>`, and `negative: Map<string, Entry>`.
  - `invalidateLocal(tenantId)`: removes only `byTenantId.get(tenantId)` keys from `positive` (O(k) where k = aliases for that tenant) and leaves `negative` untouched. Full `invalidateLocal()` clears `positive`, `byTenantId`, and `negative`.
  - `invalidate(tenantId?)`: advances single `generation`, calls `invalidateLocal`, awaits `store?.invalidate({ namespace, tenantId })` (throwing `503 TENANT_CACHE_FAILED` on failure), and invokes `onInvalidate?.(tenantId)`.

### 4. Class DI Handle (`packages/identity/tenancy/src/class.ts`)

- `defineClassTenancy(name?)` mirrors `defineTenancy()` plus `.inject(...tokens)` and `.resolve((...deps) => fn)` / `.resolveScope((...deps) => fn)`:
  - Generates per-handle private `TENANCY` token, `TENANT` token (`{ scope: 'request', inject: [TENANCY, ROUTE_CONTEXT], useFactory }` sealing `DI_SEALED_KEY` on read), `CURRENT` accessor (optional `/cls` bridge), unique `ModuleClass` (`DynamicModule` so module deduplication isolates multiple tenancies), singleton `Guard` (tagged `TENANCY_STAGE_KEY` + `StageKind.GUARD` + `StageEffects.PARSES_IDENTITY`), per-kind `@Narrow(kind, param)` decorators (writing `Symbol.for(...)`-free per-handle metadata map), `@CurrentTenant()`, `@Skip()`, `@Optional()`.
  - Guard verifies its injected `tenancy` matches the singleton instance built for the container (if a resolver dep caused request-scope bubbling via `ROUTE_CONTEXT`, fails with `500 TENANT_CONFIG_INVALID`).

### 5. Propagation (`propagation.ts`) & Active-Lease Resource Pool (`pool.ts`) — Phase 2

- **Propagation:**
  - `createTenantSigner({ issuer, activeKeyId, keys, ttlMs })` imports HMAC-SHA256 `CryptoKey`s lazily (per-instance `Map`, no global cross-request promise cache that could break `workerd`!), signs `v1.<kid>.<b64url(canonicalJson)>.<b64url(mac)>` (`<= 4,096 B`, `path.length <= 16`).
  - `createTenantVerifier({ audience, allowedIssuers, keys, clockSkewMs = 5_000, allowedRegions?, maxTokenBytes = 4_096, replayStore? })` validates size → 4-segment shape → `kid` presence → constant-time `crypto.subtle.verify` → JSON parse → `iss`/`aud`/`exp`/`iat`/`region`/`path` → optional `replayStore.claim(jti, ttlSec)`. Any failure throws `401 TENANT_TOKEN_INVALID` with a non-fallback sentinel so `.from(trustSigned(verifier), subdomain(...))` never falls through.
  - Queue `tenancy.load(tenantId, { path?, minVersion?, actorId?, signal? })`: trusted internal API bypassing HTTP `admit()`, enforcing `schema`, `regions`/`cells`, `minVersion` (`503 TENANT_STALE`), and canonical `path` check (`409 TENANT_SCOPE_MOVED` via `resolveScope` when `path` is provided).
- **Resource Pool (`pool.ts`):**
  - Entry states: `'initializing' | 'active' | 'draining' | 'disposed'`.
  - `use(tenant, fn, { signal? })`: computes composite `key(tenant)`; coalesces concurrent cold `create()` calls; removes entry immediately if `create()` rejects; increments `activeLeases++` before `fn(resource)` and decrements in `finally`. If an entry was evicted by LRU or `invalidate()` while `activeLeases > 0`, it sits in `'draining'` and invokes `dispose(resource, key)` the instant `activeLeases` hits `0`.
  - `close()`: sets `closed = true` (rejecting new `use()`), marks all active entries `'draining'`, awaits all in-flight `initializing` and `activeLeases` promises, and disposes every entry cleanly.

## Decisions

Durable decisions `D-01` through `D-09` are locked in [`RFC-064 §2`](../../../docs/RFC/framework-composition/064-multi-tenant-architecture.md#2-decision-summary). Key design-level refinements locked here:
1. **Single `generation` counter** owned by `lookup.ts` + `cache.ts` coordinator (eliminating the dual-generation split across the old draft's `tenancy.ts` and `cache.ts`).
2. **Per-instance Web Crypto key cache** in `propagation.ts` (avoiding shared module-level promise caching that violates Cloudflare `workerd` I/O isolation).
3. **Sync-first `enter(ctx)` branching** matching `packages/identity/auth/src/authority.ts:493`, returning `void` directly on sync L1 hit + sync `admit`.

## Risk-Ranked Failure Analysis & Scenario Matrix

| Risk Rank | Failure Mode | Preconditions & Interacting State | Blast Radius | Detection / Containment / Recovery | Dimension Covered |
| --- | --- | --- | --- | --- | --- |
| **P0-1** | Sibling-company or branch-to-root role escalation | Multi-grant ERP user hits sibling company or parent route | Cross-entity unauthorized access | One-way `bindingCoversPath()` + required `tenantId` & `path` + effective role projection | Adversarial / Ordering |
| **P0-2** | Unscoped auth accepted on multi-tenant route | Provider returns flat `roles` while `@nextrush/tenancy` mounted | Cross-tenant access by global token | Fail-closed `403` unless `allowCrossTenantAmbient: true` | State interaction |
| **P0-3** | Inverted Class guard order (`AuthGuard` before `erp.Guard`) | Route decorators mounted in wrong order | Stale/missing tenant during auth | Boot-time `TENANT_CONFIG_INVALID` in `route-compiler.ts` | Startup / Ordering |
| **P0-4** | Active DB pool closed mid-transaction on LRU eviction | `maxEntries` exceeded while slow query holds resource | Aborted SQL tx / partial writes | `activeLeases` ref-count delays `dispose()` until release | Concurrency / Cleanup |
| **P0-5** | Confused-deputy or forged microservice HMAC header | Leaked key or untrusted client header reaches downstream | Cross-tenant impersonation | Separate signer/verifier, `aud`/`iss`/`kid`/`exp`/`jti`, `401` zero-fallback | Security / Retries |
| **P1-1** | Coalesced lookup orphans DB query when all callers abort | `coalesce: true` + client disconnect storm | DB pool exhaustion | Ref-counted `waiters` aborts `controller`; `active` stays pinned until settle | Timeout / Cancellation |
| **P1-2** | L2 store outage or cross-pod suspension staleness | Redis blip or Pod A suspends while Pod B serves L1 | Outage or stale suspended tenant | `onStoreError` policy, `onInvalidate`/`invalidateLocal`, `minVersion`, `bypassCache` | Partial failure / Distributed |
| **P1-3** | Transforming schema double-runs or misses on L2 | Custom `TenantStore` + Zod `.transform()` | 100% cache miss or corrupted data | Raw pre-schema JSON envelope in L2 | Boundary / Serialization |
| **P1-4** | Non-JSON mutation (`Date.prototype.setTime`) | Resolver returns `Date`/`Map`/getter | Cross-request cache corruption | Strict JSON validator rejects at `500 TENANT_INVALID_RECORD` | Malformed / Hostile input |
| **P1-5** | Wrong-region access or moved-org async job | EU tenant hits US cell; branch moved before queue runs | GDPR breach / wrong-entity job | `421 TENANT_WRONG_REGION`, `409 TENANT_SCOPE_MOVED` | Multi-region / Lifecycle |
| **P2-1** | Sync cache-hit Promise tax or `workerd` I/O sharing | Hot L1 traffic or Cloudflare Workers concurrent requests | Latency/GC overhead or `workerd` error | Sync `enter(ctx)` returning `undefined`; `coalesce: false` option | Runtime differences / Perf |

*N/A dimensions:* Hardware/SIMD micro-tuning and OS socket-level tuning are N/A for this change because `@nextrush/tenancy` operates purely above the HTTP adapter boundary on parsed headers/params/URLs.

## Test-Layer & Real-Boundary Verification Matrix

| Scenario Family | Test Layer | Real Component Boundary | Independent Oracle / Assertions | Target Command / Suite |
| --- | --- | --- | --- | --- |
| P0 ScopedGrant, sibling isolation, branch-to-root denial, unscoped-on-ambient fail-closed, `allowCrossTenantAmbient` symmetry, rebind hook | Integration + Property (`fast-check`) | Real `createApp()` + `toFetchHandler()` + `@nextrush/auth` + `@nextrush/tenancy` | Exact status (`200`/`403`/`404`/`500`), error `.code`, byte-identical `404` body, `grantedScopes()` set equality, mutation-verified (reverting one-way check fails test) | `pnpm --filter @nextrush/auth test` & `pnpm --filter @nextrush/stage-meta test` |
| Zero-annotation TS inference (`defineTenancy`, transforming schema input rejection, `defineClassTenancy`, `UseMiddleware`) | Compile-time Type Test | Real `tsc --noEmit --strict` + `bun check` | Positive types compile with zero `<TData>`; negative `@ts-expect-error` lines fail without directive | `pnpm --filter @nextrush/tenancy typecheck` + dedicated type-test file |
| Strict JSON freeze, selector host/Unicode/IP/traversal hardening, scoped `tenantKey` framing | Unit + Property (`fast-check`) | Real `json-freeze.ts`, `selectors.ts`, `isolation.ts` | Generated arbitrary JSON vs hostile JS objects; prototype unpolluted; `tenantKey` injectivity across `a:b` + `c` vs `a` + `b:c` | `pnpm --filter @nextrush/tenancy test` |
| Sync L1 hit (`undefined` return), ref-counted partial/full cancel, hung resolver `maxInFlight`, L2 raw-envelope transforming schema, `onStoreError`, `byTenantId` negative-LRU preservation | Concurrency & Lifecycle Integration | Real `defineTenancy()` + `createMemoryTenantStore()` + `AbortController` | `expect(mw(ctx, next)).toBeUndefined()`; `signal.aborted === true` on last waiter; exact `resolve` call counts; negative LRU hit count preserved after `invalidate(id)` | `pnpm --filter @nextrush/tenancy test` |
| ERP two-stage `narrow()`, Class DI (`defineClassTenancy`, `ROUTE_CONTEXT`, concurrent interleaving, compile-time inverted guard order error) | End-to-End Class Integration | Real `createApp()` + `registerModule()` + `@nextrush/class` + `@nextrush/di` | Concurrent requests isolated; same root `tenant.data` ref (`toBe`); `registerModule()` throws `TENANT_CONFIG_INVALID` on inverted guards | `pnpm --filter @nextrush/tenancy test` & `pnpm --filter @nextrush/class test` |
| HMAC signer/verifier (`kid`, `aud`, `iss`, `exp`, `jti`, `>4KB`, `allowedRegions`, zero fallback), queue `load()` (`409`/`503`), region/cell (`421`) | Security Integration | Real Web Crypto `crypto.subtle` across Node 26, Bun 1.5, Deno 2.9 | Tampered/wrong-aud/replayed/expired all return `401 TENANT_TOKEN_INVALID` with `0` fallback selector calls | `pnpm --filter @nextrush/tenancy test` + `bun test` + `deno eval` |
| `createTenantResourcePool` single-flight, active-lease eviction delay, failed-init eviction, `close()` drain | Lifecycle Concurrency | Real `createTenantResourcePool()` with deferred promises | `create` count = `1` for 20 concurrent callers; `dispose` count = `0` during active lease, `1` immediately after release; post-`close` `use()` rejects | `pnpm --filter @nextrush/tenancy test` |
| Packaging, portability, bundle budget, docs, static analysis | Monorepo CI Gates | Full workspace + `apps/website` | `0` violations across `validate:v5-invariants`, `validate:architecture-boundaries`, `validate:ax-errors`, `validate:security-hygiene`, `validate:bundle-size`, `exports:check`, `docs:verify`, `next build`, `pnpm security:codeql` | Exact gate commands in `tasks.md` |

## Performance Verification (Sync Cache-Hit Fast Path)

- **Claim scope (honest):** `tenancy.middleware()(ctx, next)` avoids allocating a `Promise` inside tenancy on synchronous L1 hits with sync/absent `admit`. Full end-to-end HTTP pipeline allocation depends on downstream handlers and adapters and is NOT claimed to be globally zero-Promise.
- **Verification:** Deterministic unit assertion (`expect(result).toBeUndefined()`) plus Node `v26.15.1` / Bun `1.5.0` micro-check comparing sync L1 hit vs async `handle()` baseline (reporting versions, warmup, 5 paired runs, and median).

## Risks / Trade-offs

See [`RFC-064 §6a`](../../../docs/RFC/framework-composition/064-multi-tenant-architecture.md#6a-trade-offs) and [`RFC-064 §11`](../../../docs/RFC/framework-composition/064-multi-tenant-architecture.md#11-risks--mitigations). Key residual trade-offs:
- `@nextrush/auth` `0.3.0-beta.0` is a pre-`1.0` breaking bump requiring mechanical migration of `orgId`/`branchId`/`workspaceId` to `path: ScopeNode[]` and multi-tenant flat `roles` to `grants[]` (mitigated by explicit migration guide & changeset).
- Cloudflare `workerd`, Vercel/Netlify Edge, AWS Lambda, GCF, and Azure Functions remain explicitly labeled `UNMEASURED` until real runner conformance executes.
