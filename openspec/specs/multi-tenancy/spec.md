# multi-tenancy

## Purpose

Defines NextRush's durable pre-auth multi-tenant resolution, hierarchical organization scope
narrowing, strict JSON tenant data integrity, distributed cache consistency, ref-counted lookup
concurrency and cancellation, first-class zero-`reflect-metadata` Class DI tenant integration,
multi-region and cell placement isolation, signed cross-service propagation, async queue tenant
loading, and active-lease shared resource pool contracts across supported runtimes.

## Requirements

### Requirement: Stutter-free builder, zero-annotation TypeScript inference, and fail-closed selector hardening
`defineTenancy()` SHALL construct an immutable `Tenancy<TData, TKind>` via a two-stage builder accepting standalone selectors (`subdomain`, `customDomain`, `header`, `pathParam`, `pathSegment`, `customSource`) in `.from(...)`. TypeScript inference SHALL validate `.resolve()` data against any Standard Schema input type and narrow outputs without manual `<TData>` annotations. All selectors SHALL fail closed (`400 TENANT_INVALID_IDENTIFIER`) on malformed inputs and tolerate missing `req.get`.

#### Scenario: Host, Unicode, IP literal, multi-value header, and path traversal inputs fail closed across fallback selectors
- **GIVEN** `defineTenancy().from(subdomain({ rootDomain: 'erp.com', reserved: ['api'] }), customDomain(), header('x-tenant-id'))`
- **WHEN** requests arrive with (a) `Host: acme.erp.com`, (b) `Host: api.erp.com` (reserved), (c) `Host: 127.0.0.1:8080` and `Host: [::1]:8080` (canonical IP health checks), (d) `Host: 0x7f000001` or `Host: acme\u212A.erp.com` (non-canonical IP / Kelvin-sign Unicode folding), (e) duplicate multi-valued `X-Tenant-Id: ['a', 'b']` (even with mixed-case keys on `req.headers`), and (f) `pathSegment(0)` receiving `/%2e%2e/secret`
- **THEN** (a) selects `{ source: 'subdomain', value: 'acme' }`, (b) and (c) return `undefined` without `400` so health checks and fallback selectors continue cleanly, and (d), (e), and (f) reject immediately with `400 TENANT_INVALID_IDENTIFIER` without invoking `resolve()`

#### Scenario: Zero-annotation TypeScript inference rejects schema input mismatches and infers output and scope kinds
- **GIVEN** `defineTenancy().from(subdomain({ rootDomain: 'erp.com' }), customDomain()).scopes('company', 'branch').schema(ErpSchema).resolve(...).admit(...).build()` where `ErpSchema` transforms `{ plan: string }` into `{ plan: 'free' | 'pro'; seats: number }`
- **WHEN** type-checked with `tsc --strict` (without any explicit generic arguments)
- **THEN** `lookup.source` infers `'subdomain' | 'custom-domain'`, returning `{ plan: 123 }` from `resolve()` is a compile-time error, `tenant.data.seats` in `admit()` and `tenancy.require(ctx)` infers `number`, and `tenant.path[number]['kind']` infers `'company' | 'branch'`

#### Scenario: Custom `RouteContext` carrier omitting optional `get()` does not throw `TypeError`
- **GIVEN** a request carrier supplying `headers: { host: 'acme.erp.com' }` with `get: undefined`
- **WHEN** `subdomain({ rootDomain: 'erp.com' })` runs during middleware or guard evaluation
- **THEN** the selector safely reads `headers` case-insensitively and resolves `acme` instead of throwing `TypeError`

### Requirement: Strict JSON-only immutable `Tenant` records and raw L2 schema persistence
Cached `Tenant<TData, K>` records SHALL expose only `{ tenantId, path, data, region?, cell?, version? }` (omitting `source`). `Tenant.data` SHALL be deeply frozen and strictly limited to JSON values; non-JSON values SHALL fail closed (`500 TENANT_INVALID_RECORD`) without entering cache. External L2 `TenantStore` SHALL persist raw pre-schema envelopes so transforming schemas run once per L2 hit.

