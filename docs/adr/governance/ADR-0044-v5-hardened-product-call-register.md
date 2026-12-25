# ADR-0044 — V5 Hardened Product-Call Decision Register

| Field | Value |
| --- | --- |
| **ADR ID** | `ADR-0044` |
| **Primary group** | `governance` |
| **Secondary tags** | `lifecycle`, `runtime`, `compatibility`, `security`, `release-process`, `testing`, `benchmarking` |
| **Decision status** | `Accepted — Wave 3 follow-ups complete` |
| **Implementation status** | `Implemented` (Call 1, Call 2, Call 3, Call 4 subset policy, Call 5 RFC-062 + v2.0.0 opt-in, Call 6 `PUBLISHABLE_RUNS = 9` + `E_PUBLISH_RUNS` pre-flight, Security-default 1 + changeset, and Security-default 2 complete) |
| **Decision date** | `2026-12-25` (maintainer approval of all eight items, recorded as "approve all") |
| **Last updated** | `2026-12-25` |
| **Decision owner** | `Project maintainer` |
| **Deciders** | `Project maintainer` |
| **Contributors consulted** | `Final council execution manifest; Goldfish Red Team security-default review; ADR-0044 evidence dossiers and judge verification (2026-12-25)` |
| **Governing RFC** | `—` (governance decision register; each Option B item that alters public API, lifecycle, release trains, or major-version contracts requires its own RFC before implementation — see §8.5) |
| **OpenSpec change / capability** | `—` |
| **Affected capabilities / features** | Application post-close reuse, multi-tenancy boundary, release trains / `nextrush/node`, `workerd` conformance coverage, `@nextrush/testing` body-parser parity, benchmark duration floor, `@nextrush/helmet` `reportingEndpoints` error timing, `@nextrush/cookies` `secure: 'auto'` non-loopback default |
| **Affected packages** | `@nextrush/core`, `@nextrush/testing`, `@nextrush/adapter-conformance`, `@nextrush/helmet`, `@nextrush/cookies`, `nextrush` (release-train scope), `apps/benchmark` (private harness) |
| **Compatibility impact** | `None yet` (decisions recorded only). Approved Option B items carry Behavioural or Breaking impact noted per call in §11.1 and must be delivered under their own RFC/changeset. |
| **Decision confidence** | `Medium` — technical facts verified against source at `9210d90b`; test suites were not re-executed for this register |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related decisions** | `ADR-0005`, `ADR-0006`, `ADR-0010`, `ADR-0012`, `ADR-0025`, `ADR-0043` |

---

## Adoption progress

**Decisions:** `[████████████████████]` **8 / 8 items decided** (`2026-12-25`)

**Implementation:** `[████████████████████]` **8 / 8 items implemented** (`2026-12-25`: Calls 1–3, Call 4 subset policy, Call 5 RFC-062 + `@nextrush/testing` v2.0.0 explicit `bodyParser`, Call 6 `PUBLISHABLE_RUNS = 9` + `E_PUBLISH_RUNS` pre-flight, Security-defaults 1–2)

| Criterion | Owner | Evidence / link | Status |
| --- | --- | --- | --- |
| Call 1 (`Application` post-close reuse) decided | Project maintainer | §6.1, §8.5 | ✅ Decided — Option A |
| Call 2 (Canonical multi-tenancy unit) decided | Project maintainer | §6.1, §8.5 | ✅ Decided — Option A |
| Call 3 (Release trains / `nextrush/node`) decided | Project maintainer | §6.1, §8.5 | ✅ Decided — Option A |
| Call 4 (`workerd` conformance coverage) decided | Project maintainer | §6.1, §8.5 | ✅ Decided — Option B |
| Call 5 (`@nextrush/testing` body auto-parse parity) decided | Project maintainer | §6.1, §8.5 | ✅ Decided — Option B (RFC-gated) |
| Call 6 (Benchmark duration floor) decided | Project maintainer | §6.1, §8.5 | ✅ Decided — Option B, with blocking follow-up |
| Security-default confirmation 1 (`@nextrush/helmet` `reportingEndpoints`) decided | Project maintainer | §6.2, §8.5 | ✅ Decided — synchronous fail-fast |
| Security-default confirmation 2 (`@nextrush/cookies` `secure: 'auto'`) decided | Project maintainer | §6.2, §8.5 | ✅ Decided — keep fail-closed |

---

## 0. Revision History

| Version | Date | Owner | Change | Reason |
| --- | --- | --- | --- | --- |
| `v1` | `2026-12-24` | Wave 2 Layer 1 Owner C | Initial proposed product-call register | Consolidate the 6 open maintainer-owned product calls from the final council execution manifest and the 2 security-default confirmations flagged by Goldfish Red Team |
| `v2` | `2026-12-25` | Project maintainer | Recorded decisions for all 8 items per judge-verified recommendations; corrected stale facts (Call 1 bug status, Call 5 current behavior, Call 6 committed state, helmet/cookies line references, package name) | Maintainer instruction "approve all"; evidence dossiers and judge verification at `9210d90b` |

---

## 1. Executive Summary

