# ADR-0044 — V5 Hardened Product-Call Decision Register

| Field | Value |
| --- | --- |
| **ADR ID** | `ADR-0044` |
| **Primary group** | `governance` |
| **Secondary tags** | `lifecycle`, `runtime`, `compatibility`, `security`, `release-process`, `testing`, `benchmarking` |
| **Decision status** | `Proposed` (Awaiting Maintainer Sign-Off) |
| **Implementation status** | `Not started` (reversible V5 defaults preserved until maintainer approval) |
| **Decision date** | `—` (proposed; awaiting maintainer sign-off) |
| **Last updated** | `2026-12-24` |
| **Decision owner** | `Project maintainer` |
| **Deciders** | `Project maintainer` |
| **Contributors consulted** | `Final council execution manifest; Goldfish Red Team security-default review` |
| **Governing RFC** | `—` (governance decision register consolidating open product calls; any Option B selection that alters public API, lifecycle, release trains, or major-version contracts requires its own RFC before implementation) |
| **OpenSpec change / capability** | `—` |
| **Affected capabilities / features** | Application post-close reuse, multi-tenancy boundary, release trains / `nextrush/node`, `workerd` conformance coverage, `@nextrush/testing` body-parser parity, benchmark duration floor, `@nextrush/helmet` `reportingEndpoints` error timing, `@nextrush/cookies` `secure: 'auto'` non-loopback default |
| **Affected packages** | `@nextrush/core`, `@nextrush/testing`, `@nextrush/adapters-conformance`, `@nextrush/helmet`, `@nextrush/cookies`, `nextrush` (release-train scope), `apps/benchmark` (private harness) |
| **Compatibility impact** | `None` while `Proposed` (existing reversible V5 defaults preserved; Option B selections carry Behavioural or Breaking impact noted per call) |
| **Decision confidence** | `Medium` — technical trade-offs and current code defaults are inspected, but final product/cost/risk trade-offs require maintainer sign-off |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related decisions** | `ADR-0005`, `ADR-0006`, `ADR-0010`, `ADR-0012`, `ADR-0025`, `ADR-0043` |

---

## Adoption progress

**Overall:** `[░░░░░░░░░░░░░░░░░░░░]` **0% — 0 / 8 criteria complete**

| Criterion | Owner | Evidence / link | Status |
| --- | --- | --- | --- |
| Call 1 (`Application` post-close reuse) signed off by maintainer | Project maintainer | `—` | ⬜ Not started |
| Call 2 (Canonical multi-tenancy unit) signed off by maintainer | Project maintainer | `—` | ⬜ Not started |
| Call 3 (Release trains / `nextrush/node`) signed off by maintainer | Project maintainer | `—` | ⬜ Not started |
| Call 4 (`workerd` conformance coverage) signed off by maintainer | Project maintainer | `15 / 93` scenarios exercised; `78` capability exclusions | ⬜ Not started |
| Call 5 (`@nextrush/testing` body auto-parse parity) signed off by maintainer | Project maintainer | `—` | ⬜ Not started |
| Call 6 (Benchmark duration floor — `30s/15s/2s` uncommitted vs prior `10s/15s`) signed off by maintainer | Project maintainer | `apps/benchmark/catalog/profiles.js` | ⬜ Not started |
| Security-default confirmation 1 (`@nextrush/helmet` deferred `reportingEndpoints` error vs synchronous fail-fast) signed off | Project maintainer | `packages/middleware/helmet/src/middleware.ts` | ⬜ Not started |
| Security-default confirmation 2 (`@nextrush/cookies` `secure: 'auto'` non-loopback default) signed off | Project maintainer | `packages/middleware/cookies/src/secure-resolution.ts` | ⬜ Not started |

---

## 0. Revision History

| Version | Date | Owner | Change | Reason |
| --- | --- | --- | --- | --- |
| `v1` | `2026-12-24` | Wave 2 Layer 1 Owner C | Initial proposed product-call register | Consolidate the 6 open maintainer-owned product calls from the final council execution manifest and the 2 security-default confirmations flagged by Goldfish Red Team |

---

## 1. Executive Summary