#### Scenario: Hostile and non-JSON resolver records fail closed without polluting cache or `Object.prototype`
- **GIVEN** a tenancy with L1 cache enabled whose resolver returns records containing (a) a `Date` or `Map` (which could be mutated via `Date.prototype.setTime.call`), (b) a getter property, (c) `NaN` or `Infinity`, (d) a sparse array `[1, , 3]`, (e) a circular object, or (f) `JSON.parse('{"__proto__":{"polluted":true}}')`
- **WHEN** requests trigger resolution for each hostile payload
- **THEN** every non-JSON case (a)–(e) rejects with unexposed `500 TENANT_INVALID_RECORD` without populating L1/L2 cache, case (f) strips forbidden prototype keys without mutating `Object.prototype`, and mutating any returned `tenant` or nested `tenant.data` field throws in strict mode

#### Scenario: Transforming Standard Schema hits L2 `TenantStore` cleanly without re-validating transformed output
- **GIVEN** a tenancy with a transforming schema (`{ timeoutSec: number } -> { timeoutMs: number }`) backed by a shared L2 `TenantStore` across two separate `Tenancy` instances (Pod A and Pod B)
- **WHEN** Pod A resolves tenant `acme` (populating L2) and Pod B subsequently resolves `acme` with an empty L1 cache
- **THEN** Pod B hits L2 without calling `resolve()` a second time, executes the transforming schema once on the raw envelope, and yields `{ timeoutMs: 30000 }` (never failing schema input validation or doubling the transform)

### Requirement: Synchronous L1 cache-hit fast path and ref-counted single-flight cancellation
On a synchronous L1 cache hit with sync or absent `admit()`, `tenancy.middleware()(ctx, next)` SHALL return `next()` directly without constructing a `Promise`. Under `coalesce: true`, concurrent misses SHALL track waiter ref-counts: aborting callers reject immediately (`499`), and when `waiters === 0`, the shared upstream `AbortSignal` aborts immediately while `maxInFlight` stays pinned until work settles. `coalesce: false` SHALL isolate per-request I/O.

#### Scenario: Synchronous L1 cache hit returns without allocating a Promise while async miss transitions cleanly
- **GIVEN** a tenancy with in-memory `.cache({ ttlMs: 30_000 })` and synchronous `.admit((t) => t.data.active ? true : tenantDenied('INACTIVE', 403))`
- **WHEN** Request 1 warms L1 (async DB miss) and Request 2 hits L1 synchronously with a synchronous `next = () => undefined`
- **THEN** Request 2's `middleware(ctx, next)` returns `undefined` (not a `Promise` / thenable), executes `admit()` on the hit, attaches the frozen `Tenant`, and invokes `next()` exactly once

#### Scenario: Partial waiter abort preserves sibling callers while full waiter abort cancels upstream lookup
- **GIVEN** a slow async resolver with `coalesce: true`, `limits({ timeoutMs: 5_000, maxInFlight: 2 })`, and an `onEvent` observer
- **WHEN** (a) Clients 1 and 2 concurrently request cold tenant `acme`, Client 1 aborts after 10 ms while Client 2 waits, and (b) Clients 3 and 4 concurrently request cold tenant `beta` and BOTH abort after 10 ms
- **THEN** in (a) Client 1 rejects immediately with `499 TENANT_REQUEST_ABORTED`, the shared `AbortSignal` remains unaborted, and Client 2 receives `200` with `resolve()` called once; in (b) both Clients 3 and 4 reject with `499`, the shared `AbortSignal.aborted` immediately becomes `true` without waiting 5 s, and the lookup is removed from the in-flight map

#### Scenario: Resolver ignoring `AbortSignal` preserves honest `maxInFlight` backpressure and surfaces abandonment
- **GIVEN** a hung resolver that never settles on `signal.abort` with `limits({ timeoutMs: 50, maxInFlight: 1 })`
- **WHEN** Request 1 times out (`503 TENANT_RESOLVER_TIMEOUT`) and Request 2 arrives while Request 1's underlying promise is still unsettled
- **THEN** Request 2 fails closed with retryable `503 TENANT_RESOLVER_OVERLOADED` (preventing unbounded pool exhaustion), `onEvent` emits a `staleAbandoned` signal, and once Request 1's promise finally settles the slot is released for Request 3

