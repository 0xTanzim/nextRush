<!--
===============================================================================
 NextRush Architecture Decision Record (ADR) Template — vNext
 Copy this file to create a new ADR. Do not edit the template in place.
===============================================================================

PURPOSE
  An ADR is the durable record of ONE architecturally significant decision:
  what was decided, why it was chosen, what alternatives were considered, what
  the decision changes, and how the project will preserve and verify it.

  An ADR is not an RFC, implementation plan, feature specification, audit
  report, or task tracker. The RFC explores a substantial change; the ADR
  preserves the accepted decision. Link to the detailed source instead of
  copying it.

WHEN TO WRITE AN ADR
  Write an ADR when a decision is difficult or expensive to reverse, changes a
  public or cross-package contract, affects architecture boundaries, runtime or
  platform behaviour, data ownership or format, security, reliability,
  performance strategy, compatibility, or a long-lived engineering standard.

  Do not create ADRs for routine local implementation choices, ordinary bug
  fixes, naming preferences, individual tasks, or every small step of an RFC.
  A group of tightly coupled rules may live in one ADR only when they form one
  coherent decision and are not independently reversible. Otherwise split it.

GROUPING AND ID POLICY — READ BEFORE CREATING
  1. ADRs use one globally sequential number: ADR-0001, ADR-0002, ... . Numbers
     never restart within a group and are never reused.
  2. The current repository contains 39 ADRs (through ADR-0039). On the current
     main-branch index, the next expected ID is ADR-0040. Re-read
     docs/adr/INDEX.md immediately before creation; do not assume this number is
     still free, especially when multiple agents or contributors are working.
  3. Place each ADR in its primary-group folder: docs/adr/<primary-group>/
     ADR-NNNN-<kebab-title>.md, mirroring docs/RFC/. The group name and folder
     name must match the index registry. Because the move from the old flat
     layout is already complete, any new reference must use the grouped path.
  4. Group every ADR logically. The required Primary group field is the primary
     domain classification, and the folder is that group. The central
     docs/adr/INDEX.md organises entries under the same group headings; each
     ADR keeps its globally unique filename. Never create a folder outside the
     registry or a second folder for one decision.
  5. Start with the repository's established RFC/ADR domains where they fit:
     class-runtime, request-data, runtime-adapters, framework-composition,
     package-governance, scaffolding, dev-tooling, ecosystem-interop,
     repo-tooling, release-process, design-system, documentation, governance, and
     cross-cutting. The index is the group registry. Do not invent a group per package, feature or RFC. Propose a new
     group only when a durable domain does not fit an existing one; add it to
     the index registry in the same change.
  6. Use one primary group and optional secondary tags. Choose by the primary
     owner/domain of the decision, not every package it happens to touch. A
     decision spanning several domains can use cross-cutting only when no
     existing domain is clearly primary.
  7. Before reserving an ID, search the index and existing ADRs for duplicate
     or overlapping decisions. In parallel work, reserve the ID in the change
     or coordinate with the decision owner before another author chooses it.

CREATION WORKFLOW
  1. Confirm repository root, branch and working tree; read applicable
     AGENTS.md files and the current docs/adr/INDEX.md.
  2. Search existing ADRs, RFCs, OpenSpec requirements, package architecture
     documents and source/tests for prior decisions and overlapping scope.
  3. Confirm whether the change requires an RFC under current project policy.
     Public API, routing, middleware, DI, adapter-contract, package and breaking
     changes must follow the applicable RFC gate. Do not use an ADR to bypass it.
  4. Select the primary Group, reserve the next global ID, and copy this file
     to docs/adr/<primary-group>/ADR-NNNN-<kebab-title>.md.
  5. Write the record from verified evidence. Mark unknowns honestly. Do not
     turn assumptions, benchmark guesses or intended behaviour into facts.
  6. Obtain approval from the actual decision owner(s). A draft is not an
     accepted decision merely because an agent has written it.
  7. Update docs/adr/INDEX.md under the correct group, including the title,
     status, and governing RFC (or justified absence). Validate all links.
  8. Update relevant RFC/ADR cross-links and any affected specs or architecture
     documents. Do not duplicate the full decision in several documents.
  9. Remove all authoring comments and placeholders before the ADR is accepted.

AUTHORING RULES
  - Keep the record focused and readable. Depth follows decision impact, not a
    target word count. A small decision may use concise N/A explanations.
  - Keep every numbered section heading. If a section does not apply, retain
    the heading and write: "Not applicable — <specific reason>". Never silently
    delete a section or fill it with generic boilerplate.
  - Tables should be readable on GitHub and narrow screens. Prefer several
    small tables over one very wide table. Keep cell text short and link to
    detailed evidence.
  - Use Mermaid only when a diagram explains a real boundary, flow, state or
    dependency that prose cannot explain as clearly. Choose the diagram type
    for the question; do not add decorative diagrams.
  - The comparison matrix is a reasoning aid, not a mathematical proof. Do not
    invent weights, scores, measurements, confidence or evidence to make one
    option look objectively best.
  - Distinguish measured, observed, specified, inferred and assumed claims.
    A benchmark is evidence only when its workload, environment, method and
    result can be inspected or reproduced.
  - Distinguish an accepted consequence from a future risk, a known limitation
    from an anti-pattern, and an implementation task from a durable decision.
  - Accepted decisions are immutable in meaning. Correct factual metadata or
    add a clarification transparently, but a changed decision gets a new ADR
    that supersedes the old one. Never delete or renumber an accepted ADR.
  - A new ADR should be independently understandable. It must still link to
    the RFC, specs, tests, code and related records that contain its detail.

