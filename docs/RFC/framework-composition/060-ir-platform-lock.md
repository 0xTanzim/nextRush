# RFC-060: Core IR Platform Lock — StageEffects, Phase-Strict PassManager, Always-On IR Verification & AX Semantic Intelligence

| Field | Value |
|---|---|
| **RFC ID** | `RFC-060` |
| **Template version** | `vNext` |
| **Status** | `Implemented (Waves 1–3 complete)` |
| **Profile** | `High-impact` |
| **Created** | `2026-12-19` |
| **Last updated** | `2026-12-22` |
| **Author(s)** | `NextRush maintainers` |
| **Proposal owner** | `Maintainer — core/types/ax` |
| **Decision owner** | `Project maintainer` |
| **Reviewers** | `Core, types, AX, middleware, and dev-tooling reviewers` |
| **Group** | `Framework composition` |
| **Affected packages** | `@nextrush/types`, `@nextrush/core`, `@nextrush/router`, `@nextrush/ax`, `@nextrush/dev`, `@nextrush/class`, `@nextrush/helmet`, `@nextrush/cors`, `@nextrush/csrf`, `@nextrush/rate-limit`, `@nextrush/validation`, `@nextrush/body-parser`, `nextrush` |
| **Change type** | `Architecture` |
| **Compatibility impact** | `Breaking` (snapshot format v1 → v2; removed AX hash heuristics) |
| **Implementation status** | `Implemented — Waves 1–3 complete locally` |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related** | `RFC-057, RFC-058, RFC-059` |

**Profile rationale:** High-impact — turns the compiled IR into a versioned platform contract: the middleware security semantics that the IR carries (`StageEffects`, `RouteAuthPolicy`) become load-bearing invariants that `verifyIR` enforces on every compile, and every downstream consumer (`@nextrush/ax` hashes, compiler report, security policy analyzer, `@nextrush/dev` snapshot diffing) is rebuilt on one pure projection instead of per-consumer heuristics.

---

## Progress Tracker

**Work progress:** `[████████████████████]` **100% of Waves 1–3 implemented locally**
**RFC status:** `Implemented (W1..W3)` · **Implementation:** `W1, W2, W3 complete` · **Updated:** `2026-12-19`
**Current focus:** `Post-lock consumer adoption: anomaly detection and real-time analytics remain a planned Phase 3`
**Blockers:** `None`

---

## 0. Revision History

- **v0.1 — `2026-12-19`**: Initial RFC authored after RFC-059 Wave 5A–5E completion. Locks the compiled IR as a platform contract across three waves: (W1) IR pass registration contract and helper de-duplication, (W2) 7-bit `StageEffects`, phase-strict `PassManager`, and always-on `verifyIR` (`IR-INV-01..11`), (W3) semantic projection, pure-JS SHA-256 hashing, compiler report schema, context-aware security policy analyzer, and SHA-256 v2 snapshots.
- **v0.2 — `2026-12-19`**: Recorded Wave 3 implementation evidence and the legacy deletion inventory (§12.2); added the strict zero-AX-bleed bundle boundary (§7.4) and the reasoning for keeping FNV-1a in `@nextrush/errors` untouched (§10).
- **v0.3 — `2026-12-22`**: Upgraded IR contract to **schema v2** (`CURRENT_IR_SCHEMA_VERSION = 2`, `IR_COMPILER_VERSION = 2`): added 8th `StageEffects` bit `ENFORCES_REQUEST_SECURITY = 1 << 7` (`STAGE_EFFECTS_ALL_MASK = 0xff`, `EFFECTS_FORBIDDEN_AFTER_HANDLER = 0xdf`), retagged `csrf().protect` and `cors()` to `ENFORCES_REQUEST_SECURITY | HARDENS_HTTP` (keeping `csrf().tokenProvider` and `helmet()` as `HARDENS_HTTP`), compacted `RouteCaps` to 3 contiguous bits (`0x07`), trimmed `ExecutionTier` to 3 active values (`EXECUTION_TIERS`), added 2-op bitmask validators + separate `isValidExecutionTier` string allowlist with `RangeError` fail-fast tagging in `@nextrush/stage-meta` (extracted from the earlier `@nextrush/shared/executor`), closed `PassManager.snapshotStructuralIr()` in-place `metadata.authPolicy` downgrade bypass + non-mutating freeze, added pre-pass `verifyIR`, implemented context-aware `verifyStageList(route | fallback)` and documented `IR-INV-12`, fixed `@nextrush/ax` `analyzeSecurityPolicy()` to include fused effects on `StageKind.HANDLER`, and moved `@nextrush/dev` `snapshot-diff.ts` onto canonical `@nextrush/types` `StageEffects` (flagging dropped `ENFORCES_REQUEST_SECURITY` as `security-weakened`). *(Note: `PassManager` and `Application.addIrPass` were subsequently superseded by the monotone `PlanBuilder` and frozen `@nextrush/core/manifest` in `ADR-0047`.)*

---

## 1. Summary (TL;DR)

RFC-058 and RFC-059 established a single compiled application IR (`CompiledAppIR`) and a single dispatch plan. The IR is now the authoritative description of a NextRush application, but four classes of gaps remained:

1. **Extension registration was ad hoc.** Third-party passes registered by writing `Symbol.for('nr.…')` hooks onto an application object, with no ordering contract, no duplicate protection, and no way for the compiler to distinguish a structural rewrite from a read-only analysis.
2. **The IR carried no security semantics.** Middleware was an opaque `Middleware` function. Nothing in the IR said "this stage enforces authentication" or "this route deliberately opts out of auth", so neither the compiler nor any offline tool could verify that a security control survived compilation.
3. **Verification was optional.** IR structural invariants were documented (RFC-059 §7b) but not enforced on every compile, so a bad pass could ship a silently degraded plan.
4. **AX intelligence was hash-based guesswork.** `@nextrush/ax` inferred security posture from middleware property names and function regexes, compared states with 32-bit FNV-1a hashes, and carried three separate JSON canonicalizers. The results were non-portable, non-reproducible, and could not be diffed meaningfully in CI.

This RFC locks the platform in three waves:

- **Wave 1 — registration contract:** `Application.addIrPass(pass)`, optional `Router.matchesMountPrefix`, removal of `CLASS_OBSERVE_PASS_KEY`, Node `TIMED_OUT_KEY` parity, shared `sameHeaderName`, and deletion of duplicate mount/readable helpers.
- **Wave 2 — IR security semantics and enforcement:** a slim 7-bit `StageEffects` mask with `STAGE_EFFECTS`, `tagStageEffects`, `classifyStageEffects`; `RouteAuthPolicy` (`public | authenticated | authorized | webhook-hmac`); tagged built-in middleware; a phase-strict `PassManager` (`transform` → structurally frozen `analyze`); always-on `verifyIR` (`IR-INV-01..11`); and effect preservation through telemetry and `@nextrush/class`.
- **Wave 3 — AX semantic intelligence:** `CompiledApp.diagnostics`, `IR_COMPILER_VERSION`, one pure `toSemanticProjection(ir)` + `canonicalJson`, a Web-portable pure-JS synchronous SHA-256, `computeSemanticHash`/`computePlanHash`/`computeRouteSemanticHash`, the `nextrush.compiler-report.v1` schema with a bundle fence, a context-aware security policy analyzer, and a SHA-256 v2 snapshot envelope with semantic delta classification.

---

## 1a. Terminology