**Situation:** Foundation V5 closure surfaced six open product-level trade-offs and two security-default behaviors that engineering cannot unilaterally lock because they trade off compatibility, release cost, isolation promises, test rigor, benchmark wall-clock cost, and startup fail-fast vs deferred request rejection.

**Decision:** This ADR **does not approve any change yet**. Its status is **`Proposed — Awaiting Maintainer Sign-Off`**. Until the maintainer signs off on each item individually, the repository preserves reversible V5 defaults and avoids any silent behavioral or breaking shifts.

**Why this option:** Separating reversible bug fixes from irreversible product/contract calls prevents agents or contributors from inventing maintainer approval or silently changing public contracts.

**Main cost / impact:** Each item remains open until signed off; `apps/benchmark/catalog/profiles.js` currently holds uncommitted `30s/15s/2s` publishable profile edits that explicitly require maintainer cost-vs-rigor approval before being locked or reverted.

**Use this decision when:** Tracking maintainer sign-off for the six V5 product calls and two security-default confirmations before cutting a V5 closure release or opening follow-on RFCs.

**Do not use it when:** Recording individual implementation details once a call is approved — each Option B selection (or standalone security-contract change) should be promoted into its own accepted ADR/RFC.

---

## 2. Context and Problem Statement

### 2.1 Current state

