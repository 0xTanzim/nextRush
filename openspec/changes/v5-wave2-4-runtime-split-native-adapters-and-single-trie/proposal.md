# Proposal: NextRush v5 Wave 2–4 — `@nextrush/runtime` 3-Subpath Split, Standalone `@nextrush/stream`, Native Multi-Runtime Unlock & Single-Trie Router (`Option 1`)

## Why

Wave 0–1 (`3ccd67f0`) closed every live security/concurrency/cold-start bug, unified 8 monorepo SSOT helper families, and slimmed leaf packages (`router-leaf` `64.6 kB`, `cookies-leaf` `21.5 kB`), **but the core production bundles remain `~2.3×` over `v4.4.0`** (`edge-core-router` `239.6 kB`, `node-root` `264.2 kB`, `edge-adapter` `243.7 kB`, `class-di` `346.8 kB` `[MEASURED]`) due to four remaining structural couplings that require explicit **One-Way Door** architecture changes:

1. **Cross-runtime bundle overlap (`-29.5 kB` in Node, `0 B` server in Edge):** `@nextrush/core` still imports `createUniversalFetchHandler` from the monolithic `@nextrush/runtime` root barrel (dragging `web-context-base.ts` `1,152 LOC` + `web-runner.ts` `519 LOC` into Node), and `nextrush` root still eagerly imports `@nextrush/adapter-node`.
2. **Eager cold subsystems in default bundles (`-55 to -65 kB`):** Single-file bundlers still inline `@nextrush/stream` (`loadCoreStreams()` in `core` + all 4 adapters), `PlanBuilder`/`telemetry-envelope`/`inline-contract` (statically imported in `compile-app.ts`), and `application-boot.ts` (`1,360 LOC` `ADR-0044` Call 1 post-`close()` replay VM).
3. **Duplicated runtime engines & crippled native adapters:** 3 separate request settlers (`web-runner.ts`, `native-routes.ts`, `node/adapter.ts`), 8 overlapping response/header files (`response-builder.ts`, `outgoing-response.ts`, `outgoing-headers.ts`, `headers.ts`, `response-body.ts`, `response-args.ts`, `unanswered-response.ts`, `web-context-base.ts`), Bun's `Bun.serve({ routes })` still disabled by any `app.use(...)`/`telemetry`/`loadShedding`, and Deno's 252-LOC header override wrapper instead of `FrozenPlain` `ResponseInit`.
4. **Over-engineered 6-file router lookup stack (`-38 to -41 kB`):** `@nextrush/router` still carries `dod-table.ts` (`483 LOC`), `walk-pool.ts` (`326 LOC`), `find-node.ts` (`190 LOC`), `match-route.ts` (`368 LOC`), `dispatch.ts` (`207 LOC`), and `segment-trie.ts` (`131 LOC`) — 3 overlapping trie walkers and 2 dispatchers (`51.5 kB` minified).

Completing **Waves 2–4** (gated by a disposable `spike/v5-slimcore-proof` proving the single-trie router and `mountSeq` before touching production) brings `hello-nextrush-root` to `62–82 kB`, `hello-nextrush-edge` to `58–70 kB`, `hello-nextrush-bun` to `66–80 kB`, and `hello-nextrush-node` to `68–84 kB` while keeping **Option 1** intact (47 public packages, zero merges, `.changeset/config.json` unchanged).

---

## What Changes

### Disposable Pre-Wave-2 Proof (`spike/v5-slimcore-proof`)
- **Spike A (Single-Trie Router):** Prototype one compiled trie (`<= 13.0 kB` minified) passing 100% of existing `@nextrush/router` fuzz/DoS/precedence/constraint/auto-HEAD tests, within `<= 1.05×` of `dod-table` on 2-param/wildcard routes, and `>= 3×` faster cold build. Promote in Wave 4 only if all gates pass.
- **Spike B (`mountSeq` Guarded Dispatch):** Prototype `mountSeq`-based route-level guard assignment (`<= 2.0 kB`) replacing `dispatch-guarded-compiler.ts` + `mount-ownership.ts` + `dispatch-guard-cache.ts`; promote only if 100% of core mount/404/unbaked-mount parity tests pass.