| Term | Definition in this RFC | Existing project meaning changed? |
|---|---|---|
| `StageEffects` | 7-bit integer bitmask describing the security-relevant effect a middleware stage performs, declared at authoring time | New |
| `STAGE_EFFECTS` | `Symbol.for('nextrush.stageEffects')` well-known property carrying a stage's declared mask across package boundaries | New |
| `RouteAuthPolicy` | Declared intent of a route: `public`, `authenticated`, `authorized`, or `webhook-hmac` | New |
| Transform pass | An IR pass allowed to rewrite the IR structure | Clarifies `IrPass` |
| Analyze pass | An IR pass that observes a structurally frozen IR and may not mutate it | Clarifies `IrPass` |
| `verifyIR` | Always-on structural and semantic verifier running `IR-INV-01..11` before the dispatch plan is built | Changes RFC-059 `verifyIR` from dev/test-only to always-on |
| Semantic projection | A pure, canonical, serialization-ready view of `CompiledAppIR` used for hashing and reports | New |
| Compiler report | `nextrush.compiler-report.v1` — the machine-readable output of `inspectCompiledIR` | New |
| Zero-AX bleed | The hard rule that no AX artifact, schema literal, or AX runtime code appears in a root framework bundle | New (enforced) |

---

## 2. Decision Summary

### 2.1 Decision requested

- **Proposed direction:** Treat `CompiledAppIR` as a versioned platform contract, and make the properties it must preserve (`StageEffects`, `RouteAuthPolicy`, structural invariants) machine-checkable on every compile rather than by review.
- **Breaking change:** Yes, in two narrow places — the persistent snapshot envelope moves from FNV-1a v1 to SHA-256 v2 (`NR_SNAPSHOT_UNSUPPORTED_VERSION` on old files), and AX hash heuristics (`SECURITY_MW_RE`, FNV-1a hashers, duplicate canonicalizers) are deleted rather than deprecated.

### 2.2 Decision outcome

- **Outcome:** `Implemented (Waves 1–3 complete)`
- **Decision owner:** `Project maintainer`
- **Decision date:** `2026-12-19`

---

## 2a. Decision Drivers

1. **Security properties must survive compilation, provably.** A route that enforces authentication at registration must still enforce it in the dispatch plan; that is only checkable if the IR carries the fact.
2. **One IR, one projection, one hash.** Two consumers computing different hashes of the same application make CI diffing meaningless and makes every bug report unreproducible across runtimes.
3. **Zero AX bleed.** AX tooling is opt-in. A root framework install must not pay for, or accidentally ship, AX schemas or AX runtime code.
4. **Fail closed with an actionable code.** Every new failure path must produce a stable `NR_*` code with a one-shot fix, per the project AX-first standard.
5. **No dual models.** When a heuristic is replaced by a declared fact, the heuristic is deleted in the same change — not kept behind a flag.

---

## 3. Problem & Motivation

### 3.1 Current state

- **Pass registration:** extension passes were discovered through `Symbol.for` hooks written onto the application object. `@nextrush/class` wrote `CLASS_OBSERVE_PASS_KEY` and read it back during compilation, which made class observation an implicit, ordering-sensitive side channel (`Observed` before Wave 1).
- **Middleware semantics:** `StageIR` carried `kind`, `name`, `fn`, `category`, `skipOnBodyless`, but no security effect. `RouteMetadata` had no declared auth intent.
- **Verification:** `verifyIR` existed as a dev/test entry point (RFC-059 §7c) but was not on the compile path.
- **AX inference:** `packages/ax/src/model.ts` classified middleware security by matching `SECURITY_MW_RE` against function source, and `packages/ax/src/model-hash.ts` fingerprinted application state with 32-bit FNV-1a. `safeStableJson` (`model.ts`) and a local `canonicalJson` (`runtime.ts`) canonicalized JSON independently of each other.
- **Snapshots:** `@nextrush/dev` `nextrush snapshot` persisted FNV-1a hashes, so a snapshot could not be compared against a differently-canonicalized model and could not distinguish a security regression from a cosmetic change.

### 3.2 Problems

- A security-relevant middleware could be dropped, reordered, or reduced to a non-enforcing pass and the compiler would still emit a valid plan.
- Extension passes could silently collide (same name, differing behaviour) and could mutate the IR during a phase that other passes assumed stable.
- AX answers to "is this route authenticated?" depended on how the middleware function happened to be written, not on what it does.
- Cross-runtime reproducibility: a 32-bit non-cryptographic digest plus two divergent canonicalizers meant two processes could disagree about whether two applications are semantically identical.

### 3.3 Why now

RFC-059 completed the IR and pass-manager foundation (Waves 5A–5E) and froze the dispatch contract. Locking the semantics before downstream consumers (`@nextrush/dev` snapshot tooling, AX reports, future anomaly detection) build on top avoids a second migration.

### 3.4 Evidence register

- **`Observed` — Wave 1:** `Application.addIrPass` exists at `packages/core/src/application.ts:183`; `Router.matchesMountPrefix` at `packages/router/src/router.ts:397`; `sameHeaderName` is a single shared export at `packages/runtime/src/outgoing-headers.ts:27`.
- **`Observed` — Wave 2:** `StageEffects` at `packages/types/src/app-ir.ts:59`; `STAGE_EFFECTS` at `packages/types/src/app-ir.ts:72`; `RouteAuthPolicy` at `packages/types/src/route-metadata.ts:15`; `tagStageEffects`/`classifyStageEffects` at `packages/stage-meta/src/tagging.ts:75` and `:89`; `PASS_REGISTRY` at `packages/core/src/compiler/pass-manager.ts:55` (superseded by monotone `PlanBuilder` in `packages/core/src/compiler/plan-builder.ts` per `ADR-0047`); `verifyIR` at `packages/core/src/compiler/verify-ir.ts:180`; compile path wiring at `packages/core/src/compiler/compile-app.ts:130` and `:160`.
- **`Observed` — Wave 3:** `canonicalJson` at `packages/ax/src/semantic-projection.ts:279`; `toSemanticProjection` at `:487`; `sha256Bytes`/`sha256Hex` at `packages/ax/src/sha256.ts:69` and `:95`; `computeRouteSemanticHash`/`computeSemanticHash`/`computePlanHash` at `packages/ax/src/model-hash.ts:40`, `:47`, `:51`; report schema literal at `packages/ax/src/compiled-ir.ts:59`; `analyzeSecurityPolicy` at `packages/ax/src/security-analyzer.ts:56`; snapshot fail-fast at `packages/dev/src/commands/snapshot-diff.ts:248`; bundle fence `FORBIDDEN_ROOT_AX_MARKERS` in `scripts/validate-bundle-size.ts`.
- **`Verified` — absence:** `grep` for `SECURITY_MW_RE`, `fnv1a32`, `fnv1aFeed`, and `safeStableJson` in `packages/ax/src` returns no production definition; `grep` for `node:crypto` in `packages/ax/src` returns matches only inside `packages/ax/src/__tests__/sha256.test.ts` (the differential oracle). `CLASS_OBSERVE_PASS_KEY` appears only in historical documentation.

---

## 4. Goals & Non-Goals

### 4.1 Goals and requirements

1. Give extension passes one explicit registration contract with deterministic ordering and duplicate rejection (`Application.addIrPass`).
2. Make middleware security semantics first class in the IR (`StageEffects`, `STAGE_EFFECTS`, `RouteAuthPolicy`) and tag the six shipped middleware packages.
3. Split the pass pipeline into a rewritable `transform` phase and a structurally frozen `analyze` phase, and enforce the split.
4. Run `verifyIR` (`IR-INV-01..11`) on every compile and fail closed with an actionable code.
5. Replace AX middleware heuristics with declared-effect analysis, including a context-aware policy analyzer with explicit epistemic states.
6. Compute one semantic projection and one canonical JSON, and hash it with a portable, dependency-free SHA-256.
7. Publish a versioned compiler report schema and fence it out of root framework bundles.
8. Upgrade the persistent snapshot envelope to SHA-256 v2 with semantic delta classification and a fail-fast migration error.

### 4.2 Non-goals