STATUS AND PROGRESS MODEL
  Decision status and implementation status are separate dimensions.

  Decision status:
    Proposed     — written and awaiting a decision.
    Accepted     — the decision owner has approved the decision.
    Deferred     — deliberately not decided or not adopted yet; state the gate.
    Rejected     — considered and explicitly not selected.
    Withdrawn    — proposal withdrawn before a decision.
    Deprecated   — no longer recommended or applicable, but not necessarily
                   replaced by a direct successor.
    Superseded   — replaced by a newer ADR; link the successor.

  Implementation status:
    Not started | In progress | Implemented | Verified | Released | N/A

  For compatibility with existing index rows, the display label may continue
  to use "Accepted · Shipped" when Decision status is Accepted and
  Implementation status is Released. New records should store the two fields
  separately. Do not mark a decision Accepted merely because implementation
  has started, and do not mark implementation Verified without evidence.

  The 20-cell progress bar tracks the completion of the decision's explicit
  adoption/verification criteria in §17, not the quality of the decision and
  not the number of RFC phases. Calculate filled cells as round(done / total ×
  20). State the count and percentage. If the ADR has no implementation or
  adoption work, use N/A with a reason. Rejected, withdrawn and superseded
  records are terminal; do not leave a misleading active progress bar.

  Update owner, date, status, implementation status, progress and index row
  together. A progress bar that disagrees with §17 is invalid.
===============================================================================
-->

# ADR-NNNN — <Decision stated as a concise noun phrase>

<!--
Title guidance:
- Name the decision, not the question or problem.
- Prefer a precise, searchable title: "Shared request deadline ownership".
- Include a package or capability name when it materially helps discovery.
- Keep the title identical to the title in docs/adr/INDEX.md.
-->

| Field | Value |
| --- | --- |
| **ADR ID** | `ADR-NNNN` |
| **Primary group** | `request-data` |
| **Secondary tags** | `runtime`, `compatibility` or `—` |
| **Decision status** | `Proposed` |
| **Implementation status** | `Not started` |
| **Decision date** | `YYYY-MM-DD` or `—` while proposed |
| **Last updated** | `YYYY-MM-DD` |
| **Decision owner** | `<person or accountable role>` |
| **Deciders** | `<people / roles with decision authority>` |
| **Contributors consulted** | `<affected teams / maintainers / security / operations, or —>` |
| **Governing RFC** | `docs/RFC/<group>/<NNN>-<title>.md` or `—` with justification |
| **OpenSpec change / capability** | `<path or ID, or —>` |
| **Affected capabilities / features** | `<short names; details in §3>` |
| **Affected packages** | `<exact package names, or none>` |
| **Compatibility impact** | `None / Additive / Behavioural / Deprecation / Breaking / Data migration` |
| **Decision confidence** | `High / Medium / Low` — `<one-line reason>` |
| **Supersedes** | `ADR-NNNN` or `—` |
| **Superseded by** | `ADR-NNNN` or `—` |
| **Related decisions** | `ADR-NNNN`, `RFC-NNN`, or `—` |

<!--
Metadata rules:
- Do not invent a decider, approver, date, group or status.
- "Affected packages" means packages actually changed or contractually affected,
  not every package that could theoretically consume the decision.
- Compatibility impact must be based on the compatibility analysis in §11.
- High confidence means the decisive assumptions and evidence are strong; it
  does not mean the design is guaranteed to be correct.
- If there is no governing RFC, explain why the change qualifies for the
  project's documented exception. Do not write "—" without a reason in §1 or §2.
-->

---

## Adoption progress

<!--
Use this bar only for concrete adoption/verification criteria listed in §17.
20 cells; each cell represents 5 percentage points. Example below is 0%.
Do not estimate progress by intuition. For 3 criteria, 1 complete = 33% (7/20
cells); 2 complete = 67% (13/20); 3 complete = 100% (20/20).
For N/A decisions, explain why no adoption work exists and omit the bar.
-->

**Overall:** `[░░░░░░░░░░░░░░░░░░░░]` **0% — 0 / 3 criteria complete**

| Criterion | Owner | Evidence / link | Status |
| --- | --- | --- | --- |
| `<observable adoption or verification result>` | `<owner>` | `<test, PR, release or —>` | ⬜ Not started |
| `<observable adoption or verification result>` | `<owner>` | `<test, PR, release or —>` | ⬜ Not started |
| `<observable adoption or verification result>` | `<owner>` | `<test, PR, release or —>` | ⬜ Not started |

---

## 0. Revision History

<!--
Record meaningful edits to this ADR draft and later clarifications. Include
what changed, why, who changed it and when. Once accepted, do not rewrite the
decision's meaning in place; create a superseding ADR instead.
-->

| Version | Date | Owner | Change | Reason |
| --- | --- | --- | --- | --- |
| `v1` | `YYYY-MM-DD` | `<owner>` | Initial proposal | `<trigger>` |

---

## 1. Executive Summary

