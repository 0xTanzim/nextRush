# RFC-059: Native Pipeline Segment Model, Required Router Compile Contract & Minimal IR Pass Manager

| Field | Value |
|---|---|
| **RFC ID** | `RFC-059` |
| **Template version** | `vNext` |
| **Status** | `In Review` |
| **Profile** | `High-impact` |
| **Created** | `2026-12-16` |
| **Last updated** | `2026-12-16` |
| **Author(s)** | `NextRush maintainers` |
| **Proposal owner** | `Maintainer — core/router/runtime` |
| **Decision owner** | `Project maintainer` |
| **Reviewers** | `Core, router, runtime, AX, and telemetry reviewers` |
| **Group** | `Framework composition` |
| **Affected packages** | `@nextrush/types`, `@nextrush/core`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/telemetry`, `@nextrush/openapi`, `@nextrush/class`, `nextrush` |
| **Change type** | `Architecture` |
| **Compatibility impact** | `Breaking` (v5 zero-legacy major changes under `4A -> 4D` release freeze) |
| **Implementation status** | `In progress (Phase 4A active)` |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related** | `RFC-057, RFC-058` |

**Profile rationale:** High-impact — replaces boot-time mount-guard splicing across `@nextrush/core`, enforces a breaking `Router` compile contract in `@nextrush/types`, deletes legacy runtime symbols (`ROUTER_DIRECT_DISPATCH`, `Application.syncDispatchSafe`, `structural-matcher.ts`), and establishes the unified Phase 4A–4D pass-manager and v5 cleanup architecture.

---

## Progress Tracker

**Work progress:** `[███░░░░░░░░░░░░░░░░░]` **15% — Milestone M-4A in progress (`feat/phase4a-native-pipeline`)**
**RFC status:** `In Review` · **Implementation:** `In progress (Phase 4A)` · **Updated:** `2026-12-16`
**Current focus:** `M-4A`: Native `PipelineSegment[]`, required `Router` compile contract, boot mount-guard deletion, `CompiledApp.syncDispatchSafe`
**Blockers:** `None`

---

## 0. Revision History

- **v0.1 — `2026-12-16`**: Initial Phase 4 unified RFC authored at `origin/main` `88794f36` (following merged Phases 1–3: PR #116, PR #117, PR #121). Defines Phase 4A–4D milestones under a single release freeze before cutting `v5.0.0`.

---

## 1. Summary (TL;DR)

At `origin/main` `88794f36`, NextRush request execution already runs through one `CompiledDispatchPlan` (`@nextrush/types/executor`), yet application construction, boot, diagnostics, and secondary consumers retain four classes of Phase 0–3 bridge debt (`Observed` at `88794f36`):

1. **Boot-time guard splicing & reverse-engineering (`application-boot.ts`, `compile-app.ts`):** `finalizeApplicationBoot()` creates synthetic `createMountGuard()` closures tagged with `MOUNT_GUARD_OWNERSHIP_KEY` and `Symbol.for('nr.mountGuardPrefix')`, splices them alongside `_rootRoutesMiddleware` into `middlewareStack`, and `compileApp()` scans `middlewareStack` with `guards.includes(mw)` to reconstruct ordering that `Application` already knew at registration time.
2. **Duplicate fallback matcher (`structural-matcher.ts`, `405 L`):** Maintained exclusively for custom `Router` objects lacking `compileRoutes()` / `compileMatcher()` (`Observed`: zero non-test implementers across `packages/*/src`).
3. **Ad-hoc pass/observer hooks & parallel AX pipelines (`Phase 4B`):** Telemetry still communicates via `nr.telemetry*` symbols (`telemetry-envelope.ts` / `telemetry`), IR structural invariants are unverified, `middleware-trace.ts` duplicates traced composition outside IR, and `computeModelHash` runs eagerly on boot.
4. **Consumer & v5 deprecation debt (`Phase 4C–4D`):** Constrained/wildcard OpenAPI formatting, `@nextrush/class` settler unification, duplicate internal helpers/symbols, `RouteMatch.executor`, and seven `@deprecated` shims remain open.

This RFC consolidates Phase 4 (`4A -> 4D`) under one coherent architectural design and one v5 release freeze (`v5.0.0` emitted only after `4D` completes).

---

## 1a. Terminology

| Term | Definition in this RFC | Existing project meaning changed? |
|---|---|---|
| `PipelineSegment` | Discriminated union (`stage \| baked-mount \| unbaked-mount \| root \| error-marker`) recorded inside `@nextrush/core` during registration and boot | Yes — replaces `_mountGuardSpecs`, `_mountGuardMiddlewareS`, `_rootRoutesMiddleware`, and `_rm = 1` |
| `unbaked-mount` | Segment for `app.route(prefix, child)` when `optionsDiffer` (`parent.prefix !== ''` or differing `caseSensitive`/`strict`/`decode`), retaining `route-mount.ts` prefix isolation without `_rm = 1` | Clarifies existing behavior explicitly |
| `PASS_REGISTRY` | Deterministic ordered IR compilation pass table (`4B`) replacing ad-hoc symbol compiler hooks | New (`4B`) |
| `verifyIR` | Dev/test structural verifier (`INV-01`..`INV-06`) checking compiled IR integrity (`4B`) | New (`4B`) |

---

## 2. Decision Summary

### 2.1 Decision requested

- **Proposed direction:** Execute Phase 4 in four strictly ordered slices (`4A -> 4B -> 4C -> 4D`) under a release freeze (`major` changesets recorded cleanly, single `v5.0.0` release after `4D`).
- **Breaking change:** Yes — v5 clean major break (no temporary compatibility shims).
- **Primary 4A breakages:** Promote `Router.compileRoutes()` and `Router.compileMatcher()` to required members; remove `ROUTER_DIRECT_DISPATCH`; remove `Application.syncDispatchSafe` in favor of `CompiledApp.syncDispatchSafe`; fail closed with `NR_CORE_UNCOMPILABLE_ROUTER` on non-conforming router objects.

### 2.2 Decision outcome

- **Outcome:** `In Review — Phase 4A implementation active on feat/phase4a-native-pipeline`
- **Decision owner:** `Project maintainer`
- **Decision date:** `2026-12-16`

---

## 2a. Decision Drivers

1. **Zero semantic or security regressions** — Interleaved auth guards (`RB-03`), option-differing child mounts, dot-segment `400` traversal defense, and rollback atomicity are hard correctness/security gates.
2. **Eliminate dual models & legacy shims** — One pipeline model (`PipelineSegment[]`), one router contract (`compileRoutes`/`compileMatcher`), and zero deleted-code shims during `4A -> 4D`.
3. **Zero leaf bundle bloat** — Keep `PipelineSegment` internal to `@nextrush/core`; `di-leaf` and `router-leaf` incur `0 B` growth while `edge-core-router` and `node-root` shrink measurably.
4. **Full Web-standards & multi-runtime portability** — Zero `node:*` / runtime globals in `types`, `router`, `core`; verified across Node, Bun, Deno, and Cloudflare `workerd`.

---

## 3. Problem & Motivation

### 3.1 Current state (`origin/main` `88794f36`)

- `packages/core/src/application-boot.ts` splices synthetic `createMountGuard` closures and `_rootRoutesMiddleware` into `middlewareStack`, then `rollbackFailedBoot()` uses `dropRootIfUnmounted()` splice checks.
- `packages/core/src/compiler/compile-app.ts` scans `middlewareStack` via `buildGlobalStackModel()` (`guards.includes(mw)`), retains `isDirectRouterMiddleware()` / `compileUnbakedFallback()`, and imports `structural-matcher.ts` (`405 L`).
- `packages/types/src/dispatch-marker.ts` exports `ROUTER_DIRECT_DISPATCH` solely for legacy root middleware tagging in `router/dispatch.ts`, `application-boot.ts`, and `compile-app.ts`.
- `packages/core/src/application.ts` computes `Application.syncDispatchSafe` via `middlewareStack.length === 1 && middlewareStack[0] === _rootRoutesMiddleware`, which `packages/runtime/src/web-runner.ts` reads directly instead of reading compiled plan state.
- `packages/core/src/route-mount.ts` stamps `_rm = 1`, read by a fallback branch in `packages/core/src/ax/model.ts` and `packages/core/src/ax/runtime.ts`.

### 3.2 Problems

- Registration order is discarded during `use()` / `route()`, reconstructed synthetically in `ready()`, and reverse-engineered in `compileApp()`.
- Non-trivial failure modes arise around boot failure rollback, `optionsDiffer` mounts, `app.callback()` pre-boot snapshots, and `CLASS_REBIND_KEY` ordering.
- `405 L` of duplicate fallback matching code (`structural-matcher.ts`) must stay synchronized with `@nextrush/router` while serving zero production consumers.

### 3.3 Why now

With Phases 0–3 landed on `main`, `CompiledDispatchPlan` already executes every route. Deleting the boot splice layer and legacy fallback matcher now cleans the foundation before unifying the pass manager (`4B`), downstream consumers (`4C`), and final v5 removals (`4D`).

### 3.4 Evidence register

- **Baseline 4.0a (`Observed` at `88794f36`, `.playbook-work/phase4-baseline/`):**
  - `router-leaf`: `53,929 B` min / `18,467 B` gzip; `di-leaf`: `40,197 B` min / `12,783 B` gzip; `edge-core-router`: `160,079 B` min / `53,995 B` gzip; `node-root`: `180,070 B` min / `60,427 B` gzip.
  - `validate-parity.js`: exit `0`.
  - Monorepo search (`88794f36`): `0` production callers omit `compileRoutes()` / `compileMatcher()`.

---

## 4. Goals & Non-Goals

### 4.1 Goals and requirements

1. Replace boot mount-guard splicing with first-class `PipelineSegment[]` tracking inside `@nextrush/core` (`Phase 4A`).
2. Require `Router.compileRoutes()` and `Router.compileMatcher()` on `@nextrush/types` `Router`, failing closed with `NR_CORE_UNCOMPILABLE_ROUTER` (`Phase 4A`).
3. Extract `hasUnsafeDotSeg` and `matchingOptionsOf` into `packages/core/src/compiler/router-options.ts` and delete `structural-matcher.ts` (`Phase 4A`).
4. Derive `CompiledApp.syncDispatchSafe` strictly from the compiled plan and delete `Application.syncDispatchSafe` + `ROUTER_DIRECT_DISPATCH` (`Phase 4A`).
5. Preserve 100% interleaved-mount security (`RB-03`) and `optionsDiffer` child-router behavior proven via a golden differential oracle against built `origin/main` `88794f36` (`Phase 4A`).
6. Establish flat `PASS_REGISTRY`, `verifyIR`, IR Trace Pass (`4B`), OpenAPI/`@nextrush/class` consumer upgrades (`4C`), and remaining v5 deprecation cleanup (`4D`).

### 4.2 Non-goals

- Publishing intermediate npm versions between `4A` and `4D` (`v5.0.0` release freeze stays active until `4D`).
- Keeping `@deprecated` backward-compatibility shims for removed internal markers (`ROUTER_DIRECT_DISPATCH`, `Application.syncDispatchSafe`).

### 4.3 Constraints

- Strict inward dependency rule (`@nextrush/types` <- `@nextrush/router` & `@nextrush/core` <- `@nextrush/runtime`).
- Zero native imports in `types`, `router`, `core`.
- Zero `di-leaf` or `router-leaf` bundle growth.

---

## 5. Impact

### 5.1 Affected surface

- **Breaking v5 contracts:** `@nextrush/types` (`Router` requires `compileRoutes`/`compileMatcher`; `ROUTER_DIRECT_DISPATCH` removed), `@nextrush/core` (`Application.syncDispatchSafe` removed; non-conforming routers throw `NR_CORE_UNCOMPILABLE_ROUTER`).
- **Internal updates across workspace packages:** `@nextrush/core`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/core/ax`.

### 5.2 Explicitly not affected

- `@nextrush/di` public API and bundle leaf (`0 B` impact).
- Route handler `(ctx) => Response | unknown` user authoring API and existing `createApp({ router })` / `createRouter()` golden paths.

### 5.3 Documentation impact

- Update `packages/core/ARCHITECTURE.md` to replace guard-splicing/structural-matcher architecture docs with `PipelineSegment[]` and `router-options.ts`.
- Author v5 `major` changeset entries cleanly under the release freeze and record Phase 4 engineering journey chapter (`11-*`).

---

## 6. Proposed Solution (overview)

### 6.1 Problem-to-solution mapping

- Boot mount-guard splicing -> `PipelineSegment[]` (`stage | baked-mount | unbaked-mount | root | error-marker`) + `mount-ownership.ts`.
- Duplicate `structural-matcher.ts` -> extract `router-options.ts` (`~35 L`) + enforce required `Router` compile methods fail-closed (`NR_CORE_UNCOMPILABLE_ROUTER`).
- `Application.syncDispatchSafe` heuristic -> `CompiledApp.syncDispatchSafe = !hasTelemetry && !hasGlobalFallback && !hasPreStages && !hasUnbakedMounts && app.router !== undefined`.

### 6.2 Design overview

Registration (`use`, `route`, `setErrorHandler`) appends typed `PipelineSegment` entries with monotonic `seq` indices. At boot (`finalizeApplicationBoot()`), after invoking `CLASS_REBIND_KEY` (if registered) and validating the root router compile contract, a single `{ kind: 'root', seq }` segment is appended once (truncated cleanly if boot fails). `compileApp()` folds `_segments` through `buildSegmentStackModel(segments, rawRoutes)` and `resolveRoutePreStages()` directly into `CompiledAppIR` and `CompiledDispatchPlan`.

### 6.3 Scope of the proposal

- **M-4A:** Native `PipelineSegment[]`, required `Router` compile contract, `structural-matcher.ts` & boot-guard deletion, `CompiledApp.syncDispatchSafe`.
- **M-4B:** Flat `PASS_REGISTRY`, typed `TelemetryObserver`, `irSchemaVersion`, dev/test `verifyIR`, AX IR Trace Pass (delete `middleware-trace.ts`), lazy `computeModelHash(ir)`.
- **M-4C:** OpenAPI constrained/optional/wildcard path generation, `@nextrush/class` settler alignment & StageIR spike, router trie-walk spike.
- **M-4D:** Residual symbol/helper deduplication, delete `RouteMatch.executor` and all 7 `@deprecated` APIs, lift release freeze for `v5.0.0`.

### 6.4 Solution-space evaluation

Keeping boot guard splicing was rejected because `compileApp()` reverse-engineered `middlewareStack` on every compile while preserving ~650 L of unnecessary runtime/fallback code. Adding temporary shims in 4A was rejected because the `4A -> 4D` release freeze prevents premature publishing and keeps zero dual-path maintenance burden.

---

## 6a. Trade-offs

- Coordinating `@nextrush/types`, `@nextrush/router`, `@nextrush/core`, and `@nextrush/runtime` together in 4A increases single-PR blast radius, mitigated by the golden differential oracle against `88794f36` built dist, existing security/mount test suites, and 4-runtime conformance.
- Retaining `unbaked-mount` segments preserves child routers with differing `caseSensitive`/`strict`/`decode` or parent `prefix` cleanly without inflating `di-leaf` or `router-leaf`.

---

## 7. Architecture

### 7.1 Current architecture (before)

`app.use()` / `app.route()` -> `_mountGuardSpecs` + `middlewareStack` -> `finalizeApplicationBoot()` splices `createMountGuard()` + `_rootRoutesMiddleware` -> `compileApp()` runs `buildGlobalStackModel()` (`guards.includes`) or falls back to `structural-matcher.ts`.

### 7.2 Proposed architecture (after)

`app.use()` / `app.route()` / `app.setErrorHandler()` -> `app._segments: PipelineSegment[]` -> `finalizeApplicationBoot()` invokes `CLASS_REBIND_KEY`, validates root router contract, appends `{ kind: 'root', seq }` -> `compileApp()` runs `buildSegmentStackModel(segments, rawRoutes)` + telemetry IR pass + `router.compileMatcher(ir.routes)` -> `CompiledDispatchPlan` + `CompiledApp.syncDispatchSafe`.

### 7.3 Architecture rationale

Keeping registration intent explicit removes identity-based reverse-engineering, isolates routerless `app.callback()` snapshots cleanly (`_segments.slice()`), and gives failed-boot rollback an O(1) length truncation (`_segments.length = baseline`).

### 7.4 Architecture quality review

No circular dependencies are introduced; `PipelineSegment` remains internal to `@nextrush/core`.

---

## 7a. Architecture Invariants

- **AI-1:** Only `stage` segments increment `Application.middlewareCount`.
- **AI-2:** `rollbackFailedBoot()` truncates `_segments` to the saved baseline length, leaving zero residual `root` or extension-added segments.
- **AI-3:** `CompiledApp.syncDispatchSafe` is `true` iff `!hasTelemetry && !hasGlobalFallback && !hasPreStages && !hasUnbakedMounts && app.router !== undefined`.
- **AI-4:** Every mounted or root `Router` missing `compileRoutes` or `compileMatcher` throws `NextRushError` with `code === 'NR_CORE_UNCOMPILABLE_ROUTER'`.
- **AI-5:** Zero non-test duplicate route matching logic exists in production `packages/*/src` outside `@nextrush/router`.

---

## 8. Detailed Design

### 8.1 Public API / contract

- `@nextrush/types`: `Router.compileRoutes()` and `Router.compileMatcher()` are required methods; `ROUTER_DIRECT_DISPATCH` is removed; `CompiledApp.syncDispatchSafe: boolean` is retained.
- `@nextrush/core`: `Application.syncDispatchSafe` getter is removed; `NR_CORE_UNCOMPILABLE_ROUTER` error code is emitted when passing a non-conforming router.

### 8.2 Internal components and responsibilities

- `packages/core/src/compiler/pipeline-segments.ts`: defines `PipelineSegment` union and `buildSegmentStackModel()`.
- `packages/core/src/compiler/mount-ownership.ts`: owns `assignMountOwnership()` relocated from `application-boot.ts`.
- `packages/core/src/compiler/router-options.ts`: owns `hasUnsafeDotSeg()` and `matchingOptionsOf()` extracted from deleted `structural-matcher.ts`.

### 8.3 Execution / lifecycle flow

- Baked mounts (`!optionsDiffer`) compile into parent router entries guarded by prefix/pattern/ordinal ownership derived from preceding `stage` delta slices.
- Option-differing child mounts (`optionsDiffer`) compile as `{ kind: 'unbaked-mount' }` stages wrapping `route-mount.ts` (stripped of `_rm = 1`) with deterministic 4-exit `ctx.path` restoration (normal return, caught error, rejected promise, next).

### 8.4 Data structures and state ownership

- `Application` owns `_segments: PipelineSegment[]`, `_stageCount: number`, `_hasUnbakedMount: boolean`.
- `saveBootBaselines()` records `_segments.length`; `resetBootStacks()` truncates `_segments.length` cleanly.

### 8.5 Error handling and failure semantics

- Non-conforming routers fail closed with `NextRushError` (`code: 'NR_CORE_UNCOMPILABLE_ROUTER'`) carrying `fix` guidance pointing to `createRouter()` or implementing `compileRoutes()` and `compileMatcher()`.
- Encoded or raw dot-segment traversal paths continue returning `400 Bad Request` via `hasUnsafeDotSeg()` before dispatch.

### 8.6 Edge cases and boundaries

- Multi-prefix mounts `app.route(['/a', '/b'], sub)` and nested sub-routers partition auth guards identically before and after `root`.
- Unbooted routerless `app.callback()` copies `_segments.slice()` so late `app.use()` calls do not leak into earlier callbacks.

### 8.7 Usage examples

Standard `createApp({ router: createRouter() })`, `app.use(...)`, and `app.route(prefix, child)` usage is unchanged (`Verified` pattern preserved).

### 8.8 Resource and performance considerations

- Eliminates boot-time guard closures and `guards.includes()` identity scans.
- `edge-core-router` and `node-root` bundles shrink while `di-leaf` and `router-leaf` stay at baseline (`0 B` growth).

### 8.9 Algorithm and complexity assessment

`buildSegmentStackModel()` runs a single `O(|segments|)` forward pass over registration segments cleanly at compile time, with zero per-request overhead added on hot dispatch.

### 8.10 Architecture and design anti-pattern review

Avoids boolean flag proliferation and implicit `Symbol.for` / `_rm = 1` duck-typing by using a discriminated union (`PipelineSegment`).

### 8.11 Determinism and execution semantics

Pass registration, segment ordering, route ordering, and `syncDispatchSafe` computation are strictly deterministic for a given sequence of calls.

### 8.12 Data consistency and distributed behaviour

Not applicable — single-process request compilation and in-memory IR graph.

---

## 9. Alternatives Considered

### 9.1 Temporary deprecated shims in 4A

Retaining `ROUTER_DIRECT_DISPATCH`, `Application.syncDispatchSafe`, and `structural-matcher.ts` behind deprecation shims until 4D adds dead code and dual-path maintenance with zero release benefit during the `4A -> 4D` freeze.

### 9.2 Status quo / do nothing

Leaves ~650+ L of splice surgery and duplicate matching logic coupled into `compile-app.ts` and `ax/*`, blocking 4B's pass manager and AX IR trace unification.

---

## 10. Rejected Ideas

- Dropping support for `optionsDiffer` child routers in `app.route()` (rejected: breaks valid composition when parent/child use different `caseSensitive`, `strict`, or `decode` settings).
- Keeping inline duplicate reference matcher code inside `packages/router/src/` (rejected: test-only reference matchers belong strictly under `__tests__/_shared/`).

---

## 11. Risks & Mitigations

### 11.1 Failure analysis

- **FM-1 Interleaved-mount auth bypass:** Guarded by golden differential oracle against `origin/main` `88794f36` built dist + `interleaved-mount-security.test.ts`.
- **FM-2 Broken `optionsDiffer` child mount:** Guarded by explicit `unbaked-mount` segments + differential parity & `mount-state-scope.test.ts`.
- **FM-3 Stale boot segments after failed boot retry:** Guarded by baseline length truncation + `lifecycle-reboot.test.ts`.
- **FM-4 Wrong `CompiledApp.syncDispatchSafe`:** Guarded by boolean invariant derivation + `callback-sync-fastpath.test.ts` + 4-runtime conformance.
- **FM-5 Dot-segment traversal regression:** Guarded by extracted `router-options.ts` + traversal unit/adversarial tests.
- **FM-6 Routerless snapshot or `CLASS_REBIND_KEY` drift:** Guarded by `_segments.slice()` snapshot + pre-root `CLASS_REBIND_KEY` ordering tests.

---

## 12. Backward Compatibility & Migration

### 12.1 Compatibility assessment

Breaking change for v5: custom mock routers in user/test code omitting `compileRoutes()` / `compileMatcher()`, direct imports of `ROUTER_DIRECT_DISPATCH`, or direct reads of `app.syncDispatchSafe`.

### 12.2 Legacy and deprecated behaviour

In 4A: `ROUTER_DIRECT_DISPATCH`, `Application.syncDispatchSafe`, `createMountGuard()`, `_rootRoutesMiddleware`, `dropRootIfUnmounted()`, `_rm = 1`, `compileUnbakedFallback()`, and `structural-matcher.ts` are removed directly. Remaining v5 `@deprecated` surfaces wait until 4D.

### 12.3 Compatibility strategy

Use standard `createRouter()` (`@nextrush/router`) or implement `compileRoutes()` and `compileMatcher()`, read `compiled.syncDispatchSafe` from `app.compile()`, and inspect `v5` changesets/migration docs.

### 12.4 Upgrade, downgrade, and version-skew behaviour

Protected by the monorepo `4A -> 4D` release freeze: `@nextrush/types`, `@nextrush/core`, `@nextrush/router`, and `@nextrush/runtime` release together cleanly as `v5.0.0`.

### 12.5 Migration safety

Not applicable — no persisted database or disk schema changes.

### 12.6 Breaking-change approval gate

Approved via v5 zero-legacy directive and OpenSpec `ir-single-engine-phase4a-native-pipeline`.

---

## 13. Cross-Cutting Concerns

### 13.1 Security and privacy

Interleaved middleware authorization isolation, dot-segment `400` sanitization, and fail-closed `NR_CORE_UNCOMPILABLE_ROUTER` verification run across CodeQL and adversarial tests.

### 13.2 Reliability and concurrency

Atomic failed-boot rollback and concurrent double-`next()` isolation across baked and unbaked mounts preserve clean request state.

### 13.3 Performance and scalability

Measured against Phase 4.0a baseline (`bundle-size`, `startup-hyperfine`, `validate-parity`, `bench:dev:node`, `bench:dev:bun`); Deno and `workerd` throughput remain `UNMEASURED` unless explicitly benchmarked.

### 13.4 Runtime, portability and dependencies

Verified via Node, Bun, Deno (including `deno-runner/deno.json` subpath map check), and Cloudflare `workerd` conformance suites.

### 13.5 Observability and operability

AX diagnostics (`ax/model.ts`, `ax/runtime.ts`) read `PipelineSegment[]` cleanly in 4A without `_rm === 1` stack scanning, and telemetry observation executes cleanly across baked and unbaked mounts.

### 13.6 Dependency and supply-chain impact

Zero new runtime or dev dependencies added.

### 13.7 Accessibility, usability, and developer experience

`NR_CORE_UNCOMPILABLE_ROUTER` uses structured `NextRushError` formatting with actionable `fix` remediation text.

---

## 14. Success Metrics

### 14.1 Outcome measures

- Exact `0` divergences across the golden differential oracle (`88794f36` built dist).
- `di-leaf` `0 B` growth, `router-leaf` `<= 0 B` growth, `edge-core-router` & `node-root` shrunk vs Baseline 4.0a.
- `100%` pass across all 4 runtime conformance runners and `0` CodeQL alerts.

### 14.2 Benchmark protocol

Compare Baseline 4.0a (`88794f36`) against final 4A commit on the same machine via `startup-hyperfine.mjs` (`n=25/1000`, with/without telemetry), `validate-parity.js`, `bench:dev:node`, and `bench:dev:bun`.

### 14.3 Operational objectives

Zero uncleaned legacy markers (`_rm`, `ROUTER_DIRECT_DISPATCH`, `structural-matcher`, `createMountGuard`) remaining in production source.

---

## 15. Implementation Plan & Testing

### Agent execution contract

Execute sequentially from `4A` -> `4B` -> `4C` -> `4D` using strict `RED -> GREEN -> REFACTOR -> ATTACK` discipline, full local verification on final `HEAD`, and zero upstream pushes without maintainer approval.

### 15.1 Milestones

| ID | Milestone | Scope | Exit Evidence | Status |
| --- | --- | --- | --- | --- |
| `M-4A` | Native Pipeline Segment Model & Guard Deletion | OpenSpec `ir-single-engine-phase4a-native-pipeline` | Golden oracle + 4-runtime conformance + CodeQL + bundle shrink | `In progress` |
| `M-4B` | Pass Manager, `verifyIR` & AX IR Trace Pass | `PASS_REGISTRY`, `TelemetryObserver`, `verifyIR`, delete `middleware-trace.ts` | Parity + invariants tests + IR trace pass | `Planned` |
| `M-4C` | OpenAPI, `@nextrush/class` & Router Spikes | `openapi` path formatting + `class` settler + trie spike | Contract + benchmark gates | `Planned` |
| `M-4D` | Residual Dedup, `@deprecated` Deletion & `v5.0.0` | Remove `RouteMatch.executor`, 7 deprecated APIs, lift freeze | Final release readiness + migration guide | `Planned` |

### 15.2 Delivery sequence

1. Baseline 4.0a capture + RFC-059 + Golden Differential Oracle (`88794f36` built dist).
2. `router-options.ts` + required `Router` contract + `structural-matcher.ts` deletion.
3. `PipelineSegment[]` + `mount-ownership.ts` + boot guard/marker deletion + `CompiledApp.syncDispatchSafe`.
4. Full monorepo gates, 4-runtime conformance, CodeQL, startup/parity measurements, and fresh-context verification.

### 15.3 Testing and verification strategy

`fast-check` seeded golden differential oracle against `origin/main` `88794f36` built dist, fail-closed router contract tests, dot-segment adversarial traversal matrix, lifecycle/reboot/snapshot suites, mutation attacks, and all 4 runtime conformance runners.

### 15.4 Backward-compatibility and regression test plan

Reconcile public-surface lock suites (`@nextrush/types`, `@nextrush/core`, `@nextrush/router`) and keep existing interleaved-mount security (`RB-03`) and mount-scope suites passing unmodified.

### 15.5 Rollout, release, and adoption plan

Release freeze across `4A -> 4D`; cut single coordinated `v5.0.0` major release upon `4D` completion.

### 15.6 Verification coverage and completion gate

`>= 90%` lines / `>= 85%` branches across touched packages, all `validate:*` gates exit `0`, CodeQL `0` alerts, independent fresh-context reviews passed on final `HEAD`.

### 15.7 Agent handoff and execution record

Track granular checkboxes in `openspec/changes/ir-single-engine-phase4a-native-pipeline/tasks.md` and engineering milestones in `docs/engineering/journey/`.

---

## 16. Rollback & Recovery

Revert `feat/phase4a-native-pipeline` cleanly if an unrecoverable defect arises prior to merge; zero npm packages are published under the `4A -> 4D` release freeze.

---

## 17. Future Work

Items tracked for subsequent `4B -> 4D` OpenSpec changes and post-v5 hardening:
- Signed-cookie context binding & strict `NR_CONFORMANCE_SECRET` hardening (`4D` / follow-on security RFC track).
- Signed route/manifest verification (`4B`/`4D` diagnostics pipeline).
- OpenAPI constrained/optional/wildcard path generation & `@nextrush/class` StageIR lowering (`4C`).
- Residual helper/symbol deduplication and deleting remaining `@deprecated` exports (`4D`).

---

## 18. Open Questions

None open blocking `M-4A`; pass-manager ordering nuances and `verifyIR` invariant edge cases will be finalized inside `M-4B`.

---

## 19. Decisions Log

- **DEC-4A-01:** Enforce `4A -> 4D` release freeze and delete in-scope 4A legacy code directly without temporary compatibility shims.
- **DEC-4A-02:** Preserve `optionsDiffer` child router mounting as typed `unbaked-mount` pipeline segments while failing closed (`NR_CORE_UNCOMPILABLE_ROUTER`) on routers lacking `compileRoutes()` / `compileMatcher()`.

---

## 20. References

### Repository sources
- `packages/core/src/application-boot.ts`
- `packages/core/src/compiler/compile-app.ts`
- `packages/core/src/application.ts`
- `packages/types/src/router.ts`
- `packages/runtime/src/web-runner.ts`

### Related engineering records
- `docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md`
- `openspec/changes/ir-single-engine-phase4a-native-pipeline/proposal.md`
- `openspec/changes/ir-single-engine-phase4a-native-pipeline/design.md`

### External specifications and prior art
- URL & HTTP request-target normalization specifications (RFC 9110 / WHATWG URL)

### Verification artefacts
- `.playbook-work/phase4-baseline/`
- `.playbook-work/phase4a-native-pipeline/`
