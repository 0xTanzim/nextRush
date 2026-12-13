# RFC-058: Unified dispatch execution and compiled route tables

| Field | Value |
|---|---|
| **RFC ID** | `RFC-058` |
| **Template version** | `vNext` |
| **Status** | `Draft` |
| **Profile** | `High-impact` |
| **Created** | `2026-12-13` |
| **Last updated** | `2026-12-13` |
| **Author(s)** | `NextRush maintainers (performance session)` |
| **Proposal owner** | `Maintainer — dispatch/router` |
| **Decision owner** | `Project maintainer` |
| **Reviewers** | `Core, router, runtime-adapter, and telemetry owners; security review for §8.6` |
| **Group** | `Framework composition` |
| **Affected packages** | `@nextrush/core`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/adapter-bun`, `@nextrush/adapter-node`, `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-serverless`, `@nextrush/class`, `@nextrush/telemetry`, `@nextrush/body-parser` (lazy-mode decision only) |
| **Change type** | `Architecture` |
| **Compatibility impact** | `Breaking` (pending explicit decisions in §18; implementation must not start on breaking surfaces before approval) |
| **Implementation status** | `Not started` |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related** | `RFC-020, RFC-057, report/DEEP-DIVE-OPTIMIZATION-2026-12-13.md (on successor branch), apps/benchmark/CLOUD-RUN-STATE-2026-12-12.md` |

**Profile rationale:** High-impact — cross-package architecture (core dispatch, router matching, runtime runners), public contracts (mounts, registration timing, parameter constraints), runtime portability (Edge code-generation limits), and performance claims that require measured evidence per milestone.

---

## Progress Tracker

**Work progress:** `[░░░░░░░░░░░░░░░░░░░░]` **0%** — **0 / 7** applicable milestones complete
**RFC status:** `Draft` · **Implementation:** `Not started` · **Updated:** `2026-12-13`
**Current focus:** `M-01` (measurement completion) — not started
**Blockers:** `DEC-Q1/Q2/Q3 in §18 must be decided before M-03/M-06 implementation`

---

## 0. Revision History

- **v0.1 — `2026-12-13`**: Initial proposal.
  **Why:** Two-machine AWS measurements and local instruction-level analysis
  located the remaining framework cost in duplicated dispatch/matching
  engines, per-request mount machinery, and the body-read path, while
  hello-world cost is already at the runtime floor. This RFC proposes
  consolidation first and compilation second, each behind measured gates.

---

## 1. Summary (TL;DR)

NextRush dispatch is implemented twice (core compose pipeline and router
route executor) and route matching twice (public `match()` and `routes()`
dispatch), with a second per-request mount mechanism beside registration-time
baking. Measured per-request framework cost is already small on simple routes
(~6% over the Bun stringify floor, ~15% over catalog raw on Node), so the
remaining work is justified by drift-risk elimination and by the weakest
measured cells (POST body handling at 0.82× raw on both runtimes), not by
hello-world micro-optimization. This RFC proposes: (1) finish the missing
measurements, (2) unify execution behind one dispatch core with sealed,
data-compiled route tables that preserve current priority semantics,
(3) tournament the Node POST executor and a codegen serializer spike behind
falsifiers, and (4) decide mounts/late-registration/constraint policy as
explicit breaking changes — no legacy shims retained.

**At a glance**

- **Problem:** Duplicated dispatch/matching engines and per-request mount +
  executor overhead; POST is the weakest measured cell; routing at scale and
  telemetry-on cost are still unmeasured.
- **Proposal:** One dispatch core, sealed data-compiled route tables,
  registration-baked mounts, measured POST/serializer tournaments, optional
  codegen phase gated on data.
- **Expected outcome:** Parity-identical dispatch with measured gains where
  ceilings exist (POST, async chains, Node adapter tax); hello-world stays
  within noise of its current floor by design.
- **Main cost / constraint:** Semantic-parity risk during flattening; breaking
  surfaces require explicit maintainer decisions (§18) before implementation.
- **Compatibility posture:** `Explicit approved exceptions required — see §12.6`

---

## 1a. Terminology

| Term | Definition in this RFC | Existing project meaning changed? |
|---|---|---|
| Data-compiled route table | Per-method dispatch tables materialized at seal time from registered routes: static map, param descriptors with precomputed segment offsets, wildcard descriptors, precomputed `Allow` header and chain step lists | No — new internal representation; external routing semantics preserved unless §18 decides otherwise |
| Sealed registration | Route/middleware registration closes at first request (boot completion); later registration is rejected with an actionable error | Yes — if Q-04 is approved; today late registration behaviour is broader |
| Interpreted fallback | The single unified dispatch core executing compiled descriptors without generated code; the only path on runtimes without code generation | No — becomes the one execution engine |
| Codegen phase | Optional later phase generating per-route JavaScript functions from the same descriptors, enabled only where a runtime capability probe succeeds | Yes — new capability, gated in §6.4/M-07 |

---

## 2. Decision Summary

### 2.1 Decision requested

- **Request:** Approve (a) the phased program in §15 — measurement completion,
  dispatch unification under a perf-neutral gate, data-compiled sealed route
  tables behind a differential-parity gate with a ≥1% end-to-end kill
  criterion, and independent Node POST / serializer tournaments;
  (b) the breaking-surface decisions in §18 (mount keys, late registration,
  lazy-body mode, constrained-param policy) before the milestones that touch
  them begin; (c) deferring raw-socket HTTP to a separate RFC.
- **Proposed direction:** Introduce one dispatch core and sealed compiled
  route tables; remove duplicate engines and per-request mount machinery.
- **Breaking change:** `Yes — surfaces in §12 pending Q-01..Q-04 decisions`
- **Migration required:** `Yes — see §12`
- **Expected blast radius:** `High` — core dispatch, router, all adapters'
  compiled paths, class pipeline parity. See §5.
- **Conditions for approval:** Q-01..Q-04 answered in §19; differential-fuzzer
  gate (§15.3) accepted as a merge gate for M-03; kill criterion accepted for M-03.

### 2.2 Decision outcome

- **Outcome:** `Pending`
- **Decision owner:** `Project maintainer`
- **Decision date:** `Pending`
- **Rationale and conditions:** `Pending — record in §19 and promote to ADR if approved`

---

## 2a. Decision Drivers

Priority (highest first):

1. **Semantic parity** — dispatch semantics (priority order, 404/405, HEAD,
   trailing slash, encoded segments, error precedence, spent-`next`
   protection) are public contract. Any flattening that changes them is a
   correctness regression regardless of speed.
2. **Measured ceilings, honestly stated** — framework JS is ~6% of Bun hello
   cost and ~13% of Node hello cost; optimization claims must be bounded by
   those shares per workload, never extrapolated from microbenchmarks.
3. **Portability** — one semantic core must run on Node (V8), Bun (JSC),
   Deno (V8), and Edge/Workers (no code generation available). Per-engine
   results stay separate; unmeasured runtimes stay labelled unmeasured.
4. **Security work is not negotiable for ranking** — UTF-8 limit enforcement,
   dot-segment rejection, and pollution guards stay; equal-work sensitivity
   analysis already shows part of the raw gap is this protective work.
5. **Maintainability / drift elimination** — duplicate engines are a proven
   defect source (historical double-`next()` divergence). One engine is a
   correctness objective even at perf-neutral outcome.
6. **Bundle and startup budgets** — compiled tables and generated code must
   stay within the bundle caps or carry measured justification in the same change.

---

## 3. Problem & Motivation

### 3.1 Current state

Request execution today passes through two independent dispatch
implementations: the core compose pipeline (unrolled runners for stack
lengths 0–3, generic dispatcher beyond) in `@nextrush/core`, and the router's
route executor (`compileExecutor` in `@nextrush/router`) which re-implements
chained execution with its own spent-next mechanism. Route matching exists in
two forms: the `routes()` dispatch path (static map → DoD param probe →
trie walk-pool) and the public `match()` API (`matchRoute`), with different
allocation profiles. Mounts exist in two forms: registration-baked prefixes
(router mount) and per-request prefix middleware (`app.route(prefix, …)`)
that canonicalizes, slices, mutates `ctx.path`/`ctx.state`, and allocates a
restore closure on every request. The Node adapter reads request bodies
through a five-closure Promise executor. These facts are source-confirmed at
the revision measured in §2.1; exact symbols are listed in §4/§20 rather than
duplicated here.

### 3.2 Problems

1. **PROB-01 — Dual dispatch/matching engines drift.** Two engines must be
   kept semantically identical by hand; historically they diverged on
   double-`next()` protection by stack length. Every fix must be made twice.
   (E-01, E-02)
2. **PROB-02 — POST body path is the weakest measured cell.** 0.822× raw on
   Bun and 0.816× raw on Node (AWS, 256 connections), with Node paying five
   capturing closures per read. Part is intentional defensive work; part is
   addressable overhead nobody has split yet. (E-03, E-04)
3. **PROB-03 — Per-request mount machinery.** Prefix mounts re-canonicalize
   and allocate per request and double-canonicalize in the sub-router,
   while baked mounts cost zero per request. (E-05)
4. **PROB-04 — Decision-relevant unknowns.** Param-heavy routing at 200+
   routes under cold cache, telemetry-on unsampled cost, ctx shape census,
   and a publishable Bun AWS rerun are all unmeasured or pending; optimizing
   before measuring them is guessing. (E-06, E-07)
5. **PROB-05 — Node uniform adapter tax.** Every Node scenario sits at
   0.82–0.92× raw with no single dominating function — diffuse glue cost
   across context construction, dispatch, and flush. (E-03)

### 3.3 Why now

The framework is early-stage with a maintainer directive of no legacy
retention, so consolidation is cheap now and expensive later (every consumer
of dual-engine semantics raises the migration cost). Simultaneously, the
measurement base just became trustworthy (two-machine AWS runs with separate
load generation, per-cell publishability, instruction-level local floors),
so ceilings can be stated numerically instead of aspirationally.

### 3.4 Evidence register

| ID | Claim / observation | Class | Source / reference | Verification state |
|---|---|---|---|---|
| E-01 | Two dispatch engines exist with different spent-next mechanisms (`middleware-fastpaths.ts` awaitSpentNext vs `segment-trie.ts` compileExecutor/sealNextAfter) | Observed | `packages/core/src/middleware-fastpaths.ts`, `packages/router/src/segment-trie.ts` | Verified |
| E-02 | Public `match()` uses a separate matcher (`match-route.ts` resolveMatch/matchRoute) from `routes()` dispatch | Observed | `packages/router/src/router.ts`, `match-route.ts` | Verified |
| E-03 | AWS geomean ratios vs raw: Bun NextRush 0.994 / Hono 0.895; Node NextRush 0.881 / Fastify 0.939 / Hono 0.802; POST weakest cell (0.822 Bun, 0.816 Node) | Observed | AWS runs `nb-bun-202612120156`, `nb-node-202612120302` REPORT.md (S3 + local fetch) | Verified |
| E-04 | Node body read allocates 5 closures + Promise per read capturing mutable state | Observed | `packages/adapters/node/src/context.ts` _readTextFastWithin | Verified |
| E-05 | Prefix mounts cost canonicalize+slice+state mutation+restore closure per request; router mounts bake at registration | Observed | `packages/core/src/route-mount.ts`, `packages/router/src/composition.ts` | Verified |
| E-06 | Local floors (insn/req): Bun TCP 3,309; manual HTTP 4,236; prestring 14,586; stringify 15,423; NextRush 16,394. Node manual TCP 12,570; prestring 37,961; NextRush 45,198 | Observed | Pinned fixed-rate perf runs, 2026-12-12 session | Verified |
| E-07 | Param-heavy Zipfian dispatch ~0.47µs/op prototype vs ~5.4µs full fetch (Response construction ~4.4µs of it, Node in-process) | Observed | Deep-dive prototype bench, 2026-12-13 | Verified |
| E-08 | Telemetry unsampled cost and param-heavy cold-cache routing | Unknown | §9 step 1 measurements | Pending |
| E-09 | Naive handwritten flat serializer is slower than native `JSON.stringify` (1.51µs vs 0.31µs, byte-different on escapes) | Observed | Prototype bench, 2026-12-13 | Verified |

---

## 4. Goals & Non-Goals

### 4.1 Goals and requirements

| ID | Goal / requirement | Priority | Acceptance condition |
|---|---|---|---|
| REQ-01 | One dispatch execution core serves app middleware, route middleware, and terminal handlers with identical next/spent-next, sync-identity, and error-precedence semantics | Must | Parity matrix (§15.3) green on old and new engines; differential fuzzer 0 divergences |
| REQ-02 | Routing semantics preserved exactly during table compilation: static > param > wildcard priority, backtracking outcomes, 404 vs 405 + `Allow`, HEAD derivation, trailing-slash and encoded-segment behaviour | Must | Differential fuzzer (generated tables × generated paths) 0 divergences; existing router suites green unmodified in expectation |
| REQ-03 | Registration seals at first request; compiled tables are immutable thereafter; late registration fails with an actionable error (pending Q-04) | Must (if Q-04 approved) | Registration-after-seal test asserts error code/message; in-flight requests unaffected |
| REQ-04 | Mounts bake at registration for direct routers; `ctx.path`/mount-key observable behaviour per Q-02 decision | Must (if Q-02 approved) | Mount suites green or updated under approved contract change; per-request mount allocation eliminated in profile |
| REQ-05 | POST path cost reduced where addressable: Node executor closures removed; defensive passes retained | Must | POST insn/req improves ≥1% interleaved A/B or candidate rolled back with recorded falsifier |
| REQ-06 | Serializer work only via codegen spike; handwritten interpreter serializers are out (falsified E-09) | Must | Generated output byte-identical to `JSON.stringify` on differential corpus, or spike stopped |
| REQ-07 | No performance claim ships without workload + frequency + rung + environment stated, and no milestone merges on a regression beyond noise | Must | Request-cost gate + bundle gate green; numbers carry §14.2 protocol |
| REQ-08 | Portability preserved: identical semantics via adapted paths on Node/Bun/Deno/Edge; codegen (if any) is capability-probed with interpreted fallback sharing one descriptor source | Must | Conformance suites green per runtime; unmeasured runtimes labelled, never extrapolated |

### 4.2 Non-goals

- **OUT-01 — Raw-socket HTTP adapter:** separate RFC with security audit; excluded here to keep this change portable and reviewable.
- **OUT-02 — Removing defensive parse work:** UTF-8 limits, dot-segment rejection, pollution guards stay regardless of ranking cost.
- **OUT-03 — Hello-world micro-slices:** sub-1% slices are explicitly not pursued; gates below enforce this.
- **OUT-04 — Codegen on Edge/Workers:** interpreted descriptors only there; no `eval`/`Function` dependence anywhere in the core path.

### 4.3 Constraints

- **Technical:** Workers forbids string code generation; Node/Bun/Deno capability differences must be probed, not assumed. Bundle caps in `scripts/validate-bundle-size.ts` are hard gates unless raised with measured justification in the same change.
- **Project:** AGENTS.md engineering constitution; OpenSpec governance for routing/middleware/DI contract changes; husky pre-push gate mirrors CI (verify + exports + probes + conformance).
- **External:** HTTP semantics (method handling, `Allow`, HEAD body suppression, encoded targets) as currently specified by the adapter conformance matrix.

---

## 5. Impact

### 5.1 Affected surface

- **Packages / modules:** `@nextrush/core` (compose, application pipeline, error-handler interaction), `@nextrush/router` (dispatch, matchRoute, mount composition, registration), `@nextrush/runtime` (web-runner, boot gate, web-context response path), adapters bun/node/deno/edge/serverless (compiled-handler consumption, Node body read), `@nextrush/class` (pipeline-stage parity), `@nextrush/telemetry` (stage-token compatibility), `@nextrush/body-parser` (lazy-mode decision only).
- **Public APIs / contracts:** `app.route()` mount behaviour and `ctx.state` mount keys (pending Q-02), late registration after seal (pending Q-04), constrained-param syntax (pending Q-03), lazy body mode (pending Q-05). `match()` result shapes and error envelopes preserved unless a decision says otherwise.
- **Runtimes / adapters:** All five adapter families consume the unified core; Node body-read path changes internally.
- **Data / storage:** None.
- **Users / contributors:** Breaking-change surfaces above require migration notes; internal contributors gain one engine to reason about.
- **Dependencies / integrations:** None new. Test-only fast-check already in catalog where property tests are added.

### 5.2 Explicitly not affected

- Error envelope wire format and error codes (pinned by existing suites).
- DI container semantics and class pipeline stage ordering (parity-gated, not redesigned here).
- Compression, static-file, and websocket packages, except as parity-matrix consumers.

### 5.3 Documentation impact

- **README:** `Yes` — mount/registration behaviour changes if Q-02/Q-04 approved.
- **ARCHITECTURE:** `Yes` — dispatch ownership and table compilation are architectural.
- **Other docs / examples / migration guide:** `Yes` — migration section for each approved break; benchmark state notes superseded by §20 references.

---

## 6. Proposed Solution (overview)

### 6.1 Problem-to-solution mapping

| Problem | Requirement | Proposed response | Expected result |
|---|---|---|---|
| PROB-01 | REQ-01, REQ-02 | One dispatch core consuming compiled route descriptors; differential fuzzer as merge gate | One semantics surface; drift class eliminated |
| PROB-02 | REQ-05 | Node POST executor tournament (state object / for-await / bodySource ceiling) | POST insn/req reduced ≥1% or candidate rolled back |
| PROB-03 | REQ-04 | Bake mounts at registration (pending Q-02) | Per-request mount cost → ~0 for direct routers |
| PROB-04 | REQ-07 | Measurement completion milestone before design freeze (M-01) | Decisions cite measured shares, not guesses |
| PROB-05 | REQ-01, REQ-08 | Unified core removes duplicated Node-side glue paths where they overlap | Node tax narrows where glue was duplicated; remainder accepted as floor |

### 6.2 Design overview

Registration produces **route descriptors**: per-method tables keyed by static
prefix, param descriptors with precomputed segment offsets and constraints,
wildcard descriptors, the ordered step list (middleware functions plus
terminal handler), a precomputed `Allow` value, and response-template
references for eligible static routes. At seal time (first request or explicit
ready), tables freeze. Per request, the single core: looks up the descriptor
(static → param-in-registration-order → wildcard, with constraint tests),
extracts params by offsets (allocating only retained param values),
executes the unrolled step list with spent-next protection (constant spent
target, sync-identity preserved when the whole chain is synchronous), and
settles through the existing precedence (app error handler → `fetch.onError`
passthrough → default format), with the runner deadline covering formatting.

### 6.3 Scope of the proposal

- **Introduced:** Sealed compiled route tables; unified step execution; differential routing fuzzer as a gate; Node POST executor replacement (tournament winner).
- **Changed:** Mount compilation at registration; registration-after-seal rejection (pending Q-04); constrained-param policy (pending Q-03).
- **Preserved:** Error envelopes/codes, `match()` result contract, HEAD-via-GET derivation, spent-next security semantics, telemetry stage events, adapter conformance outcomes.
- **Removed / deprecated:** Router route-executor as a separate engine; public `matchRoute` as a separate matcher implementation (reimplemented over compiled tables); per-request prefix-mount middleware for direct routers (pending Q-02).

### 6.4 Solution-space evaluation

| Candidate | Requirements fit | Compatibility / risk | Efficiency / complexity / operations | Decision |
|---|---|---|---|---|
| A. Unify + data-compiled tables (proposed) | Meets REQ-01..08; portable incl. Edge | Breaking surfaces gated by §18 decisions; parity risk contained by fuzzer gate | Bounded gains (ceilings in §3.4); moderate complexity; no new deps | **Selected** |
| B. Codegen AOT first | Meets REQ-01/02 only with dual-path Edge fallback | Workers forbids codegen → permanent dual paths; generated-code debugging cost | Largest dispatch win (~0.1µs/op dispatch measured) but highest risk | Deferred — gated spike in M-07 after A proves tables |
| C. Raw-socket adapter | Fails REQ-08 (no Edge), partial REQ-02 (new parser semantics) | Owns HTTP security surface; breaking adapter contract | 2–4× prototype headroom, ~2–2.5× realistic; highest ops burden | Rejected for this RFC (separate RFC if pursued) |
| D. Status quo + micro-opts only | Fails REQ-01 (drift remains) | Lowest immediate risk | <1% slices, below noise floor per gates | Rejected |

- **Hard constraints:** Semantic parity (REQ-02), security passes retained, Edge portability, bundle caps.
- **Selection rationale:** A is the only candidate satisfying all hard constraints while addressing PROB-01/03/05; B's extra ceiling is unproven until A's tables exist to generate from; C violates portability and security-ownership constraints for this change.
- **Remaining uncertainty:** Actual POST split (executor vs defensive passes), param-heavy cold routing, telemetry delta — M-01 must measure these before M-03/M-04 freeze.

---

## 6a. Trade-offs

| Benefit | Accepted cost / limitation | Why this trade-off is reasonable |
|---|---|---|
| One dispatch semantics surface | Large parity-matrix and fuzzer investment up front | Drift bugs in this area were security-relevant (double-`next()`); the gate pays for itself |
| Sealed tables | Late registration becomes an error (pending Q-04) | Immutable tables remove a race class and enable compilation; dynamic registration has no measured internal consumer |
| Data compilation without codegen | Leaves some dispatch interpretation cost on the table | Portable everywhere including Workers; codegen remains an opt-in later phase |
| Keeping defensive parse work | POST geomean stays below raw-baseline ratios | Equal-work analysis shows part of the gap is protective work; safety outranks ranking |

---

## 7. Architecture

```mermaid
flowchart TD
    REG[Registration: routes, mounts, middleware] --> CMP[Compile at seal: per-method tables, param offsets, Allow, step lists, templates]
    CMP --> TBL[(Sealed route tables)]
    REQ[Request] --> CORE[Unified dispatch core]
    TBL --> CORE
    CORE --> STEPS[Unrolled step execution<br/>spent-next protected]
    STEPS --> SETTLE[Settlement + error precedence]
    SETTLE --> ADPT[Adapter egress: Bun / Node / Deno / Edge]