- **Phase 3 anomaly detection and real-time analytics.** Continuous behavioural baselining of compiled applications, drift alerts from production traffic, and any streaming analytics surface are explicitly out of scope for this RFC. Wave 3 delivers the deterministic substrate those features would read (stable semantic hashes, versioned compiler report, classified deltas) and nothing more.
- Replacing `fnv1a32Parts` in `@nextrush/errors`. That hash is a short, non-security envelope fingerprint with its own contract and is deliberately untouched.
- Changing dispatch semantics. `CompiledDispatchPlan`, route matching, and adapter behaviour are unchanged.
- Adding a runtime dependency. SHA-256 is implemented in-repo on Web primitives.

### 4.3 Constraints

- `@nextrush/ax` must stay pure and Web-portable: no `node:crypto`, no `node:*`, no runtime globals.
- Compilation must stay synchronous; hashing therefore must be synchronous and pure-JS.
- `packages/core`, `packages/types`, `packages/router` keep zero AX imports (dependency direction is inward only).
- Zero root-bundle growth from AX schemas or AX runtime code.

---

## 5. Impact

### 5.1 Affected surface

- **`@nextrush/types`:** `StageEffects`, `StageEffectsMask`, `STAGE_EFFECTS`, `RouteAuthPolicy`, `IrDiagnostic`, `IrPassAnalysisResult`, discriminated `IrPass`, `CompiledApp.diagnostics`, `IR_COMPILER_VERSION`, `SecurityProfile`, `EpistemicState`.
- **`@nextrush/core`:** `Application.addIrPass`, `PASS_REGISTRY`, `runIrPasses`, `assertIrSchemaVersion`, `freezeStructuralIr`, `verifyIR` with `IR-INV-01..11`, always-on verification before `dispatchPlan`.
- **`@nextrush/router`:** `Router.matchesMountPrefix` (optional), `StageEffects` preservation during route compilation.
- **`@nextrush/ax`:** `semantic-projection.ts`, `sha256.ts`, `security-analyzer.ts`, `compiled-ir.ts`, `model-hash.ts`, `runtime.ts`, `model.ts`, `index.ts`.
- **`@nextrush/dev`:** `snapshot-diff.ts` (v2 envelope, semantic delta classification, `NR_SNAPSHOT_UNSUPPORTED_VERSION`).
- **`nextrush`:** re-exports of the AX surface via `packages/nextrush/src/ax.ts`.
- **`scripts/validate-bundle-size.ts`:** `FORBIDDEN_ROOT_AX_MARKERS` fence including the compiler-report schema literal.

### 5.2 Explicitly not affected

- Route authoring API (`(ctx) => Response | unknown`), `createApp`/`createRouter` golden paths, and adapter contracts.
- Dispatch hot path cost: `verifyIR` and hashing run at compile time, not per request.
- `@nextrush/errors` hashing (`fnv1a32Parts`) and the `nextrush.error.v1` envelope.
- `@nextrush/di` public API.

### 5.3 Documentation impact

- This RFC, plus the RFC index reconciliation.
- Changeset covering `@nextrush/types`, `@nextrush/core`, `@nextrush/ax`, `nextrush`, `@nextrush/dev`.
- Package documentation for `@nextrush/ax` (semantic projection, compiler report, security profiles) must describe declared effects rather than middleware name matching.

---

## 6. Proposed Solution (overview)

### 6.1 Problem-to-solution mapping

- Implicit symbol-hook passes → `Application.addIrPass(pass)` with name uniqueness (`assertUniquePassNames`) and deterministic ordering (`sortPasses`).
- Opaque middleware semantics → `StageEffects` bitmask declared with `tagStageEffects` and read back with `classifyStageEffects`; ambiguous stages are reported as unknown, never assumed safe.
- Passes mutating each other's assumptions → phase-strict pipeline: `transform` may rewrite; `analyze` receives a structurally frozen IR (`freezeStructuralIr`).
- Unverified IR → always-on `verifyIR` with `IR-INV-01..11` and actionable `fix` text.
- AX regex classification → `analyzeSecurityPolicy({ profile })` over declared `GATE_EFFECTS`, `PARSES_IDENTITY`, `ENFORCES_AUTHN`, with `webhook-hmac` exemption.
- Divergent hashing → one `toSemanticProjection(ir)` + one `canonicalJson` + in-repo SHA-256.
- Opaque snapshot deltas → SHA-256 v2 envelope and five-way `SemanticDeltaCategory` classification.

### 6.2 Design overview

Compilation is a single synchronous pipeline. Registration order is recorded as segments (RFC-059); the compiler folds segments into `CompiledAppIR`, runs the pass pipeline (`transform` then `analyze`), verifies the result (`IR-INV-01..11`), and constructs the dispatch plan. AX is a separate, out-of-band consumer: it receives the compiled app and produces a semantic projection, hashes, a compiler report, and security findings. The framework never imports AX.

### 6.3 Scope of the proposal

- **Wave 1 (registration contract):** `Application.addIrPass`; optional `Router.matchesMountPrefix`; removal of `CLASS_OBSERVE_PASS_KEY` in favour of the public pass contract; Node telemetry `TIMED_OUT_KEY` parity; one shared `sameHeaderName`; removal of duplicate mount/readable helpers.
- **Wave 2 (IR semantics and enforcement):** `StageEffects` (7 bits), `STAGE_EFFECTS`, `tagStageEffects`, `classifyStageEffects`; `RouteAuthPolicy`; six tagged middleware packages; phase-strict `PassManager`; always-on `verifyIR` (`IR-INV-01..11`); telemetry and `@nextrush/class` effect preservation.
- **Wave 3 (AX semantic intelligence):** `CompiledApp.diagnostics`; `IR_COMPILER_VERSION`; `toSemanticProjection` + `canonicalJson`; pure-JS SHA-256; the three hash functions; `nextrush.compiler-report.v1` and its bundle fence; the security policy analyzer; SHA-256 v2 snapshots.

### 6.4 Solution-space evaluation

- **Keep symbol-hook pass registration.** Rejected: no ordering contract, no duplicate detection, and it made `@nextrush/class` a permanent special case in the compiler.
- **Infer security effects from middleware names/regex (status quo).** Rejected: it is unfalsifiable, breaks on minified identifiers, and cannot express "this route deliberately opts out".
- **Use `crypto.subtle.digest` for hashing.** Rejected: it is asynchronous, so it cannot run inside a synchronous compile, and it is unavailable in some embedders.
- **Keep FNV-1a and widen it.** Rejected: FNV is not collision-resistant and gives no cross-tool interoperability; SHA-256 is the format other tooling already speaks.
- **Compute a separate projection per consumer.** Rejected: that is exactly the divergence this RFC removes.

---

## 6a. Trade-offs

- **Every compile now pays verification.** Accepted: the cost is compile-time and bounded, in exchange for a class of security regressions becoming impossible to ship silently.
- **`StageEffects` is a 7-bit mask, not a richer structure.** Accepted: it fits in a small integer, keeps `StageIR` allocation-free at registration, and covers the gates that matter. Richer per-route policy lives in `RouteMetadata`/`RouteAuthPolicy`.
- **A hand-written SHA-256 in `@nextrush/ax`.** Accepted: ~100 lines of pure JS versus an async WebCrypto call that cannot run in a synchronous compile, plus guaranteed byte-identical output across Node, Bun, Deno and `workerd`. The differential test against `node:crypto` is the oracle.
- **A breaking snapshot format.** Accepted with a fail-fast error and a one-line regeneration command rather than a silent conversion that would let a stale baseline be compared against new semantics.

---

## 7. Architecture

### 7.1 Current architecture (before)

`app.use()` → `StageIR[]` (opaque `fn`) → extension passes discovered via `Symbol.for` hooks → `CompiledAppIR` (unverified) → `CompiledDispatchPlan`. AX separately re-derived middleware security from function source and hashed with FNV-1a.

### 7.2 Proposed architecture (after)

Registration produces typed segments; the compiler folds them into `CompiledAppIR`, runs transform passes, freezes the structure, runs analyze passes, verifies, and constructs the plan. AX is a strictly out-of-band reader of the compiled app.

