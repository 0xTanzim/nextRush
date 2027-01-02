# RFC-064: Day-Zero Multi-Tenant Architecture (`@nextrush/tenancy`), Hierarchical Scoped Roles, Class DI Parity, and Distributed ERP Propagation

| Field | Value |
| --- | --- |
| **RFC** | `064` |
| **Group** | `framework-composition` |
| **Profile** | `High-impact` (new L3 backbone package, L1 type & stage-meta contracts, cross-package `@nextrush/auth` security remediation, `@nextrush/class` DI integration, distributed propagation wire format) |
| **Decision Status** | `In Review` (Architecture Freeze v1.1 — Option B `@nextrush/auth` `0.3.0-beta.0` clean-break folded in) |
| **Implementation Status** | `Verified` (`6 / 6` milestones verified; `APPROVE_WITH_NOTES` from independent Grok Round 4 judge; `workerd`/Edge/Lambda & real multi-process Redis remain `UNMEASURED`) |
| **Author** | NextRush Core Architecture (synthesized from two independent `$arena` reviews + external review) |
| **Created** | `2026-12-31` |
| **Related RFCs / ADRs** | Supersedes [`RFC-063 §17`](063-decoupled-auth-and-class-guard-parity.md#17-pre-auth-multi-tenancy-layer-nextrushtenancy-v22--future-work); aligns with [`ADR-0044`](../../adr/governance/ADR-0044-v5-hardened-product-call-register.md), [`ADR-0049`](../../adr/framework-composition/ADR-0049-hexagonal-auth-context-and-policy-engine.md), [`ADR-0050`](../../adr/package-governance/ADR-0050-five-layer-independent-package-architecture.md) |

### Progress Tracker

`[████████████████████]` **100%** (`6 / 6` milestones verified; Round 4 Grok adversarial judge: `APPROVE_WITH_NOTES`; `workerd`/Edge/Lambda & real multi-process Redis `UNMEASURED`) · **Current focus:** Ready for maintainer commit/push decision

---

## 0. Revision History

| Version | Date | Summary |
| --- | --- | --- |
| `1.0` | `2026-12-31` | Initial Architecture Freeze RFC replacing the uncommitted pre-release draft in `RFC-063 §17`. Locks L1 strict-JSON `Tenant`, stutter-free tree-shakeable `defineTenancy()` & `defineClassTenancy()`, two-stage `narrow()`, P0 `ScopedGrant` + one-way auth binding, distributed cache consistency contract, separate `createTenantResourcePool()`, HMAC signer/verifier propagation, and separate `region`/`cell`/`version` fields. |
| `1.1` | `2026-12-31` | Adopted Option B pre-`1.0` clean-break for `@nextrush/auth` (`0.2.0-beta.2 -> 0.3.0-beta.0`): deleted legacy `orgId`/`branchId`/`workspaceId` fields, `isLegacyCompatible()`, two-way `isPrefixCompatible()`, and multi-tenant flat-`roles` duality. Made `grants: readonly ScopedGrant[]` the sole multi-tenant authorization model while keeping unscoped `roles`/`permissions` strictly for single-tenant (non-tenancy) apps — failing closed if an ambient tenant is present without `allowCrossTenantAmbient: true`. |
| `1.2` | `2027-01-02` | Phase 1 hardening (`openspec/changes/tenancy-phase-one-hardening`): hard `maxLiveEntries` admission cap (`503 TENANT_POOL_OVERLOADED`), `createTimeoutMs`/`disposeTimeoutMs`/`idleTtlMs`/`onError`/`invalidateMatch`, `close()` initializer abort, exclusive-owner auto-drain on `Tenancy` invalidation; bounded L2 `TenantStore` I/O (`timeoutMs`, `maxRecordBytes: 65_536` pre-`JSON.parse()`), `load({ minVersion })` L2 write-back through `pendingWrites` fence, `invalidateLookup(ref)` / `invalidateLookupLocal(ref)`, finite `cache.clock()` fail-closed guard; coalesced & backpressured `narrow()` with sync L1 zero-Promise fast path; cross-package fixes (`@nextrush/class` `GUARD_DENY_STATUS_KEY = 404`, `@nextrush/auth/testing` `grants`, `@nextrush/testing` `imports`, `TenantClsStore<TData, K>`, `ScheduleTenant` optional metadata). |
| `1.3` | `2027-01-02` | Phase 2 AX & observability (`openspec/changes/tenancy-phase-two-ax-observability`): L1 `forwardStageMeta()` forwards `TENANCY_STAGE_KEY`, new `isTenancyStage()` helper, and validated optional `region`/`cell` on `AmbientTenantBinding`; `@nextrush/class` propagates `TENANCY_STAGE_KEY` onto lowered `StageKind.GUARD` and fused `StageKind.HANDLER` stages; pre-computed deeply frozen secret-free `tenancy.describe()` (`schema: 'nextrush.tenancy.v1'`) on `Tenancy` and `ClassTenancyHandle`; `@nextrush/ax` projects `tenantScoped` in `ApplicationModel`, `securityHash`, and `nextrush.matrix.v1` JSON plus `NR_SEC_AUTH_BEFORE_TENANCY` with strict `i > firstAuthIdx`; `@nextrush/telemetry` adds opt-in `TelemetryOptions.readAmbientTenant` inside `finalizeRequest()` (sampled spans & wide events only, zero Prometheus labels) and allowlists `nextrush.tenant.{id,region,cell}` from opaque-credential false positives in `redactor.ts` while preserving secret scrubbing and custom `redactAttribute` hooks. |

---

## 1. Summary

**Observed:** The uncommitted pre-release `@nextrush/tenancy` draft on branch `feat/nextrush-tenancy` established strong HTTP host/path hardening and L1 `stage-meta` separation, but live probes and adversarial architecture review uncovered critical TypeScript ergonomics, runtime, Class-DI, distributed ERP, and cross-package authorization defects (including a live sibling-scope role escalation in `@nextrush/auth`, broken zero-annotation TS inference, unconditional Promises on sync cache hits, transforming-schema cache misses, non-cancellable coalesced lookups, `Date`/`Map` prototype mutation bypasses, and a runtime-unsound `Omit<TenantRequest, 'get'>` hack).

**Proposed:** Freeze a clean Day-Zero multi-tenant system architecture before first publication, delivered in **two disciplined phases**:
1. **Day-Zero Core (`M-01`–`M-03`):** P0 `@nextrush/auth` / `@nextrush/stage-meta` scoped-role security remediation; strict JSON-only L1 `Tenant<TData, TKind>` (`region?`, `cell?`, `version?`); stutter-free tree-shakeable `defineTenancy()` builder with zero-annotation TS inference; sync L1 cache-hit fast path; ref-counted coalesced cancellation; two-stage global root + route `narrow()`; explicit distributed cache consistency contract; and first-class zero-`reflect-metadata` Class DI parity (`defineClassTenancy()`).
2. **Day-Zero Production Extensions (`M-04`–`M-06`):** Separate Web Crypto HMAC-SHA256 `@nextrush/tenancy/propagation` (`createTenantSigner` / `createTenantVerifier` + queue `load()`), active-lease-protected `createTenantResourcePool()`, multi-region/cell `421` enforcement, multi-runtime verification, docs/skills sync, and local CodeQL gate.

---

## 1a. Terminology

| Term | Definition |
| --- | --- |
| **Tenant** | Top-level isolation root (customer, holding company, or organization) identified by `tenantId`, owning immutable JSON `data` and optional `region`, `cell`, and `version`. |
| **Scope Node (`ScopeNode<K>`)** | One ordered hierarchy level beneath a tenant (`{ kind, id }`), e.g. `{ kind: 'company', id: 'c1' }`, `{ kind: 'branch', id: 'berlin' }`, `{ kind: 'department', id: 'hr' }`. |
| **Narrowing (`narrow`)** | Strictly monotonic downward extension of `tenant.path` on a route or sub-router after the global root tenant is resolved, sharing the root's frozen `data` reference. |
| **Region (`region`)** | Legal / data-residency boundary (e.g. `'eu'`, `'us'`, `'ap'`). |
| **Cell (`cell`)** | Deployment / sharding blast-radius unit within a region (e.g. `'eu-cell-1'`, `'eu-cell-2'`). |
| **Version (`version`)** | Monotonic revision number owned by the source of truth, used to detect stale caches and cross-service envelopes. |
| **Scoped Grant (`ScopedGrant`)** | Additive authorization binding `{ tenantId, path, roles, permissions, inherit? }` evaluated one-way against the active tenant path. |
| **Resource Pool** | Bounded LRU manager for live, non-serializable handles (DB shard pools, SDK clients) with active-request lease protection so eviction never closes an in-use connection. |

---

## 2. Decision Summary

| # | Decision | Status |
| --- | --- | --- |
| **D-01** | Keep **one** Layer-3 workspace package `@nextrush/tenancy` with `sideEffects: false` subpaths (`.`, `/class`, `/cls`, `/propagation`, `/testing`). No new workspace packages on Day Zero. | `Proposed (Freeze)` |
| **D-02** | Replace `createTenancy({...})` + `firstOf()` + `composite()` with a stutter-free, tree-shakeable 2-stage immutable builder `defineTenancy()` using standalone selectors (`subdomain()`, `customDomain()`, `header()`, `pathParam()`, `pathSegment()`, `customSource()`) and result helpers (`okTenant()`, `tenantNotFound()`, `tenantDenied()`). | `Proposed (Freeze)` |
| **D-03** | Restrict cached `Tenant.data` strictly to pure JSON values (rejecting `Date`, `Map`, `Set`, `BigInt`, getters, functions, symbols, non-finite numbers, sparse arrays, cycles). Remove `source` from `Tenant` (keep on lookup & events) and delete redundant `TenantContext` alias. Add optional `region?: string`, `cell?: string`, `version?: number`. | `Proposed (Freeze)` |
| **D-04** | Separate request-local computed values (plain TS functions or request-scoped DI services) from shared live resources (`createTenantResourcePool()` with single-flight init, active-lease eviction protection, and `close()` drain). Do not overload a single `.derive()` API for both. | `Proposed (Freeze)` |
| **D-05** | Resolve root tenant globally once (`middleware()`), narrow org hierarchy per route (`narrow()`) via a separate bounded scope cache sharing root `tenant.data`. | `Proposed (Freeze)` |
| **D-06** | Provide first-class Class DI via `defineClassTenancy()` exporting one import-time handle (`module()`, `TENANT` via `ROUTE_CONTEXT` with zero `AsyncLocalStorage`, `CURRENT` via `/cls`, single `Guard`, `@Narrow`, `@CurrentTenant`, `@Skip`, `@Optional`). Enforce tenancy-before-auth ordering at route compilation and delete the `Omit<TenantRequest, 'get'>` hack. | `Proposed (Freeze)` |
| **D-07** | Adopt pre-`1.0` clean-break in `@nextrush/auth` (`0.2.0-beta.2 -> 0.3.0-beta.0`) + `@nextrush/stage-meta`: delete legacy `orgId`/`branchId`/`workspaceId` fields, `isLegacyCompatible()`, and two-way `isPrefixCompatible()`. Make `TenantScope = { tenantId, path }` the sole scope shape and `grants: readonly ScopedGrant[]` (requiring `tenantId` + explicit `path`) the sole multi-tenant permission model; emit `ScopeNode[]` from JWKS mappers; keep unscoped `roles`/`permissions` strictly for single-tenant (no-tenancy) apps, failing closed when an ambient tenant is present unless `allowCrossTenantAmbient: true`. | `Proposed (Freeze)` |
| **D-08** | Lock an explicit distributed cache consistency contract (`bounded-ttl` default, raw-envelope L2 `TenantStore` with mandatory `namespace` & `invalidate()`, `onInvalidate` broadcast hook + `invalidateLocal()`, `version`/`minVersion` watermark, `bypassCache` route option, `onStoreError` policy). | `Proposed (Freeze)` |
| **D-09** | Split `@nextrush/tenancy/propagation` into explicit `createTenantSigner` (Gateway) and `createTenantVerifier` (Downstream, per-issuer/audience key scoping, Web Crypto HMAC-SHA256 `v1.<kid>.<claims>.<mac>`). Default downstream mode = verify + local `load()`; queue consumers use `load(tenantId, { path, minVersion, actorId? })`. | `Proposed (Freeze)` |

---

## 2a. Decision Drivers

1. **Zero-annotation TypeScript DX & AX:** Developers and coding agents must get exact `TData`, schema input checking, `TSource`, and `TKind` inference without manual `<TData>` annotations or property-order traps.
2. **Simple SaaS → Large-Scale Distributed Microservices ERP:** Must work in 6 lines for a single-DB subdomain SaaS and scale cleanly to multi-region, N-level hierarchical (`Holding → Region → LegalEntity → Company → Branch → Department → Team`), multi-service ERPs without re-architecture.
3. **Hard Security Invariants (Fail-Closed by Default):** No sibling-scope role escalation, no mutable cached tenant state, no unsigned cross-service tenant spoofing, no decorator-order security roulette.
4. **Honest Multi-Runtime Portability:** Zero `node:*` in core, `/class`, `/propagation`, and `/testing`; request-scoped DI works on Cloudflare Workers without `AsyncLocalStorage`; unexecuted runtimes stay labeled `UNMEASURED`.
5. **Framework Owns Complexity, Developers Keep Control:** Hide single-flight cancellation, cache framing, framing-safe keys, and HMAC verification behind clean defaults while exposing explicit escape hatches (`customSource`, `admit`, `cacheStore`, `onEvent`, `bypassCache`, `load`).

---

## 3. Problem & Motivation

Live source inspection and probes executed on Node `v26.15.1` against the uncommitted `feat/nextrush-tenancy` working tree established **10 concrete defects** (`Observed` unless marked `Inferred`):

| # | Defect | Evidence (`Observed` / `Source`) |
| --- | --- | --- |
| 1 | **Zero-annotation TS inference breaks on real multi-branch `resolve()` + `admit()`** | `tsc --strict` probe: `TS18048: 'data' is possibly 'undefined'` (admit below resolve) and `TS2322: Type 'unknown'` (admit above resolve); `StandardSchemaV1<unknown, TData>` accepts `data: 12345` silently (`packages/identity/tenancy/src/tenancy.ts:216-218`, `packages/identity/tenancy/src/types.ts:119`). |
| 2 | **Sibling-scope & parent-route role escalation** | Live probe on Node 26: a branch-only `ADMIN` passed `requireRole('ADMIN')` on a tenant-root route because `packages/stage-meta/src/tenancy-binding.ts:103-106` is two-way and [`auth/helpers.ts:35`](../../../packages/identity/auth/src/helpers.ts#L35) ignores scope. |
| 3 | **Stale authority after route narrowing + asymmetric `allowCrossTenantAmbient`** | Live probe: [`auth/facade.ts:268`](../../../packages/identity/auth/src/facade.ts#L268) reuses prior authority after path narrows; `allowCrossTenantAmbient` returns `403` when auth runs before tenancy ([`auth/context.ts:540`](../../../packages/identity/auth/src/context.ts#L540)). |
| 4 | **Every cache hit allocates Promises & microtasks** | `packages/identity/tenancy/src/tenancy.ts:340,393,436,482` are all `async`; `middleware()` always returns `handle(ctx, optional).then(() => next())`. |
| 5 | **Coalesced lookups never cancel when all waiters abort** | `packages/identity/tenancy/src/tenancy.ts:360` passes `undefined` as `onLeave` when `coalesce: true`, leaving DB queries pinned until `timeoutMs`. |
| 6 | **Transforming schemas miss 100% on custom cache stores** | Live probe (2 resolver calls in 2 lookups): `packages/identity/tenancy/src/cache.ts:138-140` stores schema output and re-validates it as schema input. |
| 7 | **Prototype mutation bypasses "frozen" `Date` / `Map`** | Live probe: `Date.prototype.setTime.call(d, 0)` mutates cached `Date` inside `packages/identity/tenancy/src/context.ts:52-68`. |
| 8 | **Single-stage `composite()` causes cache explosion & `:param` deadlock** | Global `app.use()` sees `ctx.params` as `{}`; re-entering with narrower route scope throws `500 TENANT_STATE_CONFLICT` (`packages/identity/tenancy/src/context.ts:148`); `composite()` keys root cache by every leaf node (`packages/identity/tenancy/src/isolation.ts:72`). |
| 9 | **Runtime-unsound `Omit<TenantRequest, 'get'>` hack & missing Class DI** | `packages/identity/tenancy/src/types.ts:141` allows `RouteContext` without `get()` to compile while `packages/identity/tenancy/src/selectors.ts:116` throws `TypeError`; no DI-injected resolver or request-scoped tenant token exists. |
| 10 | **Cache invalidation hazards** | `packages/identity/tenancy/src/cache.ts:75` clears the entire `negative` LRU on targeted `invalidate(id)`; `packages/identity/tenancy/src/cache.ts:128,149` use a hardcoded 1,000-entry index and process-local `epoch` that never notifies sibling pods. |

---

## 4. Goals & Non-Goals

### Goals
- **G1:** Fix all 10 observed defects before `@nextrush/tenancy` is ever published (zero legacy baggage).
- **G2:** Deliver zero-annotation TypeScript inference for both 6-line SaaS apps and N-level hierarchical ERPs across Functional and Class tracks.
- **G3:** Lock deterministic execution order (tenancy + narrowing before route authorization) and one-way scoped-grant evaluation across `@nextrush/tenancy`, `@nextrush/stage-meta`, and `@nextrush/auth`.
- **G4:** Define a crisp distributed contract for multi-pod cache consistency, multi-region/cell placement (`region`, `cell`, `version`), signed HTTP propagation, queue `load()`, and lease-safe shared resource pools.
- **G5:** Keep core bundle lean, tree-shakeable (`sideEffects: false`), zero `node:*`, with verified sync cache-hit fast path (`undefined` return when sync).

### Non-Goals
- **NG1:** No built-in ORM, SQL/Postgres RLS transaction wrapper, or database driver (stays in app or Phase-2 ecosystem packages).
- **NG2:** No built-in Redis/Valkey/Kafka/BullMQ client or distributed pub/sub daemon (exposed via clean `TenantStore` and `onInvalidate` interfaces).
- **NG3:** No automatic HTTP reverse-proxy forwarding for `421` wrong-region responses (edge routers read `tenant.region`/`cell` or `onEvent` directly).
- **NG4:** No full ReBAC / Zanzibar graph engine or explicit deny/condition policy language inside `ScopedGrant` (stays behind `@nextrush/auth`'s `PolicyEvaluator`).
- **NG5:** No asymmetric Ed25519/JWKS cross-organization tenant federation in Day Zero (same `TenantVerifier` interface enables Phase-2 swap cleanly).

---

## 5. Impact

- **Touched workspace packages:**
  - L1: `@nextrush/types`, `@nextrush/stage-meta`
  - L3: `@nextrush/class`, `@nextrush/auth`, `@nextrush/tenancy` (new, unpublished)
  - L4: `nextrush` (optional `nextrush/tenancy` peer subpath; `0 B` impact on `nextrush` root)
- **Dependency direction:** Strictly preserves 5-layer boundaries (`ADR-0050`). `@nextrush/tenancy` and `@nextrush/auth` have **zero runtime dependency on each other** (communicate only via L1 `@nextrush/types` + `@nextrush/stage-meta`).
- **Bundle budgets:** `nextrush` root, `core-only`, `node-adapter`, `edge-adapter` remain `0 B` impacted. Any impact on `class-di` from `@UseMiddleware` / guard-order validation will be measured via `pnpm validate:bundle-size`.

---

## 6. Proposed Solution

The architecture rests on **five strict separations**:

1. **Pure JSON `Tenant` vs Live Resources:** Cached `Tenant.data` holds only strictly validated, deeply frozen JSON values. Live pools/clients live in `createTenantResourcePool()` with active-lease eviction protection.
2. **Global Root Resolution vs Route Narrowing:** `middleware()` resolves and caches the root tenant once; `narrow()` extends `tenant.path` monotonically on routes using a separate bounded scope cache sharing root `tenant.data`.
3. **Tenancy ("Where") vs Auth ("What"):** Tenancy establishes canonical `{ tenantId, path, region, cell, version }`; Auth projects effective roles/permissions for that exact path from `ScopedGrant[]` using one-way containment.
4. **Gateway Signer vs Downstream Verifier:** Propagation separates signing authority (`createTenantSigner`) from audience-scoped verification (`createTenantVerifier`), defaulting downstream services to verify + local `load()`.
5. **Tree-Shakeable Selectors + 2-Stage Builder:** Standalone selector functions (`subdomain`, `customDomain`, `header`, `pathParam`, `pathSegment`, `customSource`) keep unused parsers out of bundles while the 2-stage immutable builder (`defineTenancy` / `defineClassTenancy`) guarantees left-to-right TS inference without typestate bloat.

---

## 6a. Trade-offs

| Choice | What We Gain | Cost Accepted |
| --- | --- | --- |
| Strict JSON-only `Tenant.data` | Eliminates `Date`/`Map` prototype mutation bypass; 1:1 fidelity across L1 memory, L2 Redis, and wire propagation | ORM `Date` fields must be converted to ISO strings or epoch ms in `resolve()` or `schema` |
| Separate `createTenantResourcePool()` instead of `.derive()` | Zero ambiguity between request-local values and shared pools; active queries never killed on LRU eviction | One dedicated helper API for shared pools (Phase 2) |
| Standalone selectors passed to `.from(...)` instead of `.fromSubdomain()` on builder | `0 B` bundle cost for unused host/IPv6/path parsers | Callers import `subdomain` / `header` alongside `defineTenancy` |
| HMAC-SHA256 `kid` before Ed25519 | Zero dependencies, ~10× faster Web Crypto verify, sufficient for internal service mesh with per-issuer/audience keys | Shared secret can mint if leaked; mitigated by explicit signer/verifier split and scoped keys |
| Keeping `active` in-flight slot pinned when resolver ignores `AbortSignal` | Honest backpressure (`503 TENANT_RESOLVER_OVERLOADED`) instead of unbounded hung DB pools | Misbehaving resolvers that ignore `signal` still hold a slot until they settle (surfaced via `onEvent`) |

---

## 7. Architecture

### 7.1 End-to-End Request & Distributed ERP Topology

```mermaid
flowchart LR
  Req["Incoming HTTP Request"] --> Sel["Stage 1: Selectors\nsubdomain / customDomain / header"]
  Sel -->|malformed| E400["400 TENANT_INVALID_IDENTIFIER"]
  Sel --> Root["Root Resolution\nSync L1 Cache -> L2 Store -> Single-Flight resolve + schema"]
  Root --> Region{"Region / Cell Check"}
  Region -->|mismatch| E421["421 WRONG_REGION / WRONG_CELL\n(or masked 404)"]
  Region -->|match| Admit["Per-Request admit()"]
  Admit -->|deny| Deny["403 / 404 / 423 / 503"]
  Admit -->|allow| Narrow["Stage 2 (Route): narrow()\nSeparate Scope Cache -> Monotonic Path"]
  Narrow --> Auth["Stage 3: @nextrush/auth\nOne-Way ScopedGrant Projection"]
  Auth -->|mismatch / denied| E403["403 / masked 404"]
  Auth --> Handler["Handler / Class Controller\n(ROUTE_CONTEXT DI or CLS)"]
  Handler -->|HTTP HMAC header| Down["Downstream Microservice\ncreateTenantVerifier -> load()"]
  Handler -->|Queue envelope| Worker["Async Worker / Cron\nload(tenantId, path, minVersion)"]
```

*Proves strict one-way pipeline flow: root tenant resolution and route narrowing complete before route authorization, and downstream services/workers cross explicit trust boundaries.*

### 7.2 Package & Subpath Topology

```text
packages/types/src/tenancy.ts              (L1: ScopeNode, TenantScopePath, Tenant, ScopedGrant)
packages/stage-meta/src/tenancy-binding.ts (L1: TENANT_CONTEXT_KEY, binding, rebind & opt-out symbols, shared limits)
packages/class/src/...                     (L3: UseMiddleware accepts Middleware, compile-time guard order check)
packages/identity/auth/src/...             (L3: ScopedGrant[], one-way binding, grantedScopes(), rebind hook)
packages/identity/tenancy/                 (L3: single package, sideEffects: false)
  ├── .            defineTenancy, selectors, okTenant/tenantNotFound/tenantDenied, tenantKey, getTenant/requireTenant, TenantError
  ├── /class       defineClassTenancy (module, TENANT, CURRENT, Guard, @Narrow, @CurrentTenant, @Skip, @Optional), createTenantGuard
  ├── /propagation createTenantSigner, createTenantVerifier, trustSigned, pack/unpack queue envelopes (Phase 2)
  ├── /cls         createTenantClsStore, tenantClsMiddleware (optional ALS)
  └── /testing     createTestTenant, seedTestTenant, createMemoryTenantStore
packages/nextrush/src/tenancy.ts           (L4: optional peer subpath re-exporting root; 0 B on core)
```

---

## 7a. Architecture Invariants

| ID | Invariant | Enforcing Level |
| --- | --- | --- |
| **INV-1** | **Strict JSON Data:** Cached `Tenant.data` contains only `string`, `boolean`, `null`, finite `number`, dense frozen `Array`, and plain frozen `Object` (no accessors, sparse slots, `NaN`/`Infinity`, `Date`, `Map`, `Set`, `BigInt`, functions, symbols, cycles, or forbidden proto keys). | Runtime validator + property tests (`fast-check`) |
| **INV-2** | **Monotonic Narrowing:** `narrow()` only extends `tenant.path` downward (`newPath.length > prev.length`, exact prefix match, ends in requested `kind`, `<= MAX_SCOPE_DEPTH = 16`). Cannot alter or shrink an existing node, and cannot run after request-scoped DI already read `erp.TENANT`. | Runtime check (`TENANT_STATE_CONFLICT`) + tests |
| **INV-3** | **One-Way Scoped Authorization & Single Multi-Tenant Model:** All multi-tenant authorization uses `grants: readonly ScopedGrant[]` (no legacy `orgId`/`branchId`/`workspaceId`, no two-way prefix fallback). A `ScopedGrant` applies to `(ambientTenantId, ambientPath)` iff `grant.tenantId === ambientTenantId` AND (`grant.inherit === false` ? exact path equality : `grant.path` is a prefix of `ambientPath`). `path` is required (never `undefined` defaulting to `[]`). Unscoped auth (no `grants`) works only for single-tenant apps without an ambient tenant and fails closed (`403` / masked `404`) when an ambient tenant exists unless `allowCrossTenantAmbient: true`. | L1 `stage-meta` + `@nextrush/auth` unit/property tests |
| **INV-4** | **Deterministic Tenancy-Before-Auth Order:** On Class routes, registering an auth guard ahead of a tenancy guard throws `TENANT_CONFIG_INVALID` at route compilation. On Functional routes, if `narrow()` runs after auth, it invokes the `@nextrush/stage-meta` rebind hook and fails closed (`500`) if stale authority cannot rebind. | Route compiler + runtime fail-closed guard |
| **INV-5** | **Ref-Counted Cancellation:** Every coalesced lookup tracks `waiters`. Individual abort immediately rejects that caller (`499 TENANT_REQUEST_ABORTED`); when `waiters` drops to `0`, the shared `AbortController` aborts immediately. `active` concurrency slots stay held until underlying work settles. | Lookup state machine + concurrency race tests |
| **INV-6** | **Sync Cache-Hit Fast Path:** When L1 cache hits synchronously and `admit` is absent or returns synchronously, `middleware(ctx, next)` invokes `next()` directly without constructing a `Promise` inside tenancy. | Unit test asserting non-Promise return |
| **INV-7** | **Explicit Consistency & No Negative-Cache Wipe:** Targeted `invalidate(tenantId)` removes only `tenantId` entries via O(1) `byTenantId` index and never clears the negative LRU. External `TenantStore` stores raw versioned JSON envelopes so transforming schemas never run twice on output. | Cache implementation + cross-pod & schema tests |
| **INV-8** | **Active-Lease Resource Protection:** `createTenantResourcePool().use(tenant, fn)` increments `activeLeases` before invoking `fn` and decrements in `finally`. Evicted or invalidated entries enter `draining` and call `dispose()` only when `activeLeases === 0`. | Resource pool state machine + concurrency tests |
| **INV-9** | **Portable L1/L3 Purity:** Zero `node:*`, `process`, `Buffer`, `Deno`, or `Bun` in `@nextrush/tenancy` root, `/class`, `/propagation`, `/testing` (both `src/` and `dist/`). | `pnpm validate:v5-invariants` CI gate |

---

## 8. Detailed Design

### 8.1 L1 Contracts (`@nextrush/types` & `@nextrush/stage-meta`) — `Proposed`

```ts
// packages/types/src/tenancy.ts
export interface ScopeNode<K extends string = string> {
  readonly kind: K;
  readonly id: string;
}

export interface TenantScopePath<K extends string = string> {
  readonly tenantId: string;
  readonly path: readonly ScopeNode<K>[];
}

export interface Tenant<TData = Record<string, unknown>, K extends string = string>
  extends TenantScopePath<K> {
  readonly data: Readonly<TData>;
  readonly region?: string;
  readonly cell?: string;
  readonly version?: number;
}

export interface ScopedGrant<
  TRole extends string = string,
  TPermission extends string = string,
  K extends string = string,
> {
  readonly tenantId: string;
  readonly path: readonly ScopeNode<K>[];
  readonly roles: readonly TRole[];
  readonly permissions: readonly TPermission[];
  readonly inherit?: boolean; // default true (descendants); false = exact node only
}
```

Shared constants exported from `@nextrush/stage-meta`: `MAX_TENANT_ID_LENGTH = 128`, `MAX_SCOPE_DEPTH = 16`, `TENANT_CONTEXT_KEY`, `AUTH_REBIND_HOOK_KEY`, `ALLOW_CROSS_TENANT_AMBIENT_KEY`, plus `bindingCoversPath()` and updated `checkTenantAuthScopeBinding()`.

### 8.2 Stutter-Free Builder & Zero-Annotation Inference (`@nextrush/tenancy`) — `Proposed`

```ts
// Simple 80% SaaS case (6 lines, zero <TData>, tree-shakeable)
import { defineTenancy, okTenant, subdomain, tenantNotFound } from '@nextrush/tenancy';

export const tenancy = defineTenancy()
  .from(subdomain({ rootDomain: 'example.com' }))
  .resolve(async ({ value, signal }) => {
    const row = await db.findTenant(value, { signal });
    return row ? okTenant(row.id, { plan: row.plan }) : tenantNotFound();
  })
  .cache({ ttlMs: 30_000 })
  .build();
```

```ts
// Enterprise ERP case (multi-level scopes, Standard Schema, region/cell, route narrowing)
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
  .from(subdomain({ rootDomain: 'erp.com', reserved: ['api', 'admin'] }), customDomain())
  .scopes('holding', 'region', 'legalEntity', 'company', 'branch', 'department', 'team')
  .schema(ErpTenantSchema) // checks resolve() data against InferInput & narrows TData to InferOutput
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
  .resolveScope(async ({ tenant, kind, value, signal }) =>
    db.resolveCanonicalPath(tenant, kind, value, { signal })
  )
  .admit((tenant, req) =>
    tenant.data.maintenance ? tenantDenied('TENANT_MAINTENANCE', 503) : true
  )
  .cache({ ttlMs: 30_000, negativeTtlMs: 5_000, maxEntries: 5_000 })
  .cacheStore(redisStore) // optional L2 store (separate method, zero union ambiguity)
  .limits({ timeoutMs: 2_000, maxInFlight: 500, coalesce: true })
  .denyMode('404')
  .skip('/health', '/webhooks/*')
  .onEvent((ev, ctx) => metrics.record(ev)) // includes durationMs, cacheTier, region, cell, version
  .build();

export type ErpTenant = InferTenant<typeof erp>;

// Global middleware resolves root tenant once; sub-router narrows per route:
app.use(erp.middleware());
hrRouter.use(erp.narrow('company', 'companyId'));
hrRouter.use(erp.narrow('branch', 'branchId'));
```

**Selectors (`@nextrush/tenancy`):**
- `subdomain(opts)`, `customDomain(opts?)`, `header(name?, opts?)`, `pathParam(param, opts?)`, `pathSegment(index?, opts?)`, `customSource(name, fn)`.
- All host selectors preserve ASCII-before-lowercase checks, ignore canonical IPv4/IPv6 literals, reject non-canonical IPs/bad labels (`400 TENANT_INVALID_IDENTIFIER`), and guard header multi-value checks case-insensitively.

**Scoped Keys (`tenantKey`):**
- `tenantKey(tenantId, namespace, key)` (existing) **and** `tenantKey(tenant, namespace, key)` (frames `tenant.tenantId` plus every `tenant.path` node so sibling branches never collide in Redis/S3).

### 8.3 Distributed Cache Consistency Contract — `Proposed`

```ts
export interface TenantStore {
  readonly namespace: string; // required; include schema version e.g. 'erp-v2'
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string, opts: { readonly ttlMs: number; readonly tenantId: string }): Promise<void>;
  invalidate(opts: { readonly namespace: string; readonly tenantId?: string }): Promise<void>;
}
```

- **Storage format:** L2 `TenantStore` persists a versioned JSON envelope of the **raw pre-schema record** (`{ v: 1, tenantId, path, rawData, region?, cell?, version? }`). On L2 hit, `schema` runs once in the input→output direction (never re-validating transformed output).
- **Consistency policy (explicitly documented & configurable):**
  1. **Bounded TTL (default):** Local L1 memory `ttlMs` (recommended `5_000`–`30_000` ms in multi-pod fleets) is the documented upper bound on staleness.
  2. **Multi-pod fan-out:** `onInvalidate?: (tenantId: string | undefined) => void | Promise<void>` allows apps to publish invalidations to Redis Pub/Sub / NATS; sibling pods call `tenancy.invalidateLocal(tenantId)`.
  3. **Version watermark:** `load(tenantId, { minVersion })` and propagation envelopes force a reload when `cached.version < minVersion`; if still unmet after reload, fails with retryable `503 TENANT_STALE`.
  4. **Sensitive routes:** `tenancy.middleware({ bypassCache: true })` bypasses L1/L2 for critical billing/suspension endpoints.
  5. **Store error policy:** `onStoreError?: 'bypass-to-resolve' | 'fail-closed'` (default `'bypass-to-resolve'`, emits `'error'` event, still bounded by `maxInFlight` and `timeoutMs`; `invalidate()` failures always throw `503`).
- **Memory LRU:** Maintains `byTenantId: Map<string, Set<string>>` for O(1) targeted eviction; targeted `invalidate(tenantId)` **never** wipes the separate `negative` LRU.

### 8.4 Class-Based Track & DI Integration (`@nextrush/tenancy/class`) — `Proposed`

```ts
export const erp = defineClassTenancy('erp')
  .from(subdomain({ rootDomain: 'erp.com' }), customDomain())
  .scopes('company', 'branch', 'department')
  .schema(ErpTenantSchema)
  .inject(DbService, ConfigService)
  .resolve((db, cfg) => async ({ source, value, signal }) =>
    db.findTenant(cfg.env, source, value, { signal })
  )
  .resolveScope((db) => ({ tenant, kind, value, signal }) =>
    db.resolveCanonicalPath(tenant, kind, value, { signal })
  )
  .cache({ ttlMs: 30_000, negativeTtlMs: 5_000 })
  .build();

@Module({ imports: [DatabaseModule, erp.module()] })
export class AppModule {}

@Repository()
export class PayrollRepository {
  static readonly inject = [erp.TENANT, DbService] as const;
  constructor(private readonly tenant: ErpTenant, private readonly db: DbService) {}
}

@Controller('/companies/:companyId')
@UseGuard(erp.Guard)
@erp.Narrow('company', 'companyId')
export class PayrollController {
  @Get('/branches/:branchId/runs')
  @erp.Narrow('branch', 'branchId')
  @UseGuard(AuthGuard)
  list(@erp.CurrentTenant() tenant: ErpTenant) { ... }

  @Get('/health')
  @erp.Skip()
  health() { return { ok: true }; }
}
```

- **Zero `AsyncLocalStorage` default:** `erp.TENANT` is registered as `{ scope: 'request', inject: [erp.TENANCY, ROUTE_CONTEXT], useFactory }` — works identically on Cloudflare Workers (`workerd`), Bun, Deno, and Node. Large ERP singletons refusing request-scope bubbling under `strictScopes: 'error'` can opt into `erp.CURRENT` (backed by `/cls`).
- **Per-kind `@erp.Narrow` metadata:** Each kind writes its own metadata symbol so method-level `@erp.Narrow('branch', ...)` never overwrites controller-level `@erp.Narrow('company', ...)`; single `erp.Guard` executes root + all narrows in declared scope order before `AuthGuard`.
- **Compile-time order validation:** `@nextrush/class` route compiler checks guard metadata and rejects `AuthGuard` registered before `erp.Guard` with `TENANT_CONFIG_INVALID` at boot.
- **`@UseMiddleware` cleanup:** Update `@nextrush/class` `UseMiddleware` to accept `MiddlewareFn | Middleware` and guard `readHeader` when `req.get` is absent; remove `Omit<TenantRequest, 'get'>` from `Tenancy.middleware()`.

### 8.5 Nested / Hierarchical Scoped Roles (`@nextrush/auth` `0.3.0-beta.0` Clean-Break + `@nextrush/stage-meta`) — `Proposed`

Because `@nextrush/auth` is still pre-`1.0` (`0.2.0-beta.2`), we eliminate dual-model legacy baggage cleanly before `1.0`:

- **One scope shape everywhere:** `TenantScope` becomes `{ readonly tenantId: string; readonly path: readonly ScopeNode[]; readonly metadata?: Readonly<Record<string, unknown>> }`. Hardcoded `orgId`, `branchId`, `workspaceId` fields, `isLegacyCompatible()`, and two-way `isPrefixCompatible()` are deleted.
- **One multi-tenant permission model (`grants[]`) + clean single-tenant ergonomics:**
  - **Multi-tenant apps:** `AuthenticatedAuthContext` and `'active'` `AuthorityResolution` carry `readonly grants: readonly ScopedGrant<TRole, TPermission>[]` (each requiring `tenantId` and explicit `path`; capped at `256`; supplying both top-level `roles`/`permissions` and `grants` throws `AUTH_CONFIG_INVALID`).
  - **Single-tenant (non-tenancy) apps:** Callers not using `@nextrush/tenancy` may still supply top-level `roles`/`permissions` without inventing a fake `tenantId`. **Fail-closed boundary:** if an ambient tenant is present on `ctx.state[TENANT_CONTEXT_KEY]` and the authenticated principal has no `grants`, binding fails closed (`403 AUTHZ_SCOPE_DENIED` / masked `404`) unless `allowCrossTenantAmbient: true` is explicitly configured for cross-tenant platform-admin routes.
- **Strictly one-way containment:** `bindingCoversPath(grant, tenantId, path)` requires `grant.tenantId === tenantId` AND (`grant.inherit === false` ? exact path match : `grant.path` is a prefix of `path`). No two-way fallback remains.
- **Effective projection & helpers:** Effective `auth.roles` and `auth.permissions` are always projected as the union of grants covering the active `tenant.path`, making `requireRole()` and `requirePermission()` automatically scope-correct. `grantedScopes(auth, { role?, permission? })` returns authorized `TenantScopePath[]` for multi-branch list queries.
- **Unified JWKS / provider mappers:** Built-in JWKS claim mappers emit `path: ScopeNode[]` (via configurable `scopeClaims` mapping) instead of hardcoded `orgId`.
- **Rebind & opt-out symmetry:** Auth installs an internal rebind hook at `ctx.state[AUTH_REBIND_HOOK_KEY]`; if `narrow()` deepens `tenant.path` after auth ran, it recomputes effective roles synchronously from `grants` (or fails closed `500` if stale authority cannot rebind). `allowCrossTenantAmbient` stores its opt-out marker at `ctx.state[ALLOW_CROSS_TENANT_AMBIENT_KEY]` so both mount orders honor it identically.

### 8.6 Production Extension — `@nextrush/tenancy/propagation` (Phase 2) — `Proposed`

- **Explicit Signer / Verifier split:**
  - `createTenantSigner({ issuer, activeKeyId, keys, ttlMs })` (Gateway / trusted minting boundary only).
  - `createTenantVerifier({ audience, allowedIssuers, keys, clockSkewMs = 5_000, allowedRegions?, maxTokenBytes = 4_096, replayStore? })` (Downstream microservices; per-issuer/audience key scoping documented as mandatory HMAC practice).
- **Wire format:** `v1.<kid>.<base64url(claimsJson)>.<base64url(hmacSha256)>` via Web Crypto `crypto.subtle.verify` (constant-time, no `alg` header field). Claims: `{ iss, aud, iat, exp, jti, tid, path, ver?, region?, cell?, sub?, data? }` (`jti` generated via `crypto.randomUUID()` by default in `sign()` and required when `replayStore` is enabled).
- **Modes:**
  - **Default (`verify` + local `load()`):** `trustSigned(verifier)` verifies signature/claims and passes `{ source: 'signed', value: claims.tid, path, minVersion: claims.ver }` into downstream `.resolve()`.
  - **Claims-only (`mode: 'claims'`, explicit opt-in):** Accepts signed `data` (validated against `schema`) with zero DB call — explicitly documented for non-billing / read-only fast paths only.
- **Invalid/expired/misaddressed token:** Always `401 TENANT_TOKEN_INVALID` with **no fallback** to other selectors. Gateways must strip inbound copies of the propagation header.
- **Async queues / cron (`Kafka`, `BullMQ`, `SQS`):** Carry `{ v: 1, tenantId, path, version?, region?, cell?, actorId? }` and call trusted internal `tenancy.load(env.tenantId, { path: env.path, minVersion: env.version, actorId: env.actorId, signal })` (explicitly bypasses HTTP `admit()`, enforces `schema`, `regions`/`cells`, `minVersion` → `503 TENANT_STALE`, and canonical path validation → `409 TENANT_SCOPE_MOVED`).

### 8.7 Production Extension — `createTenantResourcePool()` (Phase 2) — `Proposed`

```ts
export function createTenantResourcePool<TData, K extends string, TResource>(
  tenancy: Tenancy<TData, K>,
  options: {
    readonly key: (tenant: Tenant<TData, K>) => string;
    readonly create: (tenant: Tenant<TData, K>, ctx: { readonly signal?: AbortSignal }) => Promise<TResource> | TResource;
    readonly dispose: (resource: TResource, key: string) => Promise<void> | void;
    readonly maxEntries?: number; // default 64
  }
): TenantResourcePool<TData, K, TResource>;
```

- **State machine per entry:** `initializing` (single-flight Promise) → `active` (`activeLeases: number`) → `draining` (evicted/invalidated while `activeLeases > 0`) → `disposed`.
- `use(tenant, fn, opts?)`: acquires lease (`activeLeases++`), executes `fn(resource)`, releases in `finally` (`activeLeases--`; triggers `dispose()` if entry is `draining` and `activeLeases === 0`).
- Failed `create()` removes the entry immediately (never caches broken pools).
- `invalidate(key?)` marks entries `draining` (disposes immediately if `activeLeases === 0`, otherwise on last lease release).
- Hard admission cap (`maxLiveEntries`, default `maxEntries`) counts `entries`, `draining`, and unsettled timed-out drivers; idle LRU victims drain before rejecting active saturation with retryable `503 TENANT_POOL_OVERLOADED`. Optional `createTimeoutMs`, `disposeTimeoutMs`, `idleTtlMs`, `onError`, and `invalidateMatch` bound lifecycle hangs and sync exclusive-owner auto-drain on `Tenancy` invalidation.
- `close()` rejects new `use()` calls, aborts in-flight initializers, detaches invalidation listeners, waits for active leases to drain, and disposes every entry (including late-resolving resources).
- **Contract note:** Shared connection pool does **not** grant shared tenant authority — application repositories must still scope queries by `tenant.tenantId` / Postgres RLS.

---

## 9. Alternatives

| Alternative | Why Considered | Why Not Selected |
| --- | --- | --- |
| **Keep flat `createTenancy({...})` with `NoInfer` patches** | Matches `createAuth({...})` style | Object-literal contextual typing still degrades when `admit` precedes `resolve`; cannot cleanly accumulate literal `TSource`/`TKind` unions; 11 flat keys mix unrelated concerns (`cache` vs `limits` vs `scopes`) |
| **Fluent methods `.fromSubdomain()` / `.orFromCustomDomain()` directly on builder** | Even fewer imports | Pins every host/IPv6/path parser into the bundle even when only `header()` is used; hurts tree-shaking |
| **Split into `@nextrush/tenancy-core`, `-class`, `-propagation`** | Smaller individual manifests | Forces public tenant-minting APIs (breaking sealed `OWNER` security), creates 0.x caret version skew across siblings, and duplicates ADR-0050 governance overhead with zero bundle gain over `sideEffects: false` subpaths |
| **Unified `.derive()` for both request helpers and LRU pools** | Smaller API count | Blurs request-scoped vs shared-connection lifecycles and risks closing active DB pools during LRU eviction |

---

## 10. Rejected Ideas

- **`composite()` putting sub-scopes in the root cache key:** Rejected — causes root cache explosion and breaks on global `app.use()` where route params do not exist.
- **`Date` / `Map` / `Set` inside cached `Tenant.data`:** Rejected — `Date.prototype.setTime.call()` bypasses own-property method locking and breaks lossless JSON/Redis/wire parity.
- **Process-local `crypto.randomUUID()` epoch presented as distributed cache invalidation:** Rejected — misleads operators into believing sibling pods were invalidated.
- **`Omit<TenantRequest, 'get'>` intersection on `Tenancy.middleware()`:** Rejected — unsound compile-time workaround that crashes at runtime.
- **Built-in ORM / Postgres RLS / `rateLimitKey()` helpers:** Rejected — creates ORM lock-in and prior X-Forwarded-For bypass class.

---

## 11. Risks & Mitigations

| Risk | Mitigation |
| --- | --- |
| Builder TypeScript generics become complex or slow to typecheck | Keep builder to 2 stages with at most 2 type params on built `Tenancy<TData, TKind>`; validate with dedicated `tsc --strict` positive & negative type tests |
| Request-scoped `erp.TENANT` bubbles singleton services to request scope in `@nextrush/di` | Document behavior explicitly; provide `erp.CURRENT` (`/cls`) escape hatch for teams enforcing `strictScopes: 'error'` |
| HMAC secret shared across too many microservices allows lateral minting | Separate `createTenantSigner` vs `createTenantVerifier`, require `iss`/`aud`, document per-issuer/audience key scoping, keep `TenantVerifier` interface ready for Phase-2 Ed25519 |
| Resolver ignores `AbortSignal`, pinning `active` slots | Honest `503 TENANT_RESOLVER_OVERLOADED` backpressure + `onEvent` `staleAbandoned` signal so operators detect hung drivers immediately |
| Cloudflare `workerd` cross-request I/O isolation with `coalesce: true` | Document `coalesce: false` for `workerd` and keep `workerd` marked `UNMEASURED` until real conformance runs pass |

---

## 12. Backward Compatibility & Migration

- **`@nextrush/tenancy`:** Unpublished (Day-Zero). Breaking changes to the uncommitted `feat/nextrush-tenancy` draft have zero external migration cost.
- **`@nextrush/types` & `@nextrush/stage-meta`:** Additive on `@nextrush/types` (`region?`, `cell?`, `version?`, `ScopedGrant`); clean-break removal of pre-release `isLegacyCompatible()` and two-way `isPrefixCompatible()` in `@nextrush/stage-meta` (`0.x` minor bump).
- **`@nextrush/auth` (`0.2.0-beta.2 -> 0.3.0-beta.0` pre-`1.0` clean-break):**
  - **Breaking changes (accompanied by changeset + `0.2.x -> 0.3.x` migration guide in `@nextrush/auth/README.md` and `apps/website`):**
    1. `TenantScope` removes `orgId`, `branchId`, `workspaceId` → replace with `path: [{ kind: 'org', id }, { kind: 'branch', id }]`.
    2. Multi-tenant `AuthorityResolution` / `okAuth` moves scoped `roles`/`permissions` into `grants: [{ tenantId, path: [], roles, permissions }]` (single-tenant apps without `@nextrush/tenancy` continue using top-level `roles`/`permissions` unchanged).
    3. Unscoped authenticated principals now fail closed when an ambient `@nextrush/tenancy` tenant is present unless `allowCrossTenantAmbient: true`.
    4. Two-way prefix binding is replaced by strictly one-way containment (`grant` must equal or be an ancestor of the active path).
    5. JWKS built-in mappers emit `path: ScopeNode[]` instead of `orgId`.
- **`@nextrush/class`:** Widening `UseMiddleware` to accept `MiddlewareFn | Middleware` is strictly backward-compatible; compile-time guard-order validation triggers only on routes that explicitly register both a tenancy guard and an auth guard in inverted order.

---

## 13. Cross-Cutting Concerns

- **Security:** Constant-time HMAC verification (`crypto.subtle.verify`), ASCII-before-lowercase host parsing, length-framed keys, byte-identical `denyMode: '404'` masking across all denial paths (including `421` wrong region/cell and auth mismatch), fail-closed JSON validation, and local `pnpm security:codeql` (`0 alerts`).
- **Performance:** Non-`async` `enter(ctx): void | Promise<void>` sync fast path (verified non-Promise return on L1 cache hit + sync `admit`), zero duplicate `tenant.data` cloning on `narrow()`, O(1) `byTenantId` invalidation index.
- **Observability:** `onEvent(event, ctx?)` emits `type`, `stage` (`select | resolve | narrow | region | admit | auth`), `source?`, `tenantId?`, `region?`, `cell?`, `version?`, `cacheTier?`, `durationMs` (computed only when hook is registered), `code?`, `httpStatus?`, `reason?`.
- **Portability:**

| Runtime | Core (`.`) | `/class` (`ROUTE_CONTEXT` DI) | `/propagation` (`crypto.subtle`) | `/cls` (`AsyncLocalStorage`) | Verification Status |
| --- | --- | --- | --- | --- | --- |
| Node `>= 24` (`v26.15.1` local) | Portable | Portable | Portable | Supported | Target `M-06` |
| Bun (`1.5.0` local) | Portable | Portable | Portable | Supported | Target `M-06` |
| Deno (`2.9.9` local) | Portable | Portable | Portable | Supported | Target `M-06` |
| Cloudflare Workers (`workerd`) | Portable (`coalesce: false`) | Portable (0 ALS) | Portable | Requires custom `storage` | `UNMEASURED` until `workerd` suite runs |
| Vercel / Netlify Edge, Lambda, GCF, Azure | Portable | Portable | Portable | Host-dependent | `UNMEASURED` |

---

## 14. Success Metrics

- **M1 (Type Safety):** `tsc --strict` type test suite passes with `0` manual `<TData>` annotations across 80% SaaS, ERP multi-scope, transforming schema (positive + negative input rejection), `narrow()`, and `defineClassTenancy()`.
- **M2 (Security):** All P0 adversarial tests pass (branch-only admin denied on tenant root; sibling-company role never bleeds; prototype mutation rejected; `allowCrossTenantAmbient` symmetric in both orders; HMAC invalid/expired/wrong-aud/wrong-iss returns `401` with no fallback; `pnpm security:codeql` `0 alerts`).
- **M3 (Fast Path & Concurrency):** Unit test asserts `tenancy.middleware()(ctx, next)` returns `undefined` (not a `Promise`) on sync L1 hit + sync `admit`; ref-counted cancel aborts shared upstream when last waiter disconnects; resource pool delays `dispose()` until `activeLeases === 0`.
- **M4 (Governance & Bundle):** `validate:v5-invariants`, `validate:architecture-boundaries`, `validate:ax-errors`, `validate:security-hygiene`, `validate:bundle-size` (`0 B` core bloat), `verify-release-state`, `validate-changeset-guard`, `publint --strict`, `attw`, and `apps/website` (`docs:verify`, `docs:verify-registry`, `next build`) all pass with `0` errors.

---

## 15. Implementation Plan & Testing

| ID | Milestone | Phase | Exit Condition & Required Evidence | Status |
| --- | --- | --- | --- | --- |
| `M-01` | **P0 Auth (`0.3.0-beta.0` Clean-Break) & Stage-Meta Security Remediation** | Phase 1 (Core) | L1 `Tenant` (`region?`, `cell?`, `version?`, no `TenantContext`, no `source`) + `ScopedGrant` (`tenantId` + required `path`); delete `orgId`/`branchId`/`workspaceId`, `isLegacyCompatible()`, and two-way `isPrefixCompatible()`; one-way `bindingCoversPath()`; `grants[]` as sole multi-tenant model (unscoped single-tenant fails closed on ambient tenant unless `allowCrossTenantAmbient: true`); `grantedScopes()`, JWKS `ScopeNode[]` mapping, rebind hook, `allowCrossTenantAmbient` order parity in `@nextrush/auth`; compile-time guard-order check in `@nextrush/class`; `0.2.x -> 0.3.x` migration note + changeset. All tests green + P0 mutation-verified. | `Verified` |
| `M-02` | **Day-Zero Core `@nextrush/tenancy`** | Phase 1 (Core) | Stutter-free `defineTenancy()`, standalone selectors, result helpers, strict JSON validator (`fast-check` property tests), sync L1 cache-hit fast path (`undefined` return test), ref-counted coalesced cancel, two-stage `narrow()` + scope cache, raw-envelope `TenantStore` + consistency contract (`byTenantId` O(1), `onInvalidate`, `invalidateLocal`, `bypassCache`, `onStoreError`), scoped `tenantKey()`, `onEvent` (`durationMs`), `/cls`, `/testing`. | `Verified` |
| `M-03` | **First-Class Class DI Parity (`@nextrush/tenancy/class`)** | Phase 1 (Core) | `defineClassTenancy()` with `inject()`, `module()`, `TENANT` (`ROUTE_CONTEXT`), `CURRENT` (`/cls`), single `Guard`, per-kind `@Narrow`, `@CurrentTenant`, `@Skip`, `@Optional`; delete `Omit<TenantRequest, 'get'>` hack. Full DI/concurrent-request/narrow-order/guard-compile-error tests green. | `Verified` |
| `M-04` | **Production Extension: Propagation & Region/Cell (`@nextrush/tenancy/propagation`)** | Phase 2 | `createTenantSigner` / `createTenantVerifier` (Web Crypto HMAC-SHA256 `kid`/`iss`/`aud`/`exp`/`ver`/`region`/`cell`), `trustSigned()` (verify+load default & explicit `claims` mode), queue envelopes + `load({ path, minVersion, actorId? })` (`409 TENANT_SCOPE_MOVED`, `503 TENANT_STALE`), `.regions()` / `.cells()` (`421` / masked `404`). | `Verified` |
| `M-05` | **Production Extension: Shared Resource Pool (`createTenantResourcePool`)** | Phase 2 | Single-flight init, active-lease `use(tenant, fn)` eviction protection, failed-init eviction, `invalidate()`, graceful `close()` drain. Concurrency race & shutdown tests green. | `Verified` |
| `M-06` | **Multi-Runtime Verification, Docs, Skills & Security Gate** | Phase 2 | `tsc --strict` inference suite, Node 26 + Bun 1.5 + Deno 2.9 live tests, `publint`/`attw`, `nextrush/tenancy` umbrella sync, `apps/website` docs & registry (`docs:verify`, `next build`), skills + AX artifacts, monorepo validators, local `pnpm security:codeql` (`0 alerts` in tracked code), and Round 4 independent adversarial review (`APPROVE_WITH_NOTES`). `workerd`/Edge/Lambda and real multi-process Redis remain `UNMEASURED`. | `Verified` |

---

## 16. Rollback & Recovery

- `M-01`–`M-06` land as isolated, verified commits on `feat/nextrush-tenancy` (unpublished). Any milestone can be reverted cleanly without data migration.
- Published `@nextrush/auth` and `@nextrush/class` changes are strictly additive (except P0 bug fix closing unintended branch→root role bypass).

---

## 17. Phase 2 AX & Observability (v1.3)

All interop between L3 `@nextrush/tenancy`, L2 `@nextrush/ax`/`@nextrush/class`, and L1 `@nextrush/telemetry` flows strictly through L1 `@nextrush/stage-meta` (zero L1→L3 or L2→L3 dependencies):

- **L1 `@nextrush/stage-meta`:** `forwardStageMeta()` forwards non-enumerable `TENANCY_STAGE_KEY: true`; `isTenancyStage()` detects direct and wrapped tenancy stages (function-only, cycle-safe); `readAmbientTenantBinding(state)` optionally surfaces validated own-property `region` and `cell` without breaking `{ tenantId, path }` equality.
- **L2 `@nextrush/class`:** Both lowered `StageKind.GUARD` wrappers (`direct-handler-compiler.ts`) and fused `StageKind.HANDLER` functions (`route-compiler.ts`) preserve `TENANCY_STAGE_KEY: true`; `extractGuardSecurityMeta()` uses `isTenancyStage()` (plus object-instance guards).
- **L3 `@nextrush/tenancy`:** `tenancy.describe()` and `handle.describe()` return the exact pre-computed, deeply frozen, secret-free `TenancyDescription` (`schema: 'nextrush.tenancy.v1'`) built once inside `.build()`. Selector `kind` tags (`subdomain`, `custom-domain`, `header`, `path-param`, `path-segment`, `custom`, `signed`) are tracked via a `WeakMap`.
- **L2 `@nextrush/ax`:** `ApplicationModel['routes'][number]` projects `tenantScoped?: boolean` and contributes `rsec:<method>:<path>:tenant-scoped` to `hashes.securityHash`. `nextrush.matrix.v1` adds `tenantScoped: boolean` on `SecurityMatrixRow` and `tenantScoped: number` on `SecurityMatrixSummary` while keeping markdown columns stable. `analyzeSecurityPolicy()` (`doctor(app)`) emits `NR_SEC_AUTH_BEFORE_TENANCY` when any pre-handler auth stage runs at a strictly earlier index than an effective `isTenancyStage()` stage (`firstAuthIdx !== -1 && i > firstAuthIdx`, preventing false positives on valid fused Class `@UseGuard(tenancy.Guard, AuthGuard)` routes).
- **L1 `@nextrush/telemetry`:** Opt-in `TelemetryOptions.readAmbientTenant` (default `false`) enriches sampled SERVER spans and `nextrush.event.v1` wide events from `readAmbientTenantBinding(token.ctx.state)` inside `finalizeRequest()` when `token.userContext?.tenantId === undefined`. Ambient tenant IDs never enter Prometheus metric labels. `nextrush.tenant.{id,region,cell}` are added to `OPAQUE_ALLOWED_KEYS` in `redactor.ts` so hyphenated identifiers (such as `us-east-1`) are not mangled by the opaque-credential heuristic while known secret scrubbing and custom `redactAttribute` hooks remain active.

### Consumer Integration Recipes

```ts
import { rateLimit } from '@nextrush/rate-limit';
import { createTelemetry } from '@nextrush/telemetry';
import { createTenantResourcePool, getTenant } from '@nextrush/tenancy';

export const telemetry = createTelemetry({
  serviceName: 'billing-api',
  readAmbientTenant: true,
  sampling: { ratio: 0.1 },
  wideEvents: 'sampled',
});

export const tenantRateLimit = rateLimit({
  max: 120,
  window: '1m',
  keyGenerator: (ctx) => getTenant(ctx)?.tenantId ?? ctx.ip ?? 'unknown',
});

export const dbPool = createTenantResourcePool(billingTenancy, {
  maxEntries: 64,
  maxLiveEntries: 64,
  key: (tenant) => `${tenant.region ?? 'default'}:${tenant.cell ?? 'default'}:${tenant.data.shardUrl}:v${String(tenant.version ?? 0)}`,
  create: (tenant, { signal }) => openTenantClient(tenant.data.shardUrl, { signal }),
  dispose: (client) => client.end(),
});
```

Note: `ClassTenancyHandle.describe()` forwards to `ensureTenancy().describe()`, so handles configured with `.inject(...)` throw `TENANT_CONFIG_INVALID` if called before DI module initialization.

### Operational Boundary Caveats

- Data-plane scoping only: pair with database-level RLS (`FORCE ROW LEVEL SECURITY` and `NOBYPASSRLS`) and your own control plane for provisioning and migrations.
- `tenancy.load()` and `tenancy.resolve()` bypass `admit()`. Enforce suspension or maintenance checks inside queue workers and internal callers explicitly.
- Ambient tenant identifiers must never become Prometheus metric labels; use `readAmbientTenant: true` for sampled spans and wide events only.
- `@nextrush/tenancy/propagation` uses shared-secret HMAC-SHA256; compromise of any signing key compromises every service holding that key until rotated via `kid`.
- On Cloudflare Workers (`workerd`), set `limits: { coalesce: false }` when requests cannot share cross-request promises or I/O objects across isolates.

## 18. Future Work

- Ecosystem cache adapters (`@nextrush/tenancy-redis`, Cloudflare KV / DynamoDB adapters) built on `TenantStore`.
- Optional ORM/database integration recipes or companion packages (Drizzle / Prisma / `pg` RLS) keeping `@nextrush/tenancy` ORM-free.
- Asymmetric Ed25519 / JWKS cross-organization propagation verifier plugging into `TenantVerifier`.
- `workerd` conformance runner execution to promote Cloudflare Workers from `UNMEASURED` to `verified`.

---

## 18. Open Questions

None blocking `M-01`–`M-03`. Two Phase-2 ergonomics details will be validated during `M-04`/`M-05` TDD:
1. Whether `createTenantResourcePool` ships from `@nextrush/tenancy` root (tree-shaken when unused) or a dedicated `@nextrush/tenancy/pool` subpath.
2. Whether `/docs/tenancy` top-level site navigation uses 7 navbar links (`Tenancy` + `Auth`) or a sidebar root tab (tracked separately from code implementation).

---

## 19. Decisions Log

| Date | Decision | Rationale |
| --- | --- | --- |
| `2026-12-31` | Opened dedicated `RFC-064` superseding `RFC-063 §17` | `@nextrush/tenancy` evolved from a small pre-auth hook into a full multi-tenant ERP & microservices backbone warranting its own RFC and milestone register. |
| `2026-12-31` | Adopted 2-phase execution (`M-01`–`M-03` Core before `M-04`–`M-06` Extensions) | Directly addresses external review feedback to bound Day-Zero scope while closing P0 auth security bugs first. |
| `2026-12-31` | Renamed selectors to drop `"from"` stutter (`subdomain()`, `customDomain()`, `header()`) | Eliminates `.from(fromSubdomain(...))` DX stutter while preserving `0 B` bundle tree-shaking. |
| `2026-12-31` | Split live pools into `createTenantResourcePool()` with active-lease protection | Separates pure JSON `Tenant.data` and request-local values from shared connection pool lifecycle. |
| `2026-12-31` | Adopted Option B pre-`1.0` clean-break for `@nextrush/auth` (`0.3.0-beta.0`) with single-tenant unscoped safety | Eliminates `orgId`/`branchId`/`workspaceId`, `isLegacyCompatible()`, two-way prefix fallback, and multi-tenant dual-model surface before `1.0`, while keeping single-tenant apps free of fake `tenantId` boilerplate (failing closed when an ambient tenant exists). |

---

## 20. References

- [`RFC-063: Decoupled Multi-Tenant @nextrush/auth & @nextrush/class Guard/AX Parity`](063-decoupled-auth-and-class-guard-parity.md)
- [`ADR-0044: v5 Hardened Product Call Register`](../../adr/governance/ADR-0044-v5-hardened-product-call-register.md)
- [`ADR-0049: Hexagonal Auth Context & Policy Engine`](../../adr/framework-composition/ADR-0049-hexagonal-auth-context-and-policy-engine.md)
- [`ADR-0050: Five-Layer Independent Package Architecture`](../../adr/package-governance/ADR-0050-five-layer-independent-package-architecture.md)
- `packages/types/src/tenancy.ts`
- `packages/stage-meta/src/tenancy-binding.ts`
- `packages/identity/tenancy/src/`
- [`packages/identity/auth/src/`](../../../packages/identity/auth/src/index.ts)
- [`packages/class/src/`](../../../packages/class/src/index.ts)
