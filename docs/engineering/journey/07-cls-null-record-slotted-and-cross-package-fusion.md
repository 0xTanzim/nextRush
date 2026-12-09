# 07 — CLS Storage Engine (`@nextrush/cls`), Core Fastpath, and Class Param Fusion

**Branch:** `perf/runtime-adapters-post`  
**Scope:** `@nextrush/cls`, `nextrush/cls`, `@nextrush/core`, `@nextrush/class`, `docs/`, `apps/website/`  
**Date:** 2026-12-06

---

## Why This Work Mattered

Hardware PMU profiling on Node `v26.12.1` established that wrapping requests in `@nextrush/cls` with `new Map()`, `Reflect.ownKeys()`, repeated `als.getStore()` calls, and per-request `() => next()` closures inflated user-space L1 instruction-cache misses (`L1-icache-load-misses:u`) by **over 50×** over a non-CLS singleton baseline (`5.71M` -> `348.61M` misses in a 2 s steady-state window) and added unnecessary `@nextrush/di` runtime weight (`91.88 kB`) to functional `nextrush/cls` imports.

---

## What Changed

1. **`@nextrush/cls` Storage & Dependency Decoupling (`packages/cls/src/store.ts`, `packages/cls/package.json`):**
   - Moved `@nextrush/di` out of runtime `dependencies` into `devDependencies` + optional `peerDependencies`; `CLS_STORE` is now `Symbol('@nextrush/cls/CLS_STORE')` typed via `import type { Token }` (saving `91.88 kB` on functional `nextrush/cls` startup).
   - Replaced dynamic `Map` + `Reflect.ownKeys` with `ClsNullRecord` (`null`-prototype constructor) plus boot-time engine clone selection (`Object.assign` on V8 Node/Deno vs `Object.keys` + enumerable symbols on Bun JSC).
   - Added boot-time slotted storage via `createClsStore({ keys })` backed by `emptySlotsTemplate.slice()` dense `PACKED_ELEMENTS` arrays, an internal `UNSET` sentinel (preserving `has()` for explicit `undefined` across arbitrary key counts), and lazy `ClsNullRecord` overflow for undeclared dynamic keys.
   - Added zero-hash `store.accessor(key)` handles, single-`getStore()` `store.current()` scope views, `{ skip }` support, closure-free `clsMiddleware` & monomorphic-scope `clsMiddleware.slotted`, and optional `@nextrush/class` integration via `createClsDecorator(store)`.
2. **`@nextrush/core` Terminal Fastpath (`packages/core/src/middleware-fastpaths.ts`):**
   - Stopped passing `next0` / `next1` as `restoreNext` in `createTwoMiddlewareRunner` and `createThreeMiddlewareRunner` when `terminalLast` skips trailing middleware.
3. **`@nextrush/class` Single-Param Fusion & Validation Shape (`packages/class/src/param-invoker.ts`, `validation.ts`, `decorators.ts`):**
   - Extracted `buildSingleSyncArgReader` so single-param fused singleton handlers handle `@Validated('params' | 'query' | 'headers')`, `@Header(...)`, and custom decorators (`@Cls(...)`) identically alongside `body`/`ctx`/`param`/`query`.
   - Unified `ctx.state.validated` to `{ body, query, params, headers }` across all creation paths and replaced `Object.entries()` tuple allocations in `readHeadersObject` with a direct own-key scan.
   - Exported `createParamDecorator` lazily through `Symbol.for('@nextrush/class/createParamDecorator')`.

---

## What Stage 2 Experiments Ruled Out

- **30-bit Presence Bitmask vs `UNSET` Sentinel (`n=11` paired ablation):** Difference crossed zero on both Node (`-17.6 ns [-153.8, +34.7]`) and Bun (`+11.0 ns [-129.1, +16.6]`) while adding branch/write overhead and capping keys at `29`. Retained `UNSET` sentinel.
- **`RF_GUARDS | RF_VALIDATORS` Combinator in `route-compiler.ts` (`n=9` Node ablation):** Difference crossed zero (`+8.2 ns [-32.6, +23.1]`); V8 TurboFan already inlines the existing guard + validator path. Rejected to protect `@nextrush/class` L1I footprint and bundle size (`125.27 kB`).

