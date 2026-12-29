# Design: NextRush v5 Wave 2–4 — `@nextrush/runtime` 3-Subpath Split, Standalone `@nextrush/stream`, Native Multi-Runtime Unlock & Single-Trie Router (`Option 1`)

## Context

Baseline commit: **`3ccd67f0`** (`feat/architecture-refoundation-wave2`), where Wave 0–1 is complete, archived, and verified (`0` CodeQL alerts, `50/50` build, `51/51` typecheck, `51/51` lint, `819/819` Node / `105/105` Bun / `97/97` Deno conformance).

- **Locked Topology (`Option 1`):** Keep all **47 public npm packages** (`ADR-0046`), zero package merges, `.changeset/config.json` `"fixed"` unchanged (8 Core Fixed Train + 39 independent packages).
- **Governance:** Requires updating `ADR-0044` (Call 1 immutable-after-boot default) and authoring `ADR-0048` (`@nextrush/runtime` 3-subpath split, `toFetchHandler(app)` / `testRequest(app)`, and standalone pure `@nextrush/stream`) before Wave 2 merges.

---

## Goals / Non-Goals

**Goals:**
1. Prove Spike A (single compiled trie `<= 13.0 kB`) and Spike B (`mountSeq` `<= 2.0 kB`) on disposable branch `spike/v5-slimcore-proof` BEFORE mutating production router/core dispatch.
2. Split `@nextrush/runtime` into strict `./core`, `./server`, and `./web` subpaths (retiring the monolithic catch-all root barrel), and collapse 8 header/response files → 1 `ResponseState`, 3 settlers → 1 `settleDispatch`, and 5 body layers → 1 `BodyTransport`.
3. Remove `app.fetch` from `@nextrush/core` (`toFetchHandler(app)` + `testRequest(app)`), decouple `nextrush` root from `@nextrush/adapter-node`, make `@nextrush/stream` standalone pure functions (`0 B` when unused), make default `Application` immutable after `close()` (opt-in `createRestartableApp()`), and truly evict `PlanBuilder`/`telemetry-envelope`/`inline-contract`/`@nextrush/schema` from default `@nextrush/core`.
4. Unlock native runtime power across Bun (`SAFE_ROUTE_FIRST`, `Response.json()`, 1 wheel, lazy `node:os`), Node (`0 B` `/web`, `directStaticPost`, `NodeBodyTransport`), Deno (`FrozenPlain` `ResponseInit`, `1 MiB` `stream-bounded`), and Edge (`0 B` `/server`, positional `(req, env, ctx)`).
5. Promote Spike A's single-trie router in Wave 4 (if all Spike A gates pass) and lock mechanical CI bundle + cross-runtime isolation + `cold.n1000 <= 12 ms` gates.

**Non-Goals:**
- Merging npm packages or altering `.changeset/config.json` `"fixed"`.
- Weakening any security invariant (`IR-INV-01..11`, `SEC-001` dot-segment `400`, `WebBodySource` limit/coalescing/encoding rules, H2 Rapid Reset / `NGHTTP2_CANCEL`).

---

## Concrete Interfaces & Ownership Boundaries

### 1. `@nextrush/runtime` Strict 3-Subpath Layout
```text
@nextrush/runtime/core   — DeadlineScheduler, settleDispatch(ctx, dispatch, sink, hooks?),
                           ResponseState, BodyTransport (base), BootGate, RequestTarget, Query,
                           opt-in ProxyTrust
@nextrush/runtime/server — LoadShedder, GracefulShutdown, ServerError
@nextrush/runtime/web    — SlimWebContext, WebBodyTransport, toFetchHandler(app),
                           buildNativeRouteTable (Bun/Web lowering)
```
- **Dependency direction:**
  - `@nextrush/core` → ZERO imports from `@nextrush/runtime/*` and ZERO imports from `@nextrush/stream` or `@nextrush/schema`!
  - `@nextrush/adapter-node` → `@nextrush/runtime/core` + `@nextrush/runtime/server` ONLY (`0 B` `/web`).
  - `@nextrush/adapter-edge` → `@nextrush/runtime/core` + `@nextrush/runtime/web` ONLY (`0 B` `/server`).
  - `@nextrush/adapter-bun` / `@nextrush/adapter-deno` → `@nextrush/runtime/core` + `/server` + `/web`.

### 2. Standalone Pure `@nextrush/stream`
```ts
// packages/stream/src/index.ts
export function stream(ctx: Context, fn: (writer: ByteStreamWriter) => void | Promise<void>, opts?: StreamOptions): Promise<void>;
export function sse(ctx: Context, fn: (writer: SSEStreamWriter) => void | Promise<void>, opts?: SSEStreamOptions): Promise<void>;
export function ndjson(ctx: Context, fn: (writer: NDJSONStreamWriter) => void | Promise<void>, opts?: StreamOptions): Promise<void>;
```
- Uses existing `STREAM_SINK_KEY` (`Symbol.for`) on adapter contexts; removes `loadCoreStreams()` from `core` and all 4 adapters (`-14.3 kB` in non-streaming bundles).