<!--
Write 3–6 plain-language sentences. This section must work as a standalone
summary for a maintainer or agent that has not yet opened the RFC.
Include: the situation, the chosen decision, the most important reason, the
largest cost or compatibility effect, and implementation state.
Avoid implementation detail that belongs in later sections.
-->

**Situation:** _<one sentence describing why a decision is needed>._

**Decision:** _We will <precise decision>._

**Why this option:** _<most important decision driver and evidence>._

**Main cost / impact:** _<largest accepted downside, migration or operational effect>._

**Use this decision when:** _<scope or conditions where it applies>._

**Do not use it when:** _<important boundary or exception, or N/A>._

---

## 2. Context and Problem Statement

<!--
Describe the situation as it existed when the decision was made. This section
must be understandable to a future reader who was not present in the discussion.
State facts and constraints before describing the selected answer.

Include the concrete trigger: RFC, audit finding, bug, benchmark, platform
change, incident, customer need, repeated engineering cost or policy change.
Separate current behaviour from intended behaviour. Number distinct problems
only when doing so helps traceability; do not create IDs for trivial details.
-->

### 2.1 Current state

_<Describe the existing code, API, workflow, package boundary, runtime behaviour,
data shape or operational process. Link to source files, tests or docs.>_

### 2.2 Trigger and problem

- **Trigger:** _<what forced the decision now>._
- **Problem:** _<the concrete problem, not a solution proposal>._
- **Cost of the current state:** _<user, engineering, reliability, security,
  compatibility or resource cost>._

### 2.3 Constraints and forces

| Constraint / force | Type | Evidence or source | Effect on the decision |
| --- | --- | --- | --- |
| `<constraint>` | Hard / Soft | `<source or —>` | `<what it rules in or out>` |

### 2.4 Existing contracts and expectations

_<List relevant public and internal contracts, documented guarantees, specs,
compatibility promises, package boundaries, runtime assumptions and operational
expectations. If none exist, say so explicitly.>_

---

## 3. Scope and Feature / Capability Inventory

<!--
This is the feature list for the decision. It is not a roadmap or a copy of the
entire RFC feature list. Include only capabilities whose existence, behaviour,
contract or support level this decision changes or deliberately preserves.

Use exact package/capability names. State whether each item is existing, added,
changed, deprecated, removed or explicitly unaffected. Link to its source of
truth: OpenSpec, public API, tests, package README or architecture document.
-->

### 3.1 Decision scope

- **In scope:** _<behaviours, packages, interfaces or system boundaries covered>._
- **Out of scope:** _<similar or adjacent concerns deliberately not decided here>._
- **Primary owner:** _<package / subsystem / team>._
- **Affected audiences:** _<application developers, package consumers, adapter
  authors, maintainers, operators, agent workflows, or those that apply>._

### 3.2 Feature and capability list

| Feature / capability | Current state | Decision effect | Contract or owner | Evidence / reference |
| --- | --- | --- | --- | --- |
| `<exact name>` | Existing / Planned / Legacy | Preserve / Add / Change / Deprecate / Remove | `<API, spec or package>` | `<link>` |

### 3.3 Explicitly unaffected areas

- _`<area>` — unaffected because `<specific boundary>`._
- _`<area>` — unaffected because `<specific boundary>`._

---

## 4. Decision Drivers, Requirements and Constraints

<!--
List the criteria used to choose between options, in priority order. Drivers
must be specific enough to compare alternatives. Do not repeat every global
engineering principle; reference the canonical policy and list the ones that
actually affect this decision.

If the governing RFC or OpenSpec already defines requirements, reference those
IDs rather than creating duplicate requirements. For a small decision without
an RFC, add only the minimum decision-specific requirements needed to make the
choice verifiable.
-->

### 4.1 Decision drivers (highest priority first)

1. **`<driver>`** — _why it matters for this decision>._
2. **`<driver>`** — _why it matters>._
3. **`<driver>`** — _why it matters>._

### 4.2 Decision requirements

| ID | Requirement / invariant | Priority | Source | How it will be verified |
| --- | --- | --- | --- | --- |
| `REQ-01` | `<observable requirement>` | Must / Should / Could | `<RFC / OpenSpec / policy / issue>` | `<test, check or evidence>` |

### 4.3 Hard constraints and guardrails

- **Must preserve:** _<contract, invariant, runtime support, security property>._
- **Must not introduce:** _<dependency, coupling, data exposure, resource risk>._
- **Allowed trade-offs:** _<what can be exchanged and under which conditions>._
- **Non-negotiable gates:** correctness, security, compatibility, runtime
  portability and maintainability remain hard gates unless an authorised
  exception is explicitly recorded.

---

## 5. Evidence, Assumptions and Unknowns

<!--
This section is a guard against plausible but unsupported reasoning.
Identify the evidence that actually influenced the decision. Link to exact
sources where possible. For benchmarks, include the full reproducibility
context in §10 or a linked report.

Use the labels exactly:
- Observed: behaviour directly reproduced or inspected.
- Measured: quantified through a stated and repeatable method.
- Specified: required by a current spec, contract or standard.
- Inferred: conclusion reasoned from available evidence.
- Assumption: accepted for now but not verified.
- Unknown: information not available at decision time.
-->

| ID | Claim / finding | Evidence class | Source / location | Confidence / limitation |
| --- | --- | --- | --- | --- |
| `E-01` | `<what the evidence establishes>` | Observed / Measured / Specified / Inferred / Assumption / Unknown | `<link, path, test, report or command>` | `<limitation>` |

