# Silicon-to-Wire Hardening: Bit-Packed Paths, Timing Wheels, and the 95 KB Budget

> **Status:** Engineering log covering Waves 1–3 of silicon-to-wire optimization across `@nextrush/runtime`, `@nextrush/router`, and `@nextrush/core` on `perf/boot-compiled-di-class` (2026-12-03).

Once boot-compiled controllers and `WebContextBase` stripped out the obvious framework overhead, profiling shifted down to CPU cache lines, GC allocation churn under adverse inputs, and the binary cost of every added safety branch. Adding stronger DoS bounds and bit-packed hot structures works only if the framework stays portable across runtimes and still clears its 95 KB Node bundle limit.

---

## Why Naive Optimizations Broke Budgets

Every request-path safety improvement adds code, and `@nextrush/nextrush` sits tightly against `dev-check`'s `hello-nextrush-node` bundle ceiling (95 KB max). Early prototypes that expanded timing-wheel bitmaps, parallel frame arrays, or extra helper wrappers pushed `hello-nextrush-node` past 100 KB before compaction, even when each local change looked reasonable on its own.

Two rules governed what survived into the merged code:

1. **Every cold helper must earn its bytes or fuse into shared primitives.** Repeating UTF-8 length assertions, body-commit state writes, or duplicate segment tokenizers across modules inflated bundle size for zero hot-path gain.
2. **Hot-path wrappers must stay within V8's small-function inlining threshold (<= 100 B bytecode).** Moving slow-path initialization (`initMetaSlow`), cold record commits (`commitRecordBody`), and settlement transitions (`finishSettle`) out of hot methods kept `assertHeaderSafe` (37 B), `createRoutesMiddleware` (41 B), `dispatchParamRoute` (93 B), `finalizeWebResponse` (65 B), and `json` (30 B) inside TurboFan's inlining budget.

---

## Key Engineering Decisions Across Waves 1–3

### 1. Intrusive Stride-4 Timing Wheel in `@nextrush/runtime`

Per-request timeouts churned dynamically resized arrays in buckets whenever requests cancelled before expiry. We replaced per-bucket arrays in `DeadlineScheduler` (`packages/runtime/src/deadline-scheduler.ts`) with a stride-4 `Int32Array` (`[W_HANDLE, W_BUCKET, W_PREV, W_NEXT]`), a 1,024-slot bucket-head `Int32Array` (`_bh`), and a `Float64Array` due-timestamp table (`_d`).

* **Choice & encoding:** Cancelled slots unlink in O(1) via doubly-linked array indices and encode freed generations negatively in `W_HANDLE` (`-((handle >>> SLOT_BITS) & GEN_MASK)`), avoiding a separate generation `Uint16Array` and bitmap array (`_bm`) that added ~500 B to the Node bundle.
* **Rejected alternative:** Keeping a separate 128-byte occupancy bitmap and per-bucket `Uint16Array` generation table saved no measurable CPU over scanning `_bh[(start + k) & WHEEL_MASK] === -1` directly in L1 data cache while breaking our bundle budget.
* **Consequence:** Under 25,000 live register-and-cancel churn cycles while holding an active 30 s timer (`dos_audit_suite.mjs` `[D-06]`), `DeadlineScheduler` maintained `deadZombieEntriesInWheel = 0` and `maxSingleBucket = 1`.

### 2. Bounded Request Parsing and Proxy Trust Without Allocations

Unbounded string operations in header, query, JSON, and proxy parsing gave attackers direct amplification vectors:

* **256-Byte Header Grammar LUT (`packages/runtime/src/header-guards.ts`):** Replaced multi-range character branches inside `assertFieldName` and `assertValueGrammar` with one boot-populated `Uint8Array(256)` bitmask (`H_TOKEN`, `H_VALUE`), keeping `assertHeaderSafe` at 37 B of V8 bytecode.
* **Bounded Right-to-Left XFF Walk (`packages/runtime/src/proxy-trust.ts`):** `walkXffRightToLeft` scans `X-Forwarded-For` from the rightmost hop up to `MAX_XFF_HOPS = 128` without allocating a `split(',')` array, pairing with pre-compiled monomorphic `CompiledPeer` CIDR/IP entries cached in a `WeakMap`. Across 2,000 lookups against a 3,000-IP header (`[D-04]`), both Node and Bun completed in ~1.1 µs/req.
* **Unicode Prototype-Pollution Shield (`packages/runtime/src/body-source.ts`):** `parseJsonBodyText` runs an iterative `hasForbiddenKey` traversal (`__proto__`, `constructor`, `prototype`) only when the raw JSON payload contains `\\u`, adding zero cost to normal ASCII JSON traffic while blocking Unicode-escaped `\u005f` pollution (`[D-05]`).
* **Lazy Content-Length Cache & Shared UTF-8 Checks (`packages/runtime/src/web-context-base.ts`, `body-size-guard.ts`):** Packed request content length into `_contentLength` on `WebContextBase` and shared `assertTextWithinUtf8Limit` + `commitRecordBody` across Web contexts and `WebBodySource`.

### 3. Segment-Depth Bitmask Pruning & Single-Array Method Dispatch in `@nextrush/router`

Static and dynamic lookups balance fast DOD dispatch (`packages/router/src/dod-table.ts`, `match-route.ts`) with bounded backtracking (`packages/router/src/walk-pool.ts`, `segment-trie.ts`):

