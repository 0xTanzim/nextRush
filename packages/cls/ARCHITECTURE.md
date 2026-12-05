# `@nextrush/cls` — Architecture

> Optional `AsyncLocalStorage`-backed ambient request context store that isolates per-request state without forcing DI scope bubbling in `@nextrush/di` or `@nextrush/class`.

## At a glance

| | |
| --- | --- |
| **Package** | `@nextrush/cls` |
| **Architectural layer / boundary** | L2 runtime-capability extension (requires `node:async_hooks`) |
| **Repository path** | `packages/cls` |
| **Direct internal dependencies** | `@nextrush/di` |
| **Optional peer dependencies** | `@nextrush/class` |
| **Public entry points** | `.` (`dist/index.js`, `dist/index.d.ts`) |
| **Runtime / platform** | Node.js 24+, Bun, Deno, Cloudflare Workers (`nodejs_compat`) |
| **State / resource scope** | Per-async-execution (`AsyncLocalStorage` `Map` per `run()`) |
| **Primary verification** | `pnpm --filter @nextrush/cls test --coverage` |

## 1. Purpose and system context

`@nextrush/di` and `@nextrush/class` remain 100% Web-Standard pure (zero `node:*` imports). Placing `AsyncLocalStorage` in `@nextrush/cls` allows applications on runtimes with `node:async_hooks` to access per-request `traceId`, `tenantId`, or `userId` inside pure singletons (`allocationPlan: 'none'`, `0` DI slots) while keeping edge-pure bundles unaffected.

```mermaid
flowchart LR
    Middleware["clsMiddleware(store, setup)"] --> ALS["AsyncLocalStorage<Map>"]
    DI["ClsModule.forRoot() -> CLS_STORE"] --> Singleton["Singleton Service / Controller (0 DI slots)"]
    Singleton --> ALS
```

## 2. Invariants and failure semantics

- **Per-request isolation:** Each `store.run(initial, fn)` allocates a fresh `Map` bound to the active async execution context; nested `run()` calls restore the outer map on both normal return and thrown errors.
- **No silent undefined writes:** `set()` and `getOrThrow()` outside an active `run()` fail fast with `ClsContextNotActiveError` (`CLS_CONTEXT_NOT_ACTIVE`) and an actionable remediation message.
- **Capability boundary:** When `AsyncLocalStorage` is unavailable, `createClsStore()` throws `ClsUnsupportedRuntimeError` (`CLS_UNSUPPORTED_RUNTIME`) directing callers to enable `nodejs_compat` or use explicit `Scope.REQUEST` DI.
- **Minimal public surface:** Only the 7 runtime symbols (`createClsStore`, `clsMiddleware`, `ClsModule`, `CLS_STORE`, `ClsError`, `ClsContextNotActiveError`, `ClsUnsupportedRuntimeError`) and `ClsStore` type are exported.

## 3. Verification

- Unit & 50-concurrent-request adversarial suite: `pnpm --filter @nextrush/cls test --coverage` (verified: 2/2 suites, `95.74%` lines / `92.85%` branches).
- Typecheck & build: `pnpm --filter @nextrush/cls typecheck && pnpm --filter @nextrush/cls build` (`dist/index.js`: `3.08 kB`, `1.25 kB` gzip).
- Cross-runtime verification: verified on Node `v26.12.1`, Bun `1.4.5`, and Deno `2.9.8`.