### Requirement: Explicit distributed cache consistency contract, targeted invalidation, and store fault policy
L1 cache SHALL use an O(1) `byTenantId` index so targeted `invalidate(id)` / `invalidateLocal(id)` never wipes the negative LRU and SHALL invoke `onInvalidate` for cross-pod fan-out. `TenantStore` SHALL require `namespace` and `invalidate()`. Store `get`/`set` faults SHALL follow `onStoreError` (`'bypass-to-resolve'` default or `'fail-closed'`), while `invalidate()` errors SHALL always throw `503`. `middleware({ bypassCache: true })` SHALL skip L1 and L2 caches.

#### Scenario: Targeted tenant suspension does not wipe negative-cache DDoS protection and syncs sibling pods
- **GIVEN** Pod A and Pod B sharing an L2 `TenantStore` and wired via `onInvalidate` -> `invalidateLocal()`, with 500 unknown subdomains cached in Pod A's negative LRU (`negativeTtlMs: 10_000`) and tenant `acme` cached in both pods' L1
- **WHEN** Pod A suspends `acme` and calls `await tenancy.invalidate('acme')`
- **THEN** `acme` is evicted from L2 and from both Pod A's and Pod B's L1 immediately, subsequent requests for `acme` on Pod B re-fetch and deny, and all 500 negative-cache entries on Pod A remain intact (zero DB storm)

#### Scenario: L2 store outage obeys configured fault policy while failed invalidation always fails closed
- **GIVEN** two tenancy instances backed by an unreachable L2 `TenantStore` — Instance A with default `onStoreError: 'bypass-to-resolve'` and Instance B with `onStoreError: 'fail-closed'`
- **WHEN** requests arrive at both instances and `invalidate('acme')` is called during the outage
- **THEN** Instance A emits an `'error'` event and resolves via bounded `resolve()` (`200`), Instance B rejects with `503 TENANT_CACHE_FAILED`, and `invalidate('acme')` throws `503 TENANT_CACHE_FAILED` on both instances

#### Scenario: `bypassCache: true` and `minVersion` watermark prevent stale reads on sensitive operations
- **GIVEN** tenant `acme` cached at `version: 3` in L1 (`ttlMs: 60_000`) while the DB now holds `version: 4` (or stays at `version: 3` on a lagging replica)
- **WHEN** (a) a billing route mounted with `tenancy.middleware({ bypassCache: true })` runs, (b) `load('acme', { minVersion: 4 })` runs against an up-to-date DB, and (c) `load('acme', { minVersion: 5 })` runs against a replica still at `version: 4`
- **THEN** (a) and (b) bypass the stale L1 entry and return `version: 4`, while (c) fails closed with retryable `503 TENANT_STALE`

### Requirement: Two-stage global root resolution and monotonic route-level scope narrowing (`narrow`)
Global `tenancy.middleware()` SHALL resolve and cache the root tenant once. Route `narrow(kind, from)` SHALL extend `tenant.path` monotonically downward via `.resolveScope(...)` and a separate bounded scope cache, sharing root `tenant.data`. `narrow()` SHALL re-run `admit()` and auth binding, failing closed on missing params, missing root middleware, non-extending paths, depth `> 16`, or post-DI-read narrowing.

#### Scenario: Multi-level ERP route narrows Company and Branch without duplicating root cache or re-fetching root tenant
- **GIVEN** global `app.use(erp.middleware())` plus a child router mounting `erp.narrow('company', 'companyId')` and `erp.narrow('branch', 'branchId')` on `/companies/:companyId/branches/:branchId/payroll`
- **WHEN** 20 requests arrive for tenant `acme` across 10 different `(companyId, branchId)` pairs (using URL slugs resolved to canonical UUIDs by `resolveScope`)
- **THEN** root `resolve()` is called exactly once (1 root L1 entry), every narrowed `Tenant` shares the exact same `tenant.data` object reference (`===`), `tenant.path` holds canonical `[{ kind: 'company', id: compUuid }, { kind: 'branch', id: branchUuid }]`, and route-level `admit()` executes against the narrowed tenant

