# 04 — Runtime/Adapter Synchronization & Silicon-to-Wire Optimization

**Branch:** `perf/runtime-adapters-post`
**Date:** `2026-12-04`
**Scope:** `@nextrush/runtime`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-node`, `@nextrush/adapter-nextjs`, `@nextrush/adapter-serverless`, `@nextrush/body-parser`

---

## 1. Objective & Findings

This push unified shared lifecycle/runtime primitives across all adapters (`graceful-shutdown`, `load-shedder`, `text-decoder`, `wait-until`, `body-source`) and targeted hardware-level bottlenecks (CPU L1D/L1I/LLC cache misses, iTLB pressure, branch misses, and per-request heap/closure allocations) while holding the `95 KB` Node hello-world bundle ceiling.

Key empirical findings that shaped what shipped and what was reverted:

1. **`Response.json` is engine-divergent (Bun vs Deno):** Removing `bunResponseJson` (`Response.json`) on Bun and using `_commitJsonFast()` improved Bun Wire GET `/` (`iTLBm 25.65 -> 13.74`, `brM 20.51 -> 18.85`, `cyc 16,678 -> 16,127`) and dropped `wire.nextrush.rps` cleanly ahead of Hono/Elysia. Conversely, paired `Deno.serve` A/B on Deno 2.9.7 measured `Response.json` at `85,649.9 rps` vs `80,775.4 rps` (`+6.0%`), so `_tryCommitEagerJson` was kept exclusively on `DenoContext`.
2. **Intrusive `SettleNode` + `RESOLVED_PROMISE.then` regressed on JSC:** Re-testing `SettleNode` vs `DeadlineScheduler` + `queueMicrotask` showed `SettleNode` increased Bun 1KB POST instructions (`32,266 -> 33,438 ins/req`), branch misses (`47 -> 82`), and Node bundle size (`+0.4 KB`); reverted to `DeadlineScheduler`.
3. **Router 256-byte `Uint8Array` LUT regressed vs range arithmetic:** Testing `CHAR_LUT` in `classifyAndSplit` measured `120.86 ms` vs `111.79 ms` (`8.1%` slower on Bun due to typed-array bounds checks and L1D loads vs register arithmetic); reverted.

---

## 2. Kept Optimizations

- **Shared Runtime Synchronization (`packages/runtime/src/`):** Extracted shared `graceful-shutdown.ts`, `load-shedder.ts`, `text-decoder.ts`, and `wait-until.ts`, removing duplicated adapter code and deleting obsolete `request-inputs.ts`.
- **Cache Line 0 Packing (`packages/runtime/src/web-context-base.ts`):** Reordered hot `WebContextBase` fields (`_resFlags`, `_req`, `_method`, `path`, `_resBody`, `_cold`) into Cache Line 0 slots `[0..5]` in declaration and constructor order.
- **Zero-Alloc Bun IP Tuple (`packages/adapters/bun/src/{adapter,context}.ts`):** Hoisted `[proxy, server]` per `Bun.serve` instance instead of allocating a 2-element array on every request.
- **Edge Bitflag Packing (`packages/adapters/edge/src/context.ts`):** Packed `_isProduction`, `_waitUntilWarned`, and `_ipWarned` into `_edgeFlags`.
- **Node Context & Stream Read (`packages/adapters/node/src/{context,body-source}.ts`):** Tuned `utf8ByteLength` inline ASCII cutoff to `18` (matching Node 26's native `Buffer.byteLength` crossover) and simplified `_readStream` cleanup/abort handling (`onAbort`, inline `resolveText`).
- **Body Parser (`packages/middleware/body-parser/src/`):** Added single-char `str.indexOf('\\')` gate before `\u`/prototype-pollution scans in `json.ts`, replaced `parseInt` with an ASCII digit accumulator in `parseContentLength`, and removed unused `STRING_DECODER_THRESHOLD`.

---

## 3. Measured Deltas (`taskset -c 0` + `perf stat` & `dev-check all --built`)

| Benchmark | Metric | Baseline | After | Delta |
|---|---|---:|---:|---|
| **Node Wire 1KB POST** | `instructions/req` | `85,346` | `75,620` | **`-9,726 (-11.4%)`** |
| **Node Wire 1KB POST** | `cycles/req` | `107,826` | `99,231` | **`-8,595 (-8.0%)`** |
| **Node Wire 1KB POST** | `LLC misses/req` | `18.25` | `13.58` | **`-4.67 (-25.6%)`** |
| **Node Wire 1KB POST** | `RPS` | `23,338` | `24,850` | **`+1,512 (+6.5%)`** |
| **Node Wire GET `/`** | `instructions/req` | `40,300` | `39,884` | **`-416 (-1.0%)`** |
| **Node Wire GET `/`** | `iTLB misses/req` | `49.10` | `36.32` | **`-12.78 (-26.0%)`** |
| **Bun Wire GET `/`** | `cycles/req` | `16,678` | `16,127` | **`-551 (-3.3%)`** |
| **Bun Wire GET `/`** | `iTLB misses/req` | `25.65` | `13.74` | **`-11.91 (-46.4%)`** |
| **Bun Wire 1KB POST** | `instructions/req` | `33,634` | `33,109` | **`-525 (-1.6%)`** |

- **`dev-check all --rt bun --built`:** `PASS 29, WARN 2, FAIL 0` (`hello-nextrush-node.kb = 95 KB`, `inproc.nextrush.us = 1.96 us` / `0.87x` Hono, `wire.nextrush.rps = 73,110`, `built.wire.post.nextrush.rps = 37,143` / `1.09x` Hono).
- **`dev-check all --rt node --built`:** `PASS 25, WARN 2, FAIL 0` (`inproc.post.nextrush.us = 9.99 us` / `0.64x` Hono, `built.wire.post.nextrush.rps = 22,942` / `1.10x` Hono).
- **Unit & Conformance Suites:** `@nextrush/runtime` (`541`), `@nextrush/router` (`578`), `@nextrush/body-parser` (`367`), `@nextrush/adapter-bun` (`117`), `@nextrush/adapter-node` (`345`), `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, and `@nextrush/adapter-conformance` (`1,049`) all passed.