### 5.1 Assumptions that could change the outcome

| Assumption | Why it is currently reasonable | How to verify | Revisit trigger |
| --- | --- | --- | --- |
| `<assumption>` | `<reason>` | `<probe / test / source>` | `<event or result>` |

### 5.2 Evidence gaps

- _`<missing evidence>` — owner: `<owner>`; decision impact: `<why it matters>`._
- _If there are no material evidence gaps, state that and explain why._

---

## 6. Options Considered

<!--
List real, technically viable options that were considered. Include the chosen
option, at least one credible alternative where one exists, and the status quo
("do nothing") unless doing nothing is genuinely impossible. If a route was
ruled out before serious evaluation, state why it was not viable.

An option must be described fairly. Do not create a weak alternative just to
make the chosen option look good. Link to the RFC for detailed exploration.
-->

| Option | Short description | Status | Main strength | Main weakness |
| --- | --- | --- | --- | --- |
| `<Option A>` | `<mechanism / architecture>` | Chosen / Rejected / Deferred | `<specific advantage>` | `<specific cost>` |
| `<Option B>` | `<mechanism / architecture>` | Rejected | `<specific advantage>` | `<specific cost>` |
| `Do nothing` | Keep current behaviour | Rejected / Accepted temporarily | `<avoids migration>` | `<cost of status quo>` |

### 6.1 Options not evaluated in depth

- **`<option>`** — _Not evaluated because `<objective reason>`._
- _Use N/A when all viable options were evaluated._

---

## 7. Decision Analysis and Thinking Matrix

<!--
This is the explicit thinking table. Compare each viable option against the
ordered drivers in §4. Use Strong / Adequate / Weak / Unknown only as a concise
signal; every non-obvious rating needs a reason or evidence reference.

Use numeric measurements when they exist and matter. Weighted scoring is
optional and should be used only when the weights have a defensible basis.
Never add up subjective labels and present the result as scientific precision.
A close result is a reason to state uncertainty, not to force a winner.
-->

### 7.1 Qualitative comparison

| Decision driver | Priority | Chosen option | Alternative A | Alternative B / status quo |
| --- | --- | --- | --- | --- |
| `<driver from §4>` | Must / High / Medium | Strong — `<reason / E-ID>` | Adequate — `<reason / E-ID>` | Weak — `<reason / E-ID>` |
| `<driver from §4>` | Must / High / Medium | `<rating and reason>` | `<rating and reason>` | `<rating and reason>` |

Rating meanings:
- **Strong:** meets the driver with clear evidence and acceptable cost.
- **Adequate:** meets the driver with a known limitation or additional cost.
- **Weak:** misses or materially harms the driver.
- **Unknown:** insufficient evidence; do not silently treat it as a pass.

### 7.2 Quantitative comparison (when useful)

| Measure | Workload / conditions | Chosen option | Alternative | Method / evidence |
| --- | --- | --- | --- | --- |
| `<latency, memory, allocations, cost, reliability, etc.>` | `<input size, concurrency, runtime, environment>` | `<measured value>` | `<measured value>` | `<benchmark / report>` |

### 7.3 Why the selected option wins

_<Explain why the selected option is the best fit for the actual constraints and
priority order. State the decisive trade-off. Explain why any unresolved
uncertainty is acceptable, or why additional evidence is a gate before adoption.>_

---

## 8. Decision and Rationale

<!--
State the decision in active, unambiguous language. Use "We will ..." or
"The project adopts ...". Avoid vague wording such as "should consider".

This is the durable outcome. A future maintainer or agent must be able to tell
what is mandatory, what is optional, what remains unchanged and where the
boundary lies. If multiple sub-decisions are included, show why they are one
coherent and inseparable decision. Independently reversible decisions require
separate ADRs.
-->

### 8.1 Decision statement

**We will `<exact decision in one or two sentences>`.**

### 8.2 Rationale

- **Primary reason:** _<the strongest reason, linked to §5 evidence>._
- **Why it fits the drivers:** _<connect the choice to §4 and §7>._
- **Why the main alternative lost:** _<specific reason, not preference>._

### 8.3 Contract of the decision

| Area | Required outcome | Explicit boundary / exception |
| --- | --- | --- |
| `<API / package / behaviour / workflow>` | `<what must be true>` | `<what this decision does not promise>` |

### 8.4 Non-decisions

- _`<nearby question intentionally left open>` — owner / future RFC / revisit trigger: `<...>`._
- _Do not turn deferred scope into an implied guarantee._

---

## 9. Architecture and System Impact

<!--
Describe only the architecture that changes or must remain stable because of
this decision. Link to the owning ARCHITECTURE.md and OpenSpec capability.
Use before/after diagrams when they reveal a meaningful boundary, ownership
change, dependency direction, lifecycle or data flow. A diagram is optional;
prose is better when the change is small.
-->

### 9.1 Before

_<Current component ownership, dependency, control flow or state model.>_

```mermaid
flowchart LR
  A[Existing caller] --- B[Existing component]
```

### 9.2 After

_<Chosen component ownership, dependency, control flow or state model.>_

```mermaid
flowchart LR
  A[Caller] --- B[Chosen component]
```