#### Scenario: Misplaced, unmounted, non-extending, or post-DI-read narrowing fails closed
- **GIVEN** an ERP tenancy with `.scopes('company', 'branch')`
- **WHEN** (a) `erp.narrow('company', 'companyId')` is mounted globally in `app.use()` where `ctx.params.companyId` is absent, (b) `narrow()` runs without prior `erp.middleware()`, (c) `resolveScope` returns a path that alters or omits an existing parent node or exceeds depth 16, or (d) `narrow()` runs after a request-scoped DI service already read `erp.TENANT`
- **THEN** (a) throws `500 TENANT_CONFIG_INVALID`, (b) throws `500 TENANT_NOT_MOUNTED`, (c) throws `500 TENANT_INVALID_RECORD`, and (d) throws `500 TENANT_STATE_CONFLICT`

### Requirement: Multi-region and cell placement isolation (`region`, `cell`, `version`)
`Tenant` SHALL support optional `region?: string` (residency boundary), `cell?: string` (sharding unit), and `version?: number`. When `.regions(...)` or `.cells(...)` is configured, any tenant with a missing or non-matching `region` or `cell` SHALL be rejected before `admit()` with `421` (`TENANT_WRONG_REGION` / `TENANT_WRONG_CELL`) or byte-identical `404` under `denyMode: '404'`.

#### Scenario: EU-resident tenant routed to a US cell fails before `admit()` with 421 or masked 404
- **GIVEN** a US-cell deployment configured with `.regions('us').cells('us-cell-2')` (tested under both `denyMode: '403'` and `denyMode: '404'`)
- **WHEN** a request or `load()` resolves tenant `acme-eu` with `{ region: 'eu', cell: 'eu-cell-1' }` (including from L1 cache or a signed envelope)
- **THEN** `admit()` and downstream handlers do NOT execute; `denyMode: '403'` returns `421 TENANT_WRONG_REGION`, `denyMode: '404'` returns byte-identical `404 NOT_FOUND`, and `onEvent` receives `stage: 'region'`, `region: 'eu'`, and `cell: 'eu-cell-1'`

### Requirement: First-class zero-`reflect-metadata` Class DI parity (`@nextrush/tenancy/class`)
`defineClassTenancy()` SHALL export one import-time handle providing `module()`, `TENANCY` singleton token, `TENANT` request-scoped token (`ROUTE_CONTEXT`, zero `AsyncLocalStorage`), `CURRENT` CLS accessor, single `Guard`, per-kind `@Narrow(kind, param)` decorators (preserving both controller and method metadata), owner-checked `@CurrentTenant()`, `@Skip()`, and `@Optional()`.

#### Scenario: Concurrent ERP Class requests inject DI resolver dependencies and isolated request-scoped `erp.TENANT` without `AsyncLocalStorage`
- **GIVEN** `defineClassTenancy('erp').inject(DbService, ConfigService)...` wired via `@Module({ imports: [DatabaseModule, erp.module()] })`, `@Repository()` injecting `[erp.TENANT, DbService]`, and `@Controller('/c/:companyId') @UseGuard(erp.Guard) @erp.Narrow('company', 'companyId')` with method `@Get('/b/:branchId') @erp.Narrow('branch', 'branchId')`
- **WHEN** two concurrent requests for Tenant A (`c1/b1`) and Tenant B (`c2/b2`) interleave across async DB awaits without mounting `/cls`
- **THEN** `DbService` and `ConfigService` are resolved once from DI, `erp.Guard` applies both `company` and `branch` narrows in declared order before controller/method execution, each repository instance sees only its own request's narrowed `Tenant` (`c1/b1` vs `c2/b2`), and `@erp.Skip()` skips tenancy without bypassing auth `@UseGuard`

#### Scenario: Cyclic DI resolver or request-scoped resolver dependency fails fast
- **GIVEN** (a) a resolver dependency that transitively injects `erp.TENANT`, and (b) a resolver dependency that reaches `ROUTE_CONTEXT` causing non-singleton tenancy instantiation
- **WHEN** the module boots or dispatches
- **THEN** (a) fails at module bootstrap with a DI cycle error, and (b) fails closed with `500 TENANT_CONFIG_INVALID`