```mermaid
flowchart TD
  subgraph FW["Framework (root installs — zero AX bleed)"]
    REG["Registration<br/>app.use / app.route / app.setErrorHandler<br/>StageIR + StageEffects"] --> FOLD["Fold segments<br/>buildSegmentStackModel"]
    FOLD --> IR["CompiledAppIR<br/>irSchemaVersion + IR_COMPILER_VERSION"]
    IR --> PM["PassManager (phase-strict)"]
    PM --> T["phase: transform<br/>rewrite allowed"]
    T --> FRZ["freezeStructuralIr<br/>Object.freeze on routes/stages/params"]
    FRZ --> A["phase: analyze<br/>read-only by construction"]
    A --> VER["verifyIR — always on<br/>IR-INV-01..11"]
    VER --> PLAN["CompiledDispatchPlan<br/>+ CompiledApp.diagnostics"]
    PLAN --> DISPATCH["Runtime dispatch<br/>per request hot path"]
  end

  subgraph AXB["@nextrush/ax (opt-in, out of band)"]
    PROJ["toSemanticProjection(ir)<br/>pure"] --> CANON["canonicalJson<br/>one canonicalizer"]
    CANON --> SHA["sha256Hex<br/>pure JS, Web-portable, sync"]
    SHA --> H["computeRouteSemanticHash<br/>computeSemanticHash<br/>computePlanHash"]
    PROJ --> REP["nextrush.compiler-report.v1<br/>inspectCompiledIRReport"]
    PROJ --> SEC["analyzeSecurityPolicy<br/>strict-api | public-webhook | internal-service"]
  end

  subgraph DEV["@nextrush/dev CLI"]
    SNAP["nextrush snapshot / diff<br/>SHA-256 v2 envelope"]
    DELTA["SemanticDeltaCategory<br/>breaking | security-weakened |<br/>perf-tier-regression | non-breaking"]
  end

  PLAN -->|"read-only compiled app"| PROJ
  H --> SNAP
  REP --> SNAP
  SEC --> REP
  SNAP --> DELTA

  FENCE["Bundle fence: FORBIDDEN_ROOT_AX_MARKERS<br/>root bundles must contain no AX schema literal"]
  AXB --- FENCE
  FW --- FENCE
```

### 7.3 Architecture rationale

The dotted edges are the whole design: framework code never imports AX, and AX only reads a value that the framework already produced. That direction keeps `packages/core`, `packages/types` and `packages/router` free of AX and lets the compiler stay synchronous — hashing happens where a developer or CI asks for it, never on the dispatch path.

The phase split is the other half. A `transform` pass can be reasoned about locally because it is the only phase allowed to rewrite; an `analyze` pass is safe to add at any time because the structure it observes cannot change under it. This removes the class of bug where one extension pass invalidates the preconditions of another.

### 7.4 Architecture quality review

- **Dependency direction:** `types` ← `core`/`router` ← `runtime` ← adapters; `ax` reads only published types. No cycle, no AX import in framework packages.
- **Zero-AX-bleed boundary:** enforced mechanically, not by review — `FORBIDDEN_ROOT_AX_MARKERS` in `scripts/validate-bundle-size.ts` fails the bundle gate when any AX schema literal (`nextrush.model.v1`, `nextrush.explain.v1`, `nextrush.compiler-report.v1`, and siblings) appears in a root target.
- **Determinism:** the semantic projection sorts and canonicalizes before hashing, so identical applications hash identically regardless of registration order artifacts that do not change behaviour.
- **Failure surface:** every new failure is a coded `NextRushError`/CLI error with a `fix` string; none of them is a bare throw.
- **Cost:** `verifyIR` and hashing are compile-time. Per-request cost is unchanged.

---

## 7a. Architecture Invariants

- **AI-1:** Every extension IR pass is registered through `Application.addIrPass`; pass names are unique, and duplicate registration fails closed.
- **AI-2:** Pass ordering is `phase` (`transform` before `analyze`) then the pass's declared order then registration index — never registration order alone.
- **AI-3:** No `analyze` pass can mutate IR structure; the structure is frozen before the phase begins.
- **AI-4:** `verifyIR` runs on every compile, including production, and a violation prevents `CompiledDispatchPlan` construction.
- **AI-5:** A stage's declared `StageEffects` mask is preserved across every IR transformation; `verifyIR` (`IR-INV-08`) fails if effects shrink or if `authPolicy` weakens.
- **AI-6:** A route's `RouteAuthPolicy` can never weaken across transforms (`public` is the weakest).
- **AI-7:** Semantic hashing has exactly one projection (`toSemanticProjection`) and exactly one canonicalizer (`canonicalJson`); no other module may define its own.
- **AI-8:** `@nextrush/ax` imports no `node:*` module; SHA-256 is implemented on Web primitives only.
- **AI-9:** No AX schema literal appears in a root framework bundle.

---

## 7b. IR structural and semantic invariants (`IR-INV-01..12`)

> Extension of RFC-059 §7b, which defined `IR-INV-01..06`. RFC-059's numbering is preserved; `IR-INV-07..12` are added by this RFC and are enforced always-on (including `pre-pass` verification before transform passes in `runIrPasses()`).

| ID | Invariant | Enforced by |
|---|---|---|
| `IR-INV-01` | Every route has exactly one `HANDLER` stage; `fallbackStages` has zero `HANDLER` and zero `FILTER` stages; all `stage.kind` values are integers in `[0, 7]`; stage order is legal (`ONION`/pre-stages before `HANDLER`, `AFTER`/`FILTER` after); no duplicated `StageIR` references; no duplicate `route.id` | `verifyStageList` / `verifyIR` |
| `IR-INV-02` | `params` align with `staticSegments` (name, `segmentIndex`, constraint) | `verifyRouteInvariants` |
| `IR-INV-03` | `RouteCaps` (`0x07`) and `executionTier` (`EXECUTION_TIERS`) are valid and agree (`HAS_ONION_WRAPPER` ⇒ `tier1-onion`, etc.) | `verifyRouteInvariants` |
| `IR-INV-04` | Any-method routes carry an `allowHeader` | `verifyRouteInvariants` |
| `IR-INV-05` | `syncDispatchSafe` is false whenever telemetry or a global fallback is active | `verifyIR` |
| `IR-INV-06` | `irSchemaVersion` equals the compiler's `CURRENT_IR_SCHEMA_VERSION` (`2`) | `verifyIR` |
| `IR-INV-07` | Each route is claimed by at most one mounted guard segment | `verifyMountOwnershipPartition` |
| `IR-INV-08` | Every `stage.effects` mask is within `0xff`; effects in `EFFECTS_FORBIDDEN_AFTER_HANDLER` (`0xdf`, including `ENFORCES_REQUEST_SECURITY`) are forbidden strictly after `HANDLER` (response-only `HARDENS_HTTP` remains legal in `AFTER`, and fused guard effects ON `HANDLER` remain valid); stage effects never shrink and `authPolicy` never weakens across transforms (protected by `PassManager.snapshotStructuralIr()` cycle-safe cloning of `metadata`, `params`, `constraint`, and `staticSegments` without freezing `prevIr`) | `verifyStageList` / `verifyEffectAndPolicyPreservation` |
| `IR-INV-09` | A mounted route's pattern stays inside its `mountPrefix` | `verifyMountPrefixAlignment` |
| `IR-INV-10` | A route that opts out of tracing carries no `HAS_TELEMETRY` cap | `verifyIR` |
| `IR-INV-11` | Route, stage, and fallback-stage metadata are acyclic, so serialization terminates | `verifyMetadataAcyclicity` / `verifyIR` |
| `IR-INV-12` | `hasGlobalFallback` matches `fallbackStages.length > 0`, and every route's compiled pre-stages match the resolved `stackModel` | `verifyIR` |

**Gate:** each invariant has a test that injects the violation and observes `verifyIR` fail with the matching `IR-INV-*` code; restoration returns green.