- **Product calls (6):** Listed as open maintainer calls in `/home/tanzim/research/nextrush/final-council/06_FINAL_EXECUTION_MANIFEST.md` (lines 105–120). None has maintainer approval as of `2026-12-24`.
- **Uncommitted benchmark profile change:** `apps/benchmark/catalog/profiles.js` currently has uncommitted working-tree changes moving `standard`, `full`, and `modern` publishable profiles to `PUBLISHABLE_DURATION = '30s'`, `PUBLISHABLE_WARMUP = '15s'`, `PUBLISHABLE_SCENARIO_WARMUP = '2s'` (previously `10s/3s/1s` for `standard` and `modern`, and `15s/5s/2s` for `full`).
- **Helmet `reportingEndpoints` error timing:** In `packages/middleware/helmet/src/middleware.ts` (lines 103–112 and 183–195), invalid `hsts` options throw synchronously at middleware construction time, whereas invalid `reportingEndpoints` errors are captured into `deferredConfigError` and rejected per request via `Promise.reject(err)`. Verified by `packages/middleware/helmet/src/__tests__/helmet-config-failfast.test.ts`.
- **Cookies `secure: 'auto'` non-loopback default:** In `packages/middleware/cookies/src/secure-resolution.ts` (lines 4–45), `resolveSecureOption()` defaults `cookieOptions.secure` to `'auto'`. `resolveAutoSecure()` returns `true` if transport is encrypted, `true` if `trustProxy` is true and the rightmost `x-forwarded-proto` is `https`, `false` if `ctx.ip` is in `LOOPBACK_IPS` (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`), and `true` otherwise (non-loopback plain HTTP).

### 2.2 Trigger and problem

- **Trigger:** Foundation V5 closure hardening and Goldfish Red Team review.
- **Problem:** Eight items sit on the boundary between engineering correctness and maintainer product/policy authority. Without a single decision register, partial edits risk silently choosing irreversible contracts or falsely claiming maintainer approval.
- **Cost of the current state:** Open ambiguity across lifecycle, multi-tenancy, release trains, `workerd` conformance reporting, testing parity, benchmark duration policy, and two security middleware defaults.

### 2.3 Constraints and forces

| Constraint / force | Type | Evidence or source | Effect on the decision |
| --- | --- | --- | --- |
| No invented maintainer approval | Hard | Governance & `docs/adr/TEMPLATE.md` | Status must stay `Proposed` until explicit sign-off |
| Reversible V5 defaults preserved until approval | Hard | `06_FINAL_EXECUTION_MANIFEST.md` (lines 109–114) | No breaking change may land under these calls without approval |
| Public API/lifecycle/package changes require RFC | Hard | `AGENTS.md` §8 | Option B selections that alter public contracts require follow-on RFCs |
| Conformance denominator integrity | Hard | `06_FINAL_EXECUTION_MANIFEST.md` (line 112) | Never silently filter scenarios out of the 93-scenario denominator |

### 2.4 Existing contracts and expectations

- `ADR-0012` defines bounded, per-hook-isolated `Application.close()` teardown.
- `ADR-0005` governs package tiers, sealed public surface, and deprecation policy.
- `ADR-0010` governs cross-runtime observable-parity hardening and per-cell real-runtime proof.
- `ADR-0025` establishes first-class `ctx.cookies` capability.

---

## 3. Scope and Feature / Capability Inventory

### 3.1 Decision scope

- **In scope:** Recording options, trade-offs, current working-tree state, and recommended reversible defaults for all 6 maintainer-owned product calls and the 2 Goldfish Red Team security-default confirmations.
- **Out of scope:** Implementing any Option B selection, modifying `apps/benchmark/catalog/profiles.js`, modifying `@nextrush/helmet` or `@nextrush/cookies`, or declaring any item accepted.
- **Primary owner:** Project maintainer (governance).
- **Affected audiences:** Framework maintainers, application developers, adapter authors, benchmark operators, and security reviewers.

### 3.2 Feature and capability list

| Item | Current state | Decision effect | Contract or owner | Evidence / reference |
| --- | --- | --- | --- | --- |
| Call 1: Application post-close reuse | Restartable V5 (generation bugs targeted for fix) | Pending sign-off (A: keep restartable; B: terminal close) | `@nextrush/core` | `06_FINAL_EXECUTION_MANIFEST.md` (line 109) |
| Call 2: Canonical multi-tenancy unit | Application-level | Pending sign-off (A: app-level; B: explicit tenant scope) | `@nextrush/core` / governance | `06_FINAL_EXECUTION_MANIFEST.md` (line 110) |
| Call 3: Release trains / `nextrush/node` | Fixed-core + independent trains | Pending sign-off (A: keep active trains; B: lockstep expansion) | Release governance | `06_FINAL_EXECUTION_MANIFEST.md` (line 111) |
| Call 4: `workerd` conformance coverage | 15 of 93 scenarios exercised; 78 report `WORKERD_SCENARIO_NOT_EXERCISED` | Proposed — pending maintainer sign-off (A: attempt all 93; B: versioned capability subset) | `@nextrush/adapters-conformance` | `packages/adapters/conformance/README.md` |
| Call 5: `@nextrush/testing` body auto-parse parity | Explicit parser setup | Pending sign-off (A: preserve explicit setup; B: bare-app alignment) | `@nextrush/testing` | `06_FINAL_EXECUTION_MANIFEST.md` (line 113) |
| Call 6: Benchmark duration floor | Uncommitted `30s/15s/2s` in `profiles.js` vs prior `10s/15s` | Proposed — pending maintainer sign-off (cost vs rigor) | `apps/benchmark` | `apps/benchmark/catalog/profiles.js` |
| Security-default 1: `helmet` `reportingEndpoints` error timing | Deferred per-request rejection (`deferredConfigError`) | Pending confirmation (confirm deferred vs synchronous fail-fast) | `@nextrush/helmet` | `packages/middleware/helmet/src/middleware.ts` |
| Security-default 2: `cookies` `secure: 'auto'` non-loopback default | Returns `true` for non-loopback plain HTTP | Pending confirmation (confirm secure-by-default vs alternate policy) | `@nextrush/cookies` | `packages/middleware/cookies/src/secure-resolution.ts` |

### 3.3 Explicitly unaffected areas

- Existing accepted ADRs (`ADR-0001` through `ADR-0043`) — unaffected until a maintainer approves a superseding or follow-on ADR/RFC.
- All runtime code paths — this record makes no code changes.

---

## 4. Decision Drivers, Requirements and Constraints

### 4.1 Decision drivers (highest priority first)

1. **Preserving explicit authority** — product, compatibility, cost, and security-default calls belong to the maintainer, never assumed by automation.
2. **Compatibility and reversibility** — prefer reversible V5 defaults until a breaking or major-version trade-off is explicitly approved.
3. **Honest evidence and denominator integrity** — never silently filter conformance scenarios or publish stale/noisy benchmark ratios as release evidence.
4. **Security by default without silent footguns** — confirm whether deferred config errors and non-loopback `secure: 'auto'` match the maintainer's security posture.

### 4.2 Decision requirements

| ID | Requirement / invariant | Priority | Source | How it will be verified |
| --- | --- | --- | --- | --- |
| `REQ-01` | All 6 product calls from the final council manifest are recorded with Option A and Option B | Must | `06_FINAL_EXECUTION_MANIFEST.md` | §6–§8 inspection |
| `REQ-02` | Call 6 explicitly flags the uncommitted `30s/15s/2s` edits in `apps/benchmark/catalog/profiles.js` vs prior `10s/15s` defaults | Must | Working-tree diff inspection | `git diff apps/benchmark/catalog/profiles.js` |
| `REQ-03` | Both Goldfish Red Team security-default confirmations are recorded with exact file paths | Must | Red Team handoff + source inspection | §6–§8 inspection |
| `REQ-04` | Decision status remains `Proposed` until explicit maintainer approval | Must | Governance rule | Header table + `docs/adr/INDEX.md` |

### 4.3 Hard constraints and guardrails

- **Must preserve:** Current reversible V5 defaults and the 93-scenario conformance denominator.
- **Must not introduce:** Fabricated approval dates, deciders, or silent breaking changes.
- **Non-negotiable gates:** Correctness, security, compatibility, runtime portability, and maintainability remain hard gates.

---

## 5. Evidence, Assumptions and Unknowns

| ID | Claim / finding | Evidence class | Source / location | Confidence / limitation |
| --- | --- | --- | --- | --- |
| `E-01` | All 6 open maintainer calls and their recommended defaults (A vs B) | Specified | `/home/tanzim/research/nextrush/final-council/06_FINAL_EXECUTION_MANIFEST.md` (lines 105–120) | External local planning artifact |
| `E-02` | `apps/benchmark/catalog/profiles.js` has uncommitted edits setting `standard`, `full`, and `modern` to `30s` duration, `15s` warmup, `2s` scenario warmup (prior: `10s/3s/1s` for `standard`/`modern`, `15s/5s/2s` for `full`) | Observed | `git diff apps/benchmark/catalog/profiles.js` | Uncommitted; not yet benchmarked for quiet-host variance |
| `E-03` | `@nextrush/helmet` throws synchronously for invalid `hsts` options (lines 103–112) but defers `reportingEndpoints` errors into `deferredConfigError` rejected per request (lines 183–195) | Observed | `packages/middleware/helmet/src/middleware.ts`, `packages/middleware/helmet/src/__tests__/helmet-config-failfast.test.ts` | Source and unit-test confirmed |
| `E-04` | `@nextrush/cookies` defaults `secure` to `'auto'`, returning `true` for encrypted transport, trusted `x-forwarded-proto: https`, or non-loopback IPs, and `false` only for loopback IPs without HTTPS | Observed | `packages/middleware/cookies/src/secure-resolution.ts` (lines 4–45) | Source confirmed |

### 5.1 Assumptions that could change the outcome

| Assumption | Why it is currently reasonable | How to verify | Revisit trigger |
| --- | --- | --- | --- |
| Quiet-host variance justifies `30s/15s/2s` vs `10s/15s` | Longer duration typically reduces tail/warmup noise | Quiet-host variance study across `standard`, `modern`, `full` | Maintainer rejects extra CI/wall-clock cost or data shows no material variance gain |
| Deferred `reportingEndpoints` rejection is intentional for a specific caller contract | Tests explicitly assert `await expect(mw(...)).rejects.toMatchObject({ code: 'HELMET_INVALID_REPORTING_ENDPOINT' })` | Maintainer review of `helmet-config-failfast.test.ts` | Maintainer chooses synchronous fail-fast parity with `hsts` |

### 5.2 Evidence gaps

- **Quiet-host benchmark variance study** — owner: `apps/benchmark` maintainer; decision impact: determines whether `30s/15s/2s` replaces prior `10s/15s` defaults.
- **Consumer & release-cost evidence for `nextrush/node` / lockstep trains** — owner: release maintainer; decision impact: required before adding any new package or release train.
- **Full `workerd` 93-scenario execution record** — owner: adapters maintainer; decision impact: distinguishes actual `workerd` gaps from capability subsets.

---

## 6. Options Considered

Each item below is independently signable by the maintainer. No option is marked `Chosen` yet; the `Recommended reversible default` column reflects the non-breaking holding position until sign-off.

### 6.1 Six maintainer-owned product calls

| Call | Option A (Recommended reversible V5 default) | Option B (Alternative requiring explicit approval) | Current holding status |
| --- | --- | --- | --- |
| **Call 1 — Application post-close reuse** | Preserve restartable V5 lifecycle and fix generation bugs | Make `close()` terminal (requires explicit public contract / major-version review) | Proposed — hold Option A |
| **Call 2 — Canonical multi-tenancy unit** | Application-level default (do not claim isolation beyond tested boundary) | Introduce explicit tenant scope object | Proposed — hold Option A |
| **Call 3 — Release trains / `nextrush/node`** | Active fixed-core plus independent trains (no new train without consumer/cost evidence) | Lockstep expansion across packages | Proposed — hold Option A |
| **Call 4 — `workerd` conformance coverage** | Attempt all 93 scenarios and report unsatisfied scenarios with explicit reasons | Define an explicitly versioned capability subset while preserving the full 93 denominator | Proposed — hold Option A |
| **Call 5 — `@nextrush/testing` body auto-parse parity** | Preserve explicit parser setup and document parity with bare apps | Align helper behavior with bare app via opt-in or major-version decision | Proposed — hold Option A |
| **Call 6 — Benchmark duration floor** | Retain prior measured policy (`10s/15s` publishable defaults: `standard`/`modern` `10s/3s/1s`, `full` `15s/5s/2s`) pending reproducible quiet-host variance evidence | Adopt the uncommitted `apps/benchmark/catalog/profiles.js` floor (`30s` duration, `15s` warmup, `2s` scenario warmup across `standard`, `full`, and `modern`) | **Flagged — uncommitted `30s/15s/2s` awaits cost-vs-rigor sign-off** |

### 6.2 Two Goldfish Red Team security-default confirmations

| Confirmation | Current implemented behavior | Alternative option | Holding status |
| --- | --- | --- | --- |
| **Security-default 1 — `@nextrush/helmet` `reportingEndpoints` error timing** | Deferred per-request rejection via `deferredConfigError` returning `Promise.reject(err)` (`middleware.ts:183–195`) | Synchronous fail-fast throw at `helmet()` construction time, matching `hsts` validation (`middleware.ts:103–112`) | Proposed — awaiting maintainer confirmation |
| **Security-default 2 — `@nextrush/cookies` `secure: 'auto'` non-loopback default** | `resolveAutoSecure()` returns `true` for non-loopback plain HTTP connections without trusted `x-forwarded-proto: https` (`secure-resolution.ts:28–33`) | Explicit opt-in / documented alternative policy (e.g., warn or require explicit `secure: boolean` on non-loopback HTTP) | Proposed — awaiting maintainer confirmation |

---

## 7. Decision Analysis and Thinking Matrix

### 7.1 Qualitative comparison

| Item | Primary driver | Option A / current default | Option B / alternative |
| --- | --- | --- | --- |
| Call 1 (`close`/reuse) | Compatibility & reversibility | Strong — preserves V5 contract while fixing generation bugs | Adequate/Breaking — cleaner terminal state machine, but breaks restartable callers |
| Call 2 (Tenant unit) | Honest isolation boundary | Strong — avoids claiming unproven multi-tenant isolation | Unknown — higher API/design cost until real consumer requirement exists |
| Call 3 (Release trains) | Operational & consumer cost | Strong — avoids unnecessary lockstep churn | Weak — increases release blast radius without consumer evidence |
| Call 4 (`workerd` 93) | Denominator honesty | Strong — reports every real failure/gap explicitly | Adequate — useful once platform exclusions are versioned and still reported against 93 |
| Call 5 (Testing parity) | Zero silent divergence | Strong — explicit setup matches production behavior | Adequate — reduces boilerplate, but needs opt-in or major version |
| Call 6 (Benchmark floor) | Cost vs measurement rigor | Adequate — lower CI/dev wall-clock cost, less steady-state time | Unknown — `30s/15s/2s` increases rigor and runtime cost; lacks quiet-host variance comparison |
| Security 1 (`helmet`) | Fail-fast clarity vs async contract | Adequate — matches current unit tests (`helmet-config-failfast.test.ts`) | Strong (security UX) — catches misconfiguration at startup instead of first request |
| Security 2 (`cookies`) | Fail-closed transport security | Strong — prevents accidental plaintext cookie transmission on non-loopback hosts | Weak/Risky — weakens default transport protection unless justified by explicit local-LAN DX need |

### 7.2 Quantitative comparison (when useful)

Not applicable — no controlled quiet-host variance numbers are recorded in this register for Call 6, and the remaining calls are contract/governance decisions rather than numeric benchmarks.

### 7.3 Why the selected option wins

Not applicable — **no option is selected yet**. All eight items await explicit maintainer sign-off. The holding position preserves reversible V5 defaults (`Option A` / current committed behavior) and flags `apps/benchmark/catalog/profiles.js` uncommitted edits explicitly.

---

## 8. Decision and Rationale

### 8.1 Decision statement

**Proposed (no approval granted):** We propose resolving the six V5 product calls and two Goldfish Red Team security-default confirmations explicitly in this register, keeping reversible V5 defaults until the maintainer approves each item.

### 8.2 Rationale

- Prevents silent semantic, breaking, or security-default drift during V5 closure.
- Explicitly surfaces the uncommitted `apps/benchmark/catalog/profiles.js` `30s/15s/2s` edit so it is neither accidentally committed without cost sign-off nor silently discarded.
- Distinguishes engineering defect fixes (which proceed under current contracts) from product/policy decisions (which require maintainer authority).

### 8.3 Contract of the decision (while `Proposed`)

| Area | Required holding outcome | Explicit boundary / exception |
| --- | --- | --- |
| Calls 1–5 | Keep Option A reversible V5 defaults; fix bugs consistent with current contracts | No Option B implementation without explicit approval + RFC |
| Call 6 | Flag uncommitted `30s/15s/2s` edits in `apps/benchmark/catalog/profiles.js` for explicit sign-off | Do not cite stale ratios as release evidence |
| Security-defaults 1–2 | Keep current tested behavior documented until maintainer confirms or flips to synchronous fail-fast / alternate policy | No silent change to `helmet` or `cookies` error/security defaults |

### 8.4 Non-decisions

- Every individual approval in §6 remains open pending maintainer response.
- Updating `docs/adr/TEMPLATE.md` to mirror the newly introduced `governance` group folder is deferred to a separate PR touching repository templates (out of scope for this task's owned file list).

---

## 9. Architecture and System Impact

Not applicable while `Proposed` — this register changes no runtime architecture, dependencies, or package boundaries. Before/after diagrams belong in the follow-on ADR/RFC for any approved Option B item.

### 9.1 Before

Not applicable — see §2.1 for current state across each call.

### 9.2 After

Not applicable — pending maintainer sign-off.

### 9.3 Boundaries and ownership

| Component / package | Responsibility | May depend on | Must not depend on | Owner |
| --- | --- | --- | --- | --- |
| `docs/adr/governance/` | Record governance/product-call registers | Source facts, RFCs, ADRs | Fabricated approvals | Project maintainer |

### 9.4 Interfaces, state and data flow

Not applicable — governance record only.

### 9.5 Architecture invariants

- **Preserved:** No silent breaking changes, no hidden filtering of conformance scenarios, and no unverified security/performance claims.

---

## 10. Algorithm, Performance and Resource Assessment

### 10.1 Algorithm and data-structure choice

Not applicable — no algorithms or data structures are changed by this register.

### 10.2 Runtime and hardware considerations

Not applicable except for **Call 6** (benchmark duration floor), which affects CI and local benchmark wall-clock execution time when multiplying runs × concurrency levels × scenarios by `30s` duration + `15s` warmup + `2s` scenario warmup vs prior `10s/3s/1s` (`standard`/`modern`) and `15s/5s/2s` (`full`).

### 10.3 Benchmark and profiling evidence

No quiet-host variance study is attached yet. The uncommitted `apps/benchmark/catalog/profiles.js` edits (`30s/15s/2s`) remain unverified for cost-vs-rigor trade-off until a controlled study is run and signed off.

---

## 11. Backward Compatibility, Legacy Behaviour and Migration

### 11.1 Compatibility assessment

| Surface | Existing contract / behaviour | Impact if Option A / current kept | Impact if Option B chosen |
| --- | --- | --- | --- |
| `@nextrush/core` `Application.close()` | Restartable V5 | None (bug fixes only) | Breaking (terminal close) |
| Multi-tenancy boundary | App-level | None | Additive / Behavioural |
| Release trains / `nextrush/node` | Fixed-core + independent | None | Operational / Packaging |
| `workerd` conformance | 93-scenario denominator | None | Reporting schema (denominator stays 93) |
| `@nextrush/testing` body parsing | Explicit parser setup | None | Behavioural / Breaking |
| `apps/benchmark` duration floor | Prior `10s/15s` vs uncommitted `30s/15s/2s` | None | CI/local wall-clock cost |
| `@nextrush/helmet` `reportingEndpoints` | Deferred rejection | None | Behavioural (sync throw at setup) |
| `@nextrush/cookies` `secure: 'auto'` | `true` on non-loopback HTTP | None | Security / Behavioural |

### 11.2 Legacy and deprecated paths

Not applicable — no paths are deprecated by this proposed register.

### 11.3 Migration plan

Not applicable until a maintainer selects an Option B item or flips a security default.

### 11.4 Versioning and mixed-version behaviour

Not applicable while `Proposed`.

### 11.5 Upgrade, downgrade and rollback compatibility

Fully reversible — this register modifies documentation only.

---

## 12. Consequences and Accepted Trade-offs

### Positive consequences

- Explicit, auditable queue of all 6 V5 product calls and 2 Red Team security-default confirmations.
- Uncommitted `apps/benchmark/catalog/profiles.js` changes are explicitly surfaced before release.

### Negative consequences / costs accepted

- Eight items remain open until the maintainer reviews and records decisions.

### Neutral consequences

- Adds the `governance` ADR group folder in `docs/adr/INDEX.md` (with `docs/adr/TEMPLATE.md` group-list sync noted as follow-up).

### Follow-up work created

- Maintainer sign-off on each item in §6 — owner: `Project maintainer`.
- Update `docs/adr/TEMPLATE.md` group list to include `governance` — owner: `Project maintainer`.

### Technical debt accepted

- Temporary dual-timing in `@nextrush/helmet` (`hsts` sync throw vs `reportingEndpoints` deferred rejection) remains accepted only until Security-default 1 is signed off.

---

## 13. Risks, Failure Modes and Mitigations

| Risk / failure mode | Trigger / cause | Likelihood | Impact | Detection | Mitigation / recovery | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| Silent commitment of `30s/15s/2s` benchmark floor without cost review | Merging working tree as-is | Med | Med | `git diff apps/benchmark/catalog/profiles.js` | Hold for explicit Call 6 sign-off | Project maintainer |
| Misconfigured `reportingEndpoints` discovered only at first request | Deferred `deferredConfigError` in `helmet` | Med | Med | First-request 500 / test failure | Maintainer decides sync fail-fast vs keeping deferred contract | Project maintainer |
| Plain-HTTP LAN dev unexpectedly drops `Set-Cookie` | `secure: 'auto'` returns `true` for non-loopback HTTP | Low–Med | Low–Med | Missing cookie in browser/client on LAN IP | Confirm fail-closed default and document explicit `secure: false` for non-loopback HTTP dev | Project maintainer |

### 13.1 Failure behaviour

Not applicable — governance record only.

### 13.2 Residual risk

Residual ambiguity remains until the maintainer signs off on each of the eight items.

---

## 14. Security, Privacy and Trust Boundaries

| Boundary / asset | Threat or misuse case | Existing / new control | Verification | Residual concern |
| --- | --- | --- | --- | --- |
| `@nextrush/helmet` `reportingEndpoints` | Invalid header/CRLF or quote injection config slipping past startup | Validation rejects with `HELMET_INVALID_REPORTING_ENDPOINT` / `HELMET_INVALID_HEADER_VALUE` on request | `packages/middleware/helmet/src/__tests__/helmet-config-failfast.test.ts` | Error fires per request rather than at startup until Security-default 1 is signed off |
| `@nextrush/cookies` `secure: 'auto'` | Session/auth cookies leaking over unencrypted non-loopback HTTP | Fail-closed: returns `true` unless loopback IP without HTTPS | `packages/middleware/cookies/src/secure-resolution.ts` | Ensure maintainer confirms this default rather than relaxing it silently |

- **Sensitive data:** Not applicable.
- **Trust assumptions:** `x-forwarded-proto` is trusted only when `trustProxy` is enabled.
- **Least privilege:** Not applicable.
- **Supply-chain / dependency impact:** None.

---

## 15. Observability and Operational Readiness

Not applicable — documentation-only proposed decision register. Operational readiness checks apply once individual decisions are approved and implemented.

---

## 16. Anti-pattern and Design-quality Review

| Anti-pattern / design smell | Relevant? | Assessment | Why it matters here | Mitigation / evidence |
| --- | --- | --- | --- | --- |
| Silent approval / invented authority | Yes | Avoided | Agents must never approve product calls on the maintainer's behalf | Status explicitly `Proposed` |
| Silent benchmark floor drift | Yes | Flagged | Uncommitted `30s/15s/2s` changes alter wall-clock cost and publishable rules | Call 6 explicitly flags `profiles.js` diff |
| Silent conformance denominator filtering | Yes | Avoided | Hiding unsupported `workerd` tests misrepresents parity | Call 4 preserves full 93 denominator in both options |
| Inconsistent config validation timing | Yes | Flagged | `hsts` fails synchronously while `reportingEndpoints` defers | Recorded in Security-default 1 for sign-off |

### 16.1 Accepted design smells or compromises

- **Concern:** `@nextrush/helmet` mixes synchronous (`hsts`) and deferred (`reportingEndpoints`) config error timing.
- **Why accepted:** Temporary holding state while awaiting maintainer confirmation (existing tests assert the deferred rejection).
- **Owner and removal trigger:** Project maintainer; resolved when Security-default 1 is signed off.

---

## 17. QA, Verification and Adoption Criteria

### 17.1 Decision-to-verification traceability

| Requirement / risk ID | Verification method | Expected result / pass condition | Evidence location | Status |
| --- | --- | --- | --- | --- |
| `REQ-01` | Document review against manifest | All 6 calls present with Option A and Option B | `docs/adr/governance/ADR-0044-v5-hardened-product-call-register.md` | ⬜ Awaiting sign-off |
| `REQ-02` | `git diff apps/benchmark/catalog/profiles.js` | `30s/15s/2s` uncommitted change explicitly flagged vs prior `10s/15s` | §2.1, §6.1 | ⬜ Awaiting sign-off |
| `REQ-03` | Source check | Both Goldfish Red Team security defaults cite exact files/lines | §2.1, §6.2, §14 | ⬜ Awaiting sign-off |
| `REQ-04` | Index/link validation | `ADR-0044` is registered as `Proposed` in `docs/adr/INDEX.md`; maintainer approval remains pending | `docs/adr/INDEX.md` | ✅ Complete |

### 17.2 Required regression and compatibility guards

- Do not merge Option B behavior for Calls 1–5 without an approved ADR/RFC and matching tests.
- Do not change `helmet` `reportingEndpoints` error timing or `cookies` `secure: 'auto'` non-loopback behavior without updating their dedicated test suites and recording maintainer approval.

### 17.3 Adoption / completion criteria

1. Maintainer records explicit `Option A` / `Option B` (or custom decision) for each of Calls 1–6.
2. Maintainer confirms or changes both Goldfish Red Team security defaults (`helmet` `reportingEndpoints` and `cookies` `secure: 'auto'`).
3. Each approved change spawns its own accepted ADR/RFC (if public/breaking) and updates `docs/adr/INDEX.md`.
