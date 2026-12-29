# Future RFC / Roadmap: NextRush IR & V6 Architecture Evolution

- **Status:** Draft / Experimental Roadmap (Post-`v5.0.0`)
- **Date:** `2026-12-29`
- **Target Line:** `v5.1+` incremental steps → potential `v6.0` (only after freeze gates pass)
- **Live Baseline Inspected:** `v5.0.0-beta.0` (`feat/architecture-refoundation-wave2` / `main` @ PR #154)
- **Non-Normative Notice:** This document does **not** alter `v5.0.0` contracts, authorize breaking changes, or schedule a big-bang rewrite. Any breaking public change requires a numbered RFC in `docs/RFC/`, an ADR in `docs/adr/`, and a changeset.

---

## 1. Executive Summary

NextRush **`v5.0.0-beta.0`** (`47/47` public packages published on npm under `@beta`, GitHub Pre-release `v5.0.0-beta.0`) already delivered the hardest parts of our architecture modernization: unified single-engine IR dispatch, the `plan-builder` monotone route metadata path, deletion of `@nextrush/shared` and `pass-manager.ts`, three-subpath runtime separation, decoupled `nextrush/{serve,node,fetch}` entrypoints, removal of `app.fetch`, and elimination of mutable `globalThis[...]` slots.

External research (`/home/tanzim/research/nextrush`) explored two future directions beyond `v5.0`:

1. **`beyond-v5` (`V6-Unified`):** A clean-slate, zero-IR, immutable `.build()` Web-native microkernel. Strong prototype numbers, **not ready to freeze** due to 4 hard blockers (Node HTTP/1.1 wire regression without a native fast path, middleware ordering on `OPTIONS`/`405`, multi-value `Set-Cookie` handling, and unproven `@nextrush/class`/`@nextrush/di`/OpenAPI migration).
2. **`architecture-refoundation` Blueprint (`C2 + C3 + C4` graft):** Incremental domain-sovereign capability consolidation (`@nextrush/types` slimming, `Symbol.for()` reduction, package consolidation, monotone sealing, and native Node fast path).

**Recommendation:** Ship **`v5.0.0` Stable** first. Then execute **incremental, reversible V6 improvements** following the `architecture-refoundation` model — keeping native Node wire performance, class-track parity, and **dual-tier Typed RPC** intact — and treat pure zero-IR `V6-Unified` strictly as an **isolated experimental spike** gated by hard evidence before considering any `v6.0` rewrite.

---

## 2. Verified Baseline: What `v5.0.0-beta.0` Already Solved

Every item below is **`SOURCE_VERIFIED`** or **`OBSERVED`** on the current repository (not copied from stale research notes):

| Area | Current State (`v5.0.0-beta.0`) | Evidence / Path |
| --- | --- | --- |
| **Runtime-independent meta root** | `listen`, `serve`, `createHandler`, `ServeOptions`, `ServerInstance` moved out of root `nextrush` into `nextrush/serve` and `nextrush/node`; `app.fetch` removed in favor of `toFetchHandler(app)` from `nextrush/fetch`. | `packages/nextrush/src/{index,serve,node,fetch}.ts` |
| **Three-subpath runtime** | `@nextrush/runtime` split into `./core`, `./server`, and `./web`. | `packages/runtime/package.json` |
| **Extracted L0/L1 leaves** | `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage`, `@nextrush/stage-meta`, `@nextrush/ax`, and `@nextrush/observe` all shipped at `1.0.0-beta.0`. | `packages/*/package.json`, npm `@beta` |
| **Legacy hub & pass-manager purged** | `packages/shared` does not exist; `pass-manager.ts` and `addIrPass()` are absent from `packages/` source. | Repo scan (`packages/`) |
| **Monotone route-meta compiler** | `plan-builder.ts` (`ClosedRouteMeta`, `ClosedRouteMetaSchemas`), `ir-verify-fast.ts`, `mount-seq-dispatch.ts`, and `telemetry-plan-observer.ts` are in place. | `packages/core/src/compiler/` |
| **Mutable `globalThis[...]` slots** | `0` `globalThis[...]` matches in non-test `packages/` source. | Repo scan (`packages/`) |
| **Security & error contract** | `nextrush.error.v1` canonical envelope across emitters; `CodeQL` JS/TS + Actions `0` alerts; `#151` object-literal `ExceptionFilter.catches` in `@nextrush/class`. | `packages/errors/`, `.github/workflows/security.yml`, `packages/class/src/types.ts` |
| **Bun POST JSON hot path** | `scanJsonDepthAndEscape()` uses SIMD `includes()` + `indexOf('"', ...)` quote skipping (`3.284 us` → `0.418 us` microbench; `inproc.post.nextrush.vs_hono`: `4.31x` → `3.08x` on Bun `1.5.0`). | `packages/http-codec/src/json.ts`, commit `19d0eb3e` |
| **Docs & agent skills** | All docs, READMEs, RFCs (`007`, `020`, `035`), components, skills, and `.well-known/agent-skills/` aligned to `nextrush/serve` and `toFetchHandler(app)`. | PRs #152, #154 |

---

## 3. Current Remaining Problems & Debt (`SOURCE_VERIFIED`)

Even after `v5.0.0-beta.0`, these real structural problems remain:

1. **Horizontal type hub (`@nextrush/types`)**
   - `@nextrush/types` still acts as a central horizontal hub across the workspace, coupling downstream build/typecheck graphs even when a leaf package only needs 1–2 types.
2. **Symbol registry density (`80` live `Symbol.for()` occurrences in `packages/`)**
   - Live breakdown (excluding tests and `dist/`):
     - `packages/stage-meta/src/symbols.ts`: `42`
     - `packages/http-codec/src/symbols.ts`: `7`
     - `packages/di/src/metadata.ts`: `6`
     - `packages/class/src/symbols.ts`: `5`
     - `packages/runtime/src/symbols.ts`: `3`
     - `packages/runtime/src/wait-until.ts`: `2` *(external read-only Vercel/Next request context interop)*
     - `packages/errors/src/structured.ts`: `2`
     - `packages/core/src/symbols.ts`: `2`
     - `packages/otel/src/symbols.ts`: `1`, `packages/middleware/form-data/src/storage/memory.ts`: `1`, `packages/di/src/types.ts`: `1`, `packages/create-nextrush/src/errors.ts`: `1`
     - *(plus `4` markdown doc mentions inside `packages/*/README.md` / `ARCHITECTURE.md`)*
   - While internal ownership is much cleaner than before, `Symbol.for()` markers still allow cross-realm collisions or accidental forging unless backed by module-private `WeakMap`s + frozen accessors.
3. **Package count & governance overhead (`49` manifests under `packages/`: `47` public + `2` private)**
   - Every cross-cutting refactor, changeset wave, release preflight, and `publint`/`attw` pass pays per-package overhead. During the `v5.0.0-beta.0` release, the combined 47-package changelog exceeded GitHub's `125,000`-character release body limit (`HTTP 422`, now capped at `120,000` in `scripts/release-notes.ts`).
4. **No type-level route accumulation on `Application` (Typed RPC gap)**
   - In `packages/core/src/application.ts`, `route()`, `get()`, `post()`, etc. return `this` with no route-schema generic parameter (`Application<TSchema = {}>`).
   - Runtime contracts (`InlineRouteContract` with Standard Schema v1) and `CompiledAppIR` already exist, so the missing piece is strictly the **type-level accumulation and/or codegen client layer**.
5. **Cloudflare `workerd` conformance gap (`UNMEASURED` on latest local wave)**
   - Node, Bun (`1.5.0`), and Deno (`2.9.9`) conformance ran green locally, but `workerd` requires explicit certification runs on each runtime-touching wave. (See [`docs/runtime-certification-matrix.md`](../../runtime-certification-matrix.md).)
6. **Residual IR / memory overhead vs zero-IR target (`PROTOTYPE_ONLY` gap)**
   - Keeping full runtime IR structures carries higher per-route memory and bundle size than a stripped immutable microkernel, though `v5.0` has not yet been re-benchmarked side-by-side against the latest `V6-Unified` prototype after our Wave 2–6 optimizations.

---

## 4. Research Synthesis (What Our Experiments Showed)

Source documents in `/home/tanzim/research/nextrush` *(local reference archive; treat prototype ratios as **`PROTOTYPE_ONLY`**, never as production NextRush claims)*:

- `AGENT_ENTRYPOINT.md` — governance rule: `V5-Hardened` is the immediate production line; `V6-Unified` is not approved as-is.
- `beyond-v5/synthesis/beyond-v5-final-verdict.md` (`2026-12-22`) — multi-vendor arena comparing `HEAD 300e05a5`, `V6A`, `IR v4.1`, `V6B`, and `V6-Unified`.
- `architecture-refoundation/NEXTRUSH-ARCHITECTURE-REFOUNDATION-BLUEPRINT.md` (`2026-12-24`) — `C2 + C3 + C4` domain-sovereign graft.

### 4.1 Prototype Comparison (`PROTOTYPE_ONLY`, Historical Baseline `300e05a5`)

| Aspect | `beyond-v5` `V6-Unified` (Zero-IR Microkernel) | `architecture-refoundation` (Monotone IR Evolution) |
| --- | --- | --- |
| **Core idea** | Immutable `.build()` kernel `{ fetch, dispatch, close, introspect }`; delete runtime IR completely. | Keep monotone `PlanBuilder` + closed `RouteMeta` + `O(R·S)` `seal()`; eliminate horizontal hubs and duplicate state. |
| **Prototype highlights** | `747–974 B/route` heap, `69–76%` `close()` heap reclamation, `8.01 kB` gzip minimal app, `0` leaked timers across 4 runtimes (incl. `workerd 2026-12-17`). | Proven compatibility with `@nextrush/class`, `@nextrush/di`, `openapi`, AX manifest, and incremental migration. |
| **Hard caveats / blockers** | 1. Naive Web `Request`/`getReader()` on Node HTTP/1.1 ran **`1.55×` slower** (`7,734` vs `11,978 rps`) — mandates a native Node fast path.<br>2. Prototype short-circuited `OPTIONS`/`405` before middleware (broke CORS preflight).<br>3. Plain-object header folding collapsed multiple `Set-Cookie` headers.<br>4. Default `requireAuth()` accepted any Bearer token.<br>5. Class/DI (`11k+` LOC) + OpenAPI migration bridge unbuilt. | Still carries more packages and IR metadata than a pure microkernel until consolidation phases execute. |
| **Migration risk** | **High** (big-bang rewrite risk if forced early). | **Low–Medium** (every phase ships independently with rollback). |

### 4.2 Critical Cross-Runtime Findings Worth Preserving Forever

1. **Never use `Response.clone()` template caches (`FAST_RESPONSE_CACHE`):** On real `workerd 2026-12-17`, `template.clone()` threw `49/99` times (`Cannot perform I/O on behalf of a different request`) and inflated RSS `4.8×` vs `new Response(body, plainObjInit)`.
2. **Stream cancellation on `workerd`:** Under `compatibilityDate = "2025-01-01"`, `request.signal` `abort` did **not** fire on disconnect, while `ReadableStream.cancel()` fired on **both** `2025-01-01` and `2026-12-01`. Always bind producer cleanup primarily to `cancel()` and secondarily to `AbortSignal`.
3. **Node HTTP/1.1 wire fast path is mandatory:** Never force Node HTTP/1.1 through Web `Request` / `ReadableStream.getReader()` for ordinary JSON/text requests — keep the native `IncomingMessage -> dispatch() -> ServerResponse` path.
4. **Security by construction beats post-hoc self-attestation:** Auth/CORS/body-limit invariants should fail closed at compile/boot time rather than relying only on static post-hoc warnings.

---

## 5. Proposed Architecture Direction & Incremental Roadmap

Do **not** attempt a single big-bang V6 rewrite. Execute independent, measurable phases after `v5.0.0` Stable ships:

```mermaid
flowchart LR
  P0["Phase 0: v5.0.0 Stable Closure"] --> P1["Phase 1: Symbol.for & Types Slimming"]
  P1 --> P2["Phase 2: Package Consolidation (49 -> ~24)"]
  P1 --> P3["Phase 3: Dual-Tier Typed RPC"]
  P2 --> P4["Phase 4: Experimental Zero-IR Spike (V6 Gates)"]
  P3 --> P4
```

### Phase 0 — `v5.0.0` Stable Closure (Immediate)
- **Goal:** Stabilize the live `v5.0.0-beta.0` line from real dogfooding (e.g., Helix) and ship `v5.0.0` Stable.
- **Work:**
  - Collect beta feedback and patch real regressions via `5.0.0-beta.1`, `beta.2`, etc.
  - Certify Cloudflare `workerd` conformance in `packages/adapters/conformance/workerd-runner`.
  - Keep `dev-check` (`bun`, `node`, `deno`) and `validate:bundle-size` green with zero bypasses.
  - Exit pre-mode: `pnpm changeset pre exit && pnpm run version`, merge, run `Release` workflow → flips npm `latest` and GitHub `Latest` to `v5.0.0`.
- **Exit gate:** Zero open P0/P1 dogfooding bugs; Node, Bun, Deno, and `workerd` conformance verified.

### Phase 1 — `Symbol.for()` & `@nextrush/types` Slimming (`v5.1`–`v5.2`, Low Risk)
- **Goal:** Shrink horizontal coupling and replace forgeable/redundant `Symbol.for()` markers without breaking user APIs.
- **Work:**
  - Migrate internal single-package symbols in `stage-meta` (`42`), `http-codec` (`7`), `di` (`6`), `class` (`5`), and `runtime` (`3`) to module-private `WeakMap`s, ES `#private` fields, or unforgeable non-exported symbols.
  - Retain only truly versioned cross-realm markers (`nextrush.error.v1`, duplicate-copy guard if still needed) and the 2 allowlisted external read-only lookups (`@vercel/request-context`, `@next/request-context`) isolated in adapter code.
  - Move domain-specific types out of `@nextrush/types` to their actual domain owners (`@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage-meta`, `@nextrush/router`) while re-exporting from `@nextrush/types` temporarily for backwards compatibility.
- **Exit gate:** `Symbol.for()` count drops from `80` to `<= 8` (target `<= 4`); zero bundle regressions; zero public breaking changes; `validate:architecture-boundaries` green.

### Phase 2 — Boundary-Justified Package Consolidation (`v5.x` → `v6.0`, Medium Risk)
- **Goal:** Cut maintenance/release/changeset tax from `49` manifests to **`~24` cohesive packages** while **preserving physical runtime boundaries** (never mix `node:fs` into Web-neutral edge bundles!).
- **Key rules:**
  - **Keep separate by runtime boundary:**
    - Web-neutral core/middleware (`node:*`-free, edge-safe)
    - Node/FS middleware (`static`, `template`, `form-data/disk`)
    - Runtime adapters (`node`, `bun`, `deno`, `edge` absorbing `nextjs`, `serverless`) — merging all adapters into one `tsdown` package risks `node:*` chunk bleed.
    - Cold tooling (`@nextrush/ax`, `@nextrush/dev`, standalone zero-dep `create-nextrush`)
  - **Good consolidation candidates:** micro-middleware sharing identical Web-neutral dependencies (behind tree-shakeable subpath exports `./cors`, `./csrf`, `./cookies`, `./helmet`, etc.) and closely coupled observability packages.
  - **Hard requirement:** Deprecation/re-export window or clear `v6.0` migration guide + codemod before removing old package names.
- **Exit gate:** Package count `<= 25`; `validate:bundle-size` leaf budgets hold or improve (`router-leaf`, `cookies-leaf`, `edge-adapter`); `publint + attw` pass across every published subpath.

### Phase 3 — Dual-Tier Typed RPC (`v5.1+`, Additive / Zero Runtime Cost)
- **Problem:** `Application.get/post/route` currently return `this`, so type-level route schemas do not accumulate like Hono (`hc`) or Elysia (`Eden`).
- **Recommended two-tier design sharing ONE `InlineRouteContract` (Standard Schema v1):**
  1. **Tier A — Optional Chainable Client (`@nextrush/rpc`, Functional track):**
     - Add default-empty generic: `Application<TSchema extends RouteSchema = {}>`.
     - Existing non-chained code keeps `TSchema = {}` (**100% backwards-compatible, `0` runtime cost**).
     - Chained code (`const app = createApp().get(...).post(...)`) accumulates route types; `createClient<typeof app>(baseUrl)` provides zero-codegen typed requests via `Proxy`.
  2. **Tier B — IR / OpenAPI Codegen Client (Functional + Class-based tracks):**
     - Generate a static typed client from `CompiledAppIR` / `AppManifest` / `@nextrush/openapi` (`nextrush ax rpc` or CLI command).
     - Works for **`@Controller` / `@Get` decorators** (where TS return-type chaining cannot work), avoids TypeScript slowdown on 200+ route monorepos, and serves mobile/external repos/AI agents from the exact same contract.
- **Exit gate:** Zero runtime overhead on non-RPC apps; `tsc` benchmark proving acceptable inference latency at 50 / 200 / 500 routes; parity test confirming Tier A and Tier B agree on params, query, body, status, and error envelope (`nextrush.error.v1`).

### Phase 4 — Experimental Zero-IR Microkernel Spike (`v6` Candidate — Optional)
- **Goal:** Only *after* Phases 0–3 land, benchmark an isolated branch/prototype of a zero-IR immutable `.build()` kernel against the **real, optimized `v5.x` HEAD** (not the old `300e05a5` baseline!).
- **Mandatory 6 Freeze Gates (must ALL pass before committing to a `v6.0` kernel switch):**
  1. **Middleware-ordered `OPTIONS`/`405`** (CORS preflight works identically).
  2. **Multi-value-safe headers** (`Set-Cookie[]`, `Vary`, CRLF validation, streaming `maxBytes`).
  3. **Fail-closed security defaults** (no accept-all auth verifier; strict CORS credential checks at build/boot).
  4. **Native Node HTTP/1.1 wire parity** (matches or beats `v5.x` `@nextrush/adapter-node`).
  5. **10k+ seeded `fast-check` differential router oracle** covering `caseSensitive`, `strict`, `decode`, constraints, segment overflow (`31/32/33`), and malformed encodings.
  6. **Full `@nextrush/class`, `@nextrush/di`, OpenAPI 3.1, and `@nextrush/ax` parity** across Node, Bun, Deno, and real `workerd` with `0` leaked timers on `close()`.
- **Decision rule:** If `v5.x` monotone-IR after Phases 1–2 already hits target latency/memory/bundle goals, **keep it and skip the zero-IR rewrite**. Only adopt zero-IR if measured production-equivalent gains decisively exceed migration cost.

---

## 6. Cost, Performance & Risk Matrix

| Dimension | Expected Benefit | Real Cost / Risk | Mitigation |
| --- | --- | --- | --- |
| **Bundle size** | Removing horizontal hubs & redundant IR shrinks leaf/edge bundles. | Consolidating packages poorly can cause `node:*` or shared-chunk bleed. | Enforce `validate:bundle-size` + `l1-dist-node-import` on every PR; isolate Node/FS and cold AX tooling strictly. |
| **Throughput (in-proc & wire)** | Less per-request indirection and fewer allocations (`#private`, flat dispatch). | Naive Web `Request` bridging on Node HTTP/1.1 can regress **`1.5×+`** (`PROTOTYPE_ONLY`). | Keep native Node `IncomingMessage -> dispatch() -> ServerResponse` fast path; gate every perf claim with `dev-check` on Node, Bun, and Deno. |
| **Memory & GC** | Dropping retained metadata/IR reduces `B/route` and enables real `close()` reclamation. | Aggressive caching (e.g., `Response.clone()`) can leak RSS or break `workerd`. | Never reintroduce `Response.clone()` caches; measure steady-state RSS and `close()` reclamation across runtimes. |
| **Cold start** | Fewer imports/symbols and cold-only AX/compiler lowers startup latency. | Adding runtime validation or large schema graphs at boot slows cold start. | Keep `cold.n1000` gated in `dev-check`; defer non-essential doc/OpenAPI serialization to build/cold tooling. |
| **TypeScript compile speed** | Smaller domain-owned type graphs speed up IDE & `bun check` / `tsc`. | Deeply chained `Application<TSchema>` slows `tsc` sharply past ~150–200 routes. | Offer Tier B (IR/OpenAPI codegen) as the default for large apps and class-based projects. |
| **Ecosystem & migration cost** | Fewer packages = simpler installs, docs, releases, and agent reasoning. | Renaming/merging packages forces downstream import migrations (`v4 → v5` already moved `listen`/`serve` and removed `app.fetch`). | Avoid breaking churn during `v5.x`; batch any package renames strictly into `v6.0` with shims and codemods. |
| **Security & reliability** | Fail-closed build checks + `WeakMap` brands prevent spoofing/self-attestation bugs. | Subtle behavior drift in `OPTIONS`/`405`, `Set-Cookie`, or dot-segment normalization across runtimes. | Require real-runtime conformance (Node, Bun, Deno, `workerd`) and seeded adversarial `fast-check` tests on every phase. |
| **Engineering effort** | Incremental phases deliver value immediately with tiny blast radius. | Running Phase 4 prematurely risks a stalled rewrite competing with `v5.0` adoption. | Strict sequencing: no Phase 4 work until `v5.0.0` Stable is shipped and Phases 1–2 are measured. |

---

## 7. Non-Goals (Explicitly Out of Scope)

- Replacing `v5.0.0` before real beta dogfooding completes.
- Rewriting `@nextrush/class` / `@nextrush/di` decorators into a separate runtime dispatcher (both tracks must compile through one pipeline).
- Bundling `@nextrush/ax`, `@nextrush/dev`, or OpenAPI generators into production runtime entrypoints.
- Publishing unverified prototype benchmark ratios from `/home/tanzim/research/nextrush` as NextRush marketing or docs claims.

---

## 8. Open Decisions for Maintainer

1. **Package consolidation depth (Phase 2):** Target `~24` packages (preserving separate runtime/Node/FS packages) vs more aggressive `~10–12` packages with heavier subpath exports?
2. **Typed RPC priority (Phase 3):** Ship Tier B (`CompiledAppIR` / OpenAPI codegen — covers Functional + Class) first, or Tier A (`Application<TSchema>` + `@nextrush/rpc` — instant Hono/Elysia-style DX) first?
3. **`@nextrush/types` deprecation policy (Phase 1):** Keep `@nextrush/types` as a thin re-export barrel through `v5.x`, or remove it completely in `v6.0`?
4. **Zero-IR threshold (Phase 4):** What minimum measured improvement over optimized `v5.x` (e.g., `>= 25%` throughput, `>= 40%` heap/route reduction, or `>= 2×` smaller edge gzip) would actually justify a `v6.0` breaking kernel switch?
5. **Release cadence:** Ship `v5.1`–`v5.x` non-breaking wins under Changesets normal mode once `v5.0.0` exits `beta` pre-mode.
