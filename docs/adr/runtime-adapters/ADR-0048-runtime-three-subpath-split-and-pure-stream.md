# ADR-0048 — Strict `@nextrush/runtime` Three-Subpath Split, Standalone Pure `@nextrush/stream`, Fetch Decoupling, and Immutable-After-Boot Core

| Field | Value |
| --- | --- |
| **ADR ID** | `ADR-0048` |
| **Primary group** | `runtime-adapters` |
| **Secondary tags** | `framework-composition`, `package-governance`, `performance`, `compatibility`, `agent-experience` |
| **Decision status** | `Proposed` |
| **Implementation status** | `Not started` |
| **Decision date** | `—` |
| **Last updated** | `2026-12-28` |
| **Decision owner** | `Project maintainer` |
| **Deciders** | `Project maintainer` |
| **Contributors consulted** | `Wave 2–4 runtime, core, streaming, and multi-runtime adapter architecture review` |
| **Governing RFC** | `—` (pre-v5 architectural consolidation governed by OpenSpec change `openspec/changes/v5-wave2-4-runtime-split-native-adapters-and-single-trie/`; evolves `docs/RFC/runtime-adapters/013-adapter-contract.md`, `docs/RFC/runtime-adapters/040-resource-budgets-and-request-path-footprint.md`, `docs/RFC/runtime-adapters/041-recorded-response-model.md`, and `docs/RFC/framework-composition/060-ir-platform-lock.md`) |
| **OpenSpec change / capability** | `openspec/changes/v5-wave2-4-runtime-split-native-adapters-and-single-trie/` · `runtime-adapter-contract`, `core-middleware`, `web-adapters`, `node-adapter`, `performance-gate` |
| **Affected capabilities / features** | `runtime-adapter-contract`, `core-middleware`, `web-adapters`, `node-adapter`, `performance-gate` |
| **Affected packages** | `@nextrush/runtime`, `@nextrush/core`, `@nextrush/stream`, `nextrush`, `@nextrush/testing`, `@nextrush/types`, `@nextrush/adapter-node`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-nextjs`, `@nextrush/adapter-serverless`, `@nextrush/ax`, `@nextrush/class`, `@nextrush/telemetry`, `@nextrush/observe`, `@nextrush/dev`, `@nextrush/express-bridge` |
| **Compatibility impact** | `Breaking` (pre-v5 breaking window: retires catch-all `@nextrush/runtime` root barrel, removes `app.fetch` / `app.request` and eager `loadCoreStreams()` from `@nextrush/core`, decouples `nextrush` root from `@nextrush/adapter-node` into `nextrush/{node,serve,fetch}`, and makes default `Application.close()` terminal with `NR_APP_CLOSED`; Option 1's 47-package topology and `.changeset/config.json` remain unchanged) |
| **Decision confidence** | `Medium` — all structural import edges, file sizes, duplicate engines, and caller scopes were verified directly in source at `3ccd67f0`, while post-split minified bundle savings (`E-09`), cross-runtime latency deltas, and `workerd` conformance remain `UNMEASURED` until Wave 2–3 implementation |
| **Supersedes** | `—` (amends `ADR-0044` Call 1 and reconciles `ADR-0044` Call 3 without superseding the rest of `ADR-0044`) |
| **Superseded by** | `—` |
| **Related decisions** | `ADR-0005`, `ADR-0007`, `ADR-0010`, `ADR-0012`, `ADR-0029`, `ADR-0030`, `ADR-0033`, `ADR-0034`, `ADR-0035`, `ADR-0038`, `ADR-0042`, `ADR-0044`, `ADR-0046`, `ADR-0047` |

---

## Adoption progress

**Overall:** `[░░░░░░░░░░░░░░░░░░░░]` **0% — 0 / 6 criteria complete**

| Criterion | Owner | Evidence / link | Status |
| --- | --- | --- | --- |
| `@nextrush/runtime` split into `./core`, `./server`, and `./web` with unified `ResponseState`, `settleDispatch`, and `BodyTransport`, retiring the monolithic root barrel | Runtime / adapters maintainer | `packages/runtime/package.json` + `pnpm validate:architecture-boundaries` | ⬜ Not started |
| `app.fetch` / `app.request` removed from `@nextrush/core` (`toFetchHandler(app)` in `@nextrush/runtime/web` & `nextrush/fetch`; `testRequest(app)` in `@nextrush/testing`), and `nextrush` root decoupled from `@nextrush/adapter-node` via `nextrush/node`, `nextrush/serve`, and `nextrush/fetch` | Core & `nextrush` maintainer | `packages/core/package.json`, `packages/nextrush/package.json`, workspace caller migration | ⬜ Not started |
| Standalone pure `stream(ctx, fn)`, `sse(ctx, fn)`, and `ndjson(ctx, fn)` shipped in `@nextrush/stream`, removing `loadCoreStreams()` and dynamic `@nextrush/stream` loaders from `@nextrush/core`, all adapters, and `@nextrush/ax` | Streaming & adapters maintainer | `packages/stream/src/index.ts` + esbuild metafile `0 B` stream proof | ⬜ Not started |
| Immutable-after-boot default `Application` (`NR_APP_CLOSED` on post-`close()` `ready()`), opt-in `createRestartableApp()` in `@nextrush/core/restartable`, and true module-graph eviction of `PlanBuilder`/`telemetry-envelope`/`inline-contract`/`@nextrush/schema` behind `@nextrush/core/compiler` with always-on `ir-verify-fast` safety floor | Core maintainer | 17-case FAST vs SEAL differential tests, reboot tests, esbuild metafile `0 B` `PlanBuilder`/`@nextrush/schema` proof | ⬜ Not started |
| Cross-runtime bundle isolation and v5 budget ceilings locked in `scripts/validate-bundle-size.ts` (`0 B` `/web` in Node, `0 B` `/server` in Edge, `0 B` `@nextrush/stream` in Hello World) while preserving Option 1 (47 public packages, `.changeset/config.json` unchanged) | Maintainer | `pnpm validate:bundle-size`, `pnpm validate:architecture-boundaries`, `pnpm verify:release-state` | ⬜ Not started |
| Real-runtime adapter conformance (Node, Bun, Deno; `workerd` subset/UNMEASURED disclosed) and `pnpm security:codeql` (`0` alerts) pass after Wave 2–3 landing | Adapters & security maintainer | Real-runtime conformance logs + `pnpm security:codeql` | ⬜ Not started |

---

## 0. Revision History

| Version | Date | Owner | Change | Reason |
| --- | --- | --- | --- | --- |
| `v1` | `2026-12-28` | Architecture governance (Wave 2–4 prep) | Initial proposed ADR for Wave 2–4 runtime split, standalone pure `@nextrush/stream`, Fetch decoupling, immutable-after-boot default, and cold compiler eviction | Record the tightly coupled One-Way Door structural decisions required before Wave 2 merges while preserving Option 1's 47-package topology and reconciling `ADR-0044` Calls 1 and 3 |

---

## 1. Executive Summary

**Situation:** After Wave 0–1 (`3ccd67f0`) closed correctness, security, and leaf-package slimming work, production bundles for `@nextrush/core` + `@nextrush/router` (`239.6 kB` Wave 0–1 baseline; `240.2 kB` cap in `scripts/validate-bundle-size.ts`) and default `nextrush` (`264.2 kB` Wave 0–1 baseline; `264.8 kB` cap) remain roughly `2.3×` larger than `v4.4.0` because of four inseparable structural couplings across `@nextrush/runtime`, `@nextrush/core`, `@nextrush/stream`, and `nextrush`.

**Decision:** Within the pre-v5 breaking window, we will split `@nextrush/runtime` into strict `./core`, `./server`, and `./web` subpaths with unified `ResponseState`, `settleDispatch`, and `BodyTransport`; remove `app.fetch` / `app.request` from `@nextrush/core` in favor of `toFetchHandler(app)` (`@nextrush/runtime/web`, `nextrush/fetch`) and `testRequest(app)` (`@nextrush/testing`); decouple `nextrush` root from `@nextrush/adapter-node` via `nextrush/node`, `nextrush/serve`, and `nextrush/fetch`; replace eager `loadCoreStreams()` wiring with standalone pure `stream(ctx, fn)`, `sse(ctx, fn)`, and `ndjson(ctx, fn)` functions in `@nextrush/stream`; make default `Application.close()` terminal (`NR_APP_CLOSED` on subsequent `ready()`, amending `ADR-0044` Call 1) with opt-in `createRestartableApp()` in `@nextrush/core/restartable`; and truly evict `PlanBuilder`, `telemetry-envelope`, `inline-contract`, and `@nextrush/schema` behind `@nextrush/core/compiler` while keeping an always-on fast IR safety floor — all while preserving **Option 1** (47 public packages, zero package merges, `.changeset/config.json` unchanged).

**Why this option:** Source inspection at `3ccd67f0` proves that barrel-level tree-shaking alone cannot evict `WebContextBase` (`1,152` LOC) from Node bundles, server lifecycle helpers from Edge bundles, `@nextrush/stream` from non-streaming single-file bundles, or the `1,360` LOC reboot VM and `1,225` LOC `PlanBuilder` from plain `createApp()` bundles. Explicit subpath and ownership seams enforce `0 B` cross-runtime and cold-subsystem leakage structurally without merging packages or disrupting `.changeset/config.json` release trains.

**Main cost / impact:** Breaking pre-v5 API changes across internal and early-adopter callers of `@nextrush/runtime` root, `app.fetch` / `app.request`, `ctx.stream()` / `ctx.sse()` / `ctx.ndjson()`, `nextrush` root Node server exports, and multi-cycle post-`close()` `Application` reuse.

**Use this decision when:** Placing runtime primitives, writing or updating adapters (`node`, `bun`, `deno`, `edge`, `nextjs`, `serverless`), authoring streaming handlers, invoking NextRush apps via Fetch API or tests, or enforcing bundle and boundary validators in Wave 2–4.

**Do not use it when:** Deciding whether to promote the Wave 4 single-trie router (`Spike A`) or `mountSeq` dispatch replacement (`Spike B`) — those remain explicitly spike-gated non-decisions (§8.4), and this ADR does not authorize merging npm packages or modifying `.changeset/config.json`.

---

## 2. Context and Problem Statement

### 2.1 Current state

Verified directly in source at commit `3ccd67f0`:

- **Monolithic `@nextrush/runtime` root barrel (`6,739` LOC across 37 source files):** `packages/runtime/package.json:9-15` exposes a single `"."` export (`packages/runtime/src/index.ts`, `173` LOC) combining cross-runtime core primitives (`DeadlineScheduler`, `boot-gate.ts`, `query.ts`, `request-target.ts`, `proxy-trust.ts`), Node/server-only process utilities (`load-shedder.ts` `118` LOC, `graceful-shutdown.ts` `76` LOC, `server-error.ts` `78` LOC), and Web Fetch runtime stacks (`web-context-base.ts` `1,152` LOC, `web-runner.ts` `519` LOC, `native-routes.ts` `616` LOC, `universal-context.ts` `280` LOC, `universal-runner.ts` `99` LOC).
- **Duplicated runtime response, settlement, and body engines:**
  - Response/header handling is fragmented across eight overlapping modules in `packages/runtime/src/`: `response-builder.ts` (`343` LOC), `outgoing-response.ts` (`309` LOC), `outgoing-headers.ts` (`223` LOC), `headers.ts` (`293` LOC), `response-body.ts` (`126` LOC), `response-args.ts` (`120` LOC), `unanswered-response.ts` (`23` LOC), and dual response state inside `web-context-base.ts` (`1,152` LOC), plus `packages/adapters/deno/src/context.ts` (`252` LOC custom header override wrapper).
  - Request settlement is implemented three separate times in `packages/runtime/src/web-runner.ts` (`519` LOC), `packages/runtime/src/native-routes.ts` (`616` LOC), and `packages/adapters/node/src/adapter.ts` (`762` LOC).
  - Request body reading spans `packages/runtime/src/body-source.ts` (`610` LOC), `packages/runtime/src/body-size-guard.ts` (`32` LOC), `packages/adapters/node/src/body-source.ts` (`266` LOC), plus inline fast-path readers in `packages/adapters/node/src/context.ts` (`1,528` LOC) and `packages/runtime/src/web-context-base.ts` (`1,152` LOC).
- **Core coupled to Web Fetch, streaming, replay VM, and cold compiler:**
  - `packages/core/package.json:68-77` lists `@nextrush/runtime`, `@nextrush/schema`, and `@nextrush/stream` as direct runtime dependencies.
  - `packages/core/src/application-boot.ts:5` imports `createUniversalFetchHandler` from `@nextrush/runtime`, and `packages/core/src/index.ts:28-32` re-exports `DEFAULT_UNIVERSAL_TIMEOUT_MS`, `UniversalFetchOptions`, and `UniversalWebContext` from `@nextrush/runtime`.
  - `packages/core/src/application.ts:662-688` defines `app.fetch` and `app.request` (which delegates to `this.fetch(req)`), and `packages/core/src/application.ts:24` eagerly imports `expandInlineContractEntries` from `packages/core/src/compiler/inline-contract.ts` (`193` LOC), which imports `@nextrush/schema` (`:14`).
  - `packages/core/src/compiler/compile-app.ts:19,20-29,45-49` (`481` LOC) statically imports `plan-builder.ts` (`1,225` LOC, which imports `@nextrush/schema` at `:4`), `telemetry-envelope.ts` (`368` LOC), and `telemetry-plan-observer.ts` (`18` LOC) — even when zero observers and zero telemetry are attached.
  - `packages/core/src/application-boot.ts` (`1,360` LOC) retains the full post-`close()` baseline snapshot and router replay VM (`saveBootBaselines` at `:781`, `tryRestoreBootRouterSnapshot` / `resetBootStacks` at `:1345,1354`) in every default application bundle (`ADR-0044` Call 1 `v2`).
- **Eager dynamic `@nextrush/stream` loaders across core and adapters:** Dynamic `import('@nextrush/stream')` calls exist in six non-test locations: `packages/core/src/application-boot.ts:1219`, `packages/adapters/node/src/context.ts:57`, `packages/adapters/bun/src/context.ts:14`, `packages/adapters/deno/src/context.ts:26`, `packages/adapters/edge/src/context.ts:25`, and `packages/ax/src/runtime.ts:145`. Single-file bundlers (`esbuild --bundle`) statically resolve and inline `@nextrush/stream` even when an application never streams.
- **`nextrush` root eagerly pulls `@nextrush/adapter-node`:** `packages/nextrush/src/index.ts:40-41` unconditionally re-exports `{ createHandler, listen, serve }` and `type { ServeOptions, ServerInstance }` from `@nextrush/adapter-node`, while `packages/nextrush/package.json:9-35` only exports `.`, `./class`, `./cls`, `./nextjs`, and `./ax`.
- **Package topology and release trains (Option 1):** `packages/` contains exactly `47` public packages, `2` top-level private packages (`packages/integration-tests`, `packages/adapters/conformance`), plus `5` nested `deploy-verification/*` private fixtures. `.changeset/config.json:5-16` pins `8` core packages (`@nextrush/types`, `@nextrush/errors`, `@nextrush/core`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/di`, `@nextrush/adapter-node`, `nextrush`) in one `"fixed"` train; the remaining `39` public packages release independently.

### 2.2 Trigger and problem

- **Trigger:** Wave 0–1 completion (`3ccd67f0`) and pre-v5 Wave 2–4 architecture planning (`openspec/changes/v5-wave2-4-runtime-split-native-adapters-and-single-trie/`).
- **Problem:** Four structural couplings inflate minimal Node, Edge, Bun, and Deno bundles to `~2.3×` the `v4.4.0` baseline (`scripts/validate-bundle-size.ts` caps: `edge-core-router` `240.2 kB`, `node-root` `264.8 kB`, `edge-adapter` `244.3 kB`, `class-di` `347.5 kB`), force adapters to pay for code from foreign runtimes, and duplicate response/settlement/body logic across three engines.
- **Cost of the current state:**
  - Node server bundles carry `WebContextBase` + `web-runner` + `@nextrush/stream` + `PlanBuilder` + `@nextrush/schema` + reboot replay VM.
  - Edge/Workers bundles carry server lifecycle helpers (`LoadShedder`, `GracefulShutdown`, `ServerError`) + `@nextrush/stream` + `PlanBuilder` + reboot replay VM.
  - Bug fixes in header normalization, timeout settlement, or body-limit enforcement must be mirrored across multiple adapter/runtime copies, risking subtle divergence.

### 2.3 Constraints and forces

| Constraint / force | Type | Evidence or source | Effect on the decision |
| --- | --- | --- | --- |
| Preserve Option 1 package topology (47 public packages, zero merges, `.changeset/config.json` unchanged) | Hard | `.changeset/config.json:5-16`; `ADR-0046`; OpenSpec design | Rules out merging adapters/runtime/core packages; achieves isolation strictly through subpath exports and dependency direction |
| Zero `node:*` imports in L0–L2 portable packages (`types`, `http-codec`, `stage-meta`, `schema`, `stage`, `errors`, `runtime`, `core`, `stream`, `adapter-edge`) | Hard | `AGENTS.md` §4; `scripts/validate-v5-invariants.ts:43-77` | All three `@nextrush/runtime` subpaths and `@nextrush/core/*` remain 100% Web-standard portable |
| Zero workspace dependency cycles (including `devDependencies`) | Hard | `AGENTS.md` §4; `scripts/validate-architecture-boundaries.ts` | `@nextrush/core` drops `@nextrush/runtime` and `@nextrush/stream`; `@nextrush/testing` (leaf package, zero reverse deps) safely adds `@nextrush/runtime` for `testRequest(app)` |
| Fail-closed IR security invariants (`IR-INV-01..11`) must remain always-on | Hard | `docs/RFC/framework-composition/060-ir-platform-lock.md`; `ADR-0047` | Evicting `PlanBuilder` requires an always-on lightweight verifier (`ir-verify-fast`) with zero import of `plan-builder.ts` or `@nextrush/schema` |
| Pre-v5 breaking window requires explicit ADR governance before Wave 2 merges | Hard | `AGENTS.md` §8; `ADR-0044` | Requires amending `ADR-0044` Call 1, reconciling `ADR-0044` Call 3, and approving `ADR-0048` before mutating public contracts |

### 2.4 Existing contracts and expectations

- `ADR-0005` governs package support tiers and sealed public surfaces.
- `ADR-0007` and `ADR-0010` enforce cross-runtime observable parity across Node, Bun, Deno, Edge, and Serverless adapters.
- `ADR-0012` guarantees bounded, per-hook-isolated `Application.close()` teardown DAG semantics.
- `ADR-0030`, `ADR-0034`, `ADR-0035`, and `ADR-0038` govern recorded responses, JSON media type/init construction, single shared `DeadlineScheduler`, and unified handler return settlement.
- `ADR-0044` records the V5 product-call register (specifically Call 1 lifecycle reuse and Call 3 release trains / `nextrush/node`).
- `ADR-0046` and `ADR-0047` govern pure type-only `@nextrush/types`, domain-sovereign L0/L1 packages, monotone `PlanBuilder`, and `@nextrush/core/manifest`.

---

## 3. Scope and Feature / Capability Inventory

### 3.1 Decision scope

- **In scope:**
  1. `@nextrush/runtime` strict 3-subpath split (`./core`, `./server`, `./web`) retiring the catch-all root barrel, plus unified `ResponseState`, `settleDispatch`, and `BodyTransport`.
  2. Removing `app.fetch` (and its companion `app.request` helper) from `@nextrush/core` in favor of `toFetchHandler(app)` (`@nextrush/runtime/web` and `nextrush/fetch`) and `testRequest(app)` (`@nextrush/testing`), plus decoupling `nextrush` root from `@nextrush/adapter-node` via `nextrush/node`, `nextrush/serve`, and `nextrush/fetch`.
  3. Standalone pure `@nextrush/stream` functions (`stream(ctx, fn)`, `sse(ctx, fn)`, `ndjson(ctx, fn)`) removing eager `loadCoreStreams()` / dynamic `@nextrush/stream` loaders from `@nextrush/core`, adapters, and `@nextrush/ax`.
  4. Immutable-after-boot default `Application` (`ADR-0044` Call 1 amendment: `close()` runs teardown DAG and rejects subsequent `ready()` with `NR_APP_CLOSED`), opt-in `createRestartableApp()` in `@nextrush/core/restartable`, and true module-graph eviction of `PlanBuilder`, `telemetry-envelope`, `inline-contract`, and `@nextrush/schema` behind `@nextrush/core/compiler` (backed by an always-on fast IR safety floor).
  5. Preserving Option 1 package topology (47 public packages, zero merges, `.changeset/config.json` unchanged).
- **Out of scope:**
  - Wave 4 single-trie router replacement (`Spike A`) and `mountSeq` guarded dispatch replacement (`Spike B`) — gated on disposable spike proof before promotion (§8.4).
  - Adapter-internal performance features in Wave 3 (Bun `SAFE_ROUTE_FIRST` lowering, Node `directStaticPost`, Deno `FrozenPlain` `ResponseInit`) beyond the runtime subpath and stream contracts they consume.
  - Package merges, npm package renaming, or `.changeset/config.json` release-train changes.
- **Primary owner:** Runtime, core, and adapters maintainers.
- **Affected audiences:** Application developers (`nextrush`, `@nextrush/core`, `@nextrush/stream`), test authors (`@nextrush/testing`), adapter maintainers, AX/CLI tooling (`@nextrush/ax`, `@nextrush/dev`), and AI agent workflows.

### 3.2 Feature and capability list

| Feature / capability | Current state | Decision effect | Contract or owner | Evidence / reference |
| --- | --- | --- | --- | --- |
| `@nextrush/runtime` monolithic root barrel (`.`) | Existing (`173` LOC barrel over `6,739` LOC) | Remove (replaced by strict subpaths) | `@nextrush/runtime` | `packages/runtime/package.json:9-15`, `packages/runtime/src/index.ts` |
| `@nextrush/runtime/core`, `./server`, `./web` | Planned | Add (strict 3-subpath layout) | `@nextrush/runtime` | OpenSpec `runtime-adapter-contract` delta |
| Unified `ResponseState`, `settleDispatch`, `BodyTransport` | Planned (replaces 8 response files, 3 settlers, 5 body layers) | Add / Consolidate | `@nextrush/runtime/core` | `packages/runtime/src/`, `packages/adapters/node/src/` |
| `Application.fetch` & `Application.request` + `@nextrush/runtime` re-exports on `@nextrush/core` | Existing | Remove from `@nextrush/core` | Moved to `@nextrush/runtime/web` (`toFetchHandler`), `nextrush/fetch`, `@nextrush/testing` (`testRequest`) | `packages/core/src/application.ts:662-688`, `packages/core/src/index.ts:28-32` |
| `nextrush` root Node re-exports (`serve`, `listen`, `createHandler`) | Existing (eager `@nextrush/adapter-node` import) | Change → move to `nextrush/node` & `nextrush/serve`; add `nextrush/fetch` | `nextrush` | `packages/nextrush/src/index.ts:40-41`, `packages/nextrush/package.json` |
| `ctx.stream()` / `ctx.sse()` / `ctx.ndjson()` via `loadCoreStreams()` / adapter dynamic imports | Existing (6 non-test loaders) | Remove eager wiring; replace with pure `stream(ctx, fn)`, `sse(ctx, fn)`, `ndjson(ctx, fn)` in `@nextrush/stream` | `@nextrush/stream` | `packages/stream/src/index.ts`, `packages/core/src/application-boot.ts:1216-1236` |
| Default `Application.close()` lifecycle & replay VM | Existing (restartable default, `1,360` LOC `application-boot.ts`) | Change → terminal `close()` (`NR_APP_CLOSED` on subsequent `ready()`); opt-in `createRestartableApp()` in `@nextrush/core/restartable` | `@nextrush/core` | `packages/core/src/application-boot.ts:781-1360`, `ADR-0044` Call 1 `v3` |
| Cold compiler eviction (`PlanBuilder`, `telemetry-envelope`, `inline-contract`, `@nextrush/schema`) | Existing (statically imported by `compile-app.ts` and `application.ts`) | Change → isolate behind `@nextrush/core/compiler` with always-on `ir-verify-fast` verifier | `@nextrush/core` | `packages/core/src/compiler/compile-app.ts:19,20-29,45-49`, `packages/core/src/application.ts:24` |
| Option 1 package topology & release trains | Existing (47 public packages; 8 fixed + 39 independent) | Preserve unchanged | Package governance | `.changeset/config.json:5-16`, `ADR-0044` Call 3 `v3`, `ADR-0046` |

### 3.3 Explicitly unaffected areas

- **Option 1 package count and `.changeset/config.json`** — unaffected; all `47` public packages and the `8 fixed + 39 independent` release trains stay untouched.
- **L0/L1 foundation contracts (`@nextrush/types`, `@nextrush/http-codec`, `@nextrush/stage-meta`, `@nextrush/schema`, `@nextrush/stage`, `@nextrush/errors`)** — unaffected in ownership (`ADR-0046`); `@nextrush/types` remains zero-runtime compile-time ports only.
- **Bounded teardown DAG semantics (`ADR-0012`)** — unaffected; `Application.close()` continues to run every registered teardown hook with cycle/timeout/per-hook isolation before marking the app permanently closed.
- **`ADR-0044` Calls 2, 4, 5, 6 and Security-defaults 1–2** — unaffected.

---

## 4. Decision Drivers, Requirements and Constraints

### 4.1 Decision drivers (highest priority first)

1. **Zero cross-runtime and cold-subsystem bundle leakage** — Node apps pay `0 B` for Web Fetch runners; Edge apps pay `0 B` for Node server utilities; non-streaming apps pay `0 B` for `@nextrush/stream`; plain `createApp()` apps pay `0 B` for `PlanBuilder`, `@nextrush/schema`, and the reboot replay VM.
2. **Single-source-of-truth runtime engines** — one `ResponseState`, one `settleDispatch`, and one `BodyTransport` eliminate mirrored bugs across Node, Bun, Deno, Edge, and Serverless adapters.
3. **Fail-closed security and lifecycle invariants** — `IR-INV-01..11`, bounded teardown DAG (`ADR-0012`), `BodyTransport` limits, and `NR_APP_CLOSED` post-close rejection remain strictly enforced without runtime overhead on cold paths.
4. **Package-topology and release-train stability** — achieve target production bundle footprints (`<= 72–85 kB`) without merging packages or perturbing `.changeset/config.json` (Option 1).
5. **Clear, predictable DX and AX** — explicit entrypoints (`nextrush/node`, `nextrush/serve`, `nextrush/fetch`, `@nextrush/stream`, `@nextrush/core/compiler`, `@nextrush/core/restartable`) replace hidden dynamic loaders and ambient cross-runtime side effects.

### 4.2 Decision requirements

| ID | Requirement / invariant | Priority | Source | How it will be verified |
| --- | --- | --- | --- | --- |
| `REQ-01` | `@nextrush/runtime` exports strict `./core`, `./server`, and `./web` subpaths with no catch-all root barrel; Node bundles contain `0 B` of `/web` and Edge bundles contain `0 B` of `/server` | Must | OpenSpec `runtime-adapter-contract` | `esbuild --metafile` checks in `scripts/validate-bundle-size.ts` + `scripts/validate-architecture-boundaries.ts` |
| `REQ-02` | `ResponseState`, `settleDispatch(ctx, dispatch, sink, hooks?)`, and `BodyTransport` serve as the single shared contracts across all adapters with identical timeout (`504`), abort, single-flush, and concurrent body-limit semantics | Must | OpenSpec `runtime-adapter-contract`; `ADR-0010` | Shared runtime unit/property tests + real Node, Bun, and Deno conformance suites |
| `REQ-03` | `@nextrush/core` has zero imports from `@nextrush/runtime/*` and `@nextrush/stream`, removes `app.fetch` / `app.request`, and delegates Fetch invocation to `toFetchHandler(app)` (`@nextrush/runtime/web` & `nextrush/fetch`) and `testRequest(app)` (`@nextrush/testing`) | Must | OpenSpec `core-middleware` | `packages/core/package.json` dependency check + `validate:architecture-boundaries` + `esbuild --metafile` |
| `REQ-04` | `nextrush` root does not import `@nextrush/adapter-node`; Node server helpers move to `nextrush/node` & `nextrush/serve`, Fetch helper lives at `nextrush/fetch`, and `.changeset/config.json` stays unchanged | Must | OpenSpec `core-middleware`; `ADR-0044` Call 3 `v3` | `packages/nextrush/package.json` export verification + `validate:package-exports` + `verify:release-state` |
| `REQ-05` | `@nextrush/stream` exports standalone pure `stream(ctx, fn)`, `sse(ctx, fn)`, and `ndjson(ctx, fn)` using `STREAM_SINK_KEY`; non-streaming apps bundle `0 B` of `@nextrush/stream` | Must | OpenSpec `core-middleware` | `esbuild --metafile` check + cross-runtime streaming & abort cleanup tests |
| `REQ-06` | Default `Application.close()` runs the full teardown DAG and marks the instance permanently closed (rejecting subsequent `ready()` with `NR_APP_CLOSED`); opt-in `createRestartableApp()` in `@nextrush/core/restartable` supports 3+ reboot cycles | Must | OpenSpec `core-middleware`; `ADR-0044` Call 1 `v3` | Lifecycle teardown tests (`NR_APP_CLOSED`) + migrated multi-cycle reboot tests |
| `REQ-07` | Plain `createApp()` bundles `0 B` of `PlanBuilder`, `telemetry-envelope`, `inline-contract`, and `@nextrush/schema` while always-on `ir-verify-fast` still fails closed on `IR-INV-01/02/03/04/07/08/09/10/11` | Must | OpenSpec `core-middleware`; `ADR-0047` | `esbuild --metafile` + 17-case FAST vs SEAL differential test + mutation-revert check |

### 4.3 Hard constraints and guardrails

- **Must preserve:** Option 1 (`47` public packages, `8 fixed + 39 independent`), zero `node:*` imports in L0–L2 portable packages, zero workspace cycles (including `devDependencies`), `IR-INV-01..11`, bounded teardown DAG (`ADR-0012`), HTTP/2 `NGHTTP2_CANCEL`/Rapid Reset protections, and `1 MiB` bounded body limits.
- **Must not introduce:** Catch-all re-export barrels that defeat tree-shaking, global mutable singletons across app instances, or silent weakening of security checks on fast paths.
- **Allowed trade-offs:** Pre-v5 breaking import/API migration for `app.fetch`, `ctx.stream()`/`sse()`/`ndjson()`, `nextrush` root `serve`/`listen`, `@nextrush/runtime` root imports, and opt-in restartable lifecycle.
- **Non-negotiable gates:** Correctness, security, compatibility transparency, runtime portability, and maintainability remain hard gates.

---

## 5. Evidence, Assumptions and Unknowns

| ID | Claim / finding | Evidence class | Source / location | Confidence / limitation |
| --- | --- | --- | --- | --- |
| `E-01` | `@nextrush/runtime` exposes only a single root barrel (`173` LOC) across `6,739` LOC of mixed core, server (`load-shedder.ts` `118`, `graceful-shutdown.ts` `76`, `server-error.ts` `78`), and Web (`web-context-base.ts` `1,152`, `web-runner.ts` `519`, `native-routes.ts` `616`, `universal-context.ts` `280`, `universal-runner.ts` `99`) modules | Observed | `packages/runtime/package.json:9-15`; `packages/runtime/src/index.ts`; `wc -l packages/runtime/src/*.ts` at `3ccd67f0` | Exact at `3ccd67f0` |
| `E-02` | `@nextrush/core` directly depends on `@nextrush/runtime`, `@nextrush/schema`, and `@nextrush/stream`; `application-boot.ts:5` imports `createUniversalFetchHandler`, `application.ts:662-688` exposes `app.fetch` and `app.request`, `application.ts:24` imports `inline-contract.ts` (`@nextrush/schema`), and `compile-app.ts:19,20-29,45-49` statically imports `plan-builder.ts` (`1,225` LOC, `@nextrush/schema`), `telemetry-envelope.ts` (`368` LOC), and `telemetry-plan-observer.ts` | Observed | `packages/core/package.json:68-77`; `packages/core/src/application-boot.ts:5,1216-1252`; `packages/core/src/application.ts:24,662-688`; `packages/core/src/compiler/compile-app.ts:19,20-29,45-49` | Exact at `3ccd67f0` |
| `E-03` | Dynamic `import('@nextrush/stream')` exists in 6 non-test files (`core/application-boot.ts:1219`, `adapters/node/context.ts:57`, `adapters/bun/context.ts:14`, `adapters/deno/context.ts:26`, `adapters/edge/context.ts:25`, `ax/runtime.ts:145`) | Observed | `grep -rn "import('@nextrush/stream')" packages/ --exclude-dir=__tests__ --exclude-dir=dist` at `3ccd67f0` | Exact at `3ccd67f0` |
| `E-04` | `packages/nextrush/src/index.ts:40-41` eagerly re-exports `{ createHandler, listen, serve }` from `@nextrush/adapter-node`; `packages/nextrush/package.json:9-35` has no `./node`, `./serve`, or `./fetch` subpaths | Observed | `packages/nextrush/src/index.ts:40-41`; `packages/nextrush/package.json:9-35` | Exact at `3ccd67f0` |
| `E-05` | Workspace holds `47` public packages (`2` top-level private packages + `5` nested `deploy-verification/*` private fixtures) and `.changeset/config.json:5-16` fixes exactly `8` packages (`39` independent) | Observed | Workspace `package.json` scan + `.changeset/config.json:5-16` at `3ccd67f0` | Exact at `3ccd67f0` |
| `E-06` | `scripts/validate-bundle-size.ts:36-96` enforces Wave 0–1 ceilings: `router-leaf` `65.5 kB`, `cookies-leaf` `22.5 kB`, `edge-core-router` `240.2 kB`, `node-root` `264.8 kB`, `edge-adapter` `244.3 kB`, `class-di` `347.5 kB`; Wave 0–1 proposal cites measured baselines `edge-core-router` `239.6 kB`, `node-root` `264.2 kB`, `edge-adapter` `243.7 kB`, `class-di` `346.8 kB` (`~2.3×` over `v4.4.0`) | Observed (caps) / Specified (prior Wave 0–1 measurements) | `scripts/validate-bundle-size.ts:36-96`; OpenSpec proposal | `dist/` is not built in this clean ADR worktree, so Wave 0–1 byte figures are cited from the `3ccd67f0` proposal and not re-measured in this session |
| `E-07` | Across `packages/` (excluding `dist/` and `node_modules/`), `106` files reference `.fetch(` (`104` excluding `deploy-verification`, `34` excluding `__tests__`; incl. `packages/testing/src/test-module.ts:124`, `packages/ax/src/runtime.ts:281`, `packages/create-nextrush/src/templates/example.ts:56,64`, and `packages/core/README.md`) and `19` files reference `.request(` (including `packages/core/src/__tests__/application-ax-ledger.test.ts:71-99`) | Observed | `grep` scans across `packages/` at `3ccd67f0` | Exact file count at `3ccd67f0`; exact per-caller migration list requires AST/graph audit before Wave 2 edits |
| `E-08` | `@nextrush/testing` has zero reverse package dependencies in `packages/`, so adding `@nextrush/runtime` to `@nextrush/testing` for `testRequest(app)` introduces zero workspace cycles | Observed | `grep -rn '"@nextrush/testing"' packages/*/package.json packages/*/*/package.json` at `3ccd67f0` | Exact at `3ccd67f0` |
| `E-09` | Target post-Wave-2–4 bundle footprints (`hello-nextrush-root` `62–82 kB`, `hello-nextrush-edge` `58–70 kB`, `hello-nextrush-bun` `66–80 kB`, `hello-nextrush-node` `68–84 kB`) and individual savings (`-29.5 kB` cross-runtime, `-55 to -65 kB` cold subsystems, `-14.3 kB` stream) | Inferred / Assumption | OpenSpec proposal & design | Unmeasured until Wave 2–4 implementation is built and measured by `esbuild --metafile` |

### 5.1 Assumptions that could change the outcome

| Assumption | Why it is currently reasonable | How to verify | Revisit trigger |
| --- | --- | --- | --- |
| Always-on `ir-verify-fast` (~80 LOC) can enforce `IR-INV-01/02/03/04/07/08/09/10/11` identically to `PlanBuilder.seal()` without importing `plan-builder.ts` or `@nextrush/schema` | All 9 invariants inspect scalar route/stage/capability fields already present on `CompiledRouteIR` and `StageIR` | 17-case differential test (FAST vs SEAL) + mutation-revert verification | Any invariant requires schema inspection or observer state unavailable on the fast path |
| Bundlers (`esbuild`, `tsdown`, `rollup`, `vite`) eliminate `0 B` of unused `@nextrush/runtime/*`, `@nextrush/stream`, and `@nextrush/core/{compiler,restartable}` once static and dynamic imports are severed | All target packages set `"sideEffects": false` and use pure ESM subpath boundaries | `esbuild --bundle --minify --tree-shaking --metafile` assertions in `scripts/validate-bundle-size.ts` | Any bundler retains non-zero bytes due to transitive side-effectful imports |
| Real applications almost never reboot a closed `Application` in-process; multi-cycle reboot is primarily a test/harness pattern | Production servers tear down on process exit (`ADR-0012`); `createRestartableApp()` preserves full support for reboot harnesses | Audit all internal and example callers of post-`close()` `ready()` | Demonstrated production consumer requirement for default in-process reboot |

### 5.2 Evidence gaps

- **Executed post-split bundle measurements and `esbuild --metafile` breakdowns** — owner: Wave 2 implementer; decision impact: confirms actual byte savings against the `E-09` targets before Wave 4 locks CI ceilings.
- **Measured real-runtime throughput/latency parity across Node, Bun, and Deno after unifying `ResponseState` and `settleDispatch`** — owner: Wave 2–3 implementers; decision impact: confirms unified engines do not regress request hot-path p50/p99 latency (`ADR-0033`, `ADR-0034`, `ADR-0035`).
- **`workerd` full-suite runtime execution** — owner: adapters maintainer; remains `UNMEASURED` beyond the versioned capability subset (`ADR-0044` Call 4) unless a live `workerd` runner exercises additional scenarios.

---

## 6. Options Considered

| Option | Short description | Status | Main strength | Main weakness |
| --- | --- | --- | --- | --- |
| **Option A: Strict 3-subpath `@nextrush/runtime`, pure `@nextrush/stream`, Fetch/Node decoupling, immutable-after-boot default, and cold `@nextrush/core/compiler` eviction (Option 1 topology preserved)** | Keep all 47 packages and `.changeset/config.json`; enforce isolation through subpath exports, dependency inversion, unified runtime engines, and explicit opt-in subpaths (`./compiler`, `./restartable`, `nextrush/{node,serve,fetch}`) | **Chosen** | Eliminates cross-runtime and cold-subsystem bundle bloat (`0 B` proven via metafile), collapses 3 settlers / 8 response files / 5 body layers, keeps 47 packages and release trains intact | Pre-v5 breaking API migration across `app.fetch`, `ctx.stream()`, `nextrush` root `serve`, and restartable tests |
| **Option B: Tree-shaking & `/* @__PURE__ */` annotations only (keep monolithic barrels, `app.fetch`, `loadCoreStreams()`, and restartable default)** | Retain `@nextrush/runtime` root, `app.fetch`, dynamic `import('@nextrush/stream')`, and `application-boot.ts` replay VM; rely on bundler dead-code elimination | Rejected | Zero API breakage | Structurally fails on single-file bundlers: dynamic `import('@nextrush/stream')` still inlines streaming, `app.fetch` keeps `WebContextBase` reachable on `Application`, and `compile-app.ts` statically retains `PlanBuilder`/`@nextrush/schema` |
| **Option C: Package consolidation (merge `@nextrush/runtime`, `@nextrush/core`, `@nextrush/stream`, and adapters into fewer monolithic packages)** | Collapse 47 packages into a smaller package set and rewrite `.changeset/config.json` | Rejected | Fewer workspace manifests | Violates Option 1 (`ADR-0046` / `ADR-0044` Call 3), breaks independent release trains for 39 packages, and worsens cross-runtime coupling unless subpaths are still built anyway |
| **Option D: Do nothing (keep `3ccd67f0` status quo)** | Accept `~240–265 kB` minimal bundles and 3 duplicated settlement/response stacks | Rejected | Zero implementation or migration effort | Leaves core bundles `~2.3×` over `v4.4.0`, preserves cross-runtime leakage and 3× duplicated engine maintenance |

### 6.1 Options not evaluated in depth

- **Separate npm packages `@nextrush/runtime-core`, `@nextrush/runtime-server`, `@nextrush/runtime-web`** — Not evaluated further because subpath exports on `@nextrush/runtime` achieve identical `esbuild` / ESM module-graph isolation while strictly preserving Option 1's 47-package count and `.changeset/config.json` `"fixed"` array.

---

## 7. Decision Analysis and Thinking Matrix

### 7.1 Qualitative comparison

| Decision driver | Priority | Option A (Chosen) | Option B (Tree-shake only) | Option C (Merge packages) | Option D (Status quo) |
| --- | --- | --- | --- | --- | --- |
| Zero cross-runtime & cold-subsystem leakage | Must | Strong — hard subpath & dependency seams (`E-01`–`E-04`) | Weak — `app.fetch`, dynamic stream imports, and static `PlanBuilder` defeat DCE | Adequate — still needs subpath splits internally | Weak — `~240–265 kB` baseline (`E-06`) |
| Single-source-of-truth runtime engines | High | Strong — 1 `ResponseState`, 1 `settleDispatch`, 1 `BodyTransport` | Weak — leaves 3 settlers & 8 response files intact | Adequate | Weak — 3 duplicated engines (`E-01`) |
| Fail-closed security & lifecycle invariants | Must | Strong — always-on `ir-verify-fast` + full teardown DAG + `NR_APP_CLOSED` | Strong | Strong | Strong |
| Option 1 topology & release-train stability | Must | Strong — 47 packages, `.changeset/config.json` untouched (`E-05`) | Strong | Weak — breaks `.changeset/config.json` and 39 independent trains | Strong |
| Migration cost & compatibility | Medium | Adequate — pre-v5 breaking window, clean codemod/migration path (`E-07`) | Strong — no breaking changes | Weak — severe ecosystem churn | Strong |

### 7.2 Quantitative comparison (when useful)

| Measure | Workload / conditions | Current (`3ccd67f0`) | Target under Option A (Unmeasured — `E-09`) | Method / evidence |
| --- | --- | --- | --- | --- |
| `edge-core-router` / minimal Edge bundle | `esbuild --bundle --minify --tree-shaking`, neutral | `240.2 kB` cap (`239.6 kB` Wave 0–1 baseline, `E-06`) | `<= 72 kB` (`58–70 kB` target) | `scripts/validate-bundle-size.ts` |
| `node-root` / minimal Node bundle | `esbuild --bundle --minify --tree-shaking`, node | `264.8 kB` cap (`264.2 kB` Wave 0–1 baseline, `E-06`) | `<= 85 kB` (`68–84 kB` target) | `scripts/validate-bundle-size.ts` |
| `@nextrush/runtime/web` bytes in Node bundle | Minimal `@nextrush/adapter-node` app | Present via `@nextrush/core` → `@nextrush/runtime` (`E-01`, `E-02`) | `0 B` | `esbuild --metafile` |
| `@nextrush/runtime/server` bytes in Edge bundle | Minimal `@nextrush/adapter-edge` app | Present via `@nextrush/runtime` root (`E-01`) | `0 B` | `esbuild --metafile` |
| `@nextrush/stream` bytes in non-streaming app | Minimal JSON `GET /health` app | Inlined via 6 dynamic `import('@nextrush/stream')` loaders (`E-03`) | `0 B` | `esbuild --metafile` |
| Public npm packages / fixed train | Workspace manifest + `.changeset/config.json` | `47` public / `8` fixed + `39` independent (`E-05`) | `47` public / `8` fixed + `39` independent | `pnpm verify:release-state` |

### 7.3 Why the selected option wins

Option A is the only alternative that simultaneously satisfies both hard constraints: eliminating cross-runtime and cold-subsystem bundle bleed (`0 B` by construction) AND preserving Option 1's 47-package topology and release trains. The pre-v5 breaking window makes migrating `app.fetch`, `ctx.stream()`, `nextrush` root server exports, and restartable lifecycle explicitly affordable now rather than permanently locking a `2.3×` bundle tax into v5.0.0.

---

## 8. Decision and Rationale

### 8.1 Decision statement

**We will split `@nextrush/runtime` into three strict subpaths (`@nextrush/runtime/core`, `@nextrush/runtime/server`, `@nextrush/runtime/web`) with unified `ResponseState`, `settleDispatch`, and `BodyTransport`; remove `app.fetch` / `app.request` from `@nextrush/core` in favor of `toFetchHandler(app)` (`@nextrush/runtime/web` and `nextrush/fetch`) and `testRequest(app)` (`@nextrush/testing`); decouple `nextrush` root from `@nextrush/adapter-node` by adding `nextrush/node`, `nextrush/serve`, and `nextrush/fetch`; replace eager `loadCoreStreams()` wiring with standalone pure `stream(ctx, fn)`, `sse(ctx, fn)`, and `ndjson(ctx, fn)` functions in `@nextrush/stream`; amend `ADR-0044` Call 1 so default `Application.close()` is terminal (`NR_APP_CLOSED`) with opt-in `createRestartableApp()` in `@nextrush/core/restartable`; and isolate `PlanBuilder`, `telemetry-envelope`, `inline-contract`, and `@nextrush/schema` behind `@nextrush/core/compiler` with an always-on fast IR safety floor — preserving Option 1 (`47` public packages, `.changeset/config.json` unchanged).**

### 8.2 Rationale

- **Why these five changes form ONE coherent, inseparable decision:** Every single piece exists to break the same module-graph retention chain. Splitting `@nextrush/runtime` fails if `@nextrush/core` still imports `createUniversalFetchHandler` for `app.fetch`; decoupling `app.fetch` fails for `nextrush` users if `nextrush` root still eagerly imports `@nextrush/adapter-node`; slimming `@nextrush/core` fails if `loadCoreStreams()`, `application-boot.ts`'s replay VM, and `PlanBuilder`/`@nextrush/schema` stay statically anchored in `createApp()`. Delivering them together creates one clean pre-v5 boundary instead of staggered breaking waves.
- **Primary reason:** Explicit module-graph seams (`E-01`–`E-05`) guarantee `0 B` cross-runtime and cold-subsystem inclusion mechanically rather than hoping bundler heuristics overcome dynamic imports and class-method retention.
- **Why the main alternative lost:** Tree-shaking annotations alone (Option B) cannot sever dynamic `import('@nextrush/stream')` in single-file bundles, `Application.prototype.fetch` reachability, or `nextrush` root's static `@nextrush/adapter-node` re-export; merging packages (Option C) violates Option 1 release governance.

### 8.3 Contract of the decision

| Area | Required outcome | Explicit boundary / exception |
| --- | --- | --- |
| `@nextrush/runtime` | Strict `./core`, `./server`, `./web` subpaths; monolithic `"."` root barrel retired; unified `ResponseState`, `settleDispatch`, `BodyTransport` in `./core` | No `node:*` imports in any `@nextrush/runtime/*` subpath |
| `@nextrush/core` | Zero dependencies on `@nextrush/runtime` and `@nextrush/stream`; `app.fetch` and `app.request` removed; `DEFAULT_UNIVERSAL_TIMEOUT_MS` / `UniversalFetchOptions` / `UniversalWebContext` moved to `@nextrush/runtime/web` | `@nextrush/core` keeps `compileApp`, `Application`, `createApp`, `./compiler`, `./manifest`, and adds `./restartable` |
| `nextrush` | Root `"."` exports framework composition (`createApp`, `createRouter`, errors, types, `HttpStatus`, `ContentType`) with zero `@nextrush/adapter-node` import; `./node` and `./serve` expose Node server helpers; `./fetch` exposes `toFetchHandler` | Existing `./class`, `./cls`, `./nextjs`, `./ax` subpaths remain; `nextrush` stays in the 8-package fixed train |
| `@nextrush/stream` | Exports standalone pure `stream(ctx, fn, opts?)`, `sse(ctx, fn, opts?)`, and `ndjson(ctx, fn, opts?)` operating through `STREAM_SINK_KEY` on adapter contexts; all 6 dynamic `import('@nextrush/stream')` loaders removed | Adapters still attach their transport sink symbol (`STREAM_SINK_KEY`) via `@nextrush/stream/symbols` (or equivalent symbol contract) without importing stream runner code |
| Default `Application` lifecycle (`ADR-0044` Call 1 `v3`) | `close()` runs the full bounded teardown DAG (`ADR-0012`) and marks the app permanently closed; subsequent `ready()` rejects with `NextRushError` code `NR_APP_CLOSED`; opt-in `createRestartableApp()` in `@nextrush/core/restartable` restores baseline mounts across 3+ cycles | Does not weaken `APP_CLOSED_DURING_BOOT`, teardown cycle detection, or timeout isolation |
| Cold compiler eviction | Plain `createApp()` uses standalone always-on `ir-verify-fast` enforcing `IR-INV-01/02/03/04/07/08/09/10/11` with zero `PlanBuilder`/`@nextrush/schema` imports; importing `@nextrush/core/compiler` (or passing observers/telemetry/inline contracts) activates the full `PlanBuilder` / `telemetry-envelope` / `inline-contract` pipeline | Does not alter `PlanBuilder` monotonicity or `@nextrush/core/manifest` (`ADR-0047`) when activated |
| Package topology (Option 1) | Exactly `47` public packages; `.changeset/config.json` `"fixed"` (8 packages) and `39` independent trains unchanged | Zero new npm packages; zero package merges |

### 8.4 Non-decisions

- **Wave 4 single-trie router promotion (`Spike A`)** — Intentionally NOT decided here. Promotion into `@nextrush/router` is gated on disposable branch `spike/v5-slimcore-proof` passing `<= 13.0 kB` minified, 100% of existing router fuzz/DoS/precedence/constraint/auto-HEAD tests, `<= 1.05×` latency vs `dod-table`, and `>= 3×` faster cold build.
- **Wave 4 `mountSeq` guarded-dispatch replacement (`Spike B`)** — Intentionally NOT decided here; gated on disposable spike proof (`<= 2.0 kB`, 100% mount/404/unbaked-mount parity).
- **Wave 3 adapter-internal optimizations** (Bun `LoweringFlags.SAFE_ROUTE_FIRST`, Node `directStaticPost`, Deno `FrozenPlain` `ResponseInit`, Edge positional `(req, env, ctx)`) — Enabled by this ADR's subpath and engine boundaries, but their exact internal heuristics and conformance gates belong to Wave 3 implementation and specs (`web-adapters`, `node-adapter`).

---

## 9. Architecture and System Impact

### 9.1 Before

At `3ccd67f0`, `@nextrush/core` imports the monolithic `@nextrush/runtime` root (for `app.fetch`) and dynamically imports `@nextrush/stream` (`loadCoreStreams()`), while `nextrush` root eagerly imports `@nextrush/adapter-node`, causing Node and Edge bundles to pull each other's runtime stacks and cold subsystems.

```mermaid
flowchart LR
  NR["nextrush (root)"] --> AN["@nextrush/adapter-node"]
  NR --> CORE["@nextrush/core (app.fetch + replay VM + PlanBuilder)"]
  CORE --> RT["@nextrush/runtime (monolithic root: core + server + web)"]
  CORE --> STR["@nextrush/stream (dynamic loadCoreStreams)"]
  CORE --> SCH["@nextrush/schema (via inline-contract & plan-builder)"]
  AN --> RT
  AN --> STR
  AE["@nextrush/adapter-edge"] --> RT
  AE --> STR
```

### 9.2 After

After Wave 2, `@nextrush/core` depends on zero runtime or stream packages; `@nextrush/runtime` splits strictly into `./core`, `./server`, and `./web`; `nextrush` root decouples Node and Fetch behind explicit subpaths; and `@nextrush/stream`, `@nextrush/core/compiler`, and `@nextrush/core/restartable` are pure opt-in edges.

```mermaid
flowchart LR
  NR["nextrush (root: compose only)"] --> CORE["@nextrush/core (default: slim boot + ir-verify-fast)"]
  NRN["nextrush/node & nextrush/serve"] --> AN["@nextrush/adapter-node"]
  NRF["nextrush/fetch"] --> RTW["@nextrush/runtime/web (toFetchHandler)"]
  TEST["@nextrush/testing (testRequest)"] --> RTW
  AN --> RTC["@nextrush/runtime/core (ResponseState, settleDispatch, BodyTransport)"]
  AN --> RTS["@nextrush/runtime/server (LoadShedder, GracefulShutdown, ServerError)"]
  AE["@nextrush/adapter-edge"] --> RTC
  AE --> RTW
  AB["@nextrush/adapter-bun & deno"] --> RTC
  AB --> RTS
  AB --> RTW
  COREC["@nextrush/core/compiler (opt-in)"] --> SCH["@nextrush/schema"]
  CORER["@nextrush/core/restartable (opt-in)"] --> CORE
  USER["Streaming handler (opt-in)"] --> STR["@nextrush/stream (stream, sse, ndjson)"]
```

### 9.3 Boundaries and ownership

| Component / package | Responsibility after decision | May depend on | Must not depend on | Owner |
| --- | --- | --- | --- | --- |
| `@nextrush/runtime/core` | `DeadlineScheduler`, `settleDispatch`, `ResponseState`, `BodyTransport` (base), `BootGate`, `RequestTarget`, `Query`, opt-in `ProxyTrust`, detection/constants | `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/stage`, `@nextrush/stage-meta`, `@nextrush/types` | `node:*`, `@nextrush/runtime/server`, `@nextrush/runtime/web`, `@nextrush/stream`, `@nextrush/core` | Runtime |
| `@nextrush/runtime/server` | `LoadShedder`, `GracefulShutdown`, `ServerError` | `@nextrush/runtime/core`, `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/types` | `node:*`, `@nextrush/runtime/web`, `@nextrush/stream` | Runtime |
| `@nextrush/runtime/web` | `SlimWebContext`, `WebBodyTransport`, `toFetchHandler(app)`, `buildNativeRouteTable` | `@nextrush/runtime/core`, `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/stage`, `@nextrush/stage-meta`, `@nextrush/types` | `node:*`, `@nextrush/runtime/server`, `@nextrush/stream` | Runtime |
| `@nextrush/core` (root) | `Application`, `createApp`, `compileApp`, always-on `ir-verify-fast`, terminal `close()` (`NR_APP_CLOSED`) | `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/stage`, `@nextrush/stage-meta`, `@nextrush/types` | `@nextrush/runtime/*`, `@nextrush/stream`, `@nextrush/schema` (root graph), `node:*` | Core |
| `@nextrush/core/compiler` | `PlanBuilder`, `telemetry-envelope`, `inline-contract`, `@nextrush/schema` bridge | `@nextrush/core` internals, `@nextrush/schema`, `@nextrush/stage-meta`, `@nextrush/errors` | `@nextrush/runtime/*`, `@nextrush/ax`, `node:*` | Core |
| `@nextrush/core/restartable` | Opt-in `createRestartableApp()` router snapshot/replay VM | `@nextrush/core` internals, `@nextrush/errors`, `@nextrush/types` | `@nextrush/runtime/*`, `@nextrush/stream`, `node:*` | Core |
| `@nextrush/stream` | Pure standalone `stream(ctx, fn)`, `sse(ctx, fn)`, `ndjson(ctx, fn)` + `./symbols` (`STREAM_SINK_KEY`) | `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/stage-meta`, `@nextrush/types` | `@nextrush/runtime/*`, `@nextrush/core`, `node:*` | Streaming |
| `@nextrush/adapter-node` | Node HTTP/1.1 & HTTP/2 server, `NodeBodyTransport`, `directStaticPost` | `@nextrush/core`, `@nextrush/runtime/core`, `@nextrush/runtime/server`, `@nextrush/stream/symbols` (type/symbol only), `node:*` | `@nextrush/runtime/web`, `@nextrush/stream` root runtime | Node adapter |
| `@nextrush/adapter-edge` | Edge/Workers Fetch adapter | `@nextrush/core`, `@nextrush/runtime/core`, `@nextrush/runtime/web`, `@nextrush/stream/symbols` (type/symbol only) | `@nextrush/runtime/server`, `@nextrush/stream` root runtime, `node:*` | Edge adapter |
| `@nextrush/testing` | `createTestModule`, `testRequest(app)` | `@nextrush/core`, `@nextrush/runtime/web`, `@nextrush/body-parser`, `@nextrush/class`, `@nextrush/di`, `@nextrush/router` | Reverse imports from any non-test package | Testing |

### 9.4 Interfaces, state and data flow

- **Unified settlement (`settleDispatch`):** All adapters hand `(ctx, dispatch, sink, hooks?)` to one settlement state machine owning single-flush guarantees, `DeadlineScheduler` cancellation (`504`), abort handling, error fallback, and telemetry finalization.
- **Unified response state (`ResponseState`):** Replaces the 8 overlapping response/header files and `WebContextBase`'s dual header bag with one response state machine enforcing header safety, bodyless status/method rules, and post-commit immutability.
- **Unified body transport (`BodyTransport`):** Consolidates `AbstractBodySource`, `EmptyBodySource`, `WebBodySource`, `NodeBodySource`, and inline fast-path guards behind one bounded transport interface enforcing `maxBodySize`, concurrent-read coalescing, and stream abort cleanup.
- **Standalone streaming (`stream`, `sse`, `ndjson`):** Functions accept `(ctx: Context, fn, opts?)`, retrieve the adapter's sink via `STREAM_SINK_KEY`, drive backpressure and `ctx.signal` abort cleanup, and commit headers through `ResponseState`.
- **Cold compiler hook & fast safety floor:** Plain `compileApp()` runs `ir-verify-fast` directly (zero `PlanBuilder` / `@nextrush/schema` import). When `@nextrush/core/compiler` is imported and registered (or observers/telemetry/inline contracts are used), compilation runs the full `PlanBuilder` pipeline (`ADR-0047`).
- **Terminal `Application` lifecycle:** Default `Application` transitions `configured -> ready -> draining -> closed`; calling `ready()` after `close()` throws `NextRushError` (`code: 'NR_APP_CLOSED'`). `createRestartableApp()` wraps the baseline snapshot/replay hooks without contaminating the default module graph.

### 9.5 Architecture invariants

- **Preserved:** Acyclic workspace graph, `0` `node:*` imports in L0–L2 portable packages, Option 1 (`47` public packages, `.changeset/config.json` unchanged), `IR-INV-01..11`, bounded teardown DAG (`ADR-0012`), and `@nextrush/core/manifest` isolation (`ADR-0047`).
- **Changed:** `@nextrush/core` no longer owns Fetch execution (`app.fetch`/`app.request`), stream loading (`loadCoreStreams()`), or default post-`close()` reboot replay (`ADR-0044` Call 1 `v3`); `nextrush` root no longer owns Node server startup (`ADR-0044` Call 3 `v3`).
- **Introduced:** Mechanical `esbuild --metafile` zero-bleed invariants (`0 B` `/web` in Node, `0 B` `/server` in Edge, `0 B` `@nextrush/stream` in Hello World, `0 B` `PlanBuilder`/`@nextrush/schema` in plain `createApp()`), and mechanical static boundary rules in `scripts/validate-architecture-boundaries.ts`.

---

## 10. Algorithm, Performance and Resource Assessment

### 10.1 Algorithm and data-structure choice

- **Selected approach:** Subpath module-graph separation at build/bundle time combined with unified single-allocation runtime state (`ResponseState`, `settleDispatch`, `BodyTransport`) and an `O(R·S)` zero-clone fast IR verifier (`ir-verify-fast`).
- **Expected time complexity:** `ir-verify-fast` runs in `O(R·S)` at boot (one linear pass over `R` routes and `S` stages); per-request `settleDispatch` and `ResponseState` stay `O(1)` for standard JSON/text responses and `O(H)` for `H` response headers.
- **Expected space complexity:** Zero per-request closures or secondary header bags on the fast path; boot-time memory drops by eliminating router baseline snapshots on non-restartable `Application` instances.
- **Input/workload shape:** Cold-start constrained serverless/edge isolates (bundle parse + compile latency) and steady-state high-RPS Node/Bun/Deno HTTP servers.
- **Why it fits:** Removing unused code from the module graph reduces V8/JSC parse/compile/bytecode memory at cold start, while unifying settlement eliminates subtle per-adapter overhead divergence.

### 10.2 Runtime and hardware considerations

| Dimension | Relevant conditions | Expected effect | Evidence / uncertainty |
| --- | --- | --- | --- |
| Runtime / engine | Node `>= 24` (`v26.15.1` in Wave 0–1), Bun (`1.5.0`), Deno (`2.9.9`), Edge/`workerd` | Smaller parsed JS payloads improve cold start across V8 and JSC; runtime-specific adapters load only needed subpaths | Inferred (`E-09`); must be measured per engine after Wave 2–3 |
| CPU / execution | Single-threaded event loop; shared `DeadlineScheduler` wheel (`ADR-0035`) | Unified `settleDispatch` keeps synchronous fast paths allocation-free | Unmeasured until Wave 2 implementation |
| Memory / allocation | Eliminates duplicate header bags in `WebContextBase`/Deno and router replay snapshots in default `Application` | Lower baseline heap per app instance and fewer short-lived allocations per request | Unmeasured until Wave 2–3 profiling |
| Concurrency | Concurrent body reads (`Promise.all([buffer(1MiB), buffer(1KiB)])`), overlapping timeouts/aborts | Single `BodyTransport` and `settleDispatch` enforce deterministic single-flush and limit enforcement across all runtimes | Specified; verified by conformance & property tests |
| Input bounds | Large headers, oversized request bodies, adversarial route tables (`R = 2,400..4,800`) | `ResponseState` guards header safety; `BodyTransport` enforces `maxBodySize`; `ir-verify-fast` stays linear | Specified; verified by adversarial & scaling tests |

### 10.3 Benchmark and profiling evidence

- **Harness / command:** `pnpm validate:bundle-size` (esbuild minified + gzip + metafile checks) and `pnpm bench:dev` (`apps/benchmark/suites/dev-check/check.mjs`) for paired Node/Bun sanity + cold-start checks.
- **Environment:** Not yet executed for Wave 2–4 code (implementation status: `Not started`).
- **Workload:** Production bundle targets in `scripts/validate-bundle-size.ts` plus paired steady-state and `cold.n1000` suites.
- **Baseline:** Commit `3ccd67f0` (`scripts/validate-bundle-size.ts` caps `240.2 kB` `edge-core-router`, `264.8 kB` `node-root`, `244.3 kB` `edge-adapter`).
- **Result and spread:** `UNMEASURED` — no Wave 2–4 code exists yet.
- **Interpretation:** All target bundle savings (`E-09`) are design hypotheses until measured on built `dist/` outputs after Wave 2–3 implementation.
- **Regression gate:** Once Wave 2–4 lands, `scripts/validate-bundle-size.ts` locks minified/gzip ceilings (`edge-core-router <= 72 kB`, `node-root <= 85 kB`, `edge-adapter <= 72 kB`, `bun <= 82 kB` after Wave 4), `0 B` cross-runtime/stream metafile assertions, and the `cold.n1000 <= 12 ms` cold-start gate on Node and Bun.

---

## 11. Backward Compatibility, Legacy Behaviour and Migration

### 11.1 Compatibility assessment

| Surface | Existing contract / behaviour | Impact | Compatibility classification | Evidence |
| --- | --- | --- | --- | --- |
| `@nextrush/runtime` root (`"."`) | Monolithic export barrel | Remove (replaced by `./core`, `./server`, `./web`) | Breaking (pre-v5) | `packages/runtime/package.json:9-15` |
| `@nextrush/core` (`app.fetch`, `app.request`, `DEFAULT_UNIVERSAL_TIMEOUT_MS`, `UniversalFetchOptions`, `UniversalWebContext`) | Fetch runner attached on `Application` and re-exported from `@nextrush/core` | Remove from `@nextrush/core`; move to `@nextrush/runtime/web` (`toFetchHandler`), `nextrush/fetch`, and `@nextrush/testing` (`testRequest`) | Breaking (pre-v5) | `packages/core/src/application.ts:662-688`, `packages/core/src/index.ts:28-32` |
| `nextrush` root (`"."`) | Re-exports `serve`, `listen`, `createHandler`, `ServeOptions`, `ServerInstance` from `@nextrush/adapter-node` | Move Node exports to `nextrush/node` & `nextrush/serve`; add `nextrush/fetch` | Breaking (pre-v5) | `packages/nextrush/src/index.ts:40-41` |
| `@nextrush/stream` & `Context` | `ctx.stream()` / `ctx.sse()` / `ctx.ndjson()` via `loadCoreStreams()` and adapter dynamic loaders | Replace eager context methods with standalone pure `stream(ctx, fn)`, `sse(ctx, fn)`, `ndjson(ctx, fn)` | Breaking (pre-v5) | `packages/stream/src/index.ts`, `E-03` |
| `@nextrush/core` `Application.close()` | Restartable by default (`ADR-0044` Call 1 `v2`) | Terminal by default (`NR_APP_CLOSED` on subsequent `ready()`); opt-in `createRestartableApp()` in `@nextrush/core/restartable` | Breaking (pre-v5) | `packages/core/src/application-boot.ts:781-1360`, `ADR-0044` `v3` |
| `@nextrush/core` cold compiler | `PlanBuilder`, `telemetry-envelope`, `inline-contract`, `@nextrush/schema` eagerly loaded by `compile-app.ts` / `application.ts` | Isolated behind `@nextrush/core/compiler` explicit registration | Behavioural / Breaking (internal compiler API) | `packages/core/src/compiler/compile-app.ts:19,20-29,45-49`, `packages/core/src/application.ts:24` |
| Dependencies / package graph | 47 public packages, 8 fixed + 39 independent (`.changeset/config.json`) | Preserve package count and release trains; remove `@nextrush/runtime`/`@nextrush/stream` deps from `@nextrush/core`; add `@nextrush/runtime` to `@nextrush/testing` | Additive / Graph-simplifying | `.changeset/config.json`, `E-05`, `E-08` |

### 11.2 Legacy and deprecated paths

| Legacy surface | Current status | Consumer / usage evidence | Decision | Removal gate |
| --- | --- | --- | --- | --- |
| `@nextrush/runtime` root barrel | Pre-v5 internal/advanced surface | Workspace adapters, `core`, `ax`, `testing` | Remove in Wave 2 | All workspace consumers migrated to `./core`, `./server`, `./web` |
| `app.fetch` & `app.request` on `Application` | Pre-v5 public surface | `106` `.fetch(` files & `19` `.request(` files in `packages/` (`E-07`), incl. `packages/testing/src/test-module.ts:124`, `packages/ax/src/runtime.ts:281`, `packages/create-nextrush/src/templates/example.ts` | Remove in Wave 2 | Complete caller migration to `toFetchHandler(app)` / `testRequest(app)` + docs/templates updated |
| `loadCoreStreams()` & adapter dynamic `@nextrush/stream` loaders | Internal wiring | 6 non-test files (`E-03`) | Remove in Wave 2 | All streaming tests, conformance scenarios, and docs migrated to pure `stream`/`sse`/`ndjson` |
| Default `Application` post-`close()` replay VM | Pre-v5 V5 lifecycle (`ADR-0044` Call 1 `v2`) | Lifecycle reboot tests in `packages/core/src/__tests__/` | Move to `@nextrush/core/restartable` | Reboot tests migrated to `createRestartableApp()` and `NR_APP_CLOSED` tests green |

### 11.3 Migration plan

| From | To | Required action | Owner | Verification |
| --- | --- | --- | --- | --- |
| `import { ... } from '@nextrush/runtime'` | `@nextrush/runtime/core`, `./server`, or `./web` | Split imports by runtime boundary | Runtime & adapter maintainers | `pnpm build && pnpm typecheck && pnpm validate:architecture-boundaries` |
| `app.fetch(req)` / `app.request(path)` | `toFetchHandler(app)(req)` (`@nextrush/runtime/web` or `nextrush/fetch`) or `testRequest(app)` (`@nextrush/testing`) | Migrate `packages/testing/src/test-module.ts`, `packages/ax/src/runtime.ts`, `create-nextrush` templates, integration tests, and docs | Core, testing, AX, docs maintainers | Workspace test suite + `validate:bundle-size` |
| `import { serve, listen, createHandler } from 'nextrush'` | `import { serve, listen, createHandler } from 'nextrush/node'` (or `nextrush/serve`) | Update Node server imports and examples/docs | `nextrush` & docs maintainers | `pnpm validate:package-exports` + `pnpm docs:sync:check` |
| `ctx.stream(fn)` / `ctx.sse(fn)` / `ctx.ndjson(fn)` | `import { stream, sse, ndjson } from '@nextrush/stream'; await sse(ctx, fn)` | Update streaming callers, conformance tests, and docs | Streaming & adapters maintainers | Streaming tests across Node, Bun, Deno + `0 B` Hello World metafile check |
| `createApp()` with `ready() -> close() -> ready()` | `import { createRestartableApp } from '@nextrush/core/restartable'` | Migrate multi-cycle reboot tests and document `NR_APP_CLOSED` | Core maintainer | Lifecycle & reboot test suites |
| Implicit `PlanBuilder` / inline contract activation | Explicit `@nextrush/core/compiler` registration | Wire `@nextrush/class`, `@nextrush/telemetry`, `@nextrush/ax`, and contract users through `./compiler` | Core, class, telemetry, AX maintainers | FAST vs SEAL differential test + `0 B` `PlanBuilder` metafile check |

### 11.4 Versioning and mixed-version behaviour

- **SemVer / release impact:** Major (`v5.0.0` pre-release breaking window); covered by a coordinated v5 changeset without modifying `.changeset/config.json` `"fixed"` (8 packages) or the 39 independent trains.
- **Old consumer with new provider:** Breaking on the removed surfaces in §11.1; TypeScript compile errors and explicit subpath export errors fail fast at build time rather than failing silently at runtime.
- **New consumer with old provider:** Not supported; consumers targeting `nextrush/node`, `nextrush/fetch`, `@nextrush/runtime/{core,server,web}`, or `@nextrush/core/restartable` require the matching v5 release.
- **Mixed-version deployment:** Not applicable (stateless HTTP framework library, not a distributed wire protocol).
- **Data migration:** Not applicable (no persisted schema or on-disk data format changes).
- **Deprecation period:** None within the pre-v5 unreleased branch; all breaking changes land atomically before `v5.0.0` GA.

### 11.5 Upgrade, downgrade and rollback compatibility

Existing `v4.4.0` users follow the v5 migration guide (updated with the exact import table in §11.3). Prior to `v5.0.0` release, Wave 2 commits remain cleanly revertible via standard git revert because Option 1 preserves the entire 47-package directory and changeset topology.

---

## 12. Consequences and Accepted Trade-offs

### Positive consequences

- Structurally guarantees `0 B` of `@nextrush/runtime/web` in Node bundles, `0 B` of `@nextrush/runtime/server` in Edge bundles, `0 B` of `@nextrush/stream` in non-streaming apps, and `0 B` of `PlanBuilder`/`@nextrush/schema`/replay VM in plain `createApp()` bundles.
- Collapses 8 response/header files, 3 request settlers, and 5 body layers into single-source-of-truth runtime engines (`ResponseState`, `settleDispatch`, `BodyTransport`).
- Preserves Option 1 (`47` public packages, `.changeset/config.json` untouched), avoiding release-train churn and package-registry rewrites.
- Clarifies runtime and lifecycle boundaries for both human developers and AI coding agents (no hidden `app.fetch` runtime side effects or silent post-`close()` reboots).

### Negative consequences / costs accepted

- Removes the one-liner `export default app` (`app.fetch`) convenience in favor of `export default { fetch: toFetchHandler(app) }` (from `nextrush/fetch` or `@nextrush/runtime/web`).
- Requires migrating `106` `.fetch(` and `19` `.request(` files across workspace tests/packages, plus `create-nextrush` templates and documentation.
- Requires streaming handlers to import `stream`, `sse`, or `ndjson` explicitly from `@nextrush/stream` instead of calling methods on `ctx`.
- Requires callers that intentionally reboot a closed app to import `createRestartableApp()` from `@nextrush/core/restartable`.

### Neutral consequences

- Adds subpath exports (`@nextrush/runtime/{core,server,web}`, `nextrush/{node,serve,fetch}`, `@nextrush/core/restartable`) without changing package count.
- Moves `packages/testing` to depend on `@nextrush/runtime` (for `toFetchHandler` inside `testRequest(app)`), which is acyclic (`E-08`).

### Follow-up work created

- Execute Wave 2–3 implementation and caller migrations under `openspec/changes/v5-wave2-4-runtime-split-native-adapters-and-single-trie/` — owner: Runtime, core, and adapters maintainers.
- Update `create-nextrush` templates, `packages/*/README.md`, `ARCHITECTURE.md`, `apps/website/content/docs/`, and AX manifests — owner: Docs & DX maintainer.
- Execute disposable `spike/v5-slimcore-proof` (Spike A & Spike B) before deciding Wave 4 router promotion — owner: Router & core maintainer.

### Technical debt accepted

- Pre-Wave-2 duplicated runtime engines (`8` response files, `3` settlers, `5` body layers) and dynamic stream loaders remain temporarily in `HEAD` until Wave 2–3 tasks land; removal condition is Wave 2–3 Judge Gate `PASS`.

---

## 13. Risks, Failure Modes and Mitigations

| Risk / failure mode | Trigger / cause | Likelihood | Impact | Detection | Mitigation / recovery | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| Incomplete migration of `app.fetch` / `app.request` callers (`106` + `19` files, incl. `packages/ax/src/runtime.ts` and `create-nextrush` templates) | Deleting `app.fetch` before auditing all workspace, template, and doc callers | Med | High | `pnpm typecheck`, `pnpm test`, `pnpm validate:doc-links`, `pnpm docs:sync:check` | Run complete symbol/caller inventory (`codebase-memory-mcp` + grep) and migrate all callers to `toFetchHandler(app)` / `testRequest(app)` in Wave 2 before removing `app.fetch` | Core & AX maintainers |
| `ir-verify-fast` diverges from `PlanBuilder.seal()` and weakens a 0-observer security invariant (`IR-INV-01..11`) | Subtle omission when extracting standalone verifier | Med | Critical | 17-case FAST vs SEAL differential test + mutation-revert check | Run differential suite comparing fast verifier vs full `PlanBuilder.seal()` across every `IR-INV` rule and verify reverting each check fails tests | Core maintainer |
| Unified `ResponseState` or `settleDispatch` subtly alters adapter edge cases (HTTP/2 `NGHTTP2_CANCEL`, header casing, `Set-Cookie` multi-value, `504` timeout cleanup) | Collapsing 8 response files and 3 settlers | Med | High | Real Node, Bun, and Deno conformance suites + H2 abort tests | Port every existing edge-case regression test before deleting legacy files; gate merge on live multi-runtime conformance | Runtime & adapters maintainers |
| Streaming handler called on a context lacking `STREAM_SINK_KEY` (e.g., mocked context) | Switching from context method to standalone `stream(ctx, fn)` | Low | Med | Streaming unit tests & AX error diagnostics | Throw structured `NextRushError` with explicit remediation explaining which adapter/test helper supplies the stream sink | Streaming maintainer |
| Accidental re-import of `PlanBuilder`, `@nextrush/schema`, `@nextrush/stream`, or `/web` into default bundles | Future refactor adds a transitive import in `core` or `adapter-node` | Med | Med | `scripts/validate-bundle-size.ts` (`esbuild --metafile`) + `scripts/validate-architecture-boundaries.ts` | Enforce mechanical CI metafile assertions and package dependency boundary checks on every PR | Maintainer |

### 13.1 Failure behaviour

- **Partial failure:** `Application.close()` still isolates every teardown hook (`ADR-0012`) and always transitions the default instance to permanently closed (`NR_APP_CLOSED`) in `finally`, preventing half-torn-down instances from serving traffic.
- **Timeout / cancellation:** Unified `settleDispatch` cancels the shared `DeadlineScheduler` timer (`ADR-0035`) on every exit path (sync return, async resolve, rejection, client abort) and enforces single-flush `504` responses.
- **Retry / idempotency:** `Application.close()` remains idempotent when invoked concurrently; subsequent `ready()` fails deterministically with `NR_APP_CLOSED` rather than silently re-booting without extensions.
- **Resource exhaustion:** Unified `BodyTransport` enforces `maxBodySize`, single-read coalescing, and stream abort teardown across all runtimes; `LoadShedder` stays isolated in `@nextrush/runtime/server`.
- **Data corruption / loss:** Not applicable (no persistent storage layer).

### 13.2 Residual risk

Residual risk concentrates in subtle adapter behavioral differences during Wave 2–3 engine unification and in unmeasured `workerd` scenarios outside the versioned capability subset (`ADR-0044` Call 4). Both are contained by real-runtime conformance gates on Node, Bun, and Deno and honest `UNMEASURED` disclosure for uncovered `workerd` scenarios.

---

## 14. Security, Privacy and Trust Boundaries

| Boundary / asset | Threat or misuse case | Existing / new control | Verification | Residual concern |
| --- | --- | --- | --- | --- |
| 0-observer route compilation (`ir-verify-fast`) | Authz-before-authn (`IR-INV-08`), stage phase inversion, or unfrozen route metadata slipping past fast compilation when `PlanBuilder` is evicted | Standalone always-on `ir-verify-fast` enforces `IR-INV-01/02/03/04/07/08/09/10/11` and freezes route arrays/metadata with zero `PlanBuilder` import | 17-case FAST vs SEAL differential test + adversarial `IR-INV` tests + mutation check | None once differential test passes |
| Untrusted request bodies (`BodyTransport`) | Memory exhaustion via oversized chunked bodies or concurrent `buffer()` calls with differing limits | Unified `BodyTransport` enforces `maxBodySize`, bounded stream reading (`readStreamBounded`), and lowest-limit coalescing across concurrent reads | Concurrent limit tests + `validate:security-hygiene` (`no-unbounded-request-arraybuffer`) | Must verify parity on Node, Bun, and Deno |
| Response headers (`ResponseState`) | CRLF / header injection or post-commit mutation racing response flush | Single `ResponseState` enforces `assertHeaderSafe`, bodyless status rules, and post-commit immutability | Runtime header-safety tests + conformance suite | None |
| Proxy trust (`@nextrush/runtime/core`) | Spoofed `X-Forwarded-For` / `X-Forwarded-Proto` when `proxy` is misconfigured | Opt-in typed `ProxyTrust` (`ADR-0018`) preserved with default `false` | Existing proxy-trust test suite | None |
| Post-`close()` application state (`NR_APP_CLOSED`) | Stale closed app silently re-booting without security extensions or `onClose` hooks (`ADR-0044` `E-06`) | Default `close()` marks app permanently closed and rejects subsequent `ready()` with `NR_APP_CLOSED`; opt-in `createRestartableApp()` preserves full baseline rollback guards | Lifecycle security & reboot tests | None — improves security posture over `v2` |
| Global `Symbol.for` registry (`STREAM_SINK_KEY`) | Unauthorized global symbol proliferation | Reuses existing allowlisted `STREAM_SINK_KEY` in `packages/stream/src/symbols.ts` | `pnpm validate:v5-invariants` (`symbol-for-owner`) + `pnpm security:codeql` | None |

- **Sensitive data:** Error responses (`NR_APP_CLOSED`, `NR_IR_INVARIANT_VIOLATION`, `504` timeout) use structured `NextRushError` envelopes without leaking stack traces or internal file paths in production.
- **Trust assumptions:** Adapter contexts are trusted to attach `STREAM_SINK_KEY`; request headers, URLs, and bodies remain untrusted until validated by `ResponseState`, `BodyTransport`, and `ProxyTrust`.
- **Least privilege:** Edge bundles no longer import server process/signal code (`@nextrush/runtime/server`); Node bundles no longer import Web Fetch context code (`@nextrush/runtime/web`).
- **Supply-chain / dependency impact:** Zero new third-party dependencies and zero new npm packages.

---

## 15. Observability and Operational Readiness

| Signal / diagnostic | What it tells us | Source / owner | Alert or review condition | Privacy / cardinality guard |
| --- | --- | --- | --- | --- |
| `NextRushError` (`code: 'NR_APP_CLOSED'`) | Caller attempted to `ready()` a permanently closed default `Application` | `@nextrush/core` | Any occurrence in production indicates lifecycle misuse; actionable `fix` points to creating a new app or using `@nextrush/core/restartable` | Constant error code, no request PII |
| `NextRushError` (`code: 'NR_IR_INVARIANT_VIOLATION'`) | Route compilation violated `IR-INV-01..11` in `ir-verify-fast` or `PlanBuilder` | `@nextrush/core` | Fail-closed at boot; never masked | Route pattern & invariant ID only |
| `settleDispatch` `504` timeout & telemetry finalization | Request exceeded deadline or aborted mid-flight | `@nextrush/runtime/core` | Consistent status code and telemetry carrier finalization across all adapters | Bounded status/route labels; no header/body secrets |
| `esbuild --metafile` bundle-gate JSON (`nextrush.bundle-gate.v1`) | Byte size and zero-bleed module inclusion per target | `scripts/validate-bundle-size.ts` | CI fails on any non-zero forbidden module import or ceiling breach | Build-time artifact only |

- **Health / readiness impact:** `Application.close()` continues to transition through draining (`FLAG_DRAINING`) cleanly before terminal closure; `LoadShedder` and `GracefulShutdown` remain intact in `@nextrush/runtime/server`.
- **Debuggability:** Explicit subpath boundaries make bundle attribution and stack traces immediately attributable to `runtime/core`, `runtime/server`, `runtime/web`, `stream`, `core`, or `core/compiler`.
- **Operational owner:** Runtime, core, and adapters maintainers.
- **Release monitoring window:** Verified locally across full conformance and bundle gates prior to `v5.0.0` publish.
- **Telemetry cost / noise:** Plain apps without telemetry or observers bundle `0 B` of `telemetry-envelope` and `PlanBuilder`.

---

## 16. Anti-pattern and Design-quality Review

| Anti-pattern / design smell | Relevant? | Assessment | Why it matters here | Mitigation / evidence |
| --- | --- | --- | --- | --- |
| Premature abstraction / speculative generality | Yes | Avoided | Every subpath split and engine consolidation eliminates concrete measured bloat or duplication (`E-01`–`E-04`); speculative Wave 4 trie work is explicitly deferred to a spike (§8.4) | `E-01`–`E-04`, §8.4 |
| Unbounded cache, queue, buffer or resource | Yes | Avoided | `BodyTransport` enforces `maxBodySize`, `DeadlineScheduler` enforces capacity bounds, and terminal `close()` releases all teardown registrations | `REQ-02`, `REQ-06` |
| Unnecessary allocation, copying or conversion | Yes | Avoided | Eliminates dual header bags (`WebContextBase`, Deno 252-LOC override) and default router snapshot copies | Unified `ResponseState` & terminal `close()` |
| Poor algorithm or unsuitable data structure | No | N/A | Trie algorithm changes are intentionally deferred to Spike A (§8.4); `ir-verify-fast` is linear `O(R·S)` | §8.4, §10.1 |
| Excessive coupling / circular dependency | Yes | Avoided | Breaks `core -> runtime`, `core -> stream`, `core -> schema` (root), and `nextrush root -> adapter-node` couplings while keeping `@nextrush/testing -> runtime/web` acyclic (`E-08`) | `scripts/validate-architecture-boundaries.ts` |
| Hidden side effects / unclear ownership | Yes | Avoided | Eliminates hidden dynamic `import('@nextrush/stream')` loaders and silent post-`close()` `app.fetch()` reboots (`ADR-0044` `E-06`) | Pure `@nextrush/stream` functions + `NR_APP_CLOSED` |
| Over-generalised configuration or public API | Yes | Avoided | Flat, single-purpose entrypoints (`nextrush/node`, `nextrush/serve`, `nextrush/fetch`, `stream`/`sse`/`ndjson`) instead of boolean mode flags | §8.3 |
| Runtime-specific leakage / portability trap | Yes | Avoided | Node cannot pull `/web`; Edge cannot pull `/server`; L0–L2 stay `0` `node:*` | `validate:bundle-size` + `validate:v5-invariants` |
| Unobservable failure / unsafe retry | Yes | Avoided | Post-`close()` reuse fails fast with structured `NR_APP_CLOSED` instead of silently booting without extensions | `REQ-06`, §14 |

### 16.1 Accepted design smells or compromises

- **Concern:** Removing `app.fetch` slightly increases boilerplate for Fetch-native one-liners (`toFetchHandler(app)` instead of `app.fetch`), and switching to standalone `stream(ctx, fn)` requires an explicit import from `@nextrush/stream`.
- **Why accepted:** Both are required to physically sever `@nextrush/core`'s static and dynamic edges to `@nextrush/runtime/web` and `@nextrush/stream` so bundlers guarantee `0 B` overhead for non-Fetch and non-streaming apps.
- **Containment:** First-class `nextrush/fetch` (`toFetchHandler`), `@nextrush/testing` (`testRequest`), concise copy-paste docs, and actionable AX error remediation.
- **Owner and removal trigger:** Core & DX maintainer; revisit only if TC39/bundler tooling or a major framework redesign allows zero-cost lazy capability attachment without single-file bundler retention.

---

## 17. QA, Verification and Adoption Criteria

### 17.1 Decision-to-verification traceability

| Requirement / risk ID | Verification method | Expected result / pass condition | Evidence location | Status |
| --- | --- | --- | --- | --- |
| `REQ-01` | `scripts/validate-bundle-size.ts` (`esbuild --metafile`) + `scripts/validate-architecture-boundaries.ts` | `0 B` `/web` in Node bundle; `0 B` `/server` in Edge bundle; no `@nextrush/runtime` root barrel | `scripts/validate-bundle-size.ts`, `scripts/validate-architecture-boundaries.ts` | ⬜ Not started |
| `REQ-02` | Shared runtime tests + real Node, Bun, and Deno conformance suites | Identical `504` timeout, mid-flight abort, post-commit immutability, and concurrent body-limit behavior | `packages/runtime/src/__tests__/`, `packages/adapters/conformance/` | ⬜ Not started |
| `REQ-03` | `packages/core/package.json` audit + `validate:architecture-boundaries` + `esbuild --metafile` | Zero `@nextrush/runtime` / `@nextrush/stream` deps in `@nextrush/core`; `toFetchHandler(app)` and `testRequest(app)` green | `packages/core/`, `packages/testing/` | ⬜ Not started |
| `REQ-04` | `pnpm validate:package-exports` + `pnpm verify:release-state` + `esbuild --metafile` | `nextrush` root has `0 B` `@nextrush/adapter-node`; `nextrush/{node,serve,fetch}` resolve cleanly; `.changeset/config.json` unchanged (8 fixed + 39 independent) | `packages/nextrush/package.json`, `.changeset/config.json` | ⬜ Not started |
| `REQ-05` | `esbuild --metafile` + cross-runtime streaming/abort tests | `0 B` `@nextrush/stream` in plain JSON app; ordered byte/SSE/NDJSON delivery & abort cleanup on Node, Bun, Deno | `packages/stream/`, `packages/adapters/conformance/` | ⬜ Not started |
| `REQ-06` | Lifecycle & reboot test suites | Default `close()` executes full teardown DAG and rejects subsequent `ready()` with `NR_APP_CLOSED`; `createRestartableApp()` passes 3+ reboot cycles | `packages/core/src/__tests__/` | ⬜ Not started |
| `REQ-07` | 17-case FAST vs SEAL differential test + mutation-revert check + `esbuild --metafile` | `0 B` `PlanBuilder`, `telemetry-envelope`, `inline-contract`, `@nextrush/schema` in plain `createApp()`; `IR-INV-01..11` still fail closed | `packages/core/src/__tests__/`, `scripts/validate-bundle-size.ts` | ⬜ Not started |

### 17.2 Required regression and compatibility guards

- `scripts/validate-bundle-size.ts` metafile assertions failing CI on any non-zero import of `@nextrush/runtime/web` in Node, `@nextrush/runtime/server` in Edge, `@nextrush/stream` in Hello World, or `PlanBuilder`/`@nextrush/schema` in plain `@nextrush/core`, plus the `cold.n1000 <= 12 ms` cold-start gate on Node and Bun.
- `scripts/validate-architecture-boundaries.ts` forbidding `@nextrush/core` from depending on `@nextrush/runtime` or `@nextrush/stream`, forbidding `@nextrush/adapter-node` from importing `@nextrush/runtime/web`, and forbidding `@nextrush/adapter-edge` from importing `@nextrush/runtime/server`.
- 17-case FAST vs SEAL IR differential test suite with mutation-verified `IR-INV-01..11` checks.
- Real-runtime conformance suites across Node, Bun, and Deno, plus `pnpm security:codeql` (`0` alerts).

### 17.3 Adoption / completion criteria

1. `@nextrush/runtime` is split into `./core`, `./server`, and `./web` with unified `ResponseState`, `settleDispatch`, and `BodyTransport`, retiring the monolithic root barrel.
2. `app.fetch` / `app.request` are removed from `@nextrush/core` (`toFetchHandler(app)` in `@nextrush/runtime/web` & `nextrush/fetch`; `testRequest(app)` in `@nextrush/testing`), and `nextrush` root is decoupled from `@nextrush/adapter-node` via `nextrush/node`, `nextrush/serve`, and `nextrush/fetch`.
3. Standalone pure `stream(ctx, fn)`, `sse(ctx, fn)`, and `ndjson(ctx, fn)` ship in `@nextrush/stream`, removing `loadCoreStreams()` and all dynamic `@nextrush/stream` loaders from `@nextrush/core`, adapters, and `@nextrush/ax`.
4. Default `Application` is immutable after `close()` (`NR_APP_CLOSED`), opt-in `createRestartableApp()` ships in `@nextrush/core/restartable`, and `PlanBuilder`/`telemetry-envelope`/`inline-contract`/`@nextrush/schema` are evicted from default `@nextrush/core` behind `@nextrush/core/compiler` with an always-on `ir-verify-fast` safety floor.
5. Cross-runtime bundle isolation and v5 budget ceilings are locked in `scripts/validate-bundle-size.ts` while preserving Option 1 (`47` public packages, `.changeset/config.json` unchanged).
6. Real-runtime conformance (Node, Bun, Deno; `workerd` gaps disclosed honestly) and `pnpm security:codeql` (`0` alerts) pass after Wave 2–3 landing.

### 17.4 Verification commands and environment

```sh
pnpm build
pnpm typecheck
pnpm lint
pnpm validate:architecture-boundaries
pnpm validate:bundle-size
pnpm validate:package-exports
pnpm validate:v5-invariants
pnpm validate:security-hygiene
pnpm validate:doc-links
pnpm verify:release-state
pnpm test:scripts
pnpm security:codeql
```

- **Environment:** Linux workspace with Node `>= 24`, `pnpm@12.30.1`, plus live Bun and Deno binaries for real-runtime adapter conformance.
- **Expected result:** Exit code `0` across all validators, builds, raw typechecks, unit/property/conformance tests, and `0` CodeQL alerts once Wave 2–3 lands.
- **Evidence owner:** Wave 2–3 implementers and independent Wave Judge.

---

## 18. Agent Experience (AX) and Developer Experience (DX)

### 18.1 AX assessment

| AX dimension | Decision impact | Required support / contract | How it is verified |
| --- | --- | --- | --- |
| Discoverability | Explicit subpaths (`nextrush/node`, `nextrush/serve`, `nextrush/fetch`, `@nextrush/runtime/{core,server,web}`, `@nextrush/core/{compiler,restartable}`, `@nextrush/stream`) make every capability self-locating | Updated `package.json` `exports`, `agent-manifest.json`, `README.md`, and `docs/adr/INDEX.md` | `pnpm validate:package-exports && pnpm artifacts:ax:check && pnpm validate:doc-links` |
| Understandability | Eliminates hidden runtime magic (`app.fetch` lazy boot, dynamic `loadCoreStreams()`, silent post-`close()` reboots) | Clear one-path docs and explicit runtime ownership table (§9.3) | `pnpm docs:sync:check` + docs review |
| Actionability | Flat, typed entrypoints (`toFetchHandler(app)`, `testRequest(app)`, `stream`/`sse`/`ndjson`, `createRestartableApp()`) give agents one unambiguous import per task | Strict TypeScript `.d.ts` exports and per-package surface tests | `pnpm typecheck` + `public-surface.test.ts` |
| Observability | Structured `NR_APP_CLOSED` and `NR_IR_INVARIANT_VIOLATION` errors carry machine-readable codes and one-shot `fix` hints; `validate:bundle-size --json` emits `nextrush.bundle-gate.v1` | `NextRushError` envelopes (`validate:ax-errors`) | `pnpm validate:ax-errors` + unit tests |
| Verifiability | Mechanical `esbuild --metafile` zero-bleed checks and 17-case FAST vs SEAL differential tests prove invariants without hand-auditing | CI validator scripts and `scripts/__tests__/` | `pnpm test:scripts && pnpm validate:bundle-size` |
| Security | Always-on `ir-verify-fast` and terminal `close()` prevent silent security downgrades on lean bundles | Adversarial `IR-INV` + `NR_APP_CLOSED` + `BodyTransport` tests | Core & runtime security suites + `pnpm security:codeql` |
| Recoverability | Terminal `close()` prevents half-closed apps from serving traffic; Option 1 topology keeps Wave 2 changes cleanly revertible | Explicit `NR_APP_CLOSED` error + isolated Wave 2–3 commits | Lifecycle failure-injection tests |

### 18.2 Human developer experience

- **Discoverability and learning:** One obvious golden path per environment — `nextrush/node` (or `nextrush/serve`) for Node servers, `nextrush/fetch` (`toFetchHandler(app)`) for Web/Edge fetch runtimes, `@nextrush/testing` (`testRequest(app)`) for tests, and `@nextrush/stream` (`stream`, `sse`, `ndjson`) when streaming.
- **Consistency:** Mirrors existing NextRush subpath conventions (`nextrush/class`, `nextrush/nextjs`, `nextrush/ax`, `@nextrush/core/manifest`, `@nextrush/stage/meta`).
- **Error experience:** `NR_APP_CLOSED` explains that the default `Application` cannot be restarted after `close()` and names both fixes (create a new instance or opt into `createRestartableApp()` from `@nextrush/core/restartable`).
- **Migration effort:** Mechanical import updates documented in §11.3; zero changes needed for ordinary JSON route handlers.
- **Documentation / examples:** Update `packages/{core,runtime,stream,nextrush,testing}/README.md`, `ARCHITECTURE.md`, `packages/create-nextrush/src/templates/`, and `apps/website/content/docs/` in Wave 2.

### 18.3 Safe agent workflow

- **Read before change:** `ADR-0048`, `ADR-0044` (`v3`), `ADR-0046`, `ADR-0047`, and `openspec/changes/v5-wave2-4-runtime-split-native-adapters-and-single-trie/`.
- **Allowed actions:** Local TDD implementation (`RED -> GREEN -> REFACTOR -> ATTACK`), caller migration, local conformance runs, and local validators/CodeQL.
- **Approval boundaries:** Maintainer approval is required to transition `ADR-0048` from `Proposed` to `Accepted`, merge Wave 2 breaking changes, or push/publish packages.
- **Verification and handoff:** Report exact commands, actual exit statuses, `esbuild --metafile` zero-bleed counts, real-runtime conformance results, and any `UNMEASURED` runtimes.

---

## 19. Implementation Handoff and Rollout

### 19.1 Ownership and affected artifacts

| Area | Required action | Owner | Tracking reference |
| --- | --- | --- | --- |
| Source / packages | Implement `@nextrush/runtime/{core,server,web}` split, unified engines, `toFetchHandler`/`testRequest`, `nextrush/{node,serve,fetch}`, pure `@nextrush/stream`, terminal `close()` + `@nextrush/core/restartable`, and `@nextrush/core/compiler` eviction + `ir-verify-fast` | Runtime, core, streaming, and adapters maintainers | `openspec/changes/v5-wave2-4-runtime-split-native-adapters-and-single-trie/` |
| Tests / CI | Add `esbuild --metafile` zero-bleed assertions, boundary rules, 17-case FAST vs SEAL differential tests, `NR_APP_CLOSED` tests, and live multi-runtime conformance runs | Maintainer | `scripts/validate-bundle-size.ts`, `scripts/validate-architecture-boundaries.ts` |
| OpenSpec | Sync modified requirements into `openspec/specs/{runtime-adapter-contract,core-middleware,web-adapters,node-adapter,performance-gate}/` upon archive | Maintainer | `openspec/changes/v5-wave2-4-runtime-split-native-adapters-and-single-trie/` |
| README / ARCHITECTURE | Update affected package READMEs, `ARCHITECTURE.md`, `create-nextrush` templates, and docs site guides | Docs & DX maintainer | `pnpm docs:sync:check && pnpm validate:doc-links` |
| Release / migration | Add v5 migration guide entries and coordinated pre-v5 changeset (leaving `.changeset/config.json` unchanged) | Release maintainer | `.changeset/` |
| ADR index / related records | Register `ADR-0048` under `runtime-adapters` and record `ADR-0044` `v3` amendment/reconciliation | Governance maintainer | `docs/adr/INDEX.md`, `docs/adr/governance/ADR-0044-v5-hardened-product-call-register.md` |

### 19.2 Rollout and adoption strategy

Staged wave rollout on the v5 integration branch behind explicit independent judge gates:
1. **Governance lock (Task 1.1):** Draft and approve `ADR-0044` `v3` and `ADR-0048` before mutating public contracts.
2. **Disposable proof (`spike/v5-slimcore-proof`):** Prove Wave 4 Spike A and Spike B independently before touching production router/dispatch.
3. **Wave 2:** Land `@nextrush/runtime` 3-subpath split, unified engines, pure `@nextrush/stream`, `toFetchHandler`/`testRequest`, `nextrush/{node,serve,fetch}`, terminal `close()` + `@nextrush/core/restartable`, and cold `@nextrush/core/compiler` eviction; pass Wave 2 Judge Gate.
4. **Wave 3:** Land native adapter unlocks on top of the new subpaths and verify live Node, Bun, and Deno conformance; pass Wave 3 Judge Gate.
5. **Wave 4:** Promote Spike A/B only if all spike gates passed, then lock final CI bundle ceilings and run full `pnpm verify` + `pnpm security:codeql`.

### 19.3 Rollback / recovery

Because Option 1 preserves all 47 packages and `.changeset/config.json`, Wave 2–3 commits can be reverted cleanly prior to `v5.0.0` publication without package-registry or npm deprecation fallout. Post-`v5.0.0` GA, reverting removed root exports would require an additive compatibility minor or major revision via a new ADR.

---

## 20. Review Triggers and Revisit Conditions

| Revisit trigger | Signal / threshold | Review owner | Possible response |
| --- | --- | --- | --- |
| Post-Wave-2 `esbuild --metafile` shows residual non-zero leakage or misses bundle ceilings | Any forbidden subpath/stream/compiler module `> 0 B`, or minimal bundles exceed target ceilings after Wave 4 | Runtime & core maintainers | Tighten module seams or audit transitive imports before v5 GA |
| Unified `ResponseState` or `settleDispatch` regresses real-runtime latency beyond benchmark noise | Paired Node/Bun dev-check shows reproducible regression above spread | Runtime maintainer | Optimize shared hot path without re-introducing duplicated adapter engines |
| Verified production demand for default in-process `Application` reboot | Multiple real-world consumer issues where `@nextrush/core/restartable` is insufficient | Core maintainer | Re-evaluate via a new ADR |
| Runtime ecosystem drops or materially alters Web Fetch / Streams primitives | Major Node/Bun/Deno/`workerd` breaking platform shift | Adapters maintainer | Amend affected subpath contract via new ADR |

- **Next review date:** N/A — event-driven review (re-evaluated at Wave 2 Judge Gate and pre-v5.0.0 GA).
- **Decision expiry:** None.

---

## 21. Related Decisions and References

### 21.1 Related records

- **Governing RFC:** None (evolves [`docs/RFC/runtime-adapters/013-adapter-contract.md`](../../RFC/runtime-adapters/013-adapter-contract.md), [`docs/RFC/runtime-adapters/040-resource-budgets-and-request-path-footprint.md`](../../RFC/runtime-adapters/040-resource-budgets-and-request-path-footprint.md), [`docs/RFC/runtime-adapters/041-recorded-response-model.md`](../../RFC/runtime-adapters/041-recorded-response-model.md), and [`docs/RFC/framework-composition/060-ir-platform-lock.md`](../../RFC/framework-composition/060-ir-platform-lock.md))
- **OpenSpec change / capability:** `openspec/changes/v5-wave2-4-runtime-split-native-adapters-and-single-trie/` (`runtime-adapter-contract`, `core-middleware`, `web-adapters`, `node-adapter`, `performance-gate`)
- **Related ADRs:**
  - [`ADR-0044`](../governance/ADR-0044-v5-hardened-product-call-register.md) — amended (`v3` Call 1 immutable-after-boot default) and reconciled (`v3` Call 3 `nextrush/{node,serve,fetch}` subpaths while keeping 8 fixed + 39 independent trains)
  - [`ADR-0046`](../package-governance/ADR-0046-pure-type-only-types-package-and-domain-split.md) — foundation L0/L1 topology and Option 1 47-package invariant preserved by this decision
  - [`ADR-0047`](../framework-composition/ADR-0047-monotone-plan-builder-and-frozen-manifest.md) — monotone `PlanBuilder` and `@nextrush/core/manifest` preserved behind `@nextrush/core/compiler`
  - [`ADR-0010`](ADR-0010-cross-runtime-parity-hardening.md), [`ADR-0012`](../class-runtime/ADR-0012-bounded-teardown-lifecycle.md), [`ADR-0030`](ADR-0030-recorded-outgoing-response.md), [`ADR-0034`](ADR-0034-json-media-type-and-response-construction.md), [`ADR-0035`](ADR-0035-shared-request-deadline.md), [`ADR-0038`](ADR-0038-handler-return-settlement.md) — runtime, teardown, response, deadline, and settlement invariants preserved across unification

### 21.2 Implementation evidence

- **Source (baseline `3ccd67f0`):** `packages/runtime/package.json`, `packages/runtime/src/index.ts`, `packages/core/package.json`, `packages/core/src/index.ts`, `packages/core/src/application.ts`, `packages/core/src/application-boot.ts`, `packages/core/src/compiler/compile-app.ts`, `packages/core/src/compiler/index.ts`, `packages/core/src/compiler/inline-contract.ts`, `packages/stream/package.json`, `packages/stream/src/index.ts`, `packages/nextrush/package.json`, `packages/nextrush/src/index.ts`, `packages/testing/package.json`, `.changeset/config.json`
- **Validators & gates:** `scripts/validate-bundle-size.ts`, `scripts/validate-architecture-boundaries.ts`, `scripts/validate-v5-invariants.ts`, `scripts/verify-doc-links.ts`
- **Benchmarks / profiles:** Pending Wave 2–4 execution (current status: `Not started`)
- **Public documentation:** Pending Wave 2 updates to package READMEs, `ARCHITECTURE.md`, and docs site

---

## 22. Decision Record Checklist

### Decision quality

- [x] One coherent, independently meaningful decision is recorded.
- [x] The title states the decision, not just the problem.
- [x] Context describes the facts, trigger, current state and constraints.
- [x] Scope, affected capabilities and explicitly unaffected areas are clear.
- [x] Decision drivers and hard constraints are prioritised.
- [x] Evidence, assumptions, inferences and unknowns are distinguished.
- [x] Realistic alternatives and the status quo were considered.
- [x] The thinking matrix explains the decisive trade-offs without false precision.
- [x] The selected decision is direct, specific and actionable.
- [x] Positive, negative and neutral consequences are recorded honestly.

### Engineering quality

- [x] Architecture boundaries, ownership and invariants are clear.
- [x] Algorithm, complexity, memory and runtime implications were assessed when relevant.
- [x] Backward compatibility and legacy behaviour were explicitly assessed.
- [x] Deprecation, migration, upgrade, downgrade and rollback paths are clear where relevant.
- [x] Security, trust boundaries, failure modes and recovery were assessed.
- [x] Observability and operational ownership are sufficient for the change.
- [x] Relevant anti-patterns were reviewed; accepted smells have owners and mitigations.
- [x] QA criteria map requirements and risks to reproducible evidence.
- [x] AX and DX impact is assessed with concrete support and verification.

### Governance and discoverability

- [x] Correct next global ADR ID (`ADR-0048`) was checked against the current index.
- [x] Primary Group (`runtime-adapters`) is valid in the ADR index group registry.
- [ ] Decision owner and actual deciders have granted final approval (`Proposed` — awaiting maintainer sign-off before Wave 2 merges).
- [x] Governing RFC exception is explicitly justified (pre-v5 OpenSpec consolidation evolving RFC-013, RFC-040, RFC-041, RFC-060).
- [x] Related ADRs, specs, source, tests and reports are linked.
- [x] Adoption progress matches the criteria in §17 (`0 / 6`, `0%`, 20-cell bar).
- [x] ADR index entry is added under the correct group (`runtime-adapters`).
- [x] All relative links, headings, Mermaid diagrams and Markdown render correctly.
- [x] All guidance comments, placeholders and author notes are removed.
- [x] Accepted decisions will remain immutable; future reversal will use a new ADR.