### Wave 2 — `@nextrush/runtime` 3-Subpath Split, Unified Engines, Pure `@nextrush/stream` & Core Eviction
- **BREAKING — `@nextrush/runtime` 3-Subpath Split:** Replace the catch-all `@nextrush/runtime` root barrel with three strict subpaths: `@nextrush/runtime/core` (`DeadlineScheduler`, unified `settleDispatch`, unified `ResponseState`, `BodyTransport`, `BootGate`, `RequestTarget`, `Query`, opt-in `ProxyTrust`), `@nextrush/runtime/server` (`LoadShedder`, `GracefulShutdown`, `ServerError`), and `@nextrush/runtime/web` (`SlimWebContext`, `WebBodyTransport`, `toFetchHandler(app)`).
- **BREAKING — Remove `app.fetch` from `@nextrush/core` & Decouple `nextrush` Root:** Move Fetch-API invocation to `toFetchHandler(app)` (`@nextrush/runtime/web` & `nextrush/fetch`) and `testRequest(app)` (`@nextrush/testing`). Stop `nextrush` root from eagerly importing `@nextrush/adapter-node` (expose `nextrush/node` / `nextrush/serve`).
- **BREAKING — Standalone Pure `@nextrush/stream`:** Remove `loadCoreStreams()` and `ctx.stream()`/`ctx.sse()`/`ctx.ndjson()` eager wiring from `@nextrush/core`, `WebContextBase`, and all adapters; expose standalone pure functions `stream(ctx, fn)`, `sse(ctx, fn)`, and `ndjson(ctx, fn)` from `@nextrush/stream` (`0 B` in non-streaming apps).
- **BREAKING — Amend `ADR-0044` Call 1 (Immutable-After-Boot Default) & True Cold `@nextrush/core/compiler` Eviction:** Make `Application` immutable after `close()` by default (removing the `1,360 LOC` replay VM from the default bundle) and provide opt-in `createRestartableApp()` in `@nextrush/core/restartable` (or `@nextrush/testing`) for reboot tests. Decouple `PlanBuilder`, `telemetry-envelope`, `inline-contract`, and `@nextrush/schema` from `@nextrush/core`'s default module graph via explicit `@nextrush/core/compiler` registration (`0 B` in plain apps).
- **Unified Runtime Engines & Cleanup:** Collapse 8 header/response files + `WebContextBase` dual state into **ONE `ResponseState`**, 3 request settlers into **ONE `settleDispatch(ctx, dispatch, sink, hooks?)`**, and 5 body layers into **ONE `BodyTransport`**.

### Wave 3 — Native Multi-Runtime Adapter Unlock & Conformance
- **Bun (`@nextrush/adapter-bun`):** Add `LoweringFlags.SAFE_ROUTE_FIRST` + `INLINE_JSON_BODY` on `CompiledApp` so `Bun.serve({ routes, fetch, maxRequestBodySize })` stays active alongside `bodyParser`, `helmet`, `cors`, `telemetry`, and `loadShedding`; use `Response.json()`, hoisted `Headers+CT` templates, single `DeadlineScheduler` wheel, and lazy `node:os`.
- **Node (`@nextrush/adapter-node`):** Depend strictly on `@nextrush/runtime/core` + `@nextrush/runtime/server` (`0 B` `/web`, `0 B` `stream`); add `directStaticPost` + `NodeBodyTransport` while preserving HTTP/2 `NGHTTP2_CANCEL` and Rapid Reset protection.
- **Deno (`@nextrush/adapter-deno`):** Replace 252-LOC custom header override wrapper with `FrozenPlain` `ResponseInit` while preserving `stream-bounded` `1 MiB` default body limit.
- **Edge & Serverless (`@nextrush/adapter-edge`, `@nextrush/adapter-serverless`):** Edge depends strictly on `@nextrush/runtime/core` + `@nextrush/runtime/web` (`0 B` `/server`, `0 B` `stream`), positional `(req, env, ctx)`, boot-only proxy check.