### 9.3 Boundaries and ownership

| Component / package | Responsibility after decision | May depend on | Must not depend on | Owner |
| --- | --- | --- | --- | --- |
| `<component>` | `<responsibility>` | `<allowed dependency>` | `<forbidden dependency>` | `<package/team>` |

### 9.4 Interfaces, state and data flow

_<Describe relevant public/internal interfaces, data ownership, state lifetime,
resource ownership, lifecycle and important ordering constraints. Link to source
or detailed RFC design instead of copying large implementations.>_

### 9.5 Architecture invariants

- **Preserved:** _`<invariant>` — enforcement/evidence: `<link>`._
- **Changed:** _`<old invariant → new invariant>` — rationale and migration: `<link>`._
- **Introduced:** _`<new invariant>` — owner and enforcement: `<link>`._

---

## 10. Algorithm, Performance and Resource Assessment

<!--
Complete this section for decisions involving algorithms, data structures,
request paths, allocations, concurrency, memory, throughput, latency, startup,
resource budgets or runtime-specific behaviour. Otherwise retain the heading
and write a specific N/A reason.

Do not choose algorithms by fashionable names or Big-O alone. Compare the
actual workload, data distribution, input bounds, access pattern, concurrency,
constant factors, allocations, memory layout, runtime/JIT behaviour and
hardware constraints. Explain complexity and trade-offs accurately.
-->

### 10.1 Algorithm and data-structure choice

- **Selected approach:** _<algorithm / structure>._
- **Expected time complexity:** _<best / typical / worst case and why>._
- **Expected space complexity:** _<growth and major allocations>._
- **Input/workload shape:** _<size, distribution, mutation/read ratio, hot/cold path>._
- **Why it fits:** _<reason tied to measured or specified workload>._

### 10.2 Runtime and hardware considerations

| Dimension | Relevant conditions | Expected effect | Evidence / uncertainty |
| --- | --- | --- | --- |
| Runtime / engine | `<Node / Bun / Deno / browser / other and version>` | `<effect>` | `<source / measure>` |
| CPU / execution | `<single-thread, worker, event loop, native call>` | `<effect>` | `<source / measure>` |
| Memory / allocation | `<object shape, buffers, cache, allocation lifetime>` | `<effect>` | `<source / measure>` |
| Concurrency | `<parallelism, queueing, contention>` | `<effect>` | `<source / measure>` |
| Input bounds | `<size, cardinality, request rate, adversarial input>` | `<effect>` | `<source / measure>` |

### 10.3 Benchmark and profiling evidence

- **Harness / command:** _<reproducible command and source>._
- **Environment:** _<runtime, version, OS, CPU, memory, flags>._
- **Workload:** _<dataset, request shape, concurrency, warmup, iterations>._
- **Baseline:** _<reference implementation / commit>._
- **Result and spread:** _<numbers, units, variance / confidence interval>._
- **Interpretation:** _<what the evidence does and does not prove>._
- **Regression gate:** _<threshold and enforcement, or why no gate is justified>._

Do not claim a performance win from a single unrepeatable run. Do not compare
results from materially different environments without qualification. When a
result is within noise, say so and do not use it as decisive evidence.

---

## 11. Backward Compatibility, Legacy Behaviour and Migration

<!--
Treat compatibility as a first-class engineering decision. Consider public API,
types, runtime support, package exports, configuration, errors, ordering,
side-effects, data formats, persistence, wire protocols, generated projects and
operational behaviour. A change may be source-compatible but behaviourally
breaking; state the distinction.

Do not assume legacy code is safe to remove because the new design is cleaner.
Identify what is supported, what is deprecated, what is merely internal and
what evidence justifies removal. If there is no compatibility impact, explain
why after considering the relevant dimensions.
-->

### 11.1 Compatibility assessment

| Surface | Existing contract / behaviour | Impact | Compatibility classification | Evidence |
| --- | --- | --- | --- | --- |
| Public API / types | `<current promise>` | Preserve / Add / Change / Remove | None / Additive / Behavioural / Breaking | `<tests / docs / source>` |
| Runtime / platform | `<supported behaviour>` | `<impact>` | `<classification>` | `<evidence>` |
| Configuration / environment | `<current shape>` | `<impact>` | `<classification>` | `<evidence>` |
| Data / persistence / protocol | `<current shape>` | `<impact>` | `<classification>` | `<evidence>` |
| Dependencies / package graph | `<current relationship>` | `<impact>` | `<classification>` | `<evidence>` |

### 11.2 Legacy and deprecated paths

| Legacy surface | Current status | Consumer / usage evidence | Decision | Removal gate |
| --- | --- | --- | --- | --- |
| `<API / behaviour / config>` | Supported / Deprecated / Internal / Unknown | `<search, telemetry, tests, issue>` | Keep / Migrate / Shim / Remove | `<major release, usage threshold, replacement, approval>` |

### 11.3 Migration plan

| From | To | Required action | Owner | Verification |
| --- | --- | --- | --- | --- |
| `<old API / format / behaviour>` | `<new API / format / behaviour>` | `<codemod, manual change, dual-read, data migration>` | `<owner>` | `<test / check>` |

### 11.4 Versioning and mixed-version behaviour