---

## Measured Results (`dist/` Built Artifacts)

### 1. Steady-State PMU (`Node v26.12.1`, pinned core `0`, `2 s` window at `100%` mux)

| Variant | Throughput (`3.5 s`) | `L1-icache-load-misses:u` | `L1-dcache-load-misses:u` |
| --- | --- | --- | --- |
| `legacy_map` (pre-change `Map` + closure) | `3,908,000` | `339,211,143` | `93,444,069` |
| `built_dynamic` (`ClsNullRecord`, prior run window) | `4,883,000` (vs `3,360,000`, **`+45.3%`**) | `100,132,023` (vs `348,614,055`, **`-71.3%`**) | `62,213,217` (vs `87,132,942`, `-28.6%`) |
| `built_slotted` (`{ keys }` + `clsMiddleware.slotted` + `accessor()`) | **`5,346,000` (`+36.8%`)** | **`80,121,706` (`-76.4%`, `4.23×` fewer)** | **`68,607,824` (`-26.6%`)** |

### 2. Paired In-Process Full Dispatch (`n=11` pairs, `40,000` req/batch)

| Runtime | `legacy_map -> built_dynamic` (median / 95% CI) | `legacy_map -> built_slotted` (median / 95% CI) | Negative Control (`slotted -> slotted`) |
| --- | --- | --- | --- |
| Node `v26.12.1` | `1066.9 -> 884.5 ns` (**`-17.1%`**, `[-265.3, -156.5] ns`) | `1064.3 -> 809.1 ns` (**`-24.0%`**, `[-282.5, -239.1] ns`) | `-0.8%` (`[-13.5, +0.1] ns`) |
| Bun `1.4.5` | `395.7 -> 338.6 ns` (**`-14.4%`**, `[-77.7, -52.2] ns`) | `395.8 -> 311.0 ns` (**`-21.4%`**, `[-93.1, -79.1] ns`) | `+0.0%` (`[-3.6, +4.7] ns`) |
| Deno `2.9.8` | `1224.7 -> 858.1 ns` (**`-29.9%`**, `[-514.9, -222.3] ns`) | `1271.1 -> 873.7 ns` (**`-31.3%`**, `[-471.6, -255.4] ns`) | `-2.9%` (`[-93.4, +23.1] ns`) |

Pure CLS middleware isolation (`50k` dispatches on Bun `1.4.5`): `136.6 ns` (`legacy_map`) -> `114.7 ns` (`built_dyn`) -> `92.3 ns` (`built_slot_obj`) -> **`71.8 ns` (`clsMiddleware.slotted` + `accessor`, `-47.4%`)**.

### 3. Memory Retention & Bundle Footprint

- **Isolated 10k-Concurrent Async Heap (Node `--expose-gc`):** `931.7 B/req` (`33,840 KiB Private_Dirty`) -> **`795.8 B/req` dynamic (`-14.6%`, `-5,424 KiB Private_Dirty`)** / **`820.7 B/req` slotted (`-11.9%`, `-4,332 KiB Private_Dirty`)**.
- **Built Bundle Sizes:** `@nextrush/cls/dist/index.js` `14.80 kB` (`3.21 kB` gzip, zero runtime deps), `@nextrush/class/dist/index.js` `125.27 kB`, `@nextrush/core/dist/index.js` `26.32 kB`, `nextrush/dist/cls.js` `1.23 kB`.

### 4. Wire HTTP Caveat (`oha -q 8000`, `n=5` randomized pairs, `i5-8300H` `powersave`)

- On Linux `powersave` DVFS (`800–4000 MHz`), sub-microsecond framework CPU gains sit beneath socket + turbo-scaling variance (`Bun`: `-12.3% [-23.7%, +57.1%]` across 5s sustained runs, median `28.51 -> 28.26 µs`; `Node`: `-6.5% [-22.6%, +14.6%]` across 3s runs, `50.01 -> 48.34 µs`, `loadgen < 17%`). CPU-bound PMU counters and pinned paired dispatch isolate the true framework cost.