### 3. True Cold `@nextrush/core/compiler` Eviction & `ADR-0044` Call 1 Amendment
- `packages/core/src/compiler/ir-verify-fast.ts` (~80 LOC): standalone always-on verifier enforcing `IR-INV-01/02/03/04/07/08/09/10/11` and freezing `routes`/`stages`/`params`/`staticSegments`/`acceptQuery`/`metadata` with ZERO import of `plan-builder.ts` or `@nextrush/schema`.
- `packages/core/src/compiler/index.ts` (`@nextrush/core/compiler`): registers the cold `PlanBuilder` / `telemetry-envelope` / `inline-contract` compiler hook when imported (or via explicit `compileWithPlanBuilder(app, observers)`), so plain `createApp()` bundles `0 B` of `PlanBuilder` and `0 B` of `@nextrush/schema`.
- `packages/core/src/application-boot.ts` (slimmed): default `close()` runs teardown DAG and sets `_closed = true` (rejecting subsequent `ready()` with `NR_APP_CLOSED`). Router snapshot/replay VM moves to opt-in `@nextrush/core/restartable` (`createRestartableApp()`).

### 4. Bun `LoweringFlags` & Deno `FrozenPlain`
- `CompiledApp.loweringFlags`: bitmask (`SAFE_ROUTE_FIRST = 1 << 0`, `INLINE_JSON_BODY = 1 << 1`) + optional `staticHeaders?: readonly (readonly [string, string])[]`.
- Bun `buildBunNativeRoutes()` lowers routes whenever `(compiled.loweringFlags & SAFE_ROUTE_FIRST) !== 0` (even with `bodyParser()`, `helmet()`, `cors()`, `telemetry`, `loadShedding`), sharing ONE `DeadlineScheduler` per server and lazy-loading `node:os`.
- Deno `DenoContext` emits `new Response(body, frozenInit)` using `FrozenPlain` `ResponseInit` (deleting the 252-LOC header override wrapper) while enforcing `1 MiB` `stream-bounded` body limit.

---

## Risk-Ranked Pre-Mortem & Verification Gates

| Risk | Trigger | Containment & Verification Gate |
|---|---|---|
| **R1 (High)** | Removing `app.fetch` breaks internal tests/adapters/docs | `codebase-memory-mcp` caller audit + codemod/migration to `toFetchHandler(app)` / `testRequest(app)` before deleting `app.fetch` |
| **R2 (High)** | Single-trie router regresses precedence or ReDoS backtracking | Disposable Spike A must pass 100% of `@nextrush/router` fuzz/DoS/precedence tests + `<= 13.0 kB` + `<= 1.05×` latency before Wave 4 promotion |
| **R3 (High)** | Bun `SAFE_ROUTE_FIRST` bypasses security middleware or `SEC-001` | Live Bun `1.5.0` conformance (`105/105`) + adversarial `helmet`/`cors`/`rateLimit`/`bodyParser` probes |
| **R4 (Med)** | Evicting `PlanBuilder` weakens 0-observer IR invariants | Always-on `ir-verify-fast.ts` + 17-case FAST vs SEAL differential test + mutation revert check |
| **R5 (Med)** | `ADR-0044` Call 1 immutable default breaks reboot tests | Opt-in `createRestartableApp()` in `@nextrush/core/restartable`; all 3+ cycle reboot tests migrated and green |

---

## Multi-Agent Wave Governance
- **Bounded parallelism (max 2–3 disjoint Antigravity lanes per wave, zero overlapping files).**
- **Mandatory TDD (`RED -> GREEN -> REFACTOR -> ATTACK`)** with mutation verification on critical invariants.
- **4 Hard Stop Judge Gates:**
  1. **Spike Gate (`spike/v5-slimcore-proof`)** — prove Spike A (`<= 13.0 kB`) and Spike B (`<= 2.0 kB`) before Wave 2/4.
  2. **Wave 2 Independent Judge Gate** — verify `/core`, `/server`, `/web` split, `0 B` `/web` in Node, `0 B` `stream` in Hello World, `0 B` `PlanBuilder` in plain `core`, and `ADR-0044` Call 1.
  3. **Wave 3 Independent Judge Gate** — verify Bun `SAFE_ROUTE_FIRST`, Node `directStaticPost`, Deno `FrozenPlain`, Edge positional `(req, env, ctx)`, and full conformance across Node `v26.15.1`, Bun `1.5.0`, Deno `2.9.9` (`workerd`: `UNMEASURED` unless installed).
  4. **Wave 4 Final Judge Gate** — verify single-trie promotion (if Spike A passed), final `validate:bundle-size` (`<= 72–85 kB`), `cold.n1000 <= 12 ms`, full `pnpm verify`, and `pnpm security:codeql` (`0` alerts).
