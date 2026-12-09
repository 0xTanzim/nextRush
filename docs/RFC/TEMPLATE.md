<!--
===============================================================================
 NextRush RFC Template vNext
 Copy this file for a new RFC. Do not edit the canonical template in place.
===============================================================================

PURPOSE
  An RFC is a trustworthy engineering proposal and decision record. It explains
  the problem, presents evidence, compares solutions, defines verifiable outcomes,
  and tracks the work agreed for this proposal. It is not a generated task list.

CREATE
  1. Copy to docs/RFC/<group>/<NNN>-<kebab-title>.md.
  2. Use the next global RFC number. Never renumber a published RFC.
  3. Check docs/RFC/INDEX.md for valid groups and register this RFC there.
  4. Replace every placeholder and remove all authoring guidance before review.
  5. Link to canonical repository policies instead of copying their rules here.
  6. Keep this RFC and any related ADR cross-linked. Never delete decision history.

STRUCTURE AND SECTION POLICY
  - Keep the numbered section structure and order. Do not silently remove headings.
  - Heading guidance classifies sections as REQUIRED, CONDITIONAL, or OPTIONAL.
  - REQUIRED: substantive, evidence-backed content.
  - CONDITIONAL: complete when triggered; otherwise state "Not applicable — <reason>".
  - OPTIONAL: include when useful; otherwise state "Not needed for this proposal".
  - Never invent content or use generic N/A boilerplate.
  - A profile (Lean / Standard / High-impact) sets expected depth; it never waives
    required evidence, safety, compatibility, or verification obligations.
  - Every RFC must assess backward compatibility, even when no impact is expected.
  - Every consequential design must show why the chosen solution is preferable to
    other viable options under the stated workload and constraints.
  - A template section can be concise, but a required engineering question cannot be
    silently ignored. Use a reasoned N/A or explicit Unknown where appropriate.

PROPOSAL PROFILES
  Lean         Small, low-risk change with a narrow impact and clear behaviour.
  Standard     Normal engineering change with meaningful design or implementation.
  High-impact  Broad, uncertain, or risk-sensitive change (architecture, public API,
               runtime, security, data migration, concurrency, reliability, or performance).
  Select based on impact, uncertainty, and failure cost—not LOC or number of files.
  Record the reason for the selected profile in the metadata or §5.

EVIDENCE AND CLAIMS
  Classify important technical statements:
    Observed  — directly verified in source, tests, CI, specifications, or measurement.
    Inferred  — reasoned from cited evidence; not directly established.
    Proposed  — intended future behaviour or design.
    Unknown   — not verified; name the evidence or decision still needed.
  Never invent source paths, symbols, package relationships, API contracts, test
  results, benchmark numbers, runtime support, issue IDs, or external references.
  For code examples use: Verified (checked/executed), Proposed, or Illustrative.
  If evidence is unavailable, preserve the uncertainty. Do not turn a guess into fact.

SOLUTION QUALITY AND ENGINEERING BAR
  - Start from requirements, constraints, and workload—not a preferred library,
    language feature, architecture pattern, or implementation technique.
  - Compare materially different viable approaches, including the status quo or a
    minimal-change option when meaningful.
  - Select the best fit under real constraints; "fastest" is not automatically best.
    Consider latency, throughput, memory, allocations, complexity, portability,
    security, compatibility, operations, maintainability, and target workload.
  - Prefer a simple design that meets requirements; reject clearly inferior algorithms
    and harmful patterns. Avoid speculative abstractions and unmeasured micro-optimisation.
  - Identify relevant anti-patterns. If one is unavoidable, record justification,
    containment, owner, and remediation condition.
  - State relevant time/space complexity and distinguish Big-O from measured behaviour
    on the target runtime, hardware, input distribution, and workload. Benchmark when
    measurement can decide; never invent results or rely on Big-O alone.
  - Preserve supported behaviour by default. Compatibility breaks, deprecations, or
    legacy-path removals need explicit justification and approval.

BACKWARD-COMPATIBILITY DEFAULT
  - Prefer additive, opt-in, or staged changes; inventory supported and deprecated
    contracts before modifying them. "Deprecated" does not mean "safe to remove".
  - Preserve supported behaviour unless policy, security, correctness, or an approved
    breaking-change decision justifies a change.
  - Do not promise permanent compatibility for accidental private details or unsafe
    behaviour. Replacements need migration guidance, compatibility tests, and a sunset
    plan for the old path.

PROGRESS RULES
  - Keep the Progress Tracker at the top and the milestone register in §15 in sync.
  - §15 is the source of truth for milestone IDs, descriptions, statuses, and evidence.
  - Milestones describe meaningful outcomes—not individual files, functions, or tests.
  - There are no fixed P0–P3 phases and no required number of milestones.
  - The agent updates a milestone when its status changes, a blocker appears, or a
    work session is handed off. It also refreshes the top bar in the same change.
  - A milestone is Done only when its stated exit condition is met and evidence is
    recorded. "Code written" alone is not proof of correctness.
  - N/A milestones require a reason and are excluded from the denominator.
  - Do not add, split, remove, or mark milestones N/A merely to change the percentage.
    Scope changes need a reason in §0 Revision History and an updated plan in §15.
  - Equal weighting is the default. The percentage represents completed applicable
    outcomes, not elapsed time, effort, number of commits, or lines changed.
  - A 100% bar means the milestones in the current RFC scope are complete; it does
    not by itself mean the RFC was accepted, released, or successfully adopted.
  - If the proposal has no delivery work, state that progress is N/A and explain why.

  Formula: completed applicable milestones / total applicable milestones × 100.
  Bar: 20 cells, one per 5 percentage points (nearest-cell rounding); show exact
  percentage and completed/total count.
  If a repository progress updater or validator exists, use it. Otherwise update
  the bar carefully and verify the arithmetic manually. Markdown cannot calculate
  or refresh its own progress value.
  - With no delivery work, show `N/A — no implementation work`, not `0 / 0`.
    In progress and Blocked are incomplete; Current focus communicates active work.
  - Keep IDs stable. Record genuine scope changes in §0 and update §15 transparently.
  - An updater must be deterministic and idempotent; never infer completion from
    commits or changed files without exit-condition evidence.
  - A validator checks the 20-cell bar, percentage, counts, statuses, unique IDs,
    N/A reasons, and consistency with §15.
  - Agent handoff records inspected context, changed files, actual checks, results,
    evidence, blockers, and next action—never secrets or sensitive data.
  - Automation may update derived progress fields only, never design or evidence.