- **SemVer / release impact:** _<patch / minor / major / internal-only and rationale>._
- **Old consumer with new provider:** _<supported behaviour or N/A>._
- **New consumer with old provider:** _<supported behaviour or N/A>._
- **Mixed-version deployment:** _<compatibility window, protocol or schema strategy>._
- **Data migration:** _<forward migration, backup, rollback and irreversibility>._
- **Deprecation period:** _<duration / release policy / usage threshold>._

### 11.5 Upgrade, downgrade and rollback compatibility

_<Explain how existing users upgrade, whether downgrade is safe, what data or
configuration changes are irreversible, and which rollback path is supported.
If downgrade is unsafe, state the exact reason and recovery strategy.>_

---

## 12. Consequences and Accepted Trade-offs

<!--
Record both immediate and long-term consequences. A consequence is a cost or
benefit accepted by choosing the design. A risk is an uncertain future event
and belongs in §13. Do not write only benefits.
-->

### Positive consequences

- _<measurable or observable improvement>._

### Negative consequences / costs accepted

- _<added complexity, migration cost, performance cost, dependency, operational burden>._

### Neutral consequences

- _<important behaviour that changes without being clearly positive or negative>._

### Follow-up work created

- _<separate RFC, compatibility work, test gate, docs change, migration task> — owner: `<owner>`._

### Technical debt accepted

- _<debt, why it is acceptable now, owner and removal/review condition>._
- _If none, state N/A and why the decision does not create material debt._

---

## 13. Risks, Failure Modes and Mitigations

<!--
List risks that might happen after adoption, not known costs already accepted
in §12. Consider low-probability/high-impact outcomes as well as common failure.
Include the failure signal, mitigation, owner and residual risk. Avoid generic
rows such as "bugs may occur".
-->

| Risk / failure mode | Trigger / cause | Likelihood | Impact | Detection | Mitigation / recovery | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| `<specific failure>` | `<cause>` | Low / Med / High / Unknown | Low / Med / High / Critical | `<test, metric, alert, log>` | `<prevention and recovery>` | `<owner>` |

### 13.1 Failure behaviour

- **Partial failure:** _<what can be left half-complete>._
- **Timeout / cancellation:** _<behaviour and ownership>._
- **Retry / idempotency:** _<whether retry is safe and how duplicates are prevented>._
- **Resource exhaustion:** _<bounds, backpressure, cleanup and failure response>._
- **Data corruption / loss:** _<detection, prevention and recovery>._

### 13.2 Residual risk

_<What risk remains after mitigation, why it is accepted, and who owns it.>_

---

## 14. Security, Privacy and Trust Boundaries

<!--
Assess only relevant security and privacy surfaces, but do not skip the review
silently. Consider untrusted inputs, authentication/authorization, secrets,
serialization, filesystem/network boundaries, dependency and supply-chain risk,
prototype pollution, injection, resource exhaustion, telemetry leakage and
cross-tenant data. Include threat assumptions and mitigations.
-->

| Boundary / asset | Threat or misuse case | Existing / new control | Verification | Residual concern |
| --- | --- | --- | --- | --- |
| `<input, secret, API, filesystem, tenant data>` | `<what can go wrong>` | `<validation, isolation, permission, redaction, bound>` | `<security test / review>` | `<remaining risk>` |

- **Sensitive data:** _<what is collected, stored, logged or exposed>._
- **Trust assumptions:** _<what is trusted and why>._
- **Least privilege:** _<permissions and access boundaries>._
- **Supply-chain / dependency impact:** _<new dependency, provenance, maintenance, licence>._

---

## 15. Observability and Operational Readiness

<!--
A decision that changes runtime or operational behaviour must state how maintainers
will know whether it is working. Observability should help diagnose the system,
not create uncontrolled telemetry cost or leak sensitive information.
For purely internal/documentation decisions, use a specific N/A reason.
-->

| Signal / diagnostic | What it tells us | Source / owner | Alert or review condition | Privacy / cardinality guard |
| --- | --- | --- | --- | --- |
| Log / metric / trace / profile / health check | `<failure or behaviour detected>` | `<component and owner>` | `<threshold / trigger>` | `<redaction / bounded labels>` |

- **Health / readiness impact:** _<what changes>._
- **Debuggability:** _<diagnostic information available to maintainers>._
- **Operational owner:** _<who responds>._
- **Release monitoring window:** _<period or condition, if relevant>._
- **Telemetry cost / noise:** _<cardinality, volume, sampling and retention considerations>._

---

## 16. Anti-pattern and Design-quality Review

<!--
This is a deliberate review gate, not a checklist to tick mechanically. Assess
only patterns relevant to this decision. Mark each as Avoided, Present, Accepted
with mitigation, or Not applicable with a reason. Do not use "best practice"
as a substitute for explaining the actual failure mode.

Review the selected solution for unnecessary complexity and known inferior
approaches. If a concern is accepted, record the constraint, containment, owner
and condition that would make it unacceptable.
-->