---

## 7c. Wave 3 semantic intelligence contract

- **Projection:** `toSemanticProjection(ir)` returns a `SemanticAppProjection` of immutable `SemanticRouteProjection`/`SemanticStageProjection` values. Ordered fields are sorted with `compareText`. Depth and cycles are bounded by `MAX_CANONICAL_DEPTH` and marked with `CIRCULAR_MARKER`/`MAX_DEPTH_MARKER`/`UNSERIALIZABLE_MARKER` rather than throwing, so a hostile metadata graph can never hang a diagnostic run.
- **Canonical JSON:** `canonicalJson` is the single canonicalizer; `packages/ax/src/runtime.ts` imports it instead of defining a local copy.
- **Hash:** `sha256Hex` over the canonical JSON of the projection. `computeRouteSemanticHash(route)` hashes one route; `computeSemanticHash(app)` hashes the whole projection; `computePlanHash(compiled)` hashes dispatch-plan-relevant state. All three are synchronous and pure.
- **Compiler report:** `nextrush.compiler-report.v1` carries `compilerVersion: IR_COMPILER_VERSION`, per-route diagnostics with tier and deopt reasons, and skipped-optimization entries. Version is the contract: a consumer that does not know the schema must refuse it.
- **Security analyzer:** `analyzeSecurityPolicy(app, { profile })` evaluates declared effects against a profile (`strict-api`, `public-webhook`, `internal-service`). It distinguishes epistemic states rather than assuming: an effect the analyzer can see from declarations is `observed`, untagged opaque middleware yields `unknown`, and a `webhook-hmac` route is exempt from the `ENFORCES_AUTHN` requirement only when it declares that policy.
- **Snapshot:** `nextrush snapshot` writes the v2 envelope (SHA-256). `nextrush snapshot diff` classifies each delta as `breaking`, `security-weakened`, `perf-tier-regression`, or `non-breaking`, and the exit code reflects the most severe category present.

---

## 8. Detailed Design

### 8.1 Public API / contract