```

**What the diagram proves:** registration-time compilation is the only new
structure; execution ownership stays in one core consumed by every adapter.
Router owns table construction; core owns step execution and settlement;
runtime owns runner/deadline integration. Telemetry observes step execution
through the same stage events it receives today.

### 7a. Architecture Invariants

- Matching priority (static > param > wildcard, registration order within a class) is unchanged and fuzz-proven.
- Spent-next protection: after a step settles, its slot rejects further `next()` calls on every path length and call style.
- Sync identity: an all-synchronous chain returns the shared resolved sentinel with no promise allocation.
- Error precedence: app error handler, then `fetch.onError` passthrough, then default envelope format; deadline covers formatting.
- Sealed tables are immutable; in-flight requests always observe one consistent table generation.
- No `eval`/`Function` in the core path; any future codegen is capability-probed and descriptor-generated from the same tables.

---

## 8. Detailed Design

### 8.1 Compiled route entry

Per route, at seal: method bitmap; segment descriptors
(`static literal | param {name, offsetStart, offsetEnd, constraint?} | wildcard`);
ordered step list (middleware functions with their metadata, terminal handler);
precomputed `Allow` header value; optional static response template
(serialized body + init) for routes registered with a constant handler result
shape, used only where the existing clone-cache eligibility rules hold
(JSON kind, no stream, bounded size); diagnostics name for AX tooling.

### 8.2 Matching

Per method: exact static map first; param descriptors in registration order
using offset extraction on the raw path (no per-segment slicing; only
retained param values are sliced, with decoding identical to today's
`decodeParam` semantics); constraint tests for constrained descriptors;
wildcard descriptors last. Trailing-slash, empty-segment, dot-segment, and
percent-encoded handling must reproduce current canonicalization outcomes —
the differential fuzzer (§15.3) is the arbiter, including method-mismatch
405 responses with identical `Allow` values and HEAD-via-GET derivation.

### 8.3 Execution

One step runner (state object + index, module-level step function, closures
capturing only `(state, index)`) replaces both compose and executor loops.
Sync steps preserve the resolved-sentinel fast path; async steps assimilate
thenables once through the single settler. Route-middleware chains are the
same step lists with the route handler as terminal step — no second engine.

### 8.4 Sealed registration (pending Q-04)

Tables freeze at first request or explicit ready, whichever the current boot
sequence already guarantees. Registration after seal throws an actionable
`NextRushError` (code + fix hint naming `ready()`/restart). In-flight
requests always see one table generation; no atomic-swap machinery needed
under the seal rule.

### 8.5 Mounts (pending Q-02)

Direct-router mounts flatten into the parent table at registration (prefix
segments prepended, middleware concatenated in registration order).
`ctx.path`/`ctx.state` mount-key observable behaviour follows the Q-02
decision: either preserved by compiled descriptor writes at dispatch, or
removed as a breaking change with migration guidance. Generic (non-direct)
routables keep the middleware mount path only if Q-02 so decides.

### 8.6 Constrained parameters (pending Q-03)

Proposed policy: vetted constraint subset compiled to test functions
(digits, lowercase/uppercase classes, enums, uuid shape); arbitrary-regex
constraints either rejected at registration with migration to the validation
layer (recommended under the no-legacy directive) or retained with anchored
matching, input-length caps, and documented ReDoS risk. Duplicate parameter
names are an error only within a single path; sibling routes may reuse names.

### 8.7 Body path (parallel track, M-04)

Node executor tournament exactly as designed in the deep-dive report §6.1:
state-object, `for-await`, and bodySource-ceiling candidates measured on
POST insn/req + closure counts; defensive passes (UTF-8 limit, depth,
pollution guards) are preserved in all candidates. Web fast path unchanged
unless measurements indict it.

### 8.8 Codegen phase (conditional, M-07)

Only after M-03 ships: generate per-route functions from the same descriptors
where a boot-time capability probe proves string code generation is allowed.
Generated and interpreted execution share descriptors and semantics;
differential tests compare them per route class. Workers always interpreted.

---

## 9. Alternatives Considered

### 9.1 Codegen-first AOT

- **Approach:** Generate per-route functions immediately, keep interpreted engines as fallback.
- **Advantages:** Largest dispatch ceiling (measured dispatch ~0.1µs/op).
- **Disadvantages:** Permanent dual paths on Edge; generated-code debugging; compiles today's duplication.
- **Why not selected:** Violates the one-engine goal and portability constraint; revisit as M-07 spike after tables exist.
- **Failure modes / anti-patterns avoided:** Pattern-stacking of two more execution variants.

### 9.2 Status quo / do nothing

- **Outcome:** Dual engines and per-request mounts remain; POST stays weakest cell; drift risk remains.
- **Cost of no change:** Every future dispatch fix is made twice; mount overhead persists on mounted apps.

---

## 10. Rejected Ideas

- **Handwritten flat JSON serializer** — falsified by measurement (slower and byte-different vs native stringify).
- **Deleting unrolled runners for the generic dispatcher** — measured 27–55% slower at stack lengths 2–3.
- **Per-step `bind` instead of closures** — fewer bytes, slower on both engines (existing dead-end record).
- **Removing defensive parse passes for ranking** — equal-work analysis attributes part of the gap to protective work; not traded for benchmark position.

---

## 11. Risks & Mitigations

| ID | Failure scenario | Likelihood / impact | Detection / mitigation | Owner / residual risk |
|---|---|---|---|---|
| RISK-01 | Flattened matching changes priority/backtracking outcome for some path shape | Medium / High | Differential fuzzer vs current router as merge gate (M-03); existing router suites must pass unmodified in expectation | Owner: router. Residual: generator blind spots — mitigate with seeded corpora + nightly extended runs |
| RISK-02 | Constraint regex causes ReDoS or behaviour divergence | Medium / High | Vetted-subset policy (Q-03), anchored tests, length caps, differential corpus with adversarial inputs | Owner: security review. Residual: user patterns in validation layer remain their responsibility |
| RISK-03 | Seal rule breaks legitimate late-registration consumers | Medium / Medium | Q-04 decision first; usage search across repo + tests; actionable error with migration note | Owner: maintainer. Residual: external consumers unknown — changeset major |
| RISK-04 | Compiled tables + templates grow bundle/startup beyond caps | Medium / Medium | Bundle gate in CI; registration-cost measurement in M-01; per-route template eligibility bounded (size cap) | Owner: core. Residual: cap raises need measured justification per policy |
| RISK-05 | Codegen phase misbehaves on a runtime that allows `Function` but deoptimizes it | Low / Medium | Capability probe + per-runtime insn measurement before enabling; interpreted path always available | Owner: runtime. Residual: silent path divergence if probe is wrong — parity tests per runtime |
| RISK-06 | Telemetry/AX tooling loses stage attribution in unified engine | Medium / Medium | Stage-event parity in matrix; ax trace suites must pass unmodified | Owner: telemetry. Residual: hop metadata gaps caught only by AX suites |

### 11.1 Failure analysis

Partial failure concentrates in M-03 (table swap is all-or-nothing at seal —
no partial runtime state), M-04 (executor candidates are isolated behind the
existing validated-reader contract; rollback is per-candidate), and M-06
(mount semantics — contained by keeping the middleware mount path until the
Q-02 decision lands). No data migration exists in this proposal; recovery is
code revert per milestone (§16).

---

## 12. Backward Compatibility & Migration

### 12.1 Compatibility assessment

| Surface | Impact | Evidence / rationale |
|---|---|---|
| Public API / types | Breaking (pending Q-02/Q-03/Q-04) | Mount, lazy-body, registration-timing, and constraint surfaces change only if their decisions approve removal/change |
| Runtime / adapters | Behavioural (internal) | Same wire semantics required by REQ-02/REQ-08; adapters consume new core unchanged in contract |
| Configuration / errors | Changed | New registration-time errors for duplicate params / sealed registration / rejected constraints, with codes and fix hints |
| Persisted data / wire format | None | No persisted state; HTTP wire format preserved |
| Downstream packages / plugins | Action required | Telemetry/class parity suites must pass; class pipeline stage order preserved by matrix |

### 12.2 Legacy and deprecated behaviour

| Existing path / contract | Classification | Current support commitment | Proposed treatment | Evidence / usage |
|---|---|---|---|---|
| Per-request prefix-mount middleware (`app.route`) | Supported | Current major line | Remove for direct routers (pending Q-02) | Telemetry reads mount keys (M1 record); usage beyond repo unknown |
| Lazy body mode (`defineProperty` accessor) | Supported | Current major line | Remove or stabilize (pending Q-05) | Usage measurement in M-01 |
| Late registration after ready | Supported (de facto) | Current major line | Reject after seal (pending Q-04) | Boot-freeze pattern already exists for callback compilation |
| Arbitrary-regex constrained params | Unknown — verify current syntax support before deciding | Current major line | Vet subset or cap+document (pending Q-03) | Router source audit in M-01 |
| Dual dispatch/matching engines | Private (internal) | None | Remove (core of this RFC) | §3.4 E-01/E-02 |

- **Legacy behaviour preserved:** Wire semantics, error envelopes, `match()` result shapes, HEAD/405 behaviour — all under REQ-02 parity gates.
- **Internal implementation:** Engine internals are private; replacement is the point of this RFC and needs no shim.
- **Deprecated replacement:** None staged — removals land as approved breaking changes with migration notes, per maintainer no-legacy directive.
- **Removal prerequisites:** §18 decisions recorded; migration guide entries; major changeset.
- **Exceptions:** Security-mandated spent-next semantics and defensive parse passes are preserved in all candidates (correctness over compatibility with unsafe behaviour).

### 12.3 Compatibility strategy

**Chosen strategy:** Direct replacement per milestone (no dual paths), gated by differential parity; breaking surfaces land only with their §18 decision recorded.
**Complexity guard:** No adapter/facade/shim layers are introduced; the interpreted fallback in M-07 consumes the same descriptors, so it is one engine with two executors over shared data — retired automatically on runtimes where codegen is not enabled by simply not generating.

### 12.4 Upgrade, downgrade, and version-skew behaviour

- **Upgrade:** Consumers follow the migration guide per approved break; registration-time errors surface misuse at boot, not per request.
- **Downgrade:** Code-only revert per milestone (§16); no data migration to undo.
- **Mixed versions:** Out of scope for in-process framework code; adapters and core ship in lockstep from this repo.
- **Persisted data:** None.
- **Test coverage:** Parity + differential suites run on the new engine; upgrade behaviour is the exact-match test corpus.

### 12.5 Migration safety (when data or state changes)

Not applicable — no data or state migration exists in this proposal. State is per-process and rebuilt at boot from registration calls.

### 12.6 Breaking-change approval gate

Breaks proposed: sealed registration (Q-04), mount mechanism/keys (Q-02), lazy mode (Q-05), constraint policy (Q-03). Each needs: recorded maintainer decision in §19, affected-consumer inventory (repo search + test evidence), migration steps in docs, major changeset, and the differential/parity suites as recovery evidence. Additive/staged alternatives were rejected for these surfaces because dual paths are the defect this RFC removes; that rationale must be re-confirmed at decision time.

---

## 13. Cross-Cutting Concerns

### 13.1 Security and privacy

- **Assets / trust boundaries:** Request parsing boundary (untrusted path/headers/body → router/dispatch), error envelope redaction.
- **Threats / entry points:** Path traversal sequences, encoded dot-segments, prototype-pollution keys in params/query, ReDoS via user constraints, oversized bodies.
- **Validation / identity / access:** Existing defensive passes retained verbatim (UTF-8 limits, dot-segment handling, pollution key rejection); constraint policy per §8.6.
- **Sensitive data / supply chain:** No new dependencies; generated code (M-07) is built only from framework-owned descriptors, never from request data.
- **Response:** Registration-time rejections are local/synchronous; runtime paths gain no new network surface.

### 13.2 Reliability and concurrency

- **Partial failure / retries / idempotency:** Seal is atomic (table built fully, then frozen); no partial table is observable.
- **Race conditions / ordering / isolation:** Immutable tables remove shared-mutation races; offset matching removes module-global segment-buffer fragility (§3 E-01 family).
- **Resource lifecycle / cleanup / limits:** Bounded template cache (existing caps); no per-request pool growth; body limits unchanged.

### 13.3 Performance and scalability

- **Hot-path / allocation / memory impact:** Executor/mount closure allocations removed by unification; param slicing bounded to retained values; templates bounded by count and size.
- **Workload / throughput / latency / startup impact:** Ceilings per §3.4; startup cost of compilation measured in M-01/M-03 and gated.
- **Scale limits / backpressure / capacity:** Streaming/backpressure unchanged; Bun sink queue bound is a separate correctness fix tracked outside this RFC's perf milestones.

### 13.4 Runtime, portability and dependencies

- **Runtime / adapter differences:** Interpreted core everywhere; codegen only behind capability probe (M-07). Node/Bun/Deno/Edge conformance must pass per milestone.
- **Platform / hardware assumptions:** None added; pinning/ARCH assumptions stay in benchmark harness only.
- **New or changed dependencies:** None.

### 13.5 Observability and operability

- **Logs:** Registration rejection errors are structured `NextRushError`s with codes and fix hints.
- **Metrics:** Telemetry stage events preserved through descriptor step lists; unsampled-cost measurement lands in M-01.
- **Traces / profiles:** AX trace attribution is a parity-suite requirement (RISK-06).
- **Diagnostics:** Compiled-table inspection via existing AX surface where already exposed; no new public surface in this RFC.
- **Failure detection:** Differential fuzzer + request-cost gate in CI; registration errors fail fast at boot.
- **Sensitive-data controls:** Error envelopes unchanged (redaction invariants already tested); no new telemetry fields.
- **Operational owner:** Core/router maintainers.

### 13.6 Dependency and supply-chain impact (when relevant)

Not applicable — no dependency changes. (Test-only fast-check already exists in the workspace catalog.)

### 13.7 Accessibility, usability, and developer experience (when relevant)

- **Workflow / recovery:** Registration errors must teach the fix (seal timing, duplicate param name, rejected constraint) in the error text itself, following the existing AX error conventions.
- **Accessibility / discoverability:** Migration guide entries per approved break; examples updated in the same change.

---

## 14. Success Metrics

### 14.1 Outcome measures

| Requirement | Success condition | How it is measured / verified | Baseline | Target |
|---|---|---|---|---|
| REQ-01 | One engine executes all dispatch modes | Parity matrix + code inspection (single step runner) | Two engines (E-01) | Single engine, matrix green |
| REQ-02 | Routing outcomes identical old vs new | Differential fuzzer ≥500 seeded cases/PR gate, 0 divergences | Current router behaviour corpus | 0 divergences |
| REQ-03 | Late registration rejected actionably (if approved) | Registration-after-seal test | Allowed today | Error asserted with code/message |
| REQ-04 | Mount per-request cost eliminated (if approved) | In-process allocation profile + mount suites | Closure+canonicalize per request (E-05) | ~0 per-request mount allocs; suites green |
| REQ-05 | POST insn/req improves ≥1% interleaved or candidate rolled back | Fixed-rate harness, both runtimes | AWS POST ratios 0.822/0.816 vs raw | ≥1% or recorded rollback |
| REQ-06 | Serializer spike byte-identical or stopped | Differential corpus incl. escapes/circular/BigInt | Native stringify baseline | Identical output + measured win, else stop |
| REQ-07 | No claim ships without protocol | §14.2 artifacts attached to PRs | Manual discipline | Mechanical gate (pre-push + CI) |
| REQ-08 | Conformance green per runtime | Adapter conformance suites (Bun/Node/Deno/workerd) | Current matrix | Green; unmeasured labelled |

### 14.2 Benchmark protocol (when relevant)

- **Workload:** Existing catalog scenarios plus §9/M-01 additions (Zipfian param-heavy, async downstream, error mix); every number names scenario, frequency, and rung.
- **Environment:** Local pinned fixed-rate for tournaments (instructions rung primary); AWS two-machine `c8i.xlarge` for publishable claims.
- **Method:** 15–20s warmup discarded, ≥30s steady per arm (≥60s for publishable), interleaved randomized pairs, ≥5 pairs wire / ≥10 counter pairs under powersave host contention, client CPU <70% enforced, coordinated-omission correction on open-loop runs.
- **Baseline and comparison:** Exact commits both sides; same flags, pins, payloads; paired bootstrap CI via the repo analyser.
- **Regression threshold:** Pre-registered per milestone (§15); <1% = noise = rollback.
- **Report:** Harness artifacts (REPORT.md/results.json) linked from the PR; raw samples retained.

### 14.3 Operational objectives (when relevant)

- **Reliability / performance:** No latency regression beyond noise on request-cost gate; p99 reported beside RPS in every claim.
- **Resource / failure budget:** Bundle caps respected or raised with measured justification in the same commit; GC pause totals at saturation not worse than baseline.
- **Supportability:** Registration errors self-teach; AX trace attribution intact.

---

## 15. Implementation Plan & Testing

### Agent execution contract

Before implementation, the agent must:
1. Read this RFC, linked ADRs, architecture docs, repository instructions, package
   scripts, and affected source/tests; resolve the real repository layout.
2. Inspect the branch and working tree; preserve unrelated user changes.
3. Confirm approval and implementation authorisation under repository policy.
4. Map requirements to the smallest coherent outcome slices—not one task per file.
5. Stay within approved scope; raise newly discovered scope changes for a decision.
6. Run relevant checks, record actual results, update evidence/progress, and disclose
   what was not verified. Follow repository tool and command policies.

The RFC guides work; repository policy and explicit authorisation govern execution. Never expose secrets.

### 15.1 Milestones

| ID | Outcome / owner / dependency | Checkable exit condition | Status | Evidence / blocker |
|---|---|---|---|---|
| M-01 | Measurement completion: Zipfian param-heavy, async-chain insn, POST wire decomposition, telemetry ON/OFF delta, ctx shape census recorded | Numbers with protocol in report appendix; Bun AWS rerun publishable or explicitly deferred with reason | ⬜ Not started | — |
| M-02 | Dispatch unification spike: one step runner design + parity matrix on current code | Matrix green on current engine as baseline oracle; spike report with measured deltas | ⬜ Not started | Depends Q-01 scope |
| M-03 | Data-compiled sealed tables behind unified core | Differential fuzzer 0 divergences; ≥1% end-to-end insn gain or **stop** per kill criterion; parity + conformance green | ⬜ Not started | Depends M-01, M-02, Q-03, Q-04 |
| M-04 | Node POST executor tournament winner integrated | POST insn/req ≥1% better interleaved A/B on Node, defensive passes intact, suites green | ⬜ Not started | Independent of M-03; depends M-01 |
| M-05 | Serializer codegen spike decision | Byte-identical differential corpus + measured win, or spike closed with evidence | ⬜ Not started | Independent; depends M-01 |
| M-06 | Baked mounts + lazy-body resolution per Q-02/Q-05 decisions | Mount/lazy suites green under approved contract; per-request mount cost ~0 in profile | ⬜ Not started | Depends Q-02, Q-05 |
| M-07 | Codegen AOT go/no-go spike (capability-probed, Edge excluded) | Spike measurement vs interpreted on same descriptors; go/no-go recorded in §19 | ⬜ Not started | Depends M-03 |

### 15.2 Delivery sequence

```mermaid
flowchart TD
    M1[M-01 Measure unknowns] --> M2[M-02 Unify dispatch spike]
    M1 --> M4[M-04 POST tournament]
    M2 --> M3[M-03 Compiled tables + fuzzer gate]
    M3 --> M7[M-07 Codegen spike decision]
    M1 --> M5[M-05 Serializer spike]
    M6[M-06 Baked mounts / lazy] -. depends on Q-02/Q-05 .-> M3