| Anti-pattern / design smell | Relevant? | Assessment | Why it matters here | Mitigation / evidence |
| --- | --- | --- | --- | --- |
| Premature abstraction / speculative generality | Yes / No | Avoided / Present / Accepted / N/A | `<concrete risk>` | `<reason or link>` |
| Unbounded cache, queue, buffer or resource | Yes / No | `<assessment>` | `<concrete risk>` | `<bounds / evidence>` |
| Unnecessary allocation, copying or conversion | Yes / No | `<assessment>` | `<hot-path / memory effect>` | `<profile / benchmark>` |
| Poor algorithm or unsuitable data structure | Yes / No | `<assessment>` | `<complexity / workload mismatch>` | `<analysis / evidence>` |
| Excessive coupling / circular dependency | Yes / No | `<assessment>` | `<change / ownership risk>` | `<dependency rule / test>` |
| Hidden side effects / unclear ownership | Yes / No | `<assessment>` | `<lifecycle / correctness risk>` | `<contract / design>` |
| Over-generalised configuration or public API | Yes / No | `<assessment>` | `<DX / compatibility cost>` | `<API boundary>` |
| Runtime-specific leakage / portability trap | Yes / No | `<assessment>` | `<adapter / platform risk>` | `<conformance evidence>` |
| Unobservable failure / unsafe retry | Yes / No | `<assessment>` | `<operational risk>` | `<diagnostic / idempotency>` |

### 16.1 Accepted design smells or compromises

- **Concern:** _<what is knowingly not ideal>._
- **Why accepted:** _<constraint and alternatives>._
- **Containment:** _<guard, boundary, test or operational control>._
- **Owner and removal trigger:** _<who owns it and what changes the decision>._

---

## 17. QA, Verification and Adoption Criteria

<!--
This section defines the proof required for this decision to be considered
implemented and verified. It is not a duplicate of the RFC's full test plan.
Link to the RFC for broad testing detail; record only the decision-critical
acceptance conditions and durable regression guards here.

Select test types based on actual failure modes: unit, integration, contract,
conformance, regression, property-based, fuzz, concurrency, security, migration,
load, memory, performance, cross-runtime or manual operational verification.
Do not mandate all types for every ADR.
-->

### 17.1 Decision-to-verification traceability

| Requirement / risk ID | Verification method | Expected result / pass condition | Evidence location | Status |
| --- | --- | --- | --- | --- |
| `REQ-01` / `RISK-01` | `<test, static check, benchmark, review>` | `<objective condition>` | `<test path, CI job, report>` | ⬜ Not started |

### 17.2 Required regression and compatibility guards

- _<test or invariant that prevents this decision from silently regressing>._
- _<public surface / type / adapter / runtime / schema lock, if applicable>._

### 17.3 Adoption / completion criteria

1. _<observable deliverable or proof>._
2. _<observable deliverable or proof>._
3. _<observable deliverable or proof>._

### 17.4 Verification commands and environment

```sh
# Replace with real repository commands. Do not invent commands.
<exact command>
```

- **Environment:** _<runtime/version, OS, flags, required services>._
- **Expected result:** _<exit status, assertion, artifact or measurable bound>._
- **Evidence owner:** _<person / role>._

---

## 18. Agent Experience (AX) and Developer Experience (DX)

<!--
Assess how this decision affects both human developers and AI agents that must
discover, understand, use, change, observe and recover the system. AX is a
cross-project engineering concern, not a special feature limited to AI tooling.

For each dimension, explain the impact and the concrete interface, document,
test or guard that supports it. A generic statement such as "agent-friendly"
is not evidence. If a dimension is genuinely unaffected, state why.
-->

### 18.1 AX assessment

| AX dimension | Decision impact | Required support / contract | How it is verified |
| --- | --- | --- | --- |
| Discoverability | `<how an agent finds the capability and its source of truth>` | `<index, naming, metadata, context map>` | `<search / link check>` |
| Understandability | `<how behaviour and boundaries are explained>` | `<clear contract, examples, constraints>` | `<review / docs test>` |
| Actionability | `<how an agent can safely invoke or change it>` | `<typed interface, command, input/output contract>` | `<contract test>` |
| Observability | `<how an agent can inspect what happened>` | `<structured result, logs, status, diagnostics>` | `<test / output assertion>` |
| Verifiability | `<how an agent can prove correctness>` | `<deterministic tests, command, acceptance criteria>` | `<CI / reproducible check>` |
| Security | `<trust and permission implications>` | `<least privilege, secret handling, approval boundary>` | `<security test / review>` |
| Recoverability | `<how an agent handles partial failure>` | `<idempotency, rollback, checkpoints, safe retry>` | `<failure-injection / recovery test>` |

### 18.2 Human developer experience

- **Discoverability and learning:** _<how users find and understand the API or workflow>._
- **Consistency:** _<how it matches established NextRush patterns>._
- **Error experience:** _<whether errors explain what happened and how to fix it>._
- **Migration effort:** _<what a developer must change>._
- **Documentation / examples:** _<which README, ARCHITECTURE, guides or examples must change>._

### 18.3 Safe agent workflow

- **Read before change:** _<required source docs, specs, code and tests>._
- **Allowed actions:** _<what the agent may do without additional approval>._
- **Approval boundaries:** _<destructive, external, security-sensitive or irreversible actions>._
- **Verification and handoff:** _<commands, artifacts, known gaps and report format>._

---

## 19. Implementation Handoff and Rollout

<!--
An ADR records the decision and its adoption conditions; it should not become a
second RFC project plan. Keep this as a concise handoff. The RFC remains the
source of detailed phases, task sequencing and implementation ownership when
one exists.
-->

### 19.1 Ownership and affected artifacts

