# 06 — Pre-GA Cleanup & Tier 4 Middleware / Extensions Optimization

**Branch:** `perf/runtime-adapters-post`  
**Commits:** `987a20a4` (Pre-GA cleanup), `a1db43c7` (Tier 4 optimization & hygiene gate)  
**Scope:** `@nextrush/cookies`, `@nextrush/csrf`, `@nextrush/security`, `@nextrush/static`, `@nextrush/logger`, `@nextrush/health`, `@nextrush/openapi`, `@nextrush/events`, `@nextrush/template`, `@nextrush/websocket`, `@nextrush/express-bridge`, `@nextrush/class`, `@nextrush/di`, `@nextrush/adapter-conformance`  
**Date:** 2026-12-05

---

## Why This Work Mattered

Before moving into Tier 4 optimization, the workspace still carried pre-GA compatibility shims (deprecated cookie aliases, redundant CSRF helpers, and stale/narration comments) alongside unoptimized middleware and extension hot paths:

- **`@nextrush/logger`** (`20k` calls, `disableLogging()` active): `126.38 ms` on Node `v26.12.1` (`217.77 ms` on Bun `1.4.5`) because every request eagerly called `baseLogger.withCorrelationId()` and allocated async wrappers even when logging was disabled or `ctx.log` was never read.
- **`@nextrush/events`** (`50k` emits, 2 sync listeners): `94.33 ms` on Node (`52.39 ms` on Bun) due to scanning pattern maps and allocating `{ eventKey, entry, payload }` wrapper objects and `promises[]`/`errors[]` arrays on every synchronous direct emit.
- **`@nextrush/template`** (`20k` `renderString` calls): `547.62 ms` on Node (`478.72 ms` on Bun) from recompiling repeated template strings and using `parseInt(part, 10)` + regex/dot-path overhead.
- **`@nextrush/health` & `@nextrush/openapi`**: `7.19 ms` / `8.23 ms` (`20k` pass-throughs) from `async` wrapper state machines and uncached OpenAPI serialization.

---

## What Changed

1. **Pre-GA Consumer AX Cleanup (`987a20a4`)**:
   - Removed deprecated cookie aliases and `deprecated-alias.test.ts`; minimized `@nextrush/csrf` surface and cleaned `@nextrush/security` and `@nextrush/static`.
2. **Tier 4 Hot-Path Optimizations (`a1db43c7`)**:
   - **`@nextrush/logger`**: Lazy `ctx.log` getter (`attachLazyLogger`), `ctx.get(lowerHeader)` correlation lookup, `hasQueryParams` fast path (`ctx.url.indexOf('?') === -1 && !Object.hasOwn(ctx, 'query')`), hoisted `lowerHeader`/level mapping, sync `return next()`.
   - **`@nextrush/events`**: Tracked `hasWildcard` and `patternCount` to route non-wildcard emits through `emitDirectSync` returning `RESOLVED_VOID` when sync, with a zero-allocation `size === 1` path and flat `Array.from(directHandlers)` snapshot for `size > 1` (preserving listener-addition-during-emit semantics).
   - **`@nextrush/template`**: Bounded `stringCache` (`MAX_STRING_CACHE = 256`, `<= 16384` chars) cleared by `clearCache()`, `path.indexOf('.') === -1` fast path, `+part` indexing, and hoisted `baseHelpers`/`basePartials`.
   - **`@nextrush/health`, `@nextrush/openapi`, `@nextrush/websocket`**: Sync `return next()` pass-throughs, cached OpenAPI JSON/HTML, and pre-compiled WebSocket origin matchers.
   - **`@nextrush/express-bridge`**: Bridged `req.cookies` to `ctx.cookies.all()` when `ctx.state.cookies` is unset.
   - **`@nextrush/adapter-conformance`**: Extended `COMMENT_HYGIENE_DIRS` to enforce zero decorative section banners across all Tier 4 `src/` directories.

---

## Measured Results (`5`-run medians, built `dist/index.js`)

| Workload | Node `v26.12.1` Before -> After | Bun `1.4.5` Before -> After |
| --- | --- | --- |
| `@nextrush/logger` (`20k`, `disableLogging()`) | `126.38 ms` -> **`15.40 ms`** (`-87.8%`, `8.2x`) | `217.77 ms` -> **`9.42 ms`** (`-95.7%`, `23.1x`) |
| `@nextrush/events` (`50k`, 2 sync listeners) | `94.33 ms` -> **`7.58 ms`** (`-92.0%`, `12.4x`) | `52.39 ms` -> **`6.04 ms`** (`-88.5%`, `8.7x`) |
| `@nextrush/template` (`20k` `renderString`) | `547.62 ms` -> **`389.83 ms`** (`-28.8%`) | `478.72 ms` -> **`181.60 ms`** (`-62.1%`, `2.64x`) |
| `@nextrush/health` (`20k` pass-through) | `7.19 ms` -> **`1.38 ms`** (`-80.8%`, `5.2x`) | **`0.95 ms`** |
| `@nextrush/openapi` (`20k` pass-through) | `8.23 ms` -> **`1.65 ms`** (`-80.0%`, `5.0x`) | **`0.96 ms`** |

### Node `v26.12.1` PMU (`perf stat`, `<= 4` events -> `100.00%` scaling)

- **`logger` (`20k`)**: `cycles:u` `1,212.7M -> 623.2M` (`-48.6%`), `instructions:u` `1,866.6M -> 877.1M` (`-53.0%`), `L1-icache-load-misses:u` `48.2M -> 18.45M` (`-61.7%`), `branch-misses:u` `6.44M -> 2.89M` (`-55.2%`).
- **`events` (`50k`)**: `cycles:u` `398.3M -> 245.5M` (`-38.4%`), `instructions:u` `768.3M -> 382.0M` (`-50.3%`), `L1-icache-load-misses:u` `5.67M -> 4.13M` (`-27.1%`), `branch-misses:u` `1.79M -> 1.63M` (`-8.8%`).

---

## Remaining Open Trade-Off

When logging is enabled or `ctx.log` is accessed, the remaining hot-path cost (`69.10 ms` baseline share in Wave 1) lives in the external `@nextrush/log` package (`withCorrelationId()`, global `isDisabled` fast path, and structured JSON/timestamp formatting).