**Situation:** Foundation V5 closure surfaced six product-level trade-offs and two security-default behaviors that trade off compatibility, release cost, isolation promises, test rigor, benchmark wall-clock cost, and startup fail-fast vs deferred request rejection.

**Decision:** The maintainer approved all eight items on `2026-12-25`. The approved option for each item is recorded in §6 and §8.5. Approval records direction only. No runtime code, test, or benchmark configuration was changed by this register.

**Why these options:** Source verification (`9210d90b`) showed that several original premises were stale or inverted (see §2.1). The approved options follow the verified state, keep public contracts stable unless a major version is planned, and route every breaking or contract-changing item through its own RFC/changeset.

**Main cost / impact:** Option B selections for Calls 4 and 5, and Security-default 1, change behavior or reporting and must be delivered in follow-up work. Call 6 has a blocking inconsistency that must be resolved before any publishable benchmark run can pass the gate (see §8.5).

**Use this decision when:** Planning the V5 closure work for the eight items above.

**Do not use it when:** Looking for implementation details. Each approved item should be promoted into its own accepted ADR/RFC when it changes a public contract.

---

## 2. Context and Problem Statement

### 2.1 Current state (verified at `9210d90b`)

- **Product calls (6):** Listed as open maintainer calls in `/home/tanzim/research/nextrush/final-council/06_FINAL_EXECUTION_MANIFEST.md` (lines 105–120). Decided by maintainer on `2026-12-25`.
- **Benchmark profile floor (Call 6):** The `30s/15s/2s` publishable floor is **committed**, not uncommitted. It was introduced in commit `0e959a29` (`chore(v5): checkpoint waves 1-4 and zero-skip audit baseline`) and is enforced by `apps/benchmark/catalog/profiles.js:4-6`, `apps/benchmark/src/core/evidence-policy.js:5-20`, `apps/benchmark/src/gates/publishable.js:440-463`, and `apps/benchmark/src/gates/evidence-contract.js:128-133`. Prior values were `10s/3s/1s` (`standard`, `modern`) and `15s/5s/2s` (`full`).
- **Benchmark run-count defect:** `PUBLISHABLE_MIN_PAIRS = 8` (`evidence-policy.js:18`) requires at least 8 runs, but the publishable profiles default to `runs: 3` (`standard`, `profiles.js:26`), `runs: 5` (`full`, `profiles.js:41`), and `runs: 3` (`modern`, `profiles.js:56`). `publishable.js:440-444` rejects these after execution.
- **Helmet `reportingEndpoints` error timing:** In `packages/middleware/helmet/src/middleware.ts`, `hsts` (`:104-114`), `contentSecurityPolicy` (`:121-135`), `permissionsPolicy` (`:158-163`), and `clearSiteData` (`:180-182`) throw synchronously at construction. Invalid `reportingEndpoints` is captured in `deferredConfigError` (`:119`, `:184-199`) and rejected per request. The deferral was introduced by commit `cd8e55a1` (hot-path hoisting refactor) to preserve async-body throw timing for the `reportingEndpoints` tests.
- **Cookies `secure: 'auto'` non-loopback default:** In `packages/middleware/cookies/src/secure-resolution.ts`, `'auto'` returns `true` for encrypted transport, for trusted `x-forwarded-proto: https`, and for any non-loopback plain-HTTP connection. It returns `false` only for loopback IPs (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`). The stale comment at `packages/middleware/cookies/src/constants.ts:28-34` contradicts `serializer.ts:67,118-120`.
- **`@nextrush/testing` body parsing (Call 5):** The prior description "explicit parser setup" was **inverted**. `packages/testing/src/test-module.ts:191-233` unconditionally registers a hand-rolled inline body parser. It diverges from `@nextrush/body-parser` (`packages/middleware/body-parser/src/parsers/combined.ts`): it parses `multipart/*` (which body-parser rejects with 415 at `:168-175`), parses `text/*` (which body-parser disables by default at `:69-70`), and skips only `GET`/`HEAD` (body-parser also skips `OPTIONS`/`TRACE` at `:114-121`).
- **Restartable lifecycle (Call 1):** The primary generation, epoch, snapshot-rollback, and runner-disposal bugs are already fixed (`packages/core/src/application-boot.ts:888,963-975`) and covered by lifecycle tests. Four narrow edge cases remain (see §8.5).

### 2.2 Trigger and problem

- **Trigger:** Foundation V5 closure hardening and Goldfish Red Team review.
- **Problem:** Eight items sat on the boundary between engineering correctness and maintainer product/policy authority. Without a decision register, partial edits risked silently choosing irreversible contracts.
- **Cost of the current state:** Open ambiguity across lifecycle, multi-tenancy, release trains, `workerd` conformance reporting, testing parity, benchmark duration policy, and two security middleware defaults.

### 2.3 Constraints and forces

| Constraint / force | Type | Evidence or source | Effect on the decision |
| --- | --- | --- | --- |
| Maintainer authority for product and security calls | Hard | Governance & `docs/adr/TEMPLATE.md` | Approvals recorded here are the maintainer's, given explicitly on `2026-12-25` |
| Public API/lifecycle/package changes require RFC | Hard | `AGENTS.md` §8 | Option B selections that alter public contracts require follow-on RFCs before implementation |
| Conformance denominator integrity | Hard | `06_FINAL_EXECUTION_MANIFEST.md` (line 112) | Never silently filter scenarios out of the 93-scenario denominator |

### 2.4 Existing contracts and expectations

- `ADR-0012` defines bounded, per-hook-isolated `Application.close()` teardown.
- `ADR-0005` governs package tiers, sealed public surface, and deprecation policy.
- `ADR-0010` governs cross-runtime observable-parity hardening and per-cell real-runtime proof.
- `ADR-0025` establishes first-class `ctx.cookies` capability.

---

## 3. Scope and Feature / Capability Inventory

### 3.1 Decision scope

- **In scope:** Recording the approved option for all 6 maintainer-owned product calls and the 2 Goldfish Red Team security-default confirmations.
- **Out of scope:** Implementing any approved item. Code, test, and benchmark-config changes are follow-up work (§8.5).
- **Primary owner:** Project maintainer (governance).
- **Affected audiences:** Framework maintainers, application developers, adapter authors, benchmark operators, and security reviewers.

### 3.2 Feature and capability list

| Item | Current state | Decision | Contract or owner | Evidence / reference |
| --- | --- | --- | --- | --- |
| Call 1: Application post-close reuse | Restartable V5 lifecycle, primary bugs fixed; 4 narrow edge cases open | **Option A — keep restartable** | `@nextrush/core` | `packages/core/src/application-boot.ts:884-982` |
| Call 2: Canonical multi-tenancy unit | Application-level; no tenant scope primitive exists | **Option A — application-level** | `@nextrush/core` / governance | `packages/types/src/container.ts:20` |
| Call 3: Release trains / `nextrush/node` | 8 fixed packages at `4.4.0`; 39 independent public packages | **Option A — keep current trains; no `nextrush/node`** | Release governance | `.changeset/config.json:5-20`, `packages/nextrush/package.json:9-35` |
| Call 4: `workerd` conformance coverage | 15 of 93 scenarios mapped; 78 report `WORKERD_SCENARIO_NOT_EXERCISED` | **Option B — versioned capability subset, 93 denominator preserved** | `@nextrush/adapter-conformance` | `packages/adapters/conformance/src/suite.ts:17-111`, `packages/adapters/conformance/workerd-runner/conformance.workerd.test.mjs` |
| Call 5: `@nextrush/testing` body auto-parse parity | Hand-rolled auto-parser (not "explicit setup") | **Option B — explicit opt-in delegating to `@nextrush/body-parser`; hand-rolled copy removed under a major version** | `@nextrush/testing` | `packages/testing/src/test-module.ts:191-233` |
| Call 6: Benchmark duration floor | `30s/15s/2s` committed (`0e959a29`); publishable run counts below the 8-pair gate | **Option B — keep committed floor for confirmatory runs, with blocking follow-up** | `apps/benchmark` | `apps/benchmark/catalog/profiles.js:4-6`, `apps/benchmark/src/gates/publishable.js:440-444` |
| Security-default 1: `helmet` `reportingEndpoints` error timing | Deferred per-request rejection (`deferredConfigError`) | **Synchronous fail-fast at `helmet()` construction** | `@nextrush/helmet` | `packages/middleware/helmet/src/middleware.ts:119,184-199` |
| Security-default 2: `cookies` `secure: 'auto'` non-loopback default | Returns `true` for non-loopback plain HTTP | **Keep fail-closed; fix stale comment; optional dev warning** | `@nextrush/cookies` | `packages/middleware/cookies/src/secure-resolution.ts:28-33` |

### 3.3 Explicitly unaffected areas

- Existing accepted ADRs (`ADR-0001` through `ADR-0043`) — unaffected by this register.
- All runtime code paths — this register makes no code changes.

---

## 4. Decision Drivers, Requirements and Constraints

### 4.1 Decision drivers (highest priority first)

1. **Preserving explicit authority** — product, compatibility, cost, and security-default calls belong to the maintainer.
2. **Compatibility and reversibility** — prefer non-breaking options unless a breaking change is explicitly approved and gated by RFC/major version.
3. **Honest evidence and denominator integrity** — never silently filter conformance scenarios or publish stale/noisy benchmark ratios as release evidence.
4. **Security by default without silent footguns** — fail-closed transport defaults and fail-fast configuration errors.

### 4.2 Decision requirements

| ID | Requirement / invariant | Priority | Source | How it will be verified |
| --- | --- | --- | --- | --- |
| `REQ-01` | All 6 product calls are recorded with an approved option | Must | `06_FINAL_EXECUTION_MANIFEST.md` | §6.1 inspection |
| `REQ-02` | Call 6 records the committed `30s/15s/2s` floor and its run-count defect | Must | `git log -- apps/benchmark/catalog/profiles.js` | §2.1, §8.5 |
| `REQ-03` | Both Goldfish Red Team security-default confirmations are recorded with exact file paths | Must | Red Team handoff + source inspection | §6.2 inspection |
| `REQ-04` | Implementation follow-ups for each approved item are tracked, not assumed done | Must | Governance rule | §8.5, §17 |

### 4.3 Hard constraints and guardrails

- **Must preserve:** The 93-scenario conformance denominator.
- **Must not introduce:** Silent breaking changes. Breaking items are gated by RFC and major version.
- **Non-negotiable gates:** Correctness, security, compatibility, runtime portability, and maintainability remain hard gates.

---

## 5. Evidence, Assumptions and Unknowns

| ID | Claim / finding | Evidence class | Source / location | Confidence / limitation |
| --- | --- | --- | --- | --- |
| `E-01` | All 6 open maintainer calls and their recommended defaults (A vs B) | Specified | `/home/tanzim/research/nextrush/final-council/06_FINAL_EXECUTION_MANIFEST.md` (lines 105–120) | External local planning artifact |
| `E-02` | `apps/benchmark/catalog/profiles.js` publishable floor is `30s` / `15s` / `2s` and is committed in `0e959a29` | Observed | `git diff apps/benchmark/catalog/profiles.js` (clean); `git log` | Analytical wall-clock estimates only; not measured |
| `E-03` | `@nextrush/helmet` throws synchronously for `hsts`, `contentSecurityPolicy`, `permissionsPolicy`, `clearSiteData`, but defers `reportingEndpoints` errors via `deferredConfigError` | Observed | `packages/middleware/helmet/src/middleware.ts:104-199`; `helmet-config-failfast.test.ts:27-49` | Source and git history (`cd8e55a1`) confirmed; unit tests not re-executed |
| `E-04` | `@nextrush/cookies` defaults `secure` to `'auto'`, returning `true` for non-loopback plain HTTP | Observed | `packages/middleware/cookies/src/secure-resolution.ts:28-33` | Source confirmed |
| `E-05` | `@nextrush/testing` auto-registers a hand-rolled body parser that diverges from `@nextrush/body-parser` | Observed | `packages/testing/src/test-module.ts:191-233`; `packages/middleware/body-parser/src/parsers/combined.ts:69-70,114-121,168-175` | Source confirmed; tests not re-executed |
| `E-06` | Post-close `app.fetch()` silently re-boots without previously registered extensions, decorations, or top-level `onClose` hooks | Observed | `packages/core/src/application-boot.ts:858-873,946-951` | Source confirmed |

### 5.1 Assumptions that could change the outcome

| Assumption | Why it is currently reasonable | How to verify | Revisit trigger |
| --- | --- | --- | --- |
| `30s/15s/2s` gives materially lower variance than `10s/15s` | Longer duration typically reduces tail/warmup noise | Quiet-host variance study across `standard`, `modern`, `full` | Wall-clock cost blocks CI or release cadence |
| Deferred `reportingEndpoints` rejection has no caller that depends on it | Tests assert the deferred rejection, but the deferral is a refactor artifact (`cd8e55a1`) | Search for external callers of `reportingEndpoints` deferred behavior | A consumer reports relying on request-time rejection |

### 5.2 Evidence gaps

- **Quiet-host benchmark variance study** — owner: `apps/benchmark` maintainer; decision impact: whether `30s/15s/2s` is worth its wall-clock cost.
- **Consumer & release-cost evidence for `nextrush/node` / lockstep trains** — owner: release maintainer; required before adding any new package or release train.
- **Full `workerd` 93-scenario execution record** — owner: adapters maintainer; required before claiming full real-workerd coverage.
- **Judge-verified claims not re-executed:** test suites (`vitest`, `node --test` for workerd, benchmark gates) were not run for this register.

---

## 6. Options Considered

### 6.1 Six maintainer-owned product calls

| Call | Option A | Option B | Decision (2026-12-25) |
| --- | --- | --- | --- |
| **Call 1 — Application post-close reuse** | Preserve restartable V5 lifecycle; fix the narrow remaining guards | Make `close()` terminal (breaking; requires major-version RFC) | **Option A — approved** |
| **Call 2 — Canonical multi-tenancy unit** | Application-level boundary; do not claim isolation beyond tested boundary | Introduce explicit tenant scope object (new public contract; requires RFC and demonstrated consumer demand) | **Option A — approved** |
| **Call 3 — Release trains / `nextrush/node`** | Keep 8 fixed + 39 independent trains; no `nextrush/node` yet | Lockstep expansion or new `nextrush/node` subpath | **Option A — approved** |
| **Call 4 — `workerd` conformance coverage** | Attempt all 93 via shared suite (requires breaking driver rewrite; not reversible-cheap) | Versioned capability subset with the 93 denominator preserved and every scenario categorized | **Option B — approved** |
| **Call 5 — `@nextrush/testing` body auto-parse parity** | Keep hand-rolled auto-parser and document it (rejected: silent divergence) | Explicit opt-in delegating to `@nextrush/body-parser`; remove hand-rolled copy under `@nextrush/testing` v2.0.0 | **Option B — approved** (RFC-gated) |
| **Call 6 — Benchmark duration floor** | Revert `profiles.js` and the 3 enforcement files to `10s/15s` | Keep committed `30s/15s/2s` for confirmatory runs; fix run-count defect | **Option B — approved**, with blocking follow-up |

### 6.2 Two Goldfish Red Team security-default confirmations

| Confirmation | Current implemented behavior | Decision (2026-12-25) |
| --- | --- | --- |
| **Security-default 1 — `@nextrush/helmet` `reportingEndpoints` error timing** | Deferred per-request rejection via `deferredConfigError` (`middleware.ts:119,184-199`) | **Synchronous fail-fast at construction — approved** (matches `hsts`, `contentSecurityPolicy`, `permissionsPolicy`, `clearSiteData`) |
| **Security-default 2 — `@nextrush/cookies` `secure: 'auto'` non-loopback default** | `resolveAutoSecure()` returns `true` for non-loopback plain HTTP (`secure-resolution.ts:28-33`) | **Keep fail-closed — approved**; fix contradictory comment; optional once-per-process dev warning |

---

## 7. Decision Analysis and Thinking Matrix

### 7.1 Qualitative comparison

| Item | Primary driver | Option A | Option B | Chosen |
| --- | --- | --- | --- | --- |
| Call 1 (`close`/reuse) | Compatibility & reversibility | Strong — preserves V5 contract; bugs mostly fixed | Breaking — terminal state machine breaks restartable callers | A |
| Call 2 (Tenant unit) | Honest isolation boundary | Strong — avoids unproven isolation claims | Unknown — high cost without consumer demand | A |
| Call 3 (Release trains) | Operational & consumer cost | Strong — avoids lockstep churn | Weak — release blast radius without consumer evidence | A |
| Call 4 (`workerd` 93) | Denominator honesty | Weak — attempting all 93 via `dispatch` needs a breaking driver rewrite | Strong — keeps 93 denominator and categorizes gaps; additive | B |
| Call 5 (Testing parity) | Zero silent divergence | Weak — keeps a copy that diverges from production | Strong — one implementation; explicit opt-in; breaking only at major | B |
| Call 6 (Benchmark floor) | Measurement rigor | Adequate — cheaper wall-clock | Adequate — more rigor, ~2.9× wall-clock; needs run-count fix | B (with follow-up) |
| Security 1 (`helmet`) | Fail-fast clarity | Weak — accidental refactor artifact that drops `MiddlewareMeta` | Strong — catches misconfiguration at startup | Sync fail-fast |
| Security 2 (`cookies`) | Fail-closed transport security | Strong — prevents cleartext cookies on non-loopback hosts | Weak — weakens default protection | Keep fail-closed |

### 7.2 Quantitative comparison (when useful)

Judge-computed analytical wall-clock estimates (not measured; `estimateRuntime()` sums excluding server boot):

| Workload | Prior (`10s/3s/1s` or `15s/5s/2s`) | Committed (`30s/15s/2s`) | At 8 runs (`PUBLISHABLE_MIN_PAIRS`) |
| --- | --- | --- | --- |
| `modern` / core / 9 frameworks | `1.37 h` | `3.98 h` (3 runs) | `10.61 h` |
| `full` / all / 9 frameworks | `11.46 h` (`15s/5s/2s`) | `21.33 h` (5 runs) | `34.13 h` |

### 7.3 Why the selected option wins

- **Calls 1–3:** The verified source already implements the restartable lifecycle, application-level isolation, and fixed-core release trains. Changing any of them would be a breaking or release-cost change with no consumer evidence.
- **Call 4:** Option A's "attempt all 93" needs a closure-to-data driver rewrite because closures cannot cross the Node-to-`workerd` isolate boundary. Option B keeps the denominator and is additive.
- **Call 5:** The hand-rolled parser silently passes tests that production would reject (multipart 415, text handling). One implementation delegating to `@nextrush/body-parser` removes that false-green risk.
- **Call 6:** The floor is already committed and enforced across four files. Reverting it is a multi-file change, and the maintainer chose rigor for confirmatory runs. The run-count defect must be fixed either way.
- **Security 1:** Synchronous fail-fast matches the sibling validators. The deferral was a refactor artifact.
- **Security 2:** Fail-closed prevents cleartext cookie transmission. The dev-warning follow-up addresses the LAN developer footgun.

---

## 8. Decision and Rationale

### 8.1 Decision statement

**Accepted (`2026-12-25`):** The maintainer approved the option recorded in §6.1 and §6.2 for all eight items. Breaking or contract-changing items are approved in direction only; each is gated by the RFC or major-version step in §8.5 before any code change.

### 8.2 Rationale

- Corrects stale and inverted facts (Call 1 bug status, Call 5 current behavior, Call 6 committed state) before approving on top of them.
- Keeps the 93-scenario conformance denominator and routes breaking changes through RFC/changeset.
- Removes one silent divergence (testing auto-parser) and one silent config-timing inconsistency (helmet).

### 8.3 Contract of the decision

| Area | Approved outcome | Gate before implementation |
| --- | --- | --- |
| Calls 1–3 | Keep current contracts; fix the narrow remaining guards | Failing regression test first (per `AGENTS.md` §7) |
| Call 4 | Versioned capability subset with 93 denominator | Ledger schema change recorded as an RFC/ADR update |
| Call 5 | Explicit opt-in to `@nextrush/body-parser`; remove hand-rolled copy | RFC + `@nextrush/testing` v2.0.0 changeset; dependency-cycle check |
| Call 6 | Keep committed floor for confirmatory runs; fix run-count defect | Decision on run count (see §8.5) |
| Security-default 1 | Synchronous fail-fast at construction | Changeset (behavior change); update 4 tests in 3 files |
| Security-default 2 | Keep fail-closed; fix comment | Comment correction; optional dev warning as separate change |

### 8.4 Non-decisions

- Whether to raise `runs` to 8 or lower `PUBLISHABLE_MIN_PAIRS` for Call 6 is **not** decided by this register. It needs a second maintainer decision (see §8.5).
- Updating `docs/adr/TEMPLATE.md` to mirror the `governance` group folder remains a separate follow-up.

### 8.5 Follow-up work created by approved decisions

| Item | Follow-up | Owner | Blocking? |
| --- | --- | --- | --- |
| Call 1 | Add failing regression tests, then guard `assertConfigurable()` (`application.ts:315-325`) and `_compileCallback()` (`application.ts:765-783`) against `_bootResiduePoisoned`; clear `extensionLifecycleStates` destroyed state when `extend()` re-registers the same extension (`application-boot.ts:169,189`); document post-close `fetch()` re-boot and pre-boot `onClose` clearing (`application-boot.ts:951`) | `@nextrush/core` maintainer | No |
| Call 2 | Remove stale T033 claim in `docs/audits/03-gap-checklist.md:556-565` (cites a missing `isolation.test.ts`) | Docs maintainer | No |
| Call 3 | Record exact 8 fixed / 39 independent split; keep `scripts/verify-release-state.ts` as the guard; cross-link RFC-040 `:471` as the trigger for revisiting `nextrush/node` | Release maintainer | No |
| Call 4 | RFC/ADR update for versioned capability ledger; categorize all 93 IDs (`exercised`, `partial-unmapped`, `platform-limit`, `isolate-boundary-deferred`); map the 9 unmapped `workerd` tests that already satisfy canonical assertions (`conformance.workerd.test.mjs`); update `packages/adapters/conformance/README.md:74-86` | Adapters maintainer | No |
| Call 5 | RFC for `@nextrush/testing` v2.0.0; add `@nextrush/body-parser` dependency (dependency-cycle check: body-parser depends only on `errors`, `http-codec`, `stage-meta`, `types`); remove hand-rolled parser (`test-module.ts:191-233`); update `test-module.test.ts:346-490` and `http-query-method.test.ts:34-73`; correct `packages/testing/ARCHITECTURE.md:45` and README. If the v2 major is deferred, deprecate auto-parse and document the divergence instead | `@nextrush/testing` maintainer | No |
| Call 6 | **Blocking:** `publishable.js:440-444` rejects runs below `PUBLISHABLE_MIN_PAIRS = 8`, but publishable profiles default to 3 / 5 / 3 runs. Maintainer must choose: raise profile `runs` to 8 (≈10.6 h for `modern`/core/9fw), or lower the gate with measured justification. Add a pre-flight check in `publish-mode.js:27-44`. A quiet-host variance study is still needed to justify `30s/15s/2s` | `apps/benchmark` maintainer | **Yes** — publishable runs cannot pass until fixed |
| Security-default 1 | Delete `deferredConfigError` (`middleware.ts:119,184-199`); throw synchronously at construction; update `helmet-config-failfast.test.ts:27-49`, `helmet.test.ts:855-863`, `stage-effects.test.ts:39-44`; update `packages/middleware/helmet/ARCHITECTURE.md:223-232` and `README.md:275`; add changeset (behavior change) | `@nextrush/helmet` maintainer | No |
| Security-default 2 | Keep `'auto'` fail-closed; correct `constants.ts:28-34` and `serializer.ts:55-57` JSDoc; optional once-per-process non-production warning on non-loopback plain-HTTP fallback (`secure-resolution.ts:28-33`) | `@nextrush/cookies` maintainer | No |

### 8.6 Judge-verified corrections recorded in §2.1

The judge (`gemini-4-neon`, high) verified the worker dossiers at `9210d90b` and corrected three worker claims that this register now reflects:

- Call 1 edge case 3 is narrower than the worker stated: `application-boot.ts:813` clears `lifecycle.destroyed` on a successful `ready()`. The skip only occurs when the same `Extension` is re-registered and `close()` runs before `ready()`.
- Call 6 wall-clock estimates are analytical sums. Warmup is per run × framework, and scenario warmup is per concurrency × scenario.
- The helmet and conformance package names and line references are corrected here (for example `@nextrush/adapter-conformance`, not `@nextrush/adapters-conformance`).

---

## 9. Architecture and System Impact

Not applicable to this register itself — it changes no runtime architecture, dependencies, or package boundaries. Each approved Option B item must add its own architecture note in its RFC/ADR.

### 9.1 Before

See §2.1 for the verified state per call.

### 9.2 After

Pending implementation of §8.5 follow-ups. No runtime change has been made.

### 9.3 Boundaries and ownership

| Component / package | Responsibility | May depend on | Must not depend on | Owner |
| --- | --- | --- | --- | --- |
| `docs/adr/governance/` | Record governance/product-call registers | Source facts, RFCs, ADRs | Unverified claims | Project maintainer |

### 9.4 Interfaces, state and data flow

Not applicable — governance record only.

### 9.5 Architecture invariants

- **Preserved:** No silent breaking changes, no hidden filtering of conformance scenarios, and no unverified security or performance claims.

---

## 10. Algorithm, Performance and Resource Assessment

### 10.1 Algorithm and data-structure choice

Not applicable — no algorithms or data structures are changed by this register.

### 10.2 Runtime and hardware considerations

Call 6 affects CI and local benchmark wall-clock time. The committed `30s` duration, `15s` warmup, and `2s` scenario warmup roughly triple `standard`/`modern` runtime and roughly double `full` runtime versus prior values (§7.2).

### 10.3 Benchmark and profiling evidence

No quiet-host variance study is attached. The Call 6 decision is a cost-versus-rigor choice recorded by the maintainer, not a measured variance result.

---

## 11. Backward Compatibility, Legacy Behaviour and Migration

### 11.1 Compatibility assessment

| Surface | Existing contract / behaviour | Approved decision impact |
| --- | --- | --- |
| `@nextrush/core` `Application.close()` | Restartable V5 | None (Option A; bug-fix guards only) |
| Multi-tenancy boundary | Application-level | None |
| Release trains / `nextrush/node` | Fixed-core + independent | None |
| `workerd` conformance | 93-scenario denominator | Reporting schema change; denominator stays 93 (additive) |
| `@nextrush/testing` body parsing | Hand-rolled auto-parser | **Breaking** at `@nextrush/testing` v2.0.0 (removal of auto-parse default) |
| `apps/benchmark` duration floor | Committed `30s/15s/2s` | CI/local wall-clock cost; publishable run-count gate must be fixed |
| `@nextrush/helmet` `reportingEndpoints` | Deferred rejection | **Behavioural**: invalid config throws at `helmet()` construction |
| `@nextrush/cookies` `secure: 'auto'` | `true` on non-loopback HTTP | None (kept) |

### 11.2 Legacy and deprecated paths

- `@nextrush/testing` implicit body auto-parse: deprecated under Call 5 once the RFC is accepted; removed at v2.0.0.
- Helmet deferred `reportingEndpoints` rejection: removed under Security-default 1.

### 11.3 Migration plan

- **Call 5 (`@nextrush/testing`):** Callers that rely on implicit parsing add `middlewares: [bodyParser()]` (or the approved opt-in) to their test module. Migration note goes in the v2.0.0 changeset.
- **Security-default 1 (`helmet`):** Callers that pass invalid `reportingEndpoints` see the error at `helmet()` construction. Migration note goes in the changeset.

### 11.4 Versioning and mixed-version behaviour

Not applicable to this register. Versioning is set per follow-up changeset.

### 11.5 Upgrade, downgrade and rollback compatibility

The register is documentation-only and fully reversible. Each follow-up's rollback is defined in its own RFC/changeset.

---

## 12. Consequences and Accepted Trade-offs

### Positive consequences

- Auditable record of all 6 V5 product calls and 2 Red Team security-default decisions.
- Stale premises (Call 1 bug status, Call 5 parser description, Call 6 uncommitted state) are corrected before implementation.

### Negative consequences / costs accepted

- Call 6 is committed at a wall-clock cost of roughly 3× for `standard`/`modern` until the run-count decision is made.
- Call 5 and Security-default 1 introduce breaking or behavioural changes that need major-version or changeset delivery.

### Neutral consequences

- Adds the `governance` ADR group folder in `docs/adr/INDEX.md`. The `docs/adr/TEMPLATE.md` group-list sync remains a follow-up.

### Follow-up work created

- All items in §8.5 — owner: maintainers listed there.
- Update `docs/adr/TEMPLATE.md` group list to include `governance` — owner: `Project maintainer`.

### Technical debt accepted

- Temporary dual-timing in `@nextrush/helmet` remains until Security-default 1 is implemented.
- Call 6 run-count mismatch remains until §8.5 is resolved.

---

## 13. Risks, Failure Modes and Mitigations

| Risk / failure mode | Trigger / cause | Likelihood | Impact | Detection | Mitigation / recovery | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| Publishable benchmark runs fail after hours of compute | `runs` (3 / 5 / 3) below `PUBLISHABLE_MIN_PAIRS` (8) | High | Med | `publishable.js:440-444` rejection | Resolve §8.5 Call 6 blocker; add pre-flight check in `publish-mode.js` | `apps/benchmark` maintainer |
| Misconfigured `reportingEndpoints` discovered only at first request | Deferred `deferredConfigError` in `helmet` | Med | Med | First-request 500 / test failure | Security-default 1 implementation | `@nextrush/helmet` maintainer |
| Plain-HTTP LAN dev unexpectedly drops `Set-Cookie` | `secure: 'auto'` returns `true` for non-loopback HTTP | Low–Med | Low–Med | Missing cookie in browser/client on LAN IP | Document explicit `secure: false` for non-loopback HTTP dev; optional dev warning | `@nextrush/cookies` maintainer |
| `@nextrush/testing` false-green tests | Hand-rolled parser accepts inputs body-parser rejects | Med | High | Production-only 415 or undefined `ctx.body` | Call 5 implementation under v2.0.0 | `@nextrush/testing` maintainer |
| Restarted app serves requests without extensions | Post-close `fetch()` re-boots silently | Low–Med | Med | Missing decorations/extensions at runtime | Call 1 guards and documentation | `@nextrush/core` maintainer |

### 13.1 Failure behaviour

Not applicable — governance record only.

### 13.2 Residual risk

Residual risk remains in the implementation of §8.5. Decisions alone change no behavior.

---

## 14. Security, Privacy and Trust Boundaries

| Boundary / asset | Threat or misuse case | Existing / new control | Verification | Residual concern |
| --- | --- | --- | --- | --- |
| `@nextrush/helmet` `reportingEndpoints` | Invalid header/CRLF or quote injection config slipping past startup | Validation rejects with `HELMET_INVALID_REPORTING_ENDPOINT` / `HELMET_INVALID_HEADER_VALUE`; Security-default 1 moves this to construction | `packages/middleware/helmet/src/__tests__/helmet-config-failfast.test.ts` | Until Security-default 1 is implemented, errors fire per request |
| `@nextrush/cookies` `secure: 'auto'` | Session/auth cookies leaking over unencrypted non-loopback HTTP | Fail-closed: returns `true` unless loopback IP without HTTPS | `packages/middleware/cookies/src/secure-resolution.ts` | Developers on LAN HTTP must set `secure: false` explicitly |

- **Sensitive data:** Not applicable.
- **Trust assumptions:** `x-forwarded-proto` is trusted only when `trustProxy` is enabled.
- **Least privilege:** Not applicable.
- **Supply-chain / dependency impact:** Call 5 adds a `@nextrush/testing` → `@nextrush/body-parser` dependency edge; the cycle check is required before implementation.

---

## 15. Observability and Operational Readiness

Not applicable — documentation-only decision register. Operational readiness applies to each §8.5 follow-up.

---

## 16. Anti-pattern and Design-quality Review

| Anti-pattern / design smell | Relevant? | Assessment | Why it matters here | Mitigation / evidence |
| --- | --- | --- | --- | --- |
| Silent approval / invented authority | Yes | Avoided | Approvals are the maintainer's explicit instruction, recorded with date | §1, §6 |
| Stale premise approval | Yes | Corrected | Original register described uncommitted and "explicit parser" states that were not true | §2.1, §8.6 |
| Silent conformance denominator filtering | Yes | Avoided | Call 4 keeps the 93 denominator | §6.1 |
| Inconsistent config validation timing | Yes | Resolved by decision | `hsts` fails synchronously while `reportingEndpoints` defers | Security-default 1 |
| Two implementations of one contract | Yes | Flagged | Hand-rolled `@nextrush/testing` parser duplicates `@nextrush/body-parser` | Call 5 |

### 16.1 Accepted design smells or compromises

- **Concern:** `@nextrush/helmet` mixes synchronous and deferred config error timing.
- **Why accepted:** Until Security-default 1 is implemented.
- **Owner and removal trigger:** `@nextrush/helmet` maintainer; removed when Security-default 1 ships.

---

## 17. QA, Verification and Adoption Criteria

### 17.1 Decision-to-verification traceability

| Requirement / risk ID | Verification method | Expected result / pass condition | Evidence location | Status |
| --- | --- | --- | --- | --- |
| `REQ-01` | Document review against manifest | All 6 calls present with an approved option | §6.1 | ✅ Decided |
| `REQ-02` | `git log -- apps/benchmark/catalog/profiles.js` | Committed `30s/15s/2s` + `PUBLISHABLE_RUNS = 9` + `E_PUBLISH_RUNS` pre-flight | §2.1, §8.5 | ✅ Resolved |
| `REQ-03` | Source check | Both security defaults cite exact files/lines | §2.1, §6.2, §14 | ✅ Recorded |
| `REQ-04` | Follow-up tracking | All 8 items implemented with tests/docs/changesets | §8.5 | ✅ Complete |

### 17.2 Required regression and compatibility guards

- Do not merge Option B behavior for Calls 4 and 5 without the RFC/ADR and matching tests.
- Do not change `helmet` `reportingEndpoints` error timing or `cookies` `secure: 'auto'` non-loopback behavior without updating their dedicated test suites.

### 17.3 Adoption / completion criteria

1. Maintainer decisions recorded for Calls 1–6 (done `2026-12-25`).
2. Maintainer decisions recorded for both Goldfish Red Team security defaults (done `2026-12-25`).
3. Each §8.5 follow-up is implemented, tested, and, where public or breaking, has its own accepted ADR/RFC and entry in `docs/adr/INDEX.md`.
4. The Call 6 run-count decision is recorded by the maintainer before any publishable benchmark is cited as evidence.
