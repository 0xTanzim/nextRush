# `@nextrush/tenancy` Architecture

## Layer Placement and Boundaries

- **Layer:** L3 (`packages/identity/tenancy`), governed by [`RFC-064` v1.3](../../../docs/RFC/framework-composition/064-multi-tenant-architecture.md).
- **Runtime dependencies:** `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage-meta`, `@nextrush/types`. Zero `node:*` imports.
- **Optional peers:** `@nextrush/class` (`./class`) and `@nextrush/cls` (`./cls`).
- **Auth coupling:** zero runtime edge. Both packages communicate solely via L1 symbols and `bindingCoversPath()` / `checkTenantAuthScopeBinding()` in `@nextrush/stage-meta`.

| Module | Responsibility |
|---|---|
| `builder.ts` | Immutable two-stage `defineTenancy()` builder with zero-annotation TS inference and one-time `TenancyDescription` snapshot |
| `selectors.ts` | Standalone `subdomain`, `customDomain`, `header`, `pathParam`, `pathSegment`, `customSource` |
| `json-freeze.ts` | Single-pass strict JSON validator and bottom-up deep freezer |
| `cache.ts` | O(1) `byTenantId`-indexed L1 LRU, separate negative & scope LRUs, raw-envelope L2 `TenantStore` coordinator |
| `lookup.ts` | Single-`generation` ref-counted coalesced lookup coordinator with honest `maxInFlight` slot lifetime |
| `pipeline.ts` | Sync L1 fast path (`enter`), async continuation, region/cell `421`, `narrow()`, `load()`, auth rebind |
| `context.ts` | Frozen `Tenant` construction, ownership, `DI_SEALED_KEY`, auth rebind & mismatch enforcement |
| `isolation.ts` | Shared identifier rules, length framing, `tenantKey()`, `SignedTrustHook` and selector `kind` `WeakMap` registries |
| `class.ts` | `defineClassTenancy()` (`ROUTE_CONTEXT` DI, `Guard`, per-kind `@Narrow`, `@Skip`, `@Optional`, CLS bridge), `createTenantGuard`, `CurrentTenant` |
| `propagation.ts` | Web Crypto HMAC-SHA256 `createTenantSigner`, `createTenantVerifier`, `trustSigned`, queue envelopes |
| `pool.ts` | `createTenantResourcePool()` with single-flight init and active-lease eviction protection |

## End-to-End Request Lifecycle

```mermaid
flowchart LR
  REQ["HTTP Request"] --> SKIP{"Skip rule?"}
  SKIP -->|yes| NEXT["next()"]
  SKIP -->|no| SEL["Selectors"]
  SEL -->|malformed| E400["400 TENANT_INVALID_IDENTIFIER"]
  SEL -->|signed token| VER["Web Crypto Verify (0 fallback)"]
  VER -->|invalid| E401["401 TENANT_TOKEN_INVALID"]
  SEL -->|L1 hit + sync admit| NEXT
  SEL -->|miss / async| RES["L2 Raw Envelope -> Single-Flight resolve + schema + json-freeze"]
  VER --> RES
  RES --> REG{"Region / Cell Check"}
  REG -->|mismatch| E421["421 WRONG_REGION / WRONG_CELL"]
  REG -->|match| ADM["admit()"]
  ADM --> NAR["Route narrow() (Scope Cache)"]
  NAR --> AUTH["@nextrush/auth One-Way ScopedGrant"]
  AUTH --> NEXT
```

## Core Invariants (`INV-1`..`INV-9`)

1. **Strict JSON (`json-freeze.ts`):** Rejects `Date`, `Map`, `Set`, `BigInt`, `RegExp`, `Uint8Array`, accessors, sparse arrays, non-finite numbers, cycles, and symbol keys with `500 TENANT_INVALID_RECORD`; strips forbidden prototype keys.
2. **Monotonic Narrowing (`pipeline.ts`):** `narrow()` only extends `tenant.path` downward (`length <= 16`, exact prefix match, ends in requested `kind`), shares the exact root `tenant.data` reference, and rejects post-DI-read narrowing (`DI_SEALED_KEY`) with `500 TENANT_STATE_CONFLICT`.
3. **One-Way Auth Binding (`context.ts` + `@nextrush/stage-meta`):** Unscoped authenticated principals fail closed when an ambient tenant is set unless `ALLOW_CROSS_TENANT_AMBIENT_KEY` is `true`. `narrow()` invokes `AUTH_REBIND_HOOK_KEY` synchronously and fails closed (`500`) if missing.
4. **Sync Fast Path (`pipeline.ts`):** `middleware(ctx, next)` returns `next()` directly (`undefined`) on synchronous L1 hits with sync or absent `admit()`.
5. **Ref-Counted Cancellation (`lookup.ts`):** Waiter aborts reject only that caller (`499`) until `waiters === 0`, then abort the shared upstream `AbortController`. `active` slots remain held until settlement; hung lookups emit `TENANT_RESOLVER_STALE_ABANDONED`.
6. **Cache Consistency (`cache.ts`, `lookup.ts`):** Targeted `invalidate(tenantId)` removes only that tenant via `byTenantId` without wiping negative LRU entries, and fences matching in-flight pre-invalidation L2 `set()` writes before issuing `store.invalidate()` and invoking `onInvalidate`. External L2 stores persist raw pre-schema JSON envelopes so transforming schemas run once per pod miss.
7. **Active-Lease Pool (`pool.ts`):** Evicted or invalidated entries enter `draining` and delay `dispose()` until `activeLeases === 0`.
8. **Zero-Fallback Propagation (`propagation.ts`):** Per-instance Web Crypto `CryptoKey` cache (safe for `workerd`). Invalid/expired/wrong-aud/replayed/oversized tokens always fail `401 TENANT_TOKEN_INVALID` with zero fallback.
9. **Portability:** Zero `node:*`, `process`, `Buffer`, `Deno`, or `Bun` in `.`, `/class`, `/propagation`, or `/testing`.
10. **Pre-computed Introspection (`builder.ts`, `pipeline.ts`, `class.ts`):** `describe()` returns a single deeply frozen, secret-free `nextrush.tenancy.v1` snapshot built once in `.build()` (zero closures, credentials, or per-call allocation). Inject-backed `ClassTenancyHandle.describe()` fails closed (`TENANT_CONFIG_INVALID`) before DI boot.