REVIEW AND IMPLEMENTATION BOUNDARY
  - Draft means the proposal is being prepared, not ready for decision.
  - In Review means the author considers the required content complete and requests
    review. It does not mean the proposal is approved.
  - Approved means the authorised decision owner approved the proposal. Record the
    outcome and conditions in §2 and §19.
  - Rejected, Deferred, or Withdrawn are terminal or paused decision outcomes; state
    the rationale and what happens to planned milestones.
  - Implementation status is tracked separately from decision status.
  - RFC approval is not blanket permission to modify code. Follow the project's
    approved implementation workflow and explicit authorisation requirements.

WRITING AND VISUAL PRESENTATION
  - Write for a competent engineer who has not followed the discussion.
  - Explain the concrete problem before the solution or jargon. Use short paragraphs,
    descriptive headings, whitespace, and meaningful lists.
  - Use compact tables for comparisons; prefer vertical lists for long explanations.
  - Use Mermaid for meaningful ownership, sequence, branching, state, dependency, or
    before/after diagrams. Explain what each diagram proves; never decorate.
  - Use ASCII only when clearer (for example, terminal or memory-layout views).
  - Use correct code fences and label examples Verified, Proposed, or Illustrative.
  - Use GitHub alerts sparingly. Avoid custom CSS/HTML styling and wide mobile tables.

SECTION MAP
  Top matter: metadata and progress summary
  0 Revision History                         1 Summary
  1a Terminology                             2 Decision Summary
  2a Decision Drivers                        3 Problem & Motivation
  4 Goals & Non-Goals                        5 Impact
  6 Proposed Solution                        6a Trade-offs
  7 Architecture                             7a Architecture Invariants
  8 Detailed Design                           9 Alternatives
  10 Rejected Ideas                           11 Risks & Mitigations
  12 Backward Compatibility & Migration      13 Cross-Cutting Concerns
  14 Success Metrics                          15 Implementation Plan & Testing
  16 Rollback & Recovery                      17 Future Work
  18 Open Questions                           19 Decisions Log
  20 References

===============================================================================
-->

# RFC-<NNN>: <Specific title describing the proposed change>