- `@nextrush/types`:
  - `StageEffects` (`NONE`, `PARSES_IDENTITY`, `ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `VALIDATES_INPUT`, `RATE_LIMITS`, `HARDENS_HTTP`, `READS_BODY`, `ENFORCES_REQUEST_SECURITY`), `STAGE_EFFECTS_ALL_MASK` (`0xff`), `EFFECTS_FORBIDDEN_AFTER_HANDLER` (`0xdf`), `StageEffectsMask`, `STAGE_EFFECTS`.
  - `RouteCaps` (`NONE`, `NEEDS_PARAMS`, `HAS_ONION_WRAPPER`, `HAS_TELEMETRY`), `ROUTE_CAPS_ALL_MASK` (`0x07`).
  - `EXECUTION_TIERS` (`'route-first-lean' | 'tier1-direct' | 'tier1-onion'`).
  - `CURRENT_IR_SCHEMA_VERSION = 2`, `IR_COMPILER_VERSION = 2`, `CompiledAppIR.irSchemaVersion: typeof CURRENT_IR_SCHEMA_VERSION`.
  - `RouteAuthPolicy = 'public' | 'authenticated' | 'authorized' | 'webhook-hmac'` on route metadata.
  - Discriminated `IrPass` (`TransformIrPass | AnalyzeIrPass`), `IrPassAnalysisResult`, `IrDiagnostic`.
  - `CompiledApp.diagnostics`, `IR_COMPILER_VERSION`, `SecurityProfile`, `EpistemicState`, `KnowledgeState`.
- `@nextrush/core`: `Application.addIrPass(pass)`; `Router.matchesMountPrefix` consumed when present.
- `@nextrush/ax`: `toSemanticProjection`, `canonicalJson`, `sha256Hex`, `computeRouteSemanticHash`, `computeSemanticHash`, `computePlanHash`, `inspectCompiledIR`, `inspectCompiledIRReport`, `analyzeSecurityPolicy`.
- `nextrush`: re-exports the AX surface through `packages/nextrush/src/ax.ts`.
- **Removed:** `CLASS_OBSERVE_PASS_KEY`; `SECURITY_MW_RE`; `fnv1a32`, `fnv1aFeed`, `fnv1aFeedByte`; `safeStableJson`; the local `canonicalJson` in `runtime.ts`; snapshot v1.

### 8.2 Internal components and responsibilities

- `packages/stage-meta/src/tagging.ts` — `tagStageEffects`/`classifyStageEffects`: the only place that attaches and reads `[STAGE_EFFECTS]`.
- `packages/core/src/compiler/pass-manager.ts` — `PASS_REGISTRY`, `assertUniquePassNames`, `sortPasses`, `applyPass`, `freezeStructuralIr`, `collectDiagnostics`, `runIrPasses`, `assertIrSchemaVersion`.
- `packages/core/src/compiler/verify-ir.ts` — the eleven invariant checks and the `failInvariant` error surface.
- `packages/core/src/compiler/inline-contract.ts` — propagates `authPolicy` and effect tags when inlining middleware into route stages.
- `packages/ax/src/semantic-projection.ts` — projection plus the single `canonicalJson`.
- `packages/ax/src/sha256.ts` — `compressBlock`, `sha256Bytes`, `sha256Hex`.
- `packages/ax/src/compiled-ir.ts` — `inspectCompiledIR`, `describeDeoptReasons`, `describeTierReason`, `collectSkippedOptimizations`, `inspectCompiledIRReport`.
- `packages/ax/src/security-analyzer.ts` — `analyzeSecurityPolicy` and its helpers (`effectsOf`, `hasEffect`, `readAuthPolicy`, `hasInlineBodySchema`, `isMutationMethod`).
- `packages/dev/src/commands/snapshot-diff.ts` — v2 envelope validation, `SHA256_HEX_RE`/`FNV1A_HEX_RE` detection, semantic delta classification.

### 8.3 Execution / lifecycle flow

1. Registration records segments and `StageIR` values; tagged middleware carries `[STAGE_EFFECTS]` and `effects`.
2. `compileApp()` folds segments into `CompiledAppIR` with `irSchemaVersion` and `IR_COMPILER_VERSION`.
3. `runIrPasses` runs `transform` passes in deterministic order, then `freezeStructuralIr`, then `analyze` passes.
4. `verifyIR` validates `IR-INV-01..11`; a violation throws with the invariant id and a `fix`.
5. `CompiledDispatchPlan` is built; `CompiledApp.diagnostics` exposes collected `IrDiagnostic`s.
6. AX consumers may read the compiled app afterwards: projection → canonical JSON → SHA-256 / report / security analysis.

### 8.4 Data structures and state ownership

- `StageEffects` is a small-integer bitmask stored on `StageIR.effects`; the symbol property `[STAGE_EFFECTS]` is the cross-package carrier so a middleware factory's declaration survives wrapping.
- `RouteMetadata.authPolicy` is the single declaration of route auth intent; `verifyIR` treats it as monotone (may strengthen, never weaken).
- The semantic projection is a value, not a cache: nothing retains it between calls, so no invalidation logic exists.
- `CompiledApp.diagnostics` is produced by `collectDiagnostics` during compilation and is immutable thereafter.

### 8.5 Error handling and failure semantics

- Pass failure: `NextRushError` with the pass name and the failing route.
- Invariant failure: `IR-INV-<nn>` plus the route, the observed condition, and a one-line `fix` (for example "Attach `tagStageEffects(authMiddleware, StageEffects.ENFORCES_AUTHN)` before the handler").
- Duplicate pass name: rejected before execution.
- IR schema mismatch: `assertIrSchemaVersion` fails closed.
- Legacy snapshot: `NR_SNAPSHOT_UNSUPPORTED_VERSION` (HTTP 400 in the CLI envelope) with `fix: "Regenerate baseline snapshot with: nextrush snapshot <entry> > <file>"`.
- Analyzer unknowns surface as findings with `state: 'unknown'`; the analyzer never silently treats an untagged stage as enforcing.

### 8.6 Edge cases and boundaries

- Middleware that is wrapped (telemetry, class observation) keeps its effects because both wrappers explicitly forward `stage.effects`/`[STAGE_EFFECTS]`.
- A route declaring `webhook-hmac` bypasses the `ENFORCES_AUTHN` requirement only under the `public-webhook` profile and only for a declared webhook route.
- Stage ordering violations in the analyzer (body parsing before auth/rate limits) are reported as findings rather than thrown, because they describe a developer decision, not an IR defect.
- Cyclic or unserializable metadata produces markers, so a projection can never hang.
- `computeSemanticHash` is stable across runtimes and across process restarts for the same application.

### 8.7 Usage examples

```ts
const app = createApp({ router: createRouter() });

app.use(tagStageEffects(bearerAuth(), StageEffects.ENFORCES_AUTHN));

app.post('/orders', { authPolicy: 'authorized' }, async (ctx) => {
  return ctx.json({ ok: true });
});

app.addIrPass({
  name: 'acme:audit-routes',
  phase: 'analyze',
  run: (ir) => ({ diagnostics: ir.routes.map((route) => ({ routeId: route.id, level: 'info', code: 'ACME_AUDITED' })) }),
});
```

```ts
import { analyzeSecurityPolicy, computeSemanticHash } from '@nextrush/ax';

const compiled = app.compile();
const report = analyzeSecurityPolicy(compiled, { profile: 'strict-api' });
const hash = computeSemanticHash(compiled.ir);
```

### 8.8 Resource and performance considerations

- `verifyIR` and hashing are compile-time only; the dispatch path is unchanged.
- `canonicalJson` sorts keys and caps depth, so pathological metadata cannot cause unbounded work.
- SHA-256 is pure JS over `TextEncoder`/`Uint8Array` with pre-computed constants, avoiding per-call allocation of the round-constant table.
- The analyzer walks stages once per route and allocates findings only.

### 8.9 Algorithm and complexity assessment

- Pass pipeline: `O(P · R · S)` for `P` passes over `R` routes with `S` stages, with no allocation in the per-stage loop beyond diagnostics.
- Projection: `O(R · S)` with sorting limited to ordered field lists.
- SHA-256: linear in canonical JSON byte length.
- Snapshot diff: linear in the number of routes and stage entries.

### 8.10 Architecture and design anti-pattern review

Avoids: boolean-flag proliferation (a bitmask plus a discriminant replaces a set of flags); stringly-typed middleware detection (replaced by declared effects); duplicate canonicalizers (deleted, one owner); implicit global registries (`Symbol.for` hooks replaced by an explicit pass array).

### 8.11 Determinism and execution semantics

Pass ordering is `phase` → declared order → registration index. Projections sort. Hashes are pure functions of the projection. `verifyIR` is deterministic and side-effect free. No pass may depend on wall-clock time or randomness.

### 8.12 Data consistency and distributed behaviour

Not applicable at runtime — compilation is single-process and in-memory. The snapshot envelope is the only persisted artifact; its version field is the compatibility contract, and mixed-version comparisons fail fast rather than guess.

---

## 9. Alternatives Considered

### 9.1 Declared effects via a separate registry keyed by middleware name

Would require a global mutable registry and would break for factories created per app. Rejected in favour of a symbol property that travels with the function itself.

### 9.2 Enforce phase purity with a Proxy instead of a freeze

A deep `Proxy` would add per-access overhead on every compile and would not be portable to all engines with the same semantics. A shallow structural freeze of the IR containers is sufficient: passes reach new objects through `run()` return values, not by mutating shared structure.

### 9.3 Status quo / do nothing

Leaves middleware security semantics unverifiable, keeps AX's regex heuristics and three canonicalizers, and makes CI snapshot diffing depend on a 32-bit hash.

---

## 10. Rejected Ideas

- **Deprecating FNV-1a hashers for one release.** Rejected: keeping them alive invites a second caller and a second canonicalization path; the deletion is contained and covered by tests.
- **Deleting `fnv1a32Parts` from `@nextrush/errors`.** Rejected: it is a short, documented envelope fingerprint with no security role and its own pinned tests; it is intentionally out of scope.
- **Async hashing via WebCrypto.** Rejected: the compiler is synchronous and hashing must be callable from a synchronous diagnostic path; WebCrypto is also absent in some embedders.
- **Auto-converting v1 snapshots on read.** Rejected: a silent conversion would compare a pre-RFC-060 baseline against post-RFC-060 semantics and produce a misleading "no differences" result.
- **Emitting the compiler report into the root `nextrush` bundle when AX is not installed.** Rejected by the `FORBIDDEN_ROOT_AX_MARKERS` fence.

---

## 11. Risks & Mitigations

### 11.1 Failure analysis

- **FM-1 Effects dropped by a wrapper.** Guarded by `IR-INV-08` plus explicit forwarding in telemetry `wrapStageFn` and `@nextrush/class` fused handlers; a dropped effect fails the compile.
- **FM-2 Analyze pass mutating structure.** Guarded by `freezeStructuralIr`; mutation throws in strict mode instead of silently corrupting later passes.
- **FM-3 Divergent hashes across runtimes.** Guarded by the differential test against `node:crypto` and by the fact that SHA-256 is implemented in-repo rather than delegated.
- **FM-4 Analyzer false negative on opaque middleware.** Guarded by the `unknown` epistemic state, which reports rather than assumes.
- **FM-5 AX bleed into root bundles.** Guarded mechanically by `FORBIDDEN_ROOT_AX_MARKERS` in the bundle-size validator.
- **FM-6 Legacy snapshot compared as if current.** Guarded by `NR_SNAPSHOT_UNSUPPORTED_VERSION` before any diffing.
- **FM-7 Pass-name collision across extensions.** Guarded by `assertUniquePassNames` at registration.

---

## 12. Backward Compatibility & Migration

### 12.1 Compatibility assessment

Two observable breaks:

1. **Persisted snapshots** written before RFC-060 use FNV-1a and are rejected with `NR_SNAPSHOT_UNSUPPORTED_VERSION`.
2. **Removed AX and core internals** (`CLASS_OBSERVE_PASS_KEY`, `SECURITY_MW_RE`, FNV-1a hashers, `safeStableJson`) have no replacement shim; anything importing them breaks at build time with a clear resolution error.

Everything else is additive: new types, new optional fields, new functions.

### 12.2 Legacy and deprecated behaviour

The following were deleted outright. Each entry names what it was, why it existed, and what replaced it.

| # | Deleted | Wave | What it did | Replaced by |
|---|---|---|---|---|
| 1 | `CLASS_OBSERVE_PASS_KEY` | 1 | A `Symbol.for` slot `@nextrush/class` wrote into the application so the compiler would pick up its observe pass during IR compilation | `Application.addIrPass(pass)` in `packages/core/src/application.ts`; `@nextrush/class` now registers its observe pass through the public contract (`packages/class/src/module-bootstrap.ts`) with a deterministic unique name |
| 2 | `SECURITY_MW_RE` | 3 | A regular expression matched against middleware `Function.prototype.toString()` output to guess whether a stage performed authentication or hardening | Declared `StageEffects` tags read through `classifyStageEffects`, and `analyzeSecurityPolicy` in `packages/ax/src/security-analyzer.ts` |
| 3 | `fnv1a32` (`model.ts`), `fnv1aFeed`/`fnv1aFeedByte` (`model-hash.ts`) | 3 | 32-bit non-cryptographic fingerprints used as AX model/route hashes; collision-prone and not reproducible across canonicalization variants | `sha256Hex` (`packages/ax/src/sha256.ts`) behind `computeRouteSemanticHash`/`computeSemanticHash`/`computePlanHash` (`packages/ax/src/model-hash.ts`). `fnv1a32Parts` in `@nextrush/errors` (`packages/errors/src/envelope.ts`) is deliberately untouched — it fingerprints error envelopes, not application semantics, and has no security role |
| 4 | `safeStableJson` (`model.ts`) and the local `canonicalJson` (`runtime.ts`) | 3 | Two independent JSON canonicalizers with different edge behaviour for getters, non-finite numbers, cycles and unsupported values | One `canonicalJson` in `packages/ax/src/semantic-projection.ts`, imported by `packages/ax/src/runtime.ts`; behaviour for cycles/depth/unserializable values is explicit via `CIRCULAR_MARKER`, `MAX_DEPTH_MARKER`, `UNSERIALIZABLE_MARKER` |
| 5 | Legacy v1 FNV-1a snapshot envelope | 3 | The `nextrush snapshot` file format, compared by FNV-1a hash across runs | SHA-256 v2 envelope; v1 files fail fast with `NR_SNAPSHOT_UNSUPPORTED_VERSION` (400) and `fix: "Regenerate baseline snapshot with: nextrush snapshot <entry> > <file>"` |

`grep` over `packages/ax/src` confirms items 2–4 have no remaining production definition; item 1 survives only in historical engineering-journey prose; item 5 is detected (not converted) by `FNV1A_HEX_RE` in `packages/dev/src/commands/snapshot-diff.ts`.

### 12.3 Compatibility strategy

- Register passes with `app.addIrPass({ name, phase, run })`.
- Tag middleware with `tagStageEffects(fn, StageEffects.…)`; declare intentional opt-outs with `authPolicy`.
- Regenerate snapshots once with `nextrush snapshot <entry> > <file>`.
- Use the `@nextrush/ax` hash functions instead of importing hashers directly.

### 12.4 Upgrade, downgrade, and version-skew behaviour

`IR_COMPILER_VERSION` and `irSchemaVersion` are carried in the IR; `assertIrSchemaVersion` fails closed on mismatch. The compiler report carries `schema: 'nextrush.compiler-report.v1'` plus `compilerVersion`, so a consumer can refuse an unknown report rather than misread it. Snapshot files declare their version through their hash fields: an FNV-shaped envelope is recognised as v1 and rejected before any comparison.

### 12.5 Migration safety

No database or disk schema other than the snapshot envelope. Migration is a single deterministic regeneration command; a stale baseline cannot be silently mixed with new semantics.

### 12.6 Breaking-change approval gate

Approved under the project's zero-legacy directive for the v5 line; the two breaks are recorded in the changeset and are discoverable through coded errors with one-shot fixes.

---

## 13. Cross-Cutting Concerns

### 13.1 Security and privacy

The RFC's core security value: a middleware stage's declared enforcement is now an IR fact that `verifyIR` checks (`IR-INV-08`), and offline analysis distinguishes `enforced` intent from `declared` policy and `opaque` middleware. The analyzer's remediation text never suggests disabling a control as the default fix; the suggested fix is to tag the middleware or to declare a policy explicitly. Nothing logs request bodies, credentials, or metadata values.

### 13.2 Reliability and concurrency

Compilation is synchronous and single-threaded; there is no shared mutable state between compilations. Freezing removes a class of ordering-dependent failures. Hashes are pure, so they are safe to compute concurrently in separate workers.

### 13.3 Performance and scalability

`verifyIR`, projection, and hashing are compile-time costs proportional to route and stage count. The dispatch hot path is untouched: no per-request allocation, no per-request hashing, and no AX code in a root install. `deno`/`workerd` runtime throughput remains `UNMEASURED` for this change since the change adds no per-request work.

### 13.4 Runtime, portability and dependencies

`@nextrush/ax` uses only Web primitives (`TextEncoder`, `Uint8Array`, `DataView`-free byte arithmetic). No `node:*` import exists outside tests. The differential SHA-256 test imports `node:crypto` as an oracle only. Zero new dependencies were added.

### 13.5 Observability and operability

`CompiledApp.diagnostics` and `nextrush.compiler-report.v1` make compile decisions inspectable: per-route tier, deopt reasons, skipped optimizations, and security findings with epistemic state. This is the substrate a future anomaly-detection phase would read.

### 13.6 Dependency and supply-chain impact

Zero new runtime or dev dependencies. Two modules were removed from `@nextrush/ax`'s dependency surface (the regex heuristic and the FNV hashers), reducing its code and its implicit contracts.

### 13.7 Accessibility, usability, and developer experience

Every new failure carries a stable code and a one-shot fix. Middleware tagging is a one-line wrapper. Unknown security posture is reported rather than guessed, so a developer gets a specific instruction instead of a false "secure" verdict.

---

## 14. Success Metrics

### 14.1 Outcome measures

- All eleven `IR-INV-*` invariants have an injection test that observes failure and passes after restoration.
- SHA-256 output is byte-identical to `node:crypto` across ASCII, UTF-8, boundary lengths, and a 1 MiB message.
- Zero `node:crypto` imports in non-test `packages/ax/src`.
- Zero AX schema literals in root bundle targets (`FORBIDDEN_ROOT_AX_MARKERS` gate passes).
- Zero remaining production definitions of `SECURITY_MW_RE`, `fnv1a32`, `fnv1aFeed`, `fnv1aFeedByte`, `safeStableJson`.

### 14.2 Benchmark protocol

Compilation overhead from always-on `verifyIR` is measured with the existing compile/startup harness (`startup-hyperfine`, no-telemetry and telemetry arms) at `n=1000`; a regression must exceed the harness noise floor to be actionable. Per-request benchmarks are not applicable because the dispatch path is unchanged.

### 14.3 Operational objectives

A snapshot diff must be able to distinguish `breaking`, `security-weakened`, `perf-tier-regression`, and `non-breaking` for every changed route, and its exit code must reflect the most severe class present.

---

## 15. Implementation Plan & Testing

### Agent execution contract

Sequential waves, strict `RED → GREEN → REFACTOR → ATTACK`, full local verification on final `HEAD`, and no upstream push without maintainer approval.

### 15.1 Milestones

| ID | Milestone | Scope | Exit Evidence | Status |
| --- | --- | --- | --- | --- |
| `W1` | IR pass registration contract & helper de-duplication | `Application.addIrPass`, optional `Router.matchesMountPrefix`, remove `CLASS_OBSERVE_PASS_KEY`, Node `TIMED_OUT_KEY` parity, shared `sameHeaderName`, delete duplicate mount/readable helpers | Pass-manager registration tests green; parity suite green; `Observed`: `packages/core/src/application.ts:183`, `packages/router/src/router.ts:397`, `packages/runtime/src/outgoing-headers.ts:27` | `Complete` |
| `W2` | StageEffects, phase-strict PassManager, always-on verifyIR | 7-bit `StageEffects`, `STAGE_EFFECTS`, `tagStageEffects`, `classifyStageEffects`, `RouteAuthPolicy`, six tagged middleware packages, `transform`→frozen `analyze`, `IR-INV-01..11`, telemetry/class effect preservation | Phase-strict tests, invariant injection tests, middleware stage-effects tests, `compile-app` always-on verification tests all green; `Observed`: `packages/types/src/app-ir.ts:59`, `packages/core/src/compiler/pass-manager.ts:55`, `packages/core/src/compiler/verify-ir.ts:180` | `Complete` |
| `W3` | AX semantic intelligence & SHA-256 snapshot v2 | `CompiledApp.diagnostics`, `IR_COMPILER_VERSION`, semantic projection + single canonicalizer, pure-JS SHA-256, three hash functions, `nextrush.compiler-report.v1` + bundle fence, security policy analyzer, SHA-256 v2 snapshots with delta classification | SHA-256 differential vs `node:crypto`, projection/hash tests, analyzer tests, snapshot-diff tests green; bundle fence test green; `Observed`: `packages/ax/src/semantic-projection.ts:279`, `packages/ax/src/sha256.ts:95`, `packages/ax/src/security-analyzer.ts:56`, `packages/dev/src/commands/snapshot-diff.ts:248` | `Complete` |
| `P3` | Anomaly detection & real-time analytics | Out of scope for this RFC; see §4.2 and §17 | — | `Not started` |

### 15.2 Delivery sequence

1. Wave 1 contracts and de-duplication, with parity tests before and after.
2. Wave 2 semantics and enforcement; every invariant lands with its injection test.
3. Wave 3 projection/hash/report/analyzer/snapshot, with the SHA-256 oracle written first.
4. Documentation, RFC index reconciliation, and changeset.

### 15.3 Testing and verification strategy

Unit and property tests per invariant; differential SHA-256 against `node:crypto`; projection/hash determinism tests; analyzer profile-matrix tests; snapshot v1/v2 and delta-classification tests; bundle-fence test that asserts a planted AX literal fails the gate; public-surface lock tests for every new export.

### 15.4 Backward-compatibility and regression test plan

Public-surface suites for `@nextrush/types`, `@nextrush/ax` and `nextrush` are reconciled with the new exports; the deleted symbols are asserted absent. Dispatch parity and conformance suites run unchanged, proving the hot path did not move.

### 15.5 Rollout, release, and adoption plan

One coordinated minor release of `@nextrush/types`, `@nextrush/core`, `@nextrush/ax`, `nextrush`, and `@nextrush/dev`. Snapshot users regenerate once. Downstream adopters replace direct hasher imports with the AX hash functions.

### 15.6 Verification coverage and completion gate

All `validate:*` gates exit `0`, the bundle fence passes, the SHA-256 oracle passes, and independent review confirms every cited path and symbol exists on the final `HEAD`.

### 15.7 Agent handoff and execution record

Wave evidence is recorded in the engineering journey and in the per-wave changesets. This RFC is the durable decision record for the semantics.

---

## 16. Rollback & Recovery

Revert the wave branches in reverse order. Wave 3 is additive except for the snapshot format; reverting it restores FNV snapshots but invalidates SHA-256 baselines, so a rollback must be paired with regenerating baselines. Wave 2's removal of `CLASS_OBSERVE_PASS_KEY` requires Wave 1 (`addIrPass`) to be present. No npm package is published as part of the wave work itself.

---

## 17. Future Work

- **Phase 3 — anomaly detection and real-time analytics.** Consume `IR_COMPILER_VERSION`, semantic hashes and `nextrush.compiler-report.v1` to baseline compiled applications and alert on drift. Explicitly out of scope here (§4.2); this RFC only guarantees the substrate is deterministic and versioned.
- Richer effect vocabulary beyond seven bits if a concrete gate cannot be expressed (for example cache-control semantics).
- Per-route effect inference for third-party middleware that cannot be edited, via an explicit adapter API rather than heuristics.
- Signed compiler reports and signed manifest verification.
- Extending semantic delta classification to middleware-only changes that do not alter routes.

---

## 18. Open Questions

- **Q-1:** Should `RouteAuthPolicy` gain a fifth value for "authenticated but not authorized" partial enforcement, or is the `ENFORCES_AUTHZ` effect sufficient? Current answer: the effect is sufficient; no new value.
- **Q-2:** Should the analyzer's `unknown` state be a CI failure by default under `strict-api`, or remain a warning until a project opts in? Current answer: report, do not fail — failing would break existing apps on upgrade.
- **Q-3:** Should `computePlanHash` include adapter identity, which affects lowering but not semantics? Current answer: no; hashes describe semantics, not deployment.

---

## 19. Decisions Log

- **DEC-060-01:** Pass registration is explicit (`Application.addIrPass`) and duplicate names fail closed; implicit symbol hooks are deleted.
- **DEC-060-02:** Pass pipeline is phase-strict (`transform` then structurally frozen `analyze`); analyze passes may not mutate.
- **DEC-060-03:** Security semantics live in the IR as `StageEffects` + `RouteAuthPolicy` and are enforced always-on by `IR-INV-08`; untagged middleware is `unknown`, never assumed safe.
- **DEC-060-04:** One semantic projection and one canonicalizer; hashing is SHA-256 implemented in-repo on Web primitives, synchronous and dependency-free.
- **DEC-060-05:** `@nextrush/errors`'s `fnv1a32Parts` stays untouched; the snapshot envelope moves to SHA-256 v2 with a fail-fast migration error instead of an implicit conversion.
- **DEC-060-06:** AX stays out of core, types, and router; `FORBIDDEN_ROOT_AX_MARKERS` enforces zero AX bleed mechanically.
- **DEC-060-07:** Anomaly detection and real-time analytics are a separate later phase; this RFC delivers only the deterministic substrate.

---

## 20. References

### Repository sources

- `packages/types/src/app-ir.ts` — `StageEffects`, `STAGE_EFFECTS`, `CompiledAppIR`, `CompiledApp.diagnostics`, `IR_COMPILER_VERSION`, `IrDiagnostic`
- `packages/types/src/route-metadata.ts` — `RouteAuthPolicy`
- `packages/types/src/ax.ts` — `SecurityProfile`, `EpistemicState`, `KnowledgeState`
- `packages/stage-meta/src/tagging.ts` — `tagStageEffects`, `classifyStageEffects`
- `packages/core/src/application.ts` — `Application.addIrPass`
- `packages/core/src/compiler/pass-manager.ts` — `PASS_REGISTRY`, `runIrPasses`, `freezeStructuralIr`, `assertIrSchemaVersion`
- `packages/core/src/compiler/verify-ir.ts` — `verifyIR`, `IR-INV-01..11`
- `packages/core/src/compiler/compile-app.ts` — pipeline wiring
- `packages/router/src/router.ts` — `matchesMountPrefix`
- `packages/runtime/src/outgoing-headers.ts` — `sameHeaderName`
- `packages/ax/src/semantic-projection.ts` — `toSemanticProjection`, `canonicalJson`
- `packages/ax/src/sha256.ts` — `sha256Bytes`, `sha256Hex`
- `packages/ax/src/model-hash.ts` — `computeRouteSemanticHash`, `computeSemanticHash`, `computePlanHash`
- `packages/ax/src/compiled-ir.ts` — `inspectCompiledIR`, `inspectCompiledIRReport`
- `packages/ax/src/security-analyzer.ts` — `analyzeSecurityPolicy`
- `packages/ax/src/runtime.ts` — canonicalizer consumer
- `packages/dev/src/commands/snapshot-diff.ts` — v2 envelope, `SemanticDeltaCategory`, `NR_SNAPSHOT_UNSUPPORTED_VERSION`
- `packages/class/src/module-bootstrap.ts` — observe-pass registration via `addIrPass`
- `scripts/validate-bundle-size.ts` — `FORBIDDEN_ROOT_AX_MARKERS`

### Related engineering records

- `docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md`
- `docs/RFC/framework-composition/059-ir-pipeline-and-pass-manager.md`
- `docs/RFC/framework-composition/057-ax-first-platform.md`

### External specifications and prior art

- FIPS 180-4 — Secure Hash Standard (SHA-256)
- WHATWG Encoding Standard — `TextEncoder` UTF-8 encoding
- RFC 9110 — HTTP Semantics (authentication and authorization semantics referenced by the analyzer's remediation text)

### Verification artefacts

- `packages/ax/src/__tests__/sha256.test.ts`
- `packages/ax/src/__tests__/semantic-projection-and-hash.test.ts`
- `packages/ax/src/__tests__/security-analyzer.test.ts`
- `packages/core/src/__tests__/verify-ir-invariants.test.ts`
- `packages/core/src/__tests__/compile-app-always-on-verification.test.ts`
- `packages/core/src/__tests__/compiler-phase-strict-passes.test.ts`
- `packages/dev/src/commands/__tests__/snapshot-diff.test.ts`
- `scripts/__tests__/validate-bundle-size.test.ts`