```

### 15.3 Testing and verification strategy

| Requirement / risk | Verification method | Test level | Pass condition | Evidence location |
|---|---|---|---|---|
| REQ-01, REQ-02 | Parity matrix (stack length × route mode × call style × sync/async × telemetry × runtime) + differential fuzzer old-vs-new router | Unit + fuzz | 0 divergences; protected-handler count 0 on double-next probes | Test reports in PR |
| REQ-03 | Registration-after-seal tests | Unit | Actionable error asserted (code + message) | Test names in PR |
| REQ-04 | Mount suites + allocation profile | Unit + bench | Suites green under approved contract; allocs ~0 | Profile artifact |
| REQ-05 | Interleaved fixed-rate A/B + closure counts | Integration + bench | ≥1% insn gain, CI excludes 0, defensive tests green | Bench artifacts |
| REQ-06 | Differential corpus vs `JSON.stringify` (escapes, surrogates, toJSON, circular, BigInt) | Property | Byte-identical or fallback path proven | Fuzz reports |
| REQ-07 | Pre-push gate + CI request-cost gate | CI | All stages pass; claims carry §14.2 protocol | CI runs |
| REQ-08 | Adapter conformance Bun/Node/Deno/workerd | E2E (real runtime) | Green per runtime or labelled unmeasured with reason | Conformance reports |

### 15.4 Backward-compatibility and regression test plan

- **Existing supported API:** `match()` shapes, error envelopes, HEAD/405 behaviour pinned by existing suites — must pass or be updated only under an approved §18 decision recorded in §19.
- **Deprecated paths:** None introduced; removals land as approved breaks, not deprecations (no-legacy directive).
- **Legacy data / formats:** None (no persisted state).
- **Previous versions / adapters:** Conformance matrix per runtime is the compatibility evidence.
- **Regression cases:** Double-`next()` after async settle, mount-state restoration on all six exits, hostile thrown values, prototype-pollution keys — existing adversarial suites are the regression corpus and must stay green.
- **Differential / golden tests:** New router differential fuzzer (M-03 gate) comparing old-engine outcomes on generated tables/paths.
- **Removal tests:** Registration-rejection and removed-mode tests assert the new contract explicitly.

### 15.5 Rollout, release, and adoption plan (when relevant)

- **Release path:** Per-milestone changesets; breaking surfaces only with their §18 decisions, collected into the next major changeset.
- **Enablement:** No flags — sealed compilation is the behaviour once M-03 lands; codegen (M-07) is capability-probed at boot if approved.
- **Rollout stages:** M-02 (internal spike) → M-04/M-05 (independent tracks) → M-03 (tables) → M-06 (mounts) → M-07 (decision only). Pause condition: any parity/fuzzer divergence.
- **Monitoring window:** Request-cost gate + bundle gate on every PR; AWS publishable rerun after M-03.
- **Adoption / migration guidance:** Migration notes per approved break in the same PR as the change.
- **Disablement / rollback trigger:** §16.
- **Completion criteria:** All applicable milestones Done with exit evidence; ADR filed if the decision is durable (§19.1).

### 15.6 Verification coverage and completion gate

- [ ] Every Must requirement has an acceptance condition.
- [ ] Every applicable requirement maps to a verification method.
- [ ] Relevant boundaries, invalid inputs, and failure paths are covered.
- [ ] Existing supported and deprecated behaviour is regression-tested where affected.
- [ ] Upgrade, downgrade, and mixed-version behaviour is tested where relevant.
- [ ] Compatibility and adapter behaviour are tested where affected.
- [ ] Performance claims have reproducible measurements where applicable.
- [ ] Security and dependency checks are complete where applicable.
- [ ] Documentation and examples listed in §5 are updated and verified.
- [ ] Milestone exit conditions are met and evidence is linked.

### 15.7 Agent handoff and execution record

At each work-session handoff, report:

- **Completed:** `None — RFC drafted 2026-12-13, awaiting decision (§19.1)`
- **In progress:** `None — M-01 has not started`
- **Blocked / unknown:** `<Blocker, owner, or evidence needed>`
- **Files / interfaces changed:** `<Exact paths and public surface; no invented paths>`
- **Checks executed:** `<Exact command, environment, exit status, and result>`
- **Checks not executed:** `<What was not run and why>`
- **Risks / side effects:** `<Migration, compatibility, generated files, or operational concern>`
- **Next action:** `<Next meaningful action, not a micro-task list>`
- **Progress refreshed:** `Yes / No — explain`

Do not claim a command passed unless its actual result was observed. Do not expose
secrets, tokens, private user data, or sensitive environment values in this record.

---

## 16. Rollback & Recovery

- **Rollback / recovery trigger:** Parity/fuzzer divergence, conformance failure, insn regression beyond noise, or bundle-cap breach without justification.
- **Decision authority:** Milestone owner proposes, maintainer approves revert of a merged milestone.
- **Rollback steps:** Revert the milestone commit(s) on the release branch; no data migration exists to undo; sealed-table state is rebuilt from registration calls on restart.
- **Data and external side effects:** None persisted; HTTP responses already served are unaffected retroactively.
- **Compatibility during rollback:** Reverted code restores prior semantics exactly (no mixed-version surface), because compilations ship atomically per milestone.
- **Verification after recovery:** Parity matrix + request-cost gate re-run on the reverted tree.
- **Known limitations:** Consumers who adopted new registration errors/constraints during a milestone window must adjust on revert — mitigated by landing breaks only in major changesets.
- **Forward recovery:** Preferred over rollback when a milestone is partially landed: fix forward under the same gates.
- **Reconciliation:** None required (no shared mutable state across versions).

---

## 17. Future Work

- **Raw-socket HTTP adapter (Level B)** — separate RFC with security audit; trigger: M-03/M-07 data shows fetch-API ceiling binding at realistic route/body workloads.
- **Streaming queue bounds** — Bun sink pending-chunk caps and stream-controller waiter queue; correctness fixes independent of this RFC's performance milestones.
- **Telemetry unsampled slimming** — only if M-01 measures >2% delta.
- **Soak suite** — sustained memory/GC drift scenarios join the publishable profile after M-01.

---

## 18. Open Questions

| ID | Question | Blocks / status | Owner / needed by |
|---|---|---|---|
| Q-01 | Does the no-backward-compatibility directive explicitly cover mount middleware + `ctx.state` mount keys, lazy-body mode, late registration, and arbitrary-regex constraints (§12 surfaces)? | Blocks M-03/M-06 approval; Open | Maintainer — before M-02 design freeze |
| Q-02 | Mount keys: preserve `ctx.state` writes from compiled descriptors (perf-neutral), or remove them as a breaking change with telemetry redesign? | Blocks M-06; Open | Maintainer + telemetry owner |
| Q-03 | Constrained params: vetted subset only (recommended), or arbitrary regex with anchoring + length cap + documented ReDoS risk? First verify current syntax support in router source during M-01 | Blocks M-03 descriptor design; Open | Maintainer + security review |
| Q-04 | Late registration: seal-and-reject (recommended) or atomic table swap? | Blocks M-03; Open | Maintainer |
| Q-05 | Lazy-body mode: delete, or stabilize `body` as a declared field (perf cost measured in M-01 usage data)? | Blocks M-06; Open | Maintainer |

---

## 19. Decisions Log

| Date / ID | Question / topic | Decision | Rationale / consequence | Owner |
|---|---|---|---|---|
| `2026-12-13 · DEC-01` | Draft issued for maintainer decision | Draft (no outcome recorded) | Evidence, options, and required decisions are recorded above; implementation must not start on breaking surfaces before §19.1 is completed | Author → maintainer |

### 19.1 Final decision record

- **Outcome:** `Pending`
- **Decision owner:** `Project maintainer`
- **Date:** `Pending`
- **Conditions / follow-ups:** `Pending`
- **ADR:** `Not yet — create on approval if the decision is durable (expected: yes for sealed compiled tables)`
- **Implementation authorisation / tracking:** `None until approved; then per-milestone authorisation under §15`

---

## 20. References

### Repository sources

- `report/DEEP-DIVE-OPTIMIZATION-2026-12-13.md` — consolidated deep-dive (supersedes the two 2026-12-12 benchmark notes on the successor branch)
- `apps/benchmark/CLOUD_RUNBOOK.md` — two-machine cloud flow, rigor checklist, profile durations
- `apps/benchmark/catalog/frameworks.js`, `profiles.js`, `scenarios.js` — benchmark targets and scenario definitions
- `packages/core/src/middleware-fastpaths.ts`, `application-pipeline.ts`, `error-handler.ts` — current dispatch/settlement/error paths
- `packages/router/src/dispatch.ts`, `match-route.ts`, `segment-trie.ts`, `canonicalize.ts` — current matching/execution
- `packages/runtime/src/web-runner.ts`, `boot-gate.ts`, `web-context-base.ts` — runner, boot compilation, context/response path
- `packages/adapters/node/src/context.ts`, `adapter.ts` — Node body read and boot gate usage
- `packages/errors/src/base.ts`, `envelope.ts`, `coerce.ts` — error serialization properties referenced in §8.9/§15.3
- `turbo.json`, `scripts/check-coverage.ts`, `scripts/validate-bundle-size.ts` — task graph and gates
- Starting points for the next agent: `openspec/specs/performance-gate/spec.md`, `openspec/specs/router/spec.md`, `openspec/specs/core-middleware/spec.md`, `openspec/specs/runtime-adapter-contract/spec.md`

### Related engineering records

- RFC-020 (framework composition integrity), RFC-057 (AX-first platform)
- AWS runs `nb-bun-202612120156`, `nb-node-202612120302` — S3 `nextrush-bench-834296118359-ap-southeast-1/runs/<id>/results/latest/REPORT.md`
- PR #89 merged perf series (clone cache, barrier fold, error fast paths, hook migration, turbo tooling)

### External specifications and prior art

- Turborepo configuration reference (official docs, accessed 2026-12-13) — `concurrency` percentage semantics, `futureFlags`, cache behaviour. Claim supported: §6.4/§8 config choices (`50%` concurrency, `githubActionsRemoteBaseRefFallback`).
- HTTP semantics as encoded in the existing adapter conformance matrix (repository-internal oracle; no external spec text relied upon beyond current behaviour).

### Verification artefacts

- **Benchmark / profile report:** AWS REPORT.md per run above; local floor/prototype benches retained in session artifacts
- **Test / CI run:** PR #89 CI (all checks green at merge); husky pre-push gate runs the same commands locally
- **Migration rehearsal:** Not applicable — no data migration (§12.5)
- **Threat / risk review:** Pending — security review required for Q-03 (constraint policy) before M-03