### Requirement: Scoped isolation keys (`tenantKey`), CLS read-through, and testing helpers
`tenantKey()` SHALL accept `(tenantId, namespace, key)` or `(tenant, namespace, key)` and emit collision-free length-prefixed keys framing `tenantId` and every `path` node. `@nextrush/tenancy/cls` SHALL read through the active request carrier so narrowed tenants stay visible and isolate concurrent `store.run()` jobs. `@nextrush/tenancy/testing` SHALL provide `createTestTenant`, `seedTestTenant`, and `createMemoryTenantStore`.

#### Scenario: Length-prefixed scoped `tenantKey` prevents sibling-branch collisions and CLS reflects narrowed scope
- **GIVEN** two narrowed tenants under `acme`: Branch A (`[{ kind: 'a:b', id: 'c' }]`) and Branch B (`[{ kind: 'a', id: 'b:c' }]`), plus `tenantClsMiddleware` mounted before global tenancy and route `narrow()`
- **WHEN** `tenantKey(tenant, 'payroll', '2026-12')` is computed for both branches and a deep service calls `tenantCls.require()` inside the narrowed route
- **THEN** the two keys are strictly distinct, invalid control/prototype characters throw `400 TENANT_INVALID_IDENTIFIER`, and `tenantCls.require()` returns the narrowed branch `Tenant`

### Requirement: Signed cross-service propagation (`@nextrush/tenancy/propagation`) and queue `load()`
`@nextrush/tenancy/propagation` SHALL split `createTenantSigner` and `createTenantVerifier` using Web Crypto `HMAC-SHA256` (`v1.<kid>.<claims>.<mac>`, `<= 4096 B`, `kid` rotation, `iss`/`aud`/`exp`, optional `allowedRegions` and `ReplayStore`). `trustSigned()` SHALL default to verify + local `load()` (opt-in `mode: 'claims'`), reject invalid tokens (`401 TENANT_TOKEN_INVALID`) with zero fallback, and queue `load()` SHALL reject moved paths (`409 TENANT_SCOPE_MOVED`).

#### Scenario: Gateway-to-downstream HMAC propagation succeeds across key rotation and rejects confused-deputy, expired, tampered, replayed, and oversized tokens with zero fallback
- **GIVEN** Gateway `createTenantSigner({ issuer: 'gateway', activeKeyId: 'k2', keys: { k1, k2 }, ttlMs: 30_000 })`, Downstream Billing `createTenantVerifier({ audience: 'billing', allowedIssuers: ['gateway'], keys: { k1, k2 }, allowedRegions: ['eu'], replayStore })`, and a fallback `subdomain()` selector after `trustSigned(verifier)`
- **WHEN** requests carry (a) a valid `k1` (rotated) or `k2` token for `audience: 'billing'`, (b) a validly signed token minted for `audience: 'hr'` (confused deputy), (c) an expired token past `clockSkewMs`, (d) a tampered payload or unknown `kid`, (e) a duplicate `jti` replayed within TTL, (f) a token > 4,096 bytes, or (g) an `us`-region token on an `eu`-only verifier
- **THEN** (a) verifies and loads the tenant cleanly, while (b)–(g) ALL fail immediately with `401 TENANT_TOKEN_INVALID` without ever falling through to the `subdomain()` selector

#### Scenario: Async queue worker detects moved organization scope and stale replica version
- **GIVEN** a Kafka/BullMQ consumer unpacking `{ v: 1, tenantId: 'acme', path: [{ kind: 'company', id: 'c1' }, { kind: 'branch', id: 'b7' }], version: 9, actorId: 'usr-1' }` and calling `erp.load(env.tenantId, { path: env.path, minVersion: env.version, actorId: env.actorId })`
- **WHEN** (a) branch `b7` has been transferred to company `c2` before the job executes, and (b) the database replica is still at `version: 8`
- **THEN** (a) fails closed with `409 TENANT_SCOPE_MOVED` without running the job, and (b) fails with retryable `503 TENANT_STALE`

### Requirement: Active-lease shared resource pool (`createTenantResourcePool`)
`createTenantResourcePool()` SHALL manage shared live resources (DB shard pools, SDK clients) outside cached `Tenant.data`. Concurrent cold requests for the same key SHALL coalesce into one `create()` call; failed `create()` calls SHALL NOT be cached; `use(tenant, fn)` SHALL hold an active lease delaying `dispose()` on eviction or `invalidate()` until `activeLeases === 0`; and `close()` SHALL reject new `use()` calls and drain active leases before disposal.