* **Choice:** Added a 30-bit remaining-depth bitmask (`depthMask` on `TrieNode`, with `BIT_WILDCARD` and `BIT_DEEP`) populated at route registration, allowing `matchNodeIndexedPooled` to skip non-matching static and param subtrees in one bitmask test per segment frame. Paired `methodToId` with an indexed method array (`byMethod`) in `DodRouteTable`, fast-pathing `GET` (`0`) and `POST` (`1`) in a single comparison.
* **Rejected alternatives:** Splitting `WalkPool` into six parallel typed/string arrays added bundle size without beating the pre-allocated `WalkFrame[]` pool; duplicating `parseSegments` inside `registration.ts` vs keeping the lightweight `normalized.split('/')` loop saved bundle space only when kept single-purpose; adjacent route-mount prefix coalescing in `route-mount.ts` cost ~700 B for a startup-only feature and was reverted.
* **Trade-off:** Leaving `parseSegments` exclusively as the public tooling helper kept `@nextrush/router` within bundle budget; changing route shapes at runtime still clears `dodTable` (`state.dodTable = undefined`), which assumes routes are registered at boot.

---

## Verified System Evidence

All verification runs below executed against built `dist/` outputs after the core, runtime, and router edits (note: host CPU governor was `powersave` with Turbo Boost active during benchmark and soak measurements):

### Correctness, Conformance & Bundle Gates

* **Bundle sizes (`dev-check bundle`):** `hello-nextrush-root = 75.9 KB` (cap 80 KB), `hello-nextrush-bun = 80.5 KB` (cap 85 KB), `hello-nextrush-node = 95.0 KB` (cap 95 KB).
* **Lint & Typecheck:** `pnpm lint` passed with 0 errors (`oxlint`); `turbo run typecheck --filter="./packages/**"` passed cleanly across all 27 typecheck tasks (`erasableSyntaxOnly: true` enforced on core packages); `turbo run build --filter="./packages/**"` built 40/40 packages. (Note: `apps/website#build` failed independently due to missing `tslib` inside `use-sidecar` / `fumadocs-ui`.)
* **Adapter Conformance:**
  * Node Vitest suite (`@nextrush/adapter-conformance`): **19/19 files, 1,049/1,049 checks** passed.
  * Bun real-runtime + socket runner (`conformance.bun.test.ts`): **76/76 tests** (181 assertions, 72/72 real-socket checks) passed.
  * Deno real-runtime + socket runner (`conformance.deno.test.ts`): **76/76 tests** (72/72 real-socket checks) passed.

### DoS Audit & Load Soak (`dos_audit_suite.mjs`, `workload_c_slow.mjs`, `soak_45s_monitor.mjs`)

| Workload / Probe | Node Result | Bun Result |
|---|---|---|
| **D-01** 500x 65-seg + 500x 2,000-seg miss | 37.87 ms (75.7 µs/pair) | 26.10 ms (52.2 µs/pair) |
| **D-02** 5k 16-branch 12-deep backtrack near-miss | 113.10 ms (22.62 µs/op) | 91.63 ms (18.33 µs/op) |
| **D-04** 2k XFF 3,000-IP chain (`proxy: 1`) | 2.22 ms (1.1 µs/req) | 2.19 ms (1.1 µs/req) |
| **D-05** Chunked 50 KB vs 1 KB limit | `BODY_TOO_LARGE` (`chunksPulled=5`, `streamCancelled=true`) | `BODY_TOO_LARGE` (`chunksPulled=5`, `streamCancelled=true`) |
| **D-06** 25k `DeadlineScheduler` churn w/ live 30 s timer | `_ac=0`, `deadZombieEntriesInWheel=0`, `maxSingleBucket=1` | `_ac=0`, `deadZombieEntriesInWheel=0`, `maxSingleBucket=1` |
| **Workload C** (15 s, `c=1500`, 50 ms I/O) | 24,142 RPS, 100.00% success, `p50=58.06 ms`, `p99=102.10 ms`, `heapUsed=32.87 MB`, 0 leaked resources | — |
| **45 s Zipf-200 Soak** (`c=64`, core `0` vs cores `2,3`) | 26,914 RPS (1,211,375 reqs), `p50=2.190 ms`, `p99=4.984 ms`, flat RSS `101.1 MB` / PSS `57.1 MB`, `IPC=0.75`, `BrMiss=1.11%` | 45,752 RPS (2,058,953 reqs), `p50=1.207 ms`, `p99=3.544 ms`, flat RSS `56.9->50.5 MB` / PSS `41.7->35.2 MB`, `IPC=0.75`, `BrMiss=1.33%` |

### `dev-check --built` Summary

* **Bun (`PASS 29  WARN 2  KNOWN 0  FAIL 0`):** 1,000-route cold start ratio `0.65` vs Hono; in-process GET `2.174 µs/req` vs Hono `2.67 µs/req` (`0.82`); `wrk -c 64` wire median `70,329 RPS` vs Hono `51,293 RPS` (source) / `71,128 RPS` vs `69,337 RPS` (`built`).
* **Node (`PASS 25  WARN 2  KNOWN 0  FAIL 0`):** in-process adapter-node GET `0.635 µs/req` (`built.inproc.nextrush.web.us = 7.72 µs/req` vs Hono `7.97 µs/req`); `wrk -c 64` wire median `31,486 RPS` vs Hono `28,820 RPS` (`built.wire.nextrush.no-timeout = 38,268 RPS`).