| Area | Required action | Owner | Tracking reference |
| --- | --- | --- | --- |
| Source / packages | `<implementation change or N/A>` | `<owner>` | `<PR / issue / RFC>` |
| Tests / CI | `<new or updated guard>` | `<owner>` | `<test / CI job>` |
| OpenSpec | `<requirement update or N/A>` | `<owner>` | `<change / spec path>` |
| README / ARCHITECTURE | `<public or internal documentation update>` | `<owner>` | `<path>` |
| Release / migration | `<release note, codemod, deprecation or N/A>` | `<owner>` | `<reference>` |
| ADR index / related records | `<index row and cross-links>` | `<owner>` | `docs/adr/INDEX.md` |

### 19.2 Rollout and adoption strategy

_<Describe the chosen rollout only where it matters: flag, staged rollout,
dual-read/write, canary, compatibility window, observability window or direct
release. State why that rollout is safe. Otherwise use a specific N/A reason.>_

### 19.3 Rollback / recovery

_<State the rollback boundary, trigger, steps, data safety and owner. If the
decision is difficult or impossible to reverse, state that plainly and describe
mitigation, backups, forward-fix or recovery. Link to the RFC runbook if present.>_

---

## 20. Review Triggers and Revisit Conditions

<!--
A durable ADR should say what evidence would make the project reconsider it.
This is not an arbitrary expiry date. Use observable triggers: a runtime drops
support, a benchmark crosses a threshold, a security assumption changes, a
consumer migration completes, a dependency becomes unmaintained, or an
invariant can no longer be enforced.
-->

| Revisit trigger | Signal / threshold | Review owner | Possible response |
| --- | --- | --- | --- |
| `<specific change or evidence>` | `<observable condition>` | `<owner>` | Reaffirm / Amend via new ADR / Supersede / Deprecate |

- **Next review date:** `<YYYY-MM-DD>` or `N/A — event-driven review`.
- **Decision expiry:** `None` unless the decision explicitly depends on a
  time-limited condition; explain any expiry.

---

## 21. Related Decisions and References

<!--
Provide stable links to the minimum source set needed to verify the decision.
Prefer canonical project documents and exact source/test paths over copied
summaries. A reference should help a future maintainer find the authoritative
context, not merely add a long bibliography.
-->

### 21.1 Related records

- **Governing RFC:** _<link and relevant section>._
- **OpenSpec change / capability:** _<link>._
- **Related ADRs:** _<ID and relationship: depends on / constrains / complements / supersedes>._
- **Audit / issue / incident:** _<reference>._

### 21.2 Implementation evidence

- **Source:** _<paths / symbols>._
- **Tests:** _<paths / suite names>._
- **Benchmarks / profiles:** _<report and reproducibility details>._
- **Public documentation:** _<README / docs site / migration guide>._
- **External standards / vendor docs:** _<title, exact version/date and URL>._

---

## 22. Decision Record Checklist

<!--
Complete this checklist before changing Decision status to Accepted. Items that
do not apply must be marked N/A with a short reason, not left ambiguous.
-->

### Decision quality

- [ ] One coherent, independently meaningful decision is recorded.
- [ ] The title states the decision, not just the problem.
- [ ] Context describes the facts, trigger, current state and constraints.
- [ ] Scope, affected capabilities and explicitly unaffected areas are clear.
- [ ] Decision drivers and hard constraints are prioritised.
- [ ] Evidence, assumptions, inferences and unknowns are distinguished.
- [ ] Realistic alternatives and the status quo were considered.
- [ ] The thinking matrix explains the decisive trade-offs without false precision.
- [ ] The selected decision is direct, specific and actionable.
- [ ] Positive, negative and neutral consequences are recorded honestly.

### Engineering quality

- [ ] Architecture boundaries, ownership and invariants are clear.
- [ ] Algorithm, complexity, memory and runtime implications were assessed when relevant.
- [ ] Backward compatibility and legacy behaviour were explicitly assessed.
- [ ] Deprecation, migration, upgrade, downgrade and rollback paths are clear where relevant.
- [ ] Security, trust boundaries, failure modes and recovery were assessed.
- [ ] Observability and operational ownership are sufficient for the change.
- [ ] Relevant anti-patterns were reviewed; accepted smells have owners and mitigations.
- [ ] QA criteria map requirements and risks to reproducible evidence.
- [ ] AX and DX impact is assessed with concrete support and verification.

### Governance and discoverability

- [ ] Correct next global ADR ID was checked against the current index.
- [ ] Primary Group is valid in the ADR index group registry.
- [ ] Decision owner and actual deciders are named; approval is not assumed.
- [ ] Governing RFC exists or the exception is explicitly justified.
- [ ] Related ADRs, specs, source, tests and reports are linked.
- [ ] Adoption progress matches the criteria in §17.
- [ ] ADR index entry is added under the correct group.
- [ ] All relative links, headings, Mermaid diagrams and Markdown render correctly.
- [ ] All guidance comments, placeholders and author notes are removed.
- [ ] Accepted decisions will remain immutable; future reversal will use a new ADR.

---

<!--
FINAL AUTHOR CHECK
  - This is a decision record, not an implementation diary.
  - The decision can be understood without reopening the original discussion.
  - A future engineer or AI agent can discover the decision, understand its
    boundaries, find proof, and identify when it must be reconsidered.
  - No claim is stronger than its evidence.
===============================================================================
-->