<!--
TITLE AND SUMMARY GUIDANCE
  - Name the capability or behaviour, not a vague activity ("Request-scoped
    dependency injection", not "DI improvements").
  - Prefix with the package when it helps identify the change.
  - Keep the title identical to the docs/RFC/INDEX.md entry.
-->

| Field | Value |
|---|---|
| **RFC ID** | `RFC-<NNN>` |
| **Template version** | `vNext` |
| **Status** | `Draft` |
| **Profile** | `Lean` / `Standard` / `High-impact` |
| **Created** | `YYYY-MM-DD` |
| **Last updated** | `YYYY-MM-DD` |
| **Author(s)** | `<name / team>` |
| **Proposal owner** | `<person accountable for resolving questions and requesting a decision>` |
| **Decision owner** | `<person / role authorised to accept or reject this proposal>` |
| **Reviewers** | `<required reviewers or teams; identify specialist review when relevant>` |
| **Group** | `<existing RFC group from docs/RFC/INDEX.md>` |
| **Affected packages** | `<complete package list, or None>` |
| **Change type** | `Architecture` / `Public API` / `Runtime` / `Security` / `Performance` / `Docs` / `Process` / `Other` |
| **Compatibility impact** | `Non-breaking` / `Potentially breaking` / `Breaking` / `Internal-only` / `Not applicable` |
| **Implementation status** | `Not started` / `In progress` / `Blocked` / `Complete` / `N/A` |
| **Supersedes** | `—` / `<RFC or ADR>` |
| **Superseded by** | `—` / `<RFC or ADR; fill when applicable>` |
| **Related** | `<RFCs, ADRs, issues, specifications, or None>` |

**Profile rationale:** `<Why this profile matches scope, uncertainty, impact, and failure cost>`

<!--
STATUS DEFINITIONS
  Draft       — proposal is being prepared; not ready for formal review.
  In Review   — required content is complete and review has been requested.
  Approved    — authorised decision owner approved the proposal; record conditions
                in §2/§19. Approval is not implementation completion.
  Shipped     — the approved change has been implemented, verified, and released.
  Deferred    — decision intentionally postponed; record the condition to revisit.
  Rejected    — decision owner declined the proposal; preserve the rationale.
  Superseded  — replaced by a later RFC or ADR; fill "Superseded by".
  Withdrawn   — author/owner withdrew the proposal; record why.

IMPLEMENTATION STATUS DEFINITIONS
  Not started — no implementation work has begun.
  In progress — at least one delivery milestone is actively being worked on.
  Blocked     — delivery cannot proceed; record the blocker and owner in §15.
  Complete    — applicable delivery milestones and verification are complete.
  N/A         — no implementation is part of this proposal; explain why.

COMPATIBILITY WITH EXISTING RFC RECORDS
  Preserve established repository status labels and RFC IDs. Do not bulk-rename
  historical "Approved" or "Shipped" records as part of adopting this template.
  If the RFC index uses a different canonical vocabulary, follow that index until
  a separately approved repository-wide status migration is completed.
  Never delete an RFC after a decision.
-->

---

## Progress Tracker

<!--
AGENT UPDATE CONTRACT
  1. Read §15 before starting work. Do not invent or silently split milestones.
  2. After a meaningful outcome, update the matching §15 status and evidence.
  3. When blocked, mark the affected milestone Blocked and record the blocker,
     owner, and next condition needed to resume.
  4. Before handing work off, update statuses, evidence, implementation status,
     last-updated date, and this progress summary.
  5. Recalculate from §15. Do not count In progress or Blocked as complete.
  6. If scope changes, explain why in §0 and update §15; do not manipulate the bar.
  7. Run the repository's progress validator/updater when one is available.

STATUS VALUES IN §15
  ✅ Done · 🔄 In progress · ⬜ Not started · ⛔ Blocked · ➖ N/A

The milestone register in §15 is the source of truth. This top summary is a compact
human/agent dashboard and must match it. Use a 20-cell bar; exact percentage and
count take precedence over visual rounding.
-->

**Work progress:** `[░░░░░░░░░░░░░░░░░░░░]` **0%** — **0 / 2** applicable milestones complete  
**RFC status:** `Draft` · **Implementation:** `Not started` · **Updated:** `YYYY-MM-DD`  
**Current focus:** `<milestone ID and outcome, or Not started>`  
**Blockers:** `<None, or blocker ID / short description>`

---

## 0. Revision History

<!-- REQUIRED
Record meaningful changes to the proposal and its scope. Include what changed and
why. Do not add an entry for cosmetic edits, spelling fixes, or automatic progress
refreshes unless they materially change the plan or status.
-->

- **v0.1 — `YYYY-MM-DD`**: Initial proposal.  
  **Why:** `<problem or trigger that started this RFC>`.

---

## 1. Summary (TL;DR)

<!-- REQUIRED
Write 3–6 clear sentences. State the problem, proposed change, expected outcome,
and most important cost or consequence. A reviewer should understand the proposal
without reading the detailed design. Expand acronyms or link to §1a where needed.
-->

<Write the summary here.>

**At a glance**

- **Problem:** `<one sentence>`
- **Proposal:** `<one sentence>`
- **Expected outcome:** `<one sentence>`
- **Main cost / constraint:** `<one sentence>`
- **Compatibility posture:** `Preserve existing behaviour` / `<explicit approved exception>`

---

## 1a. Terminology

<!-- CONDITIONAL
Include only terms whose precise meaning is necessary to understand or review this
RFC, especially terms introduced or deliberately redefined here. Reuse established
project terminology. If none are needed: "Not applicable — this RFC introduces no
new or redefined terms."
-->

| Term | Definition in this RFC | Existing project meaning changed? |
|---|---|---|
| `<Term>` | `<Concise, specific definition>` | `No` / `Yes — explain` |

---

## 2. Decision Summary

<!-- REQUIRED
Separate the decision being requested from the decision already made. During Draft
and In Review, the outcome remains Pending. Only the decision owner records the
final outcome. Do not write as though a proposal is approved before it is approved.
-->

### 2.1 Decision requested

- **Request:** `<What exactly must the decision owner decide?>`
- **Proposed direction:** `<Introduce / change / remove / retain ...>`
- **Breaking change:** `No` / `Yes` / `Potential — investigation required`
- **Migration required:** `No` / `Yes — see §12` / `Unknown`
- **Expected blast radius:** `Low` / `Medium` / `High` — explain in §5.
- **Conditions for approval:** `<Required constraints, evidence, or follow-up; or None>`

### 2.2 Decision outcome

- **Outcome:** `Pending` / `Approved` / `Rejected` / `Deferred` / `Withdrawn`
- **Decision owner:** `<Name / role>`
- **Decision date:** `YYYY-MM-DD` / `Pending`
- **Rationale and conditions:** `<Complete after the decision; link §19 and ADR if applicable>`

---

## 2a. Decision Drivers

<!-- CONDITIONAL
List the 3–6 factors that decide between viable designs, ordered by priority. These
are decision criteria, not a copy of all engineering principles. Include relevant
constraints such as compatibility, portability, reliability, memory, latency, DX,
operational cost, or implementation risk. If no real trade-off exists, explain why.
-->

Priority (highest first):

1. `<Driver>` — `<why it matters for this proposal>`
2. `<Driver>` — `<why it matters>`
3. `<Driver>` — `<why it matters>`

---

## 3. Problem & Motivation

<!-- REQUIRED
Describe the current problem before presenting the solution. Distinguish observed
facts from inferred causes and unknowns. Important claims must point to evidence in
§3.4. Do not describe an implementation preference as a user problem.
-->

### 3.1 Current state

<Describe what happens today. Link to exact source paths and symbols, tests, public
contracts, issue reports, specifications, or reproducible observations. State the
revision/branch or environment when it matters. Identify the currently supported
behaviour and any legacy/deprecated paths that may be affected.>

### 3.2 Problems

1. **PROB-01 — `<Short problem name>`**  
   `<Who or what is affected, what happens, impact, and evidence ID>`
2. **PROB-02 — `<Short problem name>`**  
   `<Who or what is affected, what happens, impact, and evidence ID>`

### 3.3 Why now

<Explain the actual trigger: recurring defect, user need, dependency, release, scaling
limit, security concern, maintenance cost, or other time-sensitive reason. Avoid
"because it is better" as a justification.>

### 3.4 Evidence register

<!-- REQUIRED
Include evidence for important claims about existing behaviour or measurable
problems. For small RFCs, a concise list is enough. Prefer stable source links with
path + symbol, test name, commit, issue, CI run, specification section, or benchmark
report. A search result or unverified agent assumption is not proof.
-->

| ID | Claim / observation | Class | Source / reference | Verification state |
|---|---|---|---|---|
| E-01 | `<Specific claim>` | `Observed` / `Inferred` / `Proposed` / `Unknown` | `<Path:symbol, test, issue, spec, measurement>` | `Verified` / `Pending` |
| E-02 | `<Specific claim>` | `Observed` / `Inferred` / `Proposed` / `Unknown` | `<Source or reason unavailable>` | `Verified` / `Pending` |

---

## 4. Goals & Non-Goals

<!-- REQUIRED
Goals describe outcomes, not implementation tasks. Assign stable REQ IDs to
requirements that need traceability. Make each goal testable where practical.
Non-goals establish deliberate scope boundaries and explain why they are excluded.
-->

### 4.1 Goals and requirements

| ID | Goal / requirement | Priority | Acceptance condition |
|---|---|---|---|
| REQ-01 | `<Required observable outcome>` | `Must` / `Should` / `Could` | `<How a reviewer or test can verify it>` |
| REQ-02 | `<Required observable outcome>` | `Must` / `Should` / `Could` | `<How it can be verified>` |

### 4.2 Non-goals

- **OUT-01 — `<Excluded capability>`:** `<Why it is outside this RFC; separate RFC, later work, or intentionally unsupported>`.

### 4.3 Constraints

- **Technical:** `<Runtime, platform, dependency, API, resource, or architecture constraints>`.
- **Project:** `<Canonical policies, ownership, release, or repository constraints>`.
- **External:** `<Standards, protocols, service limits, or other external constraints>`.

---

## 5. Impact

<!-- REQUIRED
Identify the real blast radius. Do not list packages merely because they seem related;
verify dependency and ownership relationships. State explicit non-impact where it
helps reviewers. Profile selection and review depth should reflect this assessment.
-->

### 5.1 Affected surface

- **Packages / modules:** `<Verified list, or None>`
- **Public APIs / contracts:** `<Affected exports, configuration, wire formats, or None>`
- **Runtimes / adapters:** `<Affected environments, or None>`
- **Data / storage:** `<Affected persisted state, formats, migrations, or None>`
- **Users / contributors:** `<Affected audience and expected change>`
- **Dependencies / integrations:** `<Verified dependencies or None>`

### 5.2 Explicitly not affected

- `<Relevant packages, APIs, runtimes, or user groups that remain unchanged>`.

### 5.3 Documentation impact

- **README:** `Yes` / `No` — public install, usage, API, compatibility, or behaviour change?
- **ARCHITECTURE:** `Yes` / `No` — internal structure, ownership, dependencies, lifecycle, state, concurrency, security, or performance design change?
- **Other docs / examples / migration guide:** `<List or None>`.

Use the repository's canonical documentation policy. Update each affected document in the implementation workflow; do not duplicate its full rules here.

---

## 6. Proposed Solution (overview)

<!-- REQUIRED
Explain the proposed approach at the level needed to evaluate it. Map each major
problem to a requirement and a design response. Keep detailed mechanics in §8.
Do not present an unverified proposal as existing behaviour.
-->

### 6.1 Problem-to-solution mapping

| Problem | Requirement | Proposed response | Expected result |
|---|---|---|---|
| PROB-01 | REQ-01 | `<High-level response>` | `<Observable result>` |
| PROB-02 | REQ-02 | `<High-level response>` | `<Observable result>` |

### 6.2 Design overview

<Explain the central idea in clear language. State what changes, what stays the same,
which boundary or responsibility moves, and why this approach addresses the problem.>

### 6.3 Scope of the proposal

- **Introduced:** `<New behaviour or capability>`
- **Changed:** `<Existing behaviour that changes>`
- **Preserved:** `<Important behaviour or contract that must remain>`
- **Removed / deprecated:** `<Anything removed, or None>`

### 6.4 Solution-space evaluation

<!-- REQUIRED for consequential design choices; otherwise CONDITIONAL
Explore viable approaches before choosing one. Do not list intentionally poor or
irrelevant designs just to increase the number of options. Include the status quo,
an incremental approach, or a materially different architecture when each is viable.
First eliminate candidates that violate hard constraints; then compare the remaining
candidates against §2a and the requirements. Explain why the selected option is the
best fit for this workload and lifecycle—not universally "the fastest" option.
-->

| Candidate | Requirements fit | Compatibility / risk | Efficiency / complexity / operations | Decision |
|---|---|---|---|---|
| `<Approach A>` | `<Fit / gap>` | `<Impact>` | `<Time/space, memory, latency, maintenance, ops>` | `Selected / Rejected / Open` |
| `<Approach B>` | `<Fit / gap>` | `<Impact>` | `<Time/space, memory, latency, maintenance, ops>` | `Selected / Rejected / Open` |

- **Hard constraints:** `<Requirements that disqualify a candidate if violated>`
- **Selection rationale:** `<Why the selected approach wins under the stated constraints>`
- **Remaining uncertainty:** `<What evidence or prototype could change this choice>`

---

## 6a. Trade-offs

<!-- CONDITIONAL
Record known costs deliberately accepted by choosing this solution. Do not repeat
future uncertainties (those belong in §11), and do not list benefits without naming
what they cost. If the design has no meaningful trade-off, explain briefly.
-->

| Benefit | Accepted cost / limitation | Why this trade-off is reasonable |
|---|---|---|
| `<Concrete benefit>` | `<Concrete cost>` | `<Decision rationale>` |

---

## 7. Architecture

<!-- CONDITIONAL
Use this section when system structure, ownership, data flow, dependency direction,
request lifecycle, or execution order changes. A before/after diagram is valuable
when it makes a real difference easier to understand. Do not create an empty or
ornamental diagram. For small changes, a concise explanation may be sufficient.
-->

### 7.1 Current architecture (before)

<Explain the relevant current structure. Add a Mermaid diagram only when it clarifies
current ownership, dependency, execution, or data flow. Label the diagram Current.>

```mermaid
flowchart LR
    A[Current entry point] --> B[Current component]
    B --> C[Current outcome]
```

### 7.2 Proposed architecture (after)

<Explain what changes and why. Keep names consistent with the proposed design in §8.>

```mermaid
flowchart LR
    A[Entry point] --> B[Proposed component]
    B --> C[Outcome]
```

### 7.3 Architecture rationale

- **Ownership:** `<Which component owns each responsibility or state?>`
- **Boundaries:** `<What may depend on what? What must remain isolated?>`
- **Data / control flow:** `<Important direction, ordering, or lifecycle rule>`
- **Why this shape:** `<Key constraints and why simpler alternatives are insufficient>`
- **Coupling / cohesion:** `<How responsibilities remain focused and dependencies controlled>`
- **Failure domains:** `<What can fail independently and what is affected>`
- **Extension points:** `<Supported extension boundary, or None>`

### 7.4 Architecture quality review (when relevant)

- **Ownership:** `<No ambiguous or shared mutable ownership>`
- **Dependency direction:** `<No unintended cycles or layer violations>`
- **State:** `<No hidden global state or unclear lifetime>`
- **Concurrency:** `<No unbounded work, unsafe sharing, or implicit ordering assumptions>`
- **Complexity:** `<No unnecessary framework, abstraction, or distributed-system machinery>`
- **Known anti-patterns:** `<Checked applicable patterns and how this design avoids them>`

---

## 7a. Architecture Invariants

<!-- CONDITIONAL
Identify only the existing architectural invariants this proposal touches. For each,
state whether it is preserved, extended, or deliberately changed. Link to the actual
canonical policy or architecture document. Do not copy all global invariants here.
-->

| Invariant | Treatment | Evidence / canonical source | Rationale if changed |
|---|---|---|---|
| `<Invariant>` | `Preserved` / `Extended` / `Changed` | `<Verified policy or architecture reference>` | `<Required if changed>` |

---

## 8. Detailed Design

<!-- CONDITIONAL
Provide enough detail to evaluate and implement the design safely. Depth depends on
complexity and risk. Avoid speculative precision: mark proposed signatures and data
shapes as Proposed until reviewed. Do not turn this section into a file-by-file task
list. Remove subsections that do not apply, or mark them Not applicable with reason.
-->

### 8.1 Public API / contract

**Contract status:** `Verified existing contract` / `Proposed new contract` / `Illustrative`

```ts
// Proposed or verified signature. Label it accurately.
```

- **Inputs and validation:** `<Accepted values, invalid values, boundaries>`
- **Outputs and errors:** `<Result shape, error contract, observable behaviour>`
- **Compatibility:** `<What callers can rely on>`

### 8.2 Internal components and responsibilities

| Component | Responsibility | Owns state/resources? | Depends on |
|---|---|---|---|
| `<Component>` | `<Single clear responsibility>` | `Yes / No — specify` | `<Verified or proposed dependency>` |

### 8.3 Execution / lifecycle flow

<Use numbered steps or a Mermaid sequence/flowchart when order, branching, or
interaction is easier to understand visually. Explain the failure path as well.>

### 8.4 Data structures and state ownership

- **Data shape:** `<Relevant types, metadata, storage, or None>`
- **Owner and lifetime:** `<Who creates, reads, mutates, and releases it?>`
- **Concurrency:** `<Isolation, synchronisation, ordering, or None>`
- **Resource limits:** `<Bounds, cleanup, backpressure, or None>`

### 8.5 Error handling and failure semantics

| Condition | Expected behaviour | Observable result | Recovery / cleanup |
|---|---|---|---|
| `<Failure or invalid input>` | `<Defined behaviour>` | `<Error/result/log/metric>` | `<Cleanup or recovery>` |

### 8.6 Edge cases and boundaries

| Scenario | Expected behaviour | Verification reference |
|---|---|---|
| `<Boundary, race, empty, duplicate, timeout, or invalid case>` | `<Exact expected outcome>` | `<REQ / TEST ID or Pending>` |

### 8.7 Usage examples

```ts
// Example status: Proposed / Verified / Illustrative.
// Use realistic names and the actual intended public surface.
```

### 8.8 Resource and performance considerations

<Discuss allocations, memory lifetime, CPU work, I/O, startup, bundle size, hot paths,
backpressure, or hardware/runtime assumptions only when relevant. Do not claim a
performance improvement without a reproducible measurement.>

### 8.9 Algorithm and complexity assessment (when relevant)

- **Algorithm / strategy:** `<Selected algorithm or approach>`
- **Time complexity:** `<Big-O by relevant operation and input size>`
- **Space complexity:** `<Big-O and important retained state>`
- **Practical cost:** `<Allocations, copying, cache locality, I/O, lock contention,
  branching, batching, or other relevant constant-factor costs>`
- **Worst-case behaviour:** `<Adversarial or high-cardinality input behaviour>`
- **Why this is appropriate:** `<Workload and constraints that justify the choice>`
- **Measurement:** `<Benchmark / profile / analysis reference, or Unknown>`

Do not optimise by Big-O alone. Consider the real input distribution, target runtime,
hardware, concurrency level, and operational limits. Avoid premature micro-optimisation,
but do not knowingly select an inferior algorithm when a clearly better viable option
meets the constraints with acceptable complexity and maintenance cost.

### 8.10 Architecture and design anti-pattern review (when relevant)

Check applicable warning signs: god objects; circular dependencies; hidden mutable
global state; unclear ownership/lifecycle; unbounded queues, caches, retries or
concurrency; N+1/chatty calls; missing timeouts/backpressure; blocking hot paths;
runtime leakage across portability boundaries; duplicated implementations without a
sunset plan; speculative abstractions; unnecessary distributed coordination; swallowed
errors or silent data corruption.

**Assessment:** `<Patterns checked, evidence, and resulting design decisions>`.
A warning sign is not universally forbidden. If retained, state the reason, limits,
owner, monitoring, and removal condition. Canonical policies define hard prohibitions.

### 8.11 Determinism and execution semantics (when relevant)

- **Ordering:** `<Required ordering or explicit lack of guarantee>`
- **Cancellation / timeout:** `<How work is cancelled and bounded>`
- **Idempotency:** `<Whether repeat execution is safe>`
- **Reentrancy:** `<Whether nested or overlapping calls are supported>`
- **Determinism:** `<Expected repeatability, or acceptable nondeterminism>`

### 8.12 Data consistency and distributed behaviour (when relevant)

- **Consistency model:** `<Strong / eventual / read-your-writes / transaction boundary / N/A>`
- **Atomicity:** `<What must succeed or fail together>`
- **Duplicate delivery / replay:** `<Deduplication and idempotency behaviour>`
- **Ordering / delivery guarantees:** `<At-most-once / at-least-once / exactly-once claim and limits>`
- **Coordination:** `<Locks, leases, consensus, or no distributed coordination>`
- **Degradation:** `<Behaviour when a dependency or network boundary is unavailable>`

Do not claim "exactly once" without defining the boundary and failure assumptions.

---

## 9. Alternatives Considered

<!-- REQUIRED for consequential design choices; otherwise CONDITIONAL
Compare genuinely viable approaches, including the status quo when useful. Explain
why each alternative is weaker against the decision drivers in §2a. Do not invent
alternatives merely to satisfy a count. For a trivial change with no meaningful
alternative: "Not applicable — ..." and explain briefly.
-->

### 9.1 `<Alternative A>`

- **Approach:** `<What it means>`
- **Advantages:** `<Specific benefits>`
- **Disadvantages:** `<Specific costs or risks>`
- **Why not selected:** `<Evidence-based reason against §2a>`
- **Failure modes / anti-patterns avoided:** `<Relevant risks this option introduces>`

### 9.2 Status quo / do nothing

- **Outcome:** `<What continues to happen>`
- **Cost of no change:** `<User, engineering, security, or operational consequence>`

---

## 10. Rejected Ideas

<!-- OPTIONAL
Preserve smaller ideas that arose during design and are likely to be proposed again.
Do not repeat the full alternatives in §9. Record only the idea and decisive reason.
If there are no useful rejected ideas: "Not needed for this proposal."
-->

- **`<Idea>`** — Rejected because `<specific reason>`.

---

## 11. Risks & Mitigations

<!-- REQUIRED
Every non-trivial proposal has uncertainty. Record credible failure modes, not vague
statements such as "there may be bugs". Include likelihood, impact, mitigation,
residual risk, and an owner for risks that need follow-up. A risk is not the same as
an accepted trade-off in §6a.
-->

| ID | Failure scenario | Likelihood / impact | Detection / mitigation | Owner / residual risk |
|---|---|---|---|---|
| RISK-01 | `<Concrete failure scenario>` | `<Low/Medium/High for each>` | `<Signal, prevention, containment, recovery>` | `<Owner; residual risk>` |

### 11.1 Failure analysis

<For relevant changes, describe partial failure, retries, duplicate effects, leaks,
races, stale state, dependency outages, and recovery. State why deeper analysis is
unnecessary for low-risk changes.>

---

## 12. Backward Compatibility & Migration

<!-- REQUIRED assessment; migration details CONDITIONAL
Assess compatibility explicitly, even when the answer is "no impact". Consider public
APIs, types, errors, configuration, runtime/adapter behaviour, wire formats, persisted
data, plugin integrations, and rolling deployments where relevant. Any breaking
change needs a concrete migration path and versioning rationale.
-->

### 12.1 Compatibility assessment

| Surface | Impact | Evidence / rationale |
|---|---|---|
| Public API / types | `None / Additive / Behavioural / Breaking / Unknown` | `<Explain>` |
| Runtime / adapters | `None / Compatible / Behavioural / Breaking / Unknown` | `<Explain>` |
| Configuration / errors | `None / Compatible / Changed / Breaking / Unknown` | `<Explain>` |
| Persisted data / wire format | `None / Compatible / Migration required / Unknown` | `<Explain>` |
| Downstream packages / plugins | `None / Compatible / Action required / Unknown` | `<Explain>` |

### 12.2 Legacy and deprecated behaviour

<!-- REQUIRED assessment when existing or deprecated behaviour is touched
Do not treat deprecation as permission for immediate removal. Identify what is
supported, what is deprecated, what is private/internal, and what is unknown.
Preserve legacy behaviour by default when it remains part of a supported contract.
Do not preserve an unsafe or corrupting behaviour without an explicit exception.
-->

| Existing path / contract | Classification | Current support commitment | Proposed treatment | Evidence / usage |
|---|---|---|---|---|
| `<API, config, behaviour, data format, adapter, or internal path>` | `Supported / Deprecated / Private / Unknown` | `<Policy / version / commitment>` | `Preserve / Adapt / Deprecate / Remove` | `<Tests, usage, docs, or source>` |

- **Legacy behaviour preserved:** `<Behaviour and compatibility boundary>`
- **Internal implementation:** `<Legacy internals may be replaced when supported external
  contracts and observable guarantees remain intact; identify any exception>`
- **Deprecated replacement:** `<Replacement and migration guidance>`
- **Removal prerequisites:** `<Support window, replacement, migration, major version, approval>`
- **Exceptions:** `<Security, correctness, legal, or operational reason for any break>`

A deprecated contract remains supported according to the published policy until its
removal conditions are met. Do not infer a support window or removal date. If usage
data is unavailable, record Unknown rather than claiming the path is unused.

### 12.3 Compatibility strategy

Select applicable strategies: additive/opt-in change; adapter, facade, shim or
translation layer; expand-and-contract migration; time-bounded dual-read/write with
reconciliation; versioned contract/feature negotiation; or safe feature flag.

**Chosen strategy:** `<What is used and why>`.
**Complexity guard:** `<How temporary compatibility code will be retired and not become a permanent second implementation>`.

### 12.4 Upgrade, downgrade, and version-skew behaviour

- **Upgrade:** `<What existing consumers or installations must do to retain behaviour>`
- **Downgrade:** `<Whether downgrade is supported; data/configuration implications>`
- **Mixed versions:** `<Old and new components/clients interacting during rollout>`
- **Persisted data:** `<Read/write compatibility across versions>`
- **Test coverage:** `<Upgrade → operate → downgrade → upgrade test or reason not applicable>`

### 12.5 Migration safety (when data or state changes)

- **Preconditions and backup:** `<Required backup/snapshot and validation>`
- **Execution:** `<Idempotent, resumable, bounded migration steps>`
- **Partial failure:** `<Checkpoint, retry, reconciliation or recovery>`
- **Data loss risk:** `<Assessment and mitigation>`
- **Verification:** `<How migrated state is checked>`
- **Rollback limitation:** `<Whether rollback is safe; otherwise state forward-recovery plan>`

### 12.6 Breaking-change approval gate

A break is an exception. Record why additive/staged options fail, affected consumers
and usage evidence, replacement and migration steps, version/notice/support window,
compatibility and recovery tests, and explicit decision-owner approval.

---

## 13. Cross-Cutting Concerns

<!-- CONDITIONAL by risk, but applicability must be assessed
Assess only concerns relevant to this proposal. For each applicable concern, state the
impact and design response. For non-applicable concerns, provide a concise reason.
Reference canonical project policies instead of reproducing their full requirements.
-->

### 13.1 Security and privacy

- **Assets / trust boundaries:** `<What is protected and where trust changes>`
- **Threats / entry points:** `<Attacker capabilities, abuse cases, and relevant vectors>`
- **Validation / identity / access:** `<Input validation, authentication, and authorisation>`
- **Sensitive data / supply chain:** `<Secrets, privacy, dependencies, build exposure>`
- **Response:** `<Detection, containment, remediation, or N/A reason>`

### 13.2 Reliability and concurrency

- **Partial failure / retries / idempotency:** `<Assessment or N/A reason>`
- **Race conditions / ordering / isolation:** `<Assessment or N/A reason>`
- **Resource lifecycle / cleanup / limits:** `<Assessment or N/A reason>`

### 13.3 Performance and scalability

- **Hot-path / allocation / memory impact:** `<Assessment or N/A reason>`
- **Workload / throughput / latency / startup impact:** `<Assessment or N/A reason>`
- **Scale limits / backpressure / capacity:** `<Assessment or N/A reason>`

### 13.4 Runtime, portability and dependencies

- **Runtime / adapter differences:** `<Assessment or N/A reason>`
- **Platform / hardware assumptions:** `<Assessment or N/A reason>`
- **New or changed dependencies:** `<Assessment, justification, or N/A>`

### 13.5 Observability and operability

- **Logs:** `<Structured events, error context, correlation IDs, or N/A reason>`
- **Metrics:** `<Counters, gauges, histograms, latency, saturation, resource use, or N/A>`
- **Traces / profiles:** `<Cross-component flow, expensive path, sampling, or N/A>`
- **Diagnostics:** `<Health/status surface, debug command, support bundle, or N/A>`
- **Failure detection:** `<Signal, threshold, alert, or user-visible indication>`
- **Sensitive-data controls:** `<Redaction, access, retention, cardinality, and no secret/PII leakage>`
- **Operational owner:** `<Who can interpret and respond to the signal>`

Define only signals that answer a real operational question. Avoid high-cardinality labels,
sensitive attributes, noisy alerts, and telemetry that no one can act on.

### 13.6 Dependency and supply-chain impact (when relevant)

- **Dependency and alternatives:** `<Name, version, role; why not standard library/existing package>`
- **Trust:** `<Maintainer health, licence, security posture, release activity>`
- **Runtime impact:** `<Transitive dependencies, binary size, startup, platform support>`
- **Failure / exit:** `<Failure behaviour and replacement or removal path>`

### 13.7 Accessibility, usability, and developer experience (when relevant)

- **Workflow / recovery:** `<User change and whether failures are understandable/correctable>`
- **Accessibility / discoverability:** `<Relevant platform needs, docs, and usage guidance>`

---

## 14. Success Metrics

<!-- REQUIRED outcome definition; quantitative metrics CONDITIONAL
Define how success is judged. Every Must requirement in §4 should map to an acceptance
condition or verification method. Use quantitative baselines and targets when there
is a measurable quality attribute. Do not invent numbers or use code coverage as a
substitute for correctness. Coverage follows canonical repository policy.
-->

### 14.1 Outcome measures

| Requirement | Success condition | How it is measured / verified | Baseline | Target |
|---|---|---|---|---|
| REQ-01 | `<Observable pass condition>` | `<Test, review, metric, or user outcome>` | `<Measured value / Unknown / N/A>` | `<Target / qualitative condition>` |

### 14.2 Benchmark protocol (when relevant)

- **Workload:** `<Representative workload and input distribution>`
- **Environment:** `<CPU, memory, OS, runtime/version, configuration>`
- **Method:** `<Tool, warm-up, repetitions, sample size, statistical summary>`
- **Baseline and comparison:** `<Exact version/commit and comparable settings>`
- **Regression threshold:** `<Evidence-based threshold or Not applicable>`
- **Report:** `<Reproducible command and report location>`

### 14.3 Operational objectives (when relevant)

- **Reliability / performance:** `<Availability, latency, throughput, capacity objectives>`
- **Resource / failure budget:** `<Memory, CPU, storage, queue, connections, acceptable failures>`
- **Supportability:** `<Diagnostic capability and response path>`

Targets must come from product requirements, existing SLOs, measured baselines, or
explicit decision-owner choices. Do not invent industry-standard numbers.

---

## 15. Implementation Plan & Testing

<!-- REQUIRED for proposals that include delivery work
Create milestones from the actual design and dependency graph. Milestones are outcomes
with clear exit conditions, not P0–P3 layers or one-task-per-file breakdowns. There is
no fixed milestone count. Group tightly related work. Each milestone must be useful,
verifiable, and have an owner when work begins. For a proposal with no implementation,
state "Not applicable" and explain the decision.

Do not treat an RFC as authorisation to start implementation. Follow the repository's
approval, TDD, and change-management workflow. A prototype/spike is allowed only when
explicitly authorised and time-bounded; label its results as experimental evidence.
-->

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

<!--
This table is the single source of truth for progress. Keep IDs stable. Status values:
✅ Done · 🔄 In progress · ⬜ Not started · ⛔ Blocked · ➖ N/A.
Done requires the exit condition and evidence. N/A requires a reason. Do not split
milestones into tiny tasks or change the denominator without recording why in §0.
-->

| ID | Outcome / owner / dependency | Checkable exit condition | Status | Evidence / blocker |
|---|---|---|---|---|
| M-01 | `<Outcome; owner: TBD; depends on: —>` | `<Observable condition>` | `⬜ Not started` | `—` |
| M-02 | `<Outcome; owner: TBD; depends on: M-01>` | `<Observable condition>` | `⬜ Not started` | `—` |

### 15.2 Delivery sequence

<Explain the order and real dependencies between milestones. A Mermaid flowchart is
recommended when there are meaningful branches, parallel work, or dependencies. Do
not force a linear pipeline when work can happen independently.>

```mermaid
flowchart TD
    M1[M-01: Outcome] --> M2[M-02: Outcome]
```

### 15.3 Testing and verification strategy

<!-- REQUIRED for behaviour/code changes; CONDITIONAL for docs/process-only changes
Choose verification methods according to risk. Possible methods include unit,
integration, end-to-end, contract, compatibility, regression, property-based, fuzz,
concurrency, security, migration, performance, memory, and cross-adapter tests.
Do not list tests that do not apply. Link each important requirement to proof.
-->

| Requirement / risk | Verification method | Test level | Pass condition | Evidence location |
|---|---|---|---|---|
| REQ-01 | `<Test or verification>` | `Unit / Integration / E2E / Other` | `<Exact expected result>` | `<Test name / report / Pending>` |

### 15.4 Backward-compatibility and regression test plan

- **Existing supported API:** `<Contract tests against prior behaviour>`
- **Deprecated paths:** `<Tests proving promised deprecated behaviour remains during the support window>`
- **Legacy data / formats:** `<Fixtures and old-version data tested>`
- **Previous versions / adapters:** `<Compatibility matrix and relevant version combinations>`
- **Regression cases:** `<Known bugs or incidents that must not return>`
- **Differential / golden tests:** `<Compare old and new behaviour where useful>`
- **Removal tests:** `<When removal is approved, tests/docs proving old path is intentionally gone>`

Never remove a compatibility test merely because the implementation was replaced.
Update it only when the supported contract itself changes through an approved decision.

### 15.5 Rollout, release, and adoption plan (when relevant)

- **Release path:** `<Internal / opt-in / staged / general availability / package release>`
- **Enablement:** `<Default behaviour, feature flag, configuration, or N/A>`
- **Rollout stages:** `<Meaningful stages and pause conditions; no fixed percentages>`
- **Monitoring window:** `<Signals observed and responsible owner>`
- **Adoption / migration guidance:** `<Release notes, migration guide, examples, communication>`
- **Disablement / rollback trigger:** `<Link to §16>`
- **Completion criteria:** `<Conditions for declaring rollout complete>`

Do not use a staged rollout for its own sake. Choose a release strategy that matches
the change's blast radius, reversibility, and available operational controls.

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

- **Completed:** `<Milestone IDs and evidence>`
- **In progress:** `<Milestone ID and remaining outcome>`
- **Blocked / unknown:** `<Blocker, owner, or evidence needed>`
- **Files / interfaces changed:** `<Exact paths and public surface; no invented paths>`
- **Checks executed:** `<Exact command, environment, exit status, and result>`
- **Checks not executed:** `<What was not run and why>`
- **Risks / side effects:** `<Migration, compatibility, generated files, or operational concern>`
- **Next action:** `<Next meaningful action, not a micro-task list>`
- **Progress refreshed:** `Yes / No — explain>`

Do not claim a command passed unless its actual result was observed. Do not expose
secrets, tokens, private user data, or sensitive environment values in this record.

---

## 16. Rollback & Recovery

<!-- CONDITIONAL
Required when implementation can introduce a production, data, compatibility, or
operational risk. A source-code revert is not sufficient for every change. Consider
schema/data migration, external side effects, caches, feature flags, mixed versions,
partial rollout, and forward recovery. For a proposal with no shipped behaviour,
state why rollback planning is not applicable.
-->

- **Rollback / recovery trigger:** `<Metric, failure, compatibility issue, or operator signal>`
- **Decision authority:** `<Who can trigger or approve rollback>`
- **Rollback steps:** `<Ordered actions>`
- **Data and external side effects:** `<Restore, compensate, or forward-fix strategy>`
- **Compatibility during rollback:** `<Mixed-version or client behaviour>`
- **Verification after recovery:** `<How restored behaviour is confirmed>`
- **Known limitations:** `<What cannot safely be undone>`
- **Forward recovery:** `<If rollback is unsafe or impossible, how the system reaches a
  correct state without pretending the old version can simply be restored>`
- **Reconciliation:** `<How partial or duplicate effects are detected and repaired>`

A rollback is not automatically safe after an irreversible data or external side
effect. Explicitly choose rollback, compensation, or forward recovery.

---

## 17. Future Work

<!-- OPTIONAL
Record only work deliberately excluded from this proposal that has a credible reason
to exist later. Link a follow-up RFC or issue when one exists. Do not use this section
as a parking lot for speculative features. If none: "Not needed for this proposal."
-->

- **`<Deferred capability>`** — `<Why excluded and what would trigger reconsideration>`.

---

## 18. Open Questions

<!-- REQUIRED
List unresolved questions honestly. Give each one an owner and the decision/evidence
needed. A question that blocks approval or implementation must be clearly marked.
When resolved, record the outcome in §19; preserve the history rather than deleting
important questions without a trace.
-->

| ID | Question | Blocks / status | Owner / needed by |
|---|---|---|---|
| Q-01 | `<Specific question>` | `<Review / implementation / release / No; Open>` | `<Owner; date or condition>` |

---

## 19. Decisions Log

<!-- REQUIRED during review
Append meaningful decisions made during review or implementation, with date, owner,
rationale, and consequences. Do not duplicate the whole debate from §9. The final
architectural decision should be promoted to an ADR when required by canonical project
governance. Link the ADR; the RFC remains the proposal and discussion history.
-->

| Date / ID | Question / topic | Decision | Rationale / consequence | Owner |
|---|---|---|---|---|
| `YYYY-MM-DD · DEC-01` | `<Question>` | `<Decision>` | `<Why and consequence>` | `<Owner>` |

### 19.1 Final decision record

- **Outcome:** `Pending` / `Approved` / `Rejected` / `Deferred` / `Withdrawn`
- **Decision owner:** `<Name / role>`
- **Date:** `YYYY-MM-DD` / `Pending`
- **Conditions / follow-ups:** `<Conditions or None>`
- **ADR:** `<ADR path / Not required — reason>`
- **Implementation authorisation / tracking:** `<Workflow reference and implementation status>`

---

## 20. References

<!-- REQUIRED
Link sources used to establish facts, constraints, standards, prior decisions, or
implementation context. Prefer primary sources and stable repository references.
Every important repository claim should be traceable. Do not include references that
were not actually inspected. Label external assumptions or unresolved references.
-->

### Repository sources

- `<Path:symbol, test, package manifest, CI workflow, architecture doc, or policy>`
- **Starting points for the next agent:** `<Most useful source files, tests, policy docs, and package entry points>`

### Related engineering records

- `<RFC / ADR / issue / PR / benchmark / incident>`

### External specifications and prior art

- `<Primary specification or external reference — include version/date and access date when relevant>`
- **Claim supported:** `<Which design choice, requirement, or constraint this source supports>`

Cite only inspected sources. Prefer primary specifications, official documentation,
original research, or source code; external guidance never replaces NextRush evidence.

### Verification artefacts

- **Benchmark / profile report:** `<Path or N/A>`
- **Test / CI run:** `<Stable run or report reference>`
- **Migration rehearsal:** `<Result or N/A>`
- **Threat / risk review:** `<Record or N/A>`

---

<!--
===============================================================================
FINAL REVIEW GATE — before changing Status to In Review
===============================================================================

DOCUMENT CLARITY
  [ ] Summary is clear; numbered sections remain present and in order.
  [ ] Required content is substantive; conditional N/A has a reason.
  [ ] Profile matches scope/risk; tables and diagrams are readable and meaningful.

EVIDENCE AND REASONING
  [ ] Important claims have inspectable evidence; claim classes remain distinct.
  [ ] No paths, APIs, dependencies, test results, metrics, or references were invented.
  [ ] Examples are labelled Verified, Proposed, or Illustrative.
  [ ] Problems map to requirements and proposed responses.
  [ ] Viable solutions were compared against drivers, workload, efficiency, complexity,
      maintainability, and operational cost; applicable anti-patterns were assessed.

ENGINEERING AND QA
  [ ] Impact and compatibility are assessed across relevant surfaces.
  [ ] Applicable correctness, reliability, security, performance, and portability risks are assessed.
  [ ] Each Must requirement has a checkable acceptance condition.
  [ ] Applicable requirements and risks map to verification methods and pass conditions.
  [ ] Benchmark claims include a reproducible protocol and environment.
  [ ] Legacy and deprecated contracts are inventoried where affected.
  [ ] Backward compatibility is preserved by default or an explicit break is approved.
  [ ] Deprecated behaviour has a replacement, support window, and removal criteria.
  [ ] Regression, compatibility, upgrade/downgrade, and mixed-version tests are planned
      where relevant.
  [ ] Migration, rollout, rollback, and forward recovery are addressed where required.
  [ ] Observability provides actionable diagnostics without leaking sensitive data.

PROGRESS AND AGENT EXPERIENCE
  [ ] Milestones are meaningful outcomes with exit conditions and evidence.
  [ ] N/A and blocked milestones have reasons, owners, and next conditions.
  [ ] Progress bar, exact percentage, count, and §15 statuses agree; no denominator gaming.
  [ ] Agent handoff records changed files, actual checks, blockers, and next action.
  [ ] README / ARCHITECTURE / examples / migration docs are updated when affected.

GOVERNANCE
  [ ] Decision owner, reviewers, request, outcome, and blocking questions are clear.
  [ ] Implementation status is distinct from RFC decision status.
  [ ] RFC index and related RFC / ADR links are updated.
  [ ] Canonical policies are referenced; guidance comments and placeholders are removed.

Do not mark the RFC In Review while a required item is incomplete. If a required item
cannot be completed, identify the blocker and obtain an explicit decision owner waiver;
never silently skip the gate.
===============================================================================
-->