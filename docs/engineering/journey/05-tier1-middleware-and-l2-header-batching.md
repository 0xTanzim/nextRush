# 05 — Tier 1 High-Frequency Middleware & Cross-Runtime L2 Header Batching

**Branch:** `perf/runtime-adapters-post`  
**Commits:** `62cc2370` (Wave 1), `3b2fb122` (Wave 2), `14fa8715` (Wave 3), `57a3c0ca` (Wave 4)  
**Scope:** `@nextrush/timer`, `@nextrush/request-id`, `@nextrush/cors`, `@nextrush/helmet`, `@nextrush/rate-limit`, `@nextrush/runtime`, `@nextrush/adapter-node`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno`  
**Date:** 2026-12-04

---

## Why This Work Mattered

Profiling the full Tier 1 middleware stack (`timer` + `request-id` + `cors` + `helmet` + `rate-limit`) under `PG-15` (`taskset -c 0`, differential hardware counters, V8/JSC CPU profiles) showed that per-request middleware overhead dominated even a minimal JSON route:

- **Baseline (`5bdfa1ec`):**
  - **Node:** `tier1_stack` = `17.403 µs/req` (`148,293 inst/req`); wire (`oha -z 3s -c 64`) = `13,894.1 RPS` (`p50 = 3.938 ms`, `p99 = 15.741 ms`, `srvCpu = 64.79 µs/req`).
  - **Bun:** `tier1_stack` = `19.903 µs/req` (`125,768 inst/req`); wire (`oha -z 3s -c 64`) = `22,470.1 RPS` (`p50 = 2.694 ms`, `p99 = 5.389 ms`, `srvCpu = 39.02 µs/req`).
  - **Deno:** `tier1_stack` = `59.607 µs/req`.

The dominant costs were:
1. Unnecessary `async`/`await` state-machine allocations on synchronous middleware (`request-id`, `rate-limit`).
2. Per-request regex/URL/number-to-string allocations (`timer.toFixed()`, `new URL()` on CORS origins, `String(n)` and `Date` epoch formatting in `rate-limit`).
3. Linear CIDR string scanning and redundant IP normalization in `rate-limit`.
4. 12+ sequential `ctx.set()` calls in `helmet` re-validating static headers on every request and materializing `OutgoingHttpHeaders` bags / `Headers` maps sub-optimally across Node, Bun, and Deno.

---

## Four-Wave Implementation

### Wave 1 — `@nextrush/timer` & `@nextrush/request-id` (`62cc2370`)
- **`@nextrush/timer`:** Precomputed 100-entry `FRAC2` lookup table for fractional millisecond formatting, `precision === 0` `String(Math.round(...))` fast path, single rounding pass, factory-specialized `exposeHeader` closure, shared `runTimed`, and lowercase `'server-timing'` read.
- **`@nextrush/request-id`:** Synchronous `next()/ctx.next()` dispatch (eliminating `async/await` promise frames on fast paths), factory-specialized `trustIncoming` and `exposeHeader`, 128-byte ASCII + hex lookup tables for incoming ID validation, and conditional skip when using native `crypto.randomUUID()`.
- **Measured Wave 1 deltas:** Node `request_id_trust` `3.658 -> 2.790 µs/req (-23.7%)`, `tier1_stack` `17.403 -> 16.538 µs/req (-5.0%)`; Bun `request_id_default` `3.735 -> 3.028 µs/req (-18.9%)`, `tier1_stack` `19.903 -> 18.601 µs/req (-6.5%)`; Deno `tier1_stack` `59.607 -> 56.142 µs/req (-5.8%)`.

### Wave 2 — `@nextrush/cors` & `@nextrush/helmet` (`3b2fb122`)
- **`@nextrush/cors`:** Two-generation bounded `verifiedOriginCache` (`256 + 256` entries) covering `'*'`, `true`, static origins, `Set`, and `RegExp`; single-pass `charCodeAt` `isOriginSecure`; zero-allocation ASCII `isValidOriginFormat` with `new URL()` fallback verified against 31 differential fuzz vectors; single-call `appendPreflightVary` batch; zero-allocation `intersectRequestedHeaders` with `n > 31` `Uint8Array` guard.
- **`@nextrush/helmet`:** Hoisted `deferredConfigError`, Structure-of-Arrays `staticNames`/`staticValues`, factory-specialized `hidePoweredBy`, cached `cachedDefaultCspHeader`, and `Uint8Array.prototype.toBase64` fast path for CSP nonces.
- **Measured Wave 2 deltas:** Node `cors_wildcard` `13,028 -> 9,503 inst/req (-27.1%)`, `cors_preflight` `65,424 -> 51,533 inst/req (-21.2%)` & `8.209 -> 6.133 µs/req (-25.3%)`; Bun `cors_preflight` `8.725 -> 7.364 µs/req (-15.6%)`, `tier1_stack` `18.601 -> 17.953 µs/req (-3.5%)`; Deno `cors_preflight` `17.427 -> 14.852 µs/req (-14.8%)`.

### Wave 3 — `@nextrush/rate-limit` (`14fa8715`)
- Precompiled `createRateLimitHeaderWriter` emitting strings directly (`0..4095` `INT_STR_CACHE` + 1-second `fastEpochStr` memoization) to avoid `Number -> String` fallback in `ctx.set()`.
- Added synchronous `consumeSync` on `SlidingWindowAlgorithm` and `FixedWindowAlgorithm` so in-memory stores execute without `async` promise overhead.
- Precompiled unsigned `uint32` (`>>> 0`) IPv4 CIDR bitmasks, IPv6 prefix masks, and exact-match `Set`s; clean IPv6 / `::ffff:` `normalizeIp`; two-generation `ipCache` (`1024`) and `infoCache` swaps.
- **Measured Wave 3 deltas:** Node `tier1_stack` `16.155 -> 10.024 µs/req (-38.0%)` & `142,384 -> 82,824 inst/req (-41.8%)`, `rate_limit_whitelist_cidr` `5.784 -> 2.143 µs/req (-62.9%)`; Bun `tier1_stack` `17.953 -> 9.040 µs/req (-49.6%)` & `118,723 -> 52,459 inst/req (-55.8%)`, `rate_limit_whitelist_cidr` `5.333 -> 1.925 µs/req (-63.9%)`; Deno `tier1_stack` `56.159 -> 34.347 µs/req (-38.8%)`, `rate_limit_whitelist_cidr` `7.916 -> 2.266 µs/req (-71.4%)`.

### Wave 4 — Cross-Runtime L1/L2 Trusted Header Batching (`57a3c0ca`)
- **`@nextrush/runtime` (`WebContextBase`):** Added internal `Symbol.for('nr.th')` (`SET_TRUSTED_HEADERS`), `_setFastBatch`, `_mergeFastHeaders`, and `_buildFastResponse` hooks; changed `_setFastHeader` to `void`.
- **`@nextrush/adapter-node` (`NodeContext`):** Stores fast headers in a flat alternating `string[]` (`_cold[13]`) guarded by a 31-bit `_fastHdrMask` Bloom filter and passes the flat array directly to native `res.writeHead(status, arr)` when `isNativeWriteHead(res)` holds (falling back to `createNullProtoBag()` when `writeHead` is wrapped/spied).
- **`@nextrush/adapter-bun` (`BunContext`):** Clones a lazily-built `Headers` template via `new Headers(tpl)` (`-59.8%` header materialization on Bun), only allocating the template on Bun so Node-only apps never trigger `undici` evaluation.
- **`@nextrush/adapter-deno` (`DenoContext`):** Accumulates `[string, string][]` tuple pairs with Bloom deduplication and passes them directly to `new Response(body, { status, headers })`, avoiding Deno's `+101.9%` `new Headers(tpl)` regression.
- **`@nextrush/helmet`:** Validates static header pairs once at factory creation against RFC 9110 token and control-character rules (`isTrustedStaticBatch`) and dispatches through `SET_TRUSTED_HEADERS` when available.
- **Bundle budget decision (`AGENTS.md` §6):** `hello-nextrush-node` increased from `95.0 KB` to `95.7 KB` (`+0.7 KB`) due to `NodeContext` flat-array `writeHead` batching and `WebContextBase` `SET_TRUSTED_HEADERS`. Rather than downgrading the verified optimization, `apps/benchmark/scripts/dev-check/budgets.json` was updated (`95 -> 96` KB) with measured justification.

---

## Final Verified Measurements (After Wave 4)

### Sustained 20s Wire Soak (`oha -z 20s -c 64`, `taskset -c 0` server, `-c 1,2,3` loadgen)
| Runtime | Scenario | Baseline RPS (`5bdfa1ec`, 3s) | Wave 4 RPS (20s soak) | RPS Delta | p99 Latency | Server CPU / req |
|---|---|---:|---:|---:|---:|---:|
| Node 26.12.1 | `bare` | — | `36,552.1` | — | `3.371 ms` | `21.99 µs` |
| Node 26.12.1 | `tier1_stack` | `13,894.1` | **`22,175.1`** | **`+59.6%`** | `15.741 -> 5.520 ms` (`-64.9%`) | `64.79 -> 39.26 µs` (`-39.4%`) |
| Bun 1.4.5 | `bare` | — | `69,069.0` | — | `1.872 ms` | `10.16 µs` |
| Bun 1.4.5 | `tier1_stack` | `22,470.1` | **`32,329.3`** | **`+43.9%`** | `5.389 -> 3.804 ms` (`-29.4%`) | `39.02 -> 25.67 µs` (`-34.2%`) |

All `443,475` Node `tier1_stack` requests and `646,644` Bun `tier1_stack` requests returned HTTP `200` with zero errors.

### In-Process `PG-15` (`tier1_stack`)
- **Node:** `17.403 -> 10.164 µs/req` (`148,293 -> 80,901 inst/req`, `-45.4%` instructions)
- **Bun:** `19.903 -> 7.387 µs/req` (`-62.9%` latency; `125,768 -> 35,945 inst/req`, `-71.4%` instructions)
- **Deno:** `59.607 -> 35.999 µs/req` (`-39.6%` latency)

### Verification Gates
- `pnpm build`, `pnpm typecheck`, `pnpm lint` (`oxlint`: 0 errors)
- Unit tests across `@nextrush/runtime`, `@nextrush/adapter-{node,bun,deno,edge}`, `@nextrush/helmet`, `@nextrush/cors`, `@nextrush/rate-limit`, `@nextrush/timer`, `@nextrush/request-id`
- `@nextrush/adapter-conformance`: `19/19` test files, `1,049/1,049` tests passed
- `dev-check all --rt bun --built`: `PASS 29, FAIL 0` (`inproc.nextrush.vs_hono.h12 = 0.87`)
- `dev-check all --rt node --built`: `PASS 25, FAIL 0` (`built.wire.nextrush.rps = 39,284`, `+16.5%`)