#### Scenario: Slow in-flight DB query survives LRU eviction and disposes immediately on release while concurrent init coalesces
- **GIVEN** `createTenantResourcePool(erp, { key: (t) => `${t.region}:${t.data.dbShard}:${t.version}`, maxEntries: 2, create, dispose })`
- **WHEN** (a) 20 concurrent requests arrive for cold `eu:shard-1:1`, (b) Request 1 holds an active `use()` lease on `eu:shard-1:1` while Requests 2 and 3 open `eu:shard-2:1` and `eu:shard-3:1` (evicting `eu:shard-1:1`), (c) a failing shard throws in `create()`, and (d) `pool.close()` is called while Request 2 is still in flight
- **THEN** in (a) `create()` runs exactly once for `eu:shard-1:1`; in (b) `dispose()` is NOT called while Request 1 is active and runs immediately once Request 1 exits `use()`; in (c) the failed shard is not cached and a retry calls `create()` again; and in (d) new `use()` calls reject fail-closed while Request 2 completes cleanly before its resource is disposed

### Requirement: Pre-computed secret-free tenancy introspection via describe()
`Tenancy` and `ClassTenancyHandle` SHALL expose `describe(): TenancyDescription` returning a pre-computed, deep-frozen pure-JSON snapshot (`schema: 'nextrush.tenancy.v1'`) built once in `.build()`. The snapshot MUST report `name`, ordered `selectors`, `scopes`, `hasSchema`, optional `regions`/`cells`, `hasResolveScope`, `hasAdmit`, `denyMode`, `skipPatterns`, `skipPredicateCount`, normalized `cache`/`cacheStore`, `limits`, and `errorCodes`, omitting closures, store instances, and secrets.

#### Scenario: Deep-frozen JSON description omits secrets and closures and allocates zero per call
- **GIVEN** a tenancy built with `header('x-tenant-id')`, `subdomain({ rootDomain: 'app.example.com' })`, `scopes('org', 'branch')`, a Standard Schema validator, `regions('us-east', 'eu-west')`, `resolve`, `admit`, `cache({ ttlMs: 30_000, maxEntries: 500 })`, `cacheStore(secretRedisStore, { ttlMs: 60_000 })`, `skip('/health', (req) => req.path.startsWith('/public'))`, and `denyMode('404')`
- **WHEN** `tenancy.describe()` is called twice, serialized with `JSON.stringify()`, and callers attempt to mutate returned objects or arrays
- **THEN** both calls SHALL return the exact same deeply frozen object reference (`Object.isFrozen`), `JSON.stringify()` SHALL succeed deterministically with `schema: 'nextrush.tenancy.v1'`, `skipPatterns: ['/health']`, `skipPredicateCount: 1`, `hasSchema: true`, `hasAdmit: true`, `denyMode: '404'`, and zero function bodies, store references, or credentials SHALL appear in the output

#### Scenario: ClassTenancyHandle forwards describe() identically to Tenancy
- **GIVEN** a `ClassTenancyHandle` created with `defineClassTenancy(...)`
- **WHEN** `handle.describe()` is invoked (after DI boot when `.inject(...)` is configured)
- **THEN** it SHALL return the exact frozen `TenancyDescription` (`schema: 'nextrush.tenancy.v1'`) describing the underlying tenancy configuration

### Requirement: Tenancy stage marker survives middleware wrapping and Class compilation
L1 `@nextrush/stage-meta` `forwardStageMeta(source, target)` SHALL forward `TENANCY_STAGE_KEY === true` (non-enumerable, configurable) when unset on `target`, and SHALL export `isTenancyStage(fn)` checking direct tagging and wrapped origins. `@nextrush/class` SHALL stamp `TENANCY_STAGE_KEY: true` on both lowered `StageKind.GUARD` wrappers for tenancy guards and non-lowered fused route handlers carrying a tenancy guard or tenancy middleware.