### Wave 4 — Single-Trie Router Promotion (If Spike A Passes) & Mechanical CI Locks
- Promote Spike A's single compiled trie into `@nextrush/router` (deleting redundant `dod-table`, `walk-pool`, `find-node`, `dispatch.ts` overlap; keeping `Router.matchingOptions`, `childRouters`, `MountDelta`, `@nextrush/router/ax`, and decoupled `accept-query.ts`).
- Lock strict CI guardrails in `scripts/validate-bundle-size.ts` (`edge-core-router <= 72 kB`, `node-root <= 85 kB`, `edge-adapter <= 72 kB`, `bun <= 82 kB`, `0 B` `/web` in Node, `0 B` `/server` in Edge, `0 B` `stream` in Hello World) and `cold.n1000 <= 12 ms`.

---

## Capabilities

### New Capabilities
*(None — all durable behaviors belong to existing capability specs under `openspec/specs/`.)*

### Modified Capabilities
- `runtime-adapter-contract`: Strict 3-subpath `@nextrush/runtime/{core,server,web}` split, unified `ResponseState`, `settleDispatch`, `BodyTransport`, and zero cross-runtime bundle leakage (`0 B` `/web` in Node, `0 B` `/server` in Edge).
- `core-middleware`: Remove `app.fetch` from `@nextrush/core` (`toFetchHandler(app)` / `testRequest(app)`), standalone pure `@nextrush/stream` functions (`0 B` when unused), immutable-after-boot default (`ADR-0044` Call 1 amendment + opt-in `createRestartableApp()`), and true module-graph eviction of `@nextrush/core/compiler`.
- `web-adapters`: Bun `SAFE_ROUTE_FIRST` lowering with global middleware/telemetry/loadShedding, single `DeadlineScheduler` wheel, Deno `FrozenPlain` `ResponseInit`, and Edge positional `(req, env, ctx)` with `0 B` `/server`.
- `node-adapter`: Pure `/core` + `/server` dependency boundary (`0 B` `/web`, `0 B` `stream`), `directStaticPost`, and `NodeBodyTransport`.
- `router`: Single compiled trie replacement (gated on Spike A) preserving 100% precedence, constraint, auto-HEAD, dot-segment, and fuzz/DoS invariants at `<= 13.0 kB`.
- `performance-gate`: Tightened v5 production bundle ceilings (`<= 72–85 kB`), zero cross-runtime/stream bleed assertions, and `cold.n1000 <= 12 ms` gate.

---

## Impact

- **Affected Packages:** `@nextrush/types`, `@nextrush/core`, `@nextrush/runtime`, `@nextrush/stream`, `@nextrush/router`, `@nextrush/adapter-node`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-nextjs`, `@nextrush/adapter-serverless`, `@nextrush/testing`, `nextrush`, `@nextrush/ax`, `@nextrush/class`, `@nextrush/telemetry`, `@nextrush/observe`, `@nextrush/dev`, `@nextrush/express-bridge`, `scripts/validate-bundle-size.ts`, `scripts/validate-architecture-boundaries.ts`.
- **Release & Governance:** Pre-v5 breaking window. Requires approved ADR updates (`ADR-0044` Call 1 amendment + new ADR for `@nextrush/runtime` 3-subpath split & `toFetchHandler`) before Wave 2 merges. `.changeset/config.json` `"fixed"` (8 core packages) and 39 independent packages remain unchanged.
- **Pre-Mortem (Top Failure Modes):**
  1. *Breaking `app.fetch` callers in tests/adapters/docs:* Mitigated by `codebase-memory-mcp` caller inventory + `toFetchHandler(app)` + `testRequest(app)` migration before removing `app.fetch`.
  2. *Single-trie router regresses precedence or ReDoS/DoS backtracking:* Mitigated by Spike A gate requiring 100% pass on existing fuzz/DoS/precedence suites before touching production `@nextrush/router`.
  3. *Bun `SAFE_ROUTE_FIRST` bypasses `helmet`/`cors`/`rateLimit`/`loadShedding` on lowered routes:* Mitigated by explicit `LoweringFlags` bitmask gating + live Bun `1.5.0` conformance (`105/105`) + adversarial probes.
  4. *Removing `ADR-0044` Call 1 replay VM breaks `close()` cleanup or reboot tests:* Mitigated by keeping full `close()` teardown DAG intact (marking app closed/poisoned cleanly) and migrating reboot tests to opt-in `createRestartableApp()`.
