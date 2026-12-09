# 03 — Cold Start, Dev Hot-Reload, and POST Wire Throughput

**Date:** 2026-12-03  
**Scope:** `@nextrush/runtime`, `@nextrush/dev`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-node`, `@nextrush/body-parser`

---

## Root Causes Diagnosed

1. **Cold-start `undici` / `llhttp.wasm` load (~35 ms on Node):** `packages/runtime/src/response-builder.ts` evaluated `new Headers(...)` at module top level for static `ResponseInit` templates, forcing Node to load `undici` and `llhttp.wasm` even for pure Node HTTP apps that never construct a Web `Response`.
2. **Eager `@nextrush/stream` evaluation on Fetch adapters:** `bun`, `deno`, and `edge` adapters statically imported `@nextrush/stream` on startup even when routes never called `ctx.stream()`, `ctx.sse()`, or `ctx.ndjson()`.
3. **Off-thread loader & uncached SWC transforms in `@nextrush/dev`:** `swc-loader.mjs` used `module.register()` (spawning a loader worker thread + IPC serialization) and ran `transformSync` without an on-disk cache, taking **123.6 ms** to boot a 1-line TS file vs **65.4 ms** for native Node TS.
4. **Per-request `POST` allocations & closure overhead:**
   - `NodeBodySource._readStream` called `Buffer.concat([firstChunk])` even when `asText === true` only needed `firstChunk.toString('utf8')`.
   - `settleNodeAsyncResponse` in `@nextrush/adapter-node` allocated 6 closures per async request instead of a monomorphic `NodeSettleState`.
   - `readBodyTextMapped` in `@nextrush/body-parser` allocated duplicate `onReadError` closures, and `WebContextBase._readTextFastWithin` allocated a `rejectRead` closure per call.

---

## Changes Implemented

### Wave 1 — Cold Start & Bundle Gate
- **`packages/runtime/src/response-builder.ts`:** Replaced eager top-level `new Headers(...)` with lazy `getH(i)` allocation inside `staticJsonInit()` and `staticKindInit()`, keeping `STATIC_JSON_404_BODY` and `STATIC_204_INIT` plain objects.
- **`packages/runtime/src/web-context-base.ts` + `packages/adapters/{bun,deno,edge}/src/context.ts`:** Updated `WebContextBase` to accept `WebStreamRunners | (() => Promise<WebStreamRunners>)` (`_stream()`), and switched `BUN_STREAMS`, `DENO_STREAMS`, and `EDGE_STREAMS` to lazy `() => import('@nextrush/stream')`. (`@nextrush/adapter-node` keeps static `NODE_STREAMS` because `stream-pump.ts` already imports `StreamAbortedError` statically, avoiding mixed static+dynamic bundler wrapper bloat.)

### Wave 2 — `@nextrush/dev` Hot-Reload & Restart
- **`packages/dev/src/loaders/swc-loader.mjs` + `swc-hooks.mjs`:** Added synchronous `resolveSync` / `loadSync` hooks registered in-thread via `module.registerHooks()` on Node >= 22.15 (preserving `resolve` / `load` for `module.register` fallback and existing tests).
- **`packages/dev/src/loaders/swc-hooks.mjs`:** Added stat-keyed (`mtimeMs:size:format`) disk caching under `NEXTRUSH_SWC_CACHE_DIR` / `tmpdir()/nextrush-swc-cache-v1` and lazy `createRequire(import.meta.url)('@swc/core')` loading so warm restarts skip loading `@swc/core` on cache hits.
- **`packages/dev/src/commands/dev.ts`:** Enabled `NODE_COMPILE_CACHE` in the dev child environment (defaulting to `join(tmpdir(), 'nextrush-node-compile-cache')`).

### Wave 3 — `POST` Wire Path & Adapter Parity
- **`packages/adapters/node/src/body-source.ts`:** Skipped `Buffer.concat([firstChunk])` slab copying in `_readStream` when `asText === true` (decoding `buf.toString('utf8')` directly without caching the slab buffer).
- **`packages/adapters/node/src/adapter.ts`:** Refactored `settleNodeAsyncResponse` to a monomorphic `NodeSettleState` object with module-level `claimNodeSettle`, `answerNodeFallback`, and `onNodeTimeout`.
- **`packages/runtime/src/web-context-base.ts` & `packages/middleware/body-parser/src/parsers/reader.ts`:** Lifted `rejectMapped` out of `_readTextFastWithin` and deduplicated `onReadError` in `readBodyTextMapped`.

---

## Verified Measurements

- **Node `@nextrush/dev` SWC loader startup probe (`--import packages/dev/dist/loaders/swc-loader.mjs`):**
  - Before: `123.6 ms`
  - Cold cache: `85.3 ms` (`-31%`)
  - Warm cache: **`48.1 ms` median (`42.3 ms` min)** (`2.57x` faster, `-61%`)
- **Bundle Size Gates (`dev-check bundle`):**
  - `hello-nextrush-root`: **`75.8 KB`** (`max 80 KB`) — PASS
  - `hello-nextrush-bun`: **`81 KB`** (`max 85 KB`) — PASS
  - `hello-nextrush-node`: **`95 KB`** (`max 95 KB`) — PASS
- **Node `dev-check all --rt node --built` (`PASS 25 WARN 2 KNOWN 0 FAIL 0 INFO 61`):**
  - `cold.n25.nextrush`: `81.1 ms` (`1.05x` vs Hono `77.0 ms`)
  - `cold.n1000.nextrush`: `99.5 ms` (`0.69x` vs Hono `144.7 ms`)
  - `inproc.nextrush.us`: `0.581 µs/req` (`-23.2% vs last run`)
  - `built.wire.nextrush.rps`: `36,715 rps` (`+16.6% vs last run` vs Hono `32,238 rps`)
  - `built.wire.post.nextrush.rps`: **`20,923 rps`** (`+9.2% vs last run`, **`1.06x` vs Hono `19,706 rps`**)
- **Verification Suites:**
  - `pnpm lint`: 0 errors
  - `pnpm turbo run typecheck --filter="./packages/**"`: 44 packages passed
  - `@nextrush/runtime` (41 files, 546 tests), `@nextrush/adapter-node` (40 files), `@nextrush/adapter-bun` (9 files, 117 tests solo), `@nextrush/dev` (39 files, 316 tests), `nextrush` `v8-bytecode-gate.test.ts` (`<= 100 B`): all passed
  - `@nextrush/adapter-conformance`: Node (`19 files, 1049 tests`), Bun (`76/76`), Deno (`76/76`) all passed.