#### Scenario: forwardStageMeta preserves TENANCY_STAGE_KEY and isTenancyStage detects wrapped stages
- **GIVEN** a tenancy middleware `tenancy.middleware()` wrapped once or twice in custom adapter wrappers using `forwardStageMeta(source, wrapper)`
- **WHEN** `isTenancyStage(wrapper)` and `@nextrush/class` guard metadata extraction inspect the wrapper
- **THEN** `wrapper[TENANCY_STAGE_KEY]` SHALL equal `true`, `isTenancyStage(wrapper)` SHALL return `true`, and `isTenancyStage()` SHALL return `false` for non-tenancy middleware and non-functions

#### Scenario: Class lowered guard stages and fused route handlers preserve TENANCY_STAGE_KEY
- **GIVEN** two Class controllers using `@UseGuard(tenancy.Guard)`: one plain route lowered to `StageKind.GUARD` stages (`lowerToStageIr: true`) and one route with request-scoped DI or an exception filter compiled as a fused handler (`lowerToStageIr: false`)
- **WHEN** `app.compile()` builds the `CompiledAppIR`
- **THEN** the lowered route's `StageKind.GUARD` stage function AND the fused route's `StageKind.HANDLER` stage function SHALL both satisfy `isTenancyStage(stage.fn) === true`

### Requirement: Ambient tenant binding optionally exposes validated placement metadata
`readAmbientTenantBinding(state)` in `@nextrush/stage-meta` SHALL optionally include own-property `region` and `cell` on `AmbientTenantBinding` when each passes strict identifier validation (non-empty, `<= 128` characters, trimmed, well-formed Unicode, zero control characters, non-prototype key). Absent, inherited, or invalid `region`/`cell` values MUST be omitted without breaking `{ tenantId, path }` reading or existing deep-equality contracts.

#### Scenario: Valid own-property region and cell are surfaced while absent keys stay omitted
- **GIVEN** one `state` carrying `{ tenantId: 'acme', path: [], region: 'eu-west', cell: 'cell-2' }` under `TENANT_CONTEXT_KEY` and a second `state` carrying only `{ tenantId: 'acme' }`
- **WHEN** `readAmbientTenantBinding(state)` reads both states
- **THEN** the first SHALL return frozen `{ tenantId: 'acme', path: [], region: 'eu-west', cell: 'cell-2' }`, and the second SHALL return frozen `{ tenantId: 'acme', path: [] }` with neither `'region'` nor `'cell'` present as own keys

#### Scenario: Inherited, control-character, or oversized region and cell values are ignored without failing tenantId binding
- **GIVEN** a `state` whose `TENANT_CONTEXT_KEY` object has valid `tenantId: 'acme'` alongside prototype-inherited `region: 'proto-eu'`, CRLF `cell: 'c1\r\nx'`, or `region` exceeding `128` characters
- **WHEN** `readAmbientTenantBinding(state)` reads the state
- **THEN** it SHALL still return `{ tenantId: 'acme', path: [] }` and MUST omit the inherited or invalid `region`/`cell` fields

### Requirement: Consumer documentation covers multi-tenant integration recipes and boundary caveats
`apps/website/content/docs/tenancy/`, `packages/identity/tenancy/README.md`, and `docs/RFC/framework-composition/064-multi-tenant-architecture.md` (`v1.3`) SHALL document copy-paste recipes for per-tenant `@nextrush/rate-limit`, cardinality-safe `@nextrush/telemetry`, and placement-driven `createTenantResourcePool`, alongside explicit boundary caveats for data-plane vs RLS scope, `load()`/`resolve()` bypassing `admit()`, HMAC selector assumptions, and `workerd` `coalesce: false`.

#### Scenario: Documentation and RFC-064 specify rate-limit, telemetry, placement pool, and threat-model boundaries
- **GIVEN** a developer or agent reading `apps/website/content/docs/tenancy/`, `packages/identity/tenancy/README.md`, or RFC-064 `v1.3`
- **WHEN** they look up rate limiting, telemetry correlation, multi-DB placement pools, `describe()`, or operational caveats
- **THEN** every referenced symbol and option SHALL match the verified public exports of `@nextrush/tenancy`, `@nextrush/telemetry`, `@nextrush/rate-limit`, and `@nextrush/ax`, and the caveats SHALL explicitly state that `load()`/`resolve()` skip `admit()`, ambient tenant IDs never become Prometheus labels, and `workerd` should disable `coalesce`
