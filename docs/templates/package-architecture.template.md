<!--
============================================================================
NextRush PACKAGE ARCHITECTURE TEMPLATE (v5) — COPY; DO NOT EDIT IN PLACE.
DOCUMENT PURPOSE This is the package's ENGINEERING CONSTITUTION and internal design record. It explains why the package exists, what it owns, which contracts it provides and relies on, how its design works, which constraints must remain true, how it behaves under normal and adverse conditions, why important decisions were made, and how maintainers can change it safely.
README.md is the consumer-facing product document: installation, supported usage, runnable examples, public API guidance and compatibility. ARCHITECTURE.md is the maintainer-facing design document: ownership, boundaries, mechanisms, contracts, invariants, trade-offs, evidence and safe change. They MUST cross-link and MUST NOT become duplicated copies of one another. Link to the README for consumer instructions; explain only the internal behaviour needed to understand the architecture here.

TARGET AUDIENCES
- Maintainers and reviewers who need to understand and evolve the package.
- Human contributors who need to locate the right code and verify a change.
- Coding agents that must inspect, modify and validate the package without guessing, inventing architecture or making unsafe cross-package changes.
- Future code-search, indexing and retrieval systems that need stable names, accurate relationships, direct source links and explicit contracts.
DOCUMENT SIZE The template itself MUST remain below 650 lines. This is a ceiling, not a target. Do not add filler to reach it. The generated package architecture document has no universal line target: its length follows the package's real complexity and tier. Prefer complete, precise explanations over arbitrary LOC or page limits.
NORMATIVE LANGUAGE MUST / MUST NOT = mandatory under the stated scope. SHOULD / SHOULD NOT = strong default; deviations require a reason and evidence. MAY = permitted when the package's design and workload justify it. CONDITIONAL = applies only when its stated condition is true. EXPERIMENTAL = research or prototype status; not a production guarantee. REFERENCE = useful technical context, not an adoption mandate. Do not use these words casually. State the condition and scope of every rule.

AUTHORING WORKFLOW — COMPLETE BEFORE WRITING
1. Read the package manifest, export map, build and TypeScript configuration, source entry points, internal modules, scripts, tests, CI rules and package docs.
2. Read the repository's actual root/agent instructions, documentation policy, architecture rules, package-tier policy and canonical engineering playbook.
3. Read applicable specifications, OpenSpec capabilities, RFCs, ADRs, contracts, release notes and approved migration plans. Follow their real repository paths.
4. Inspect direct dependants and important callers. Search actual imports, subpath usage, registration paths and runtime integrations; do not rely only on the package manifest's dependency list.
5. Trace the important paths from public entry to completion. Follow data, control flow, ownership, errors, cancellation, cleanup and shutdown where applicable. Inspect implementation and tests, not just names or comments.
6. Inspect generated output or build artifacts when package exports, bundling, tree-shaking, declaration generation or runtime compatibility depend on them.
7. Inspect real verification commands and CI configuration. Determine which checks exist, which are mandatory, and which have actually been run.
8. For performance-sensitive claims, inspect benchmark code, workload shape, environment, measurement method and raw reports. Do not copy stale numbers.
9. Compare manifest, import graph, source, tests, CI, specs, decisions, README and existing architecture. Record conflicts; do not silently select a winner.
10. Form a concise mental model of the package before drafting. If you cannot explain its main execution path, ownership and most important invariant, continue investigating instead of filling placeholders with generic prose.
11. Draft from evidence, link important claims, check every conditional section, validate links and diagrams, then run the final authoring checklist.

INVESTIGATION QUALITY BAR
- Inspect relevant implementation paths deeply enough to describe the actual mechanism, not just the public feature or the names of source files.
- Follow important inputs to their validation point and outputs to their caller.
- Follow state and resources from creation through transfer, mutation and release.
- Follow errors from origin through wrapping, propagation, reporting and cleanup.
- Inspect both success and failure paths; include races, cancellation, overload or partial completion when they can change correctness or resource safety.
- Check important assumptions against callers and dependants. A package may behave correctly in isolation but violate a cross-package contract.
- Do not describe every source file. Identify load-bearing modules, boundaries, interfaces and task entry points. Keep navigation useful rather than exhaustive.
- Do not copy old documentation blindly. Existing docs are evidence to compare, not proof that the current implementation or intended architecture matches.
- If evidence is incomplete, identify the gap and what would resolve it. Never turn an assumption into a fact to make the document appear complete.
DOCUMENTATION DEPTH AND SECTION POLICY Follow the current canonical package-tier policy in the repository. Tier 1 packages receive full architectural treatment. Tier 2 packages retain the complete core explanation and scale conditional technical detail to their real complexity. Tier 3 packages remain concise; a trivial re-export may not need a separate architecture document when the canonical policy permits omission. Keep the section order in this template. Scale depth, not accuracy. Required core sections must not be omitted merely because a package is small; explain the relevant boundary concisely. Conditional sections are included only when their applicability test is met. Do not create empty sections or repeated N/A paragraphs. If a non-applicable area is important to explain, state why it is not applicable in one precise sentence and remove the rest of its guidance. Do not invent, change or reinterpret package tiers inside an individual file.
TRUTH, EVIDENCE AND CONFLICT RESOLUTION Keep these states distinct:
- INTENDED: required by an approved design, spec, policy or decision.
- IMPLEMENTED: visible in the current implementation.
- VERIFIED: a named check actually exercises the stated property.
- MEASURED: a reproducible workload produced the stated result. A feature may be implemented but not verified; a rule may be intended but not enforced; an optimisation may be plausible but not measured. State the actual status per claim. Do not apply one status label to the entire package if its claims have different evidence states.
Source conflict rules:
- Source code shows current implementation, not necessarily approved design.
- Tests show only the behaviours and conditions they actually execute.
- Specs, RFCs, ADRs and project policy express intended or approved contracts, but do not prove that the implementation satisfies them.
- Package metadata and build output show how the package is currently exposed and resolved; compare them with documented public contracts.
- Existing documentation is a claim to validate, not an automatic authority. When sources disagree, identify the exact statements and paths, find the applicable project precedence rule, inspect implementation and tests, and reconcile the affected sources. Do not silently declare that code, docs, tests or a spec always wins. If the intended contract cannot be determined, record an unresolved conflict and its impact; escalate according to repository policy.

EVIDENCE AND LINK RULES
- Link load-bearing claims to actual paths, symbols, test cases, CI jobs, policy, specs, RFCs, ADRs, benchmark reports or external contracts.
- Use repository-relative links. Prefer a path plus symbol/heading anchor where useful. Keep links close to the claim they support.
- A link to a test file is not enough when a specific test name or case exists.
- A test name is not proof that the test passes. State execution results only when the command was run and the result was observed.
- Do not invent tests, commands, CI gates, coverage thresholds, supported runtimes, package layers, resource limits, benchmark numbers or API guarantees.
- Mark unverified assumptions, missing evidence and manual enforcement clearly.
- Avoid fragile line-number references unless the repository convention requires them; use stable file paths, exported symbols, test names and headings.
ENGINEERING PHILOSOPHY — CANONICAL AUTHORITY The canonical NextRush engineering playbook is authoritative. Its exact CORE GUIDING STATEMENT is: “Build for predictable execution, minimize unnecessary data movement, make resource ownership explicit, keep every queue bounded, exploit modern hardware through specialized capabilities behind portable fallbacks, and prove every performance claim using realistic workloads.”
The eight permanent principles and their canonical meanings are:
1. Data movement before instruction counting: count bytes entering, copied, decoded, transformed, retained and moved across threads before chasing individual CPU instructions.
2. Algorithms before micro-optimizations: fix asymptotic complexity, worst-case adversarial paths and data-structure selection before introducing SWAR, bit packing or SIMD.
3. Ownership before pooling: know who owns a buffer/resource, who may read or mutate it, and when it is deterministically released; never introduce a pool without an explicit ownership and lifetime contract.
4. Backpressure before maximum throughput: higher peak RPS with unbounded queues or retained buffers is not scalability; it is delayed resource exhaustion.
5. Predictability before peak performance: prefer stable p99/p99.9 latency, bounded memory and per-tenant fairness over fragile synthetic peak benchmark numbers.
6. Portability before specialization: keep application semantics portable at L1; introduce runtime (L2), OS/hardware (L3) or experimental (L4) specialization only behind capability negotiation and verified portable fallbacks.
7. Evidence before complexity: every optimization needs a reproducible baseline, falsifiable hypothesis, correctness/security proof and measured workload-level improvement; report effect size and uncertainty, not a significance value alone.
8. Recovery before maximum utilization: production systems must survive overload, slow consumers, cancellation, partial dependency failure and rolling shutdown without entering a resource-exhaustion loop.
These are decision rules, not eight mandatory sections. In the package-specific principles table, include only principles that materially affect this package. For each included principle, state the resulting design decision, trade-off, implementation boundary and verification/evidence. Link to the canonical playbook rather than duplicating its full policy. Never weaken a permanent rule inside a package document.
IMPLEMENTATION BOUNDARIES AND MODERN HARDWARE Where applicable, identify the package's real boundary in the canonical L1–L4 model: L1 portable framework core; L2 runtime acceleration/adapters; L3 OS and hardware platform adapters; L4 experimental acceleration. Do not assign a boundary from package name alone. Explain which semantics stay portable, which capabilities are negotiated, and where fallbacks are verified. A package may touch more than one boundary; describe the seam and ownership.
Modern hardware and low-level mechanisms are CONDITIONAL design considerations, not a checklist to paste into every package. Investigate CPU topology, cache hierarchy/coherence, memory bandwidth/locality, NUMA, allocation/GC behaviour, SIMD/WASM/native paths, kernel I/O, NIC/storage paths, power/thermal limits or hardware profiling only when the package's workload, deployment model or measured bottleneck makes them relevant. Never infer physical layout from source-level field order, assume one cache-line size, assume a particular CPU feature, or attribute a stall to hardware without suitable profiling evidence. Do not promote research candidates to production requirements without the playbook's adoption, portability, security and proof requirements.

DIAGRAMS, TABLES AND CALLOUTS
- A diagram MUST answer a real structural or behavioural question more clearly than prose or a table. Every node and edge must represent a real relationship.
- Choose the correct Mermaid type under EDS-012 and the repository's Mermaid skill and type-specific references. Typical mapping: topology → approved architecture/C4/block notation; interaction → sequence; states → stateDiagram; types/relationships → class or ER; packet/binary layout → packet; volume flow → sankey; genuine branching → flowchart. Do not default to flowchart.
- Do not create a diagram merely to satisfy the template. Remove redundant or decorative diagrams. Use a table for compact ownership, contracts or evidence.
- Keep diagrams readable, labelled and consistent with prose and implementation. Explain non-obvious notation locally; do not repeat the global diagram legend.
- README.md is npm-facing and uses ASCII diagrams only; put Mermaid in this architecture document, not in the README.
- Use the repository-standard callouts: NOTE, TIP, IMPORTANT, WARNING and CAUTION. Their meaning follows the package README authoring guide.
- Break long technical sections with tables, concise prose, examples or diagrams; do not turn every section into the same paragraph-and-bullets pattern.
============================================================================
-->
# @nextrush/NAME — Architecture

> <One precise sentence stating the package's internal responsibility and the central design idea. Do not use marketing language.>
## At a glance

<!-- Fill from actual package metadata and evidence. Delete rows only when genuinely irrelevant. -->
| | |
| --- | --- |
| **Package** | `@nextrush/NAME` |
| **Version / maturity** | `<actual version and stability status, if defined>` |
| **Documentation tier** | `<actual tier from the canonical documentation policy>` |
| **Architectural layer / boundary** | `<actual layer and L1–L4 boundary, where applicable>` |
| **Repository path** | `<actual package path>` |
| **Direct internal dependencies** | `<actual packages>` |
| **Important external dependencies** | `<actual packages / none>` |
| **Important dependants** | `<actual packages, adapters or applications>` |
| **Public entry points** | `<actual package.json exports / subpaths>` |
| **Critical paths** | `<request / startup / build / data / control path; or none>` |
| **Runtime / platform** | `<verified support and required capabilities>` |
| **State / resource scope** | `<none / operation / request / application / process / other>` |
| **Primary verification** | `<most useful actual test / command / CI job>` |
Do not use this table as a quality badge. It is a navigation summary. If status or support is uncertain, say so and explain the evidence later in the document.
## 1. Purpose and system context

<!-- Explain the problem and why this package is a separate responsibility. -->
<Describe the problem this package solves, its primary role in NextRush, the responsibility boundary it establishes, and why the responsibility belongs here instead of in a caller, lower-level package or adapter. State the main mental model a maintainer must understand before reading the source.>
### Consumers and collaborators
| Relationship | Package / system | Contract or interaction | Evidence |
| --- | --- | --- | --- |
| **Consumer** | `<direct caller / dependant>` | `<what it uses or assumes>` | `<import / call site / test>` |
| **Collaborator** | `<dependency / peer package>` | `<service, type, callback, lifecycle or data contract>` | `<source / spec>` |
| **External system** | `<runtime / OS / network / storage / service>` | `<protocol or capability used>` | `<adapter / config / integration test>` |
Only list important relationships. Distinguish direct dependencies from transitive relationships and consumers from collaborators. Do not infer a runtime dependency merely because a dependant package uses that runtime.
### System context and boundaries
```mermaid
flowchart LR
    Caller["Actual caller"] --> Package["@nextrush/NAME"]
    Package --> Dependency["Actual dependency / external boundary"]
```
<Replace this illustration with an accurate context view, or remove it if a short table is clearer. Show only real actors and boundaries. Explain what enters this package, what leaves it, and what remains owned elsewhere.>
## 2. Responsibilities and non-goals

### This package owns
- **<Responsibility>:** <precise behaviour, state or contract this package is accountable for.>
- **<Responsibility>:** <...>
### This package does not own
- **<Responsibility>:** <who owns it and the boundary between packages.>
- **<Responsibility>:** <...>
### Non-goals
- <Plausible capability deliberately excluded from this package and why.>
Ownership is accountability, not merely code location. A package may call or coordinate another package without owning that package's policy or resource. Keep “does not own” for responsibility boundaries and “non-goal” for deliberate scope exclusions. Avoid vague lists of features that the package does not have.
## 3. Constraints, assumptions and contracts

### Architectural constraints
| Constraint | Scope | Reason | Enforcement / evidence |
| --- | --- | --- | --- |
| `<dependency, ownership, lifecycle, runtime or structural rule>` | `<package / boundary>` | `<risk or invariant protected>` | `<lint / test / type / review / none>` |
### Public and cross-package contracts
| Contract | Provider → consumer | Observable guarantee | Compatibility / verification |
| --- | --- | --- | --- |
| `<API / type / protocol / event / ordering>` | `<who provides it to whom>` | `<inputs, outputs, side effects, errors or ordering>` | `<stability policy / test / spec>` |
### Project policy
- **Policy:** <applicable shared rule and link to its canonical source.>
- **Application here:** <specific consequence for this package.>
- **Enforcement:** <automated, manual review, process or currently absent.>
### Assumptions and external dependencies
| Assumption | Who provides it | What breaks if false | How it is checked |
| --- | --- | --- | --- |
| `<caller/runtime/dependency/environment assumption>` | `<owner>` | `<failure or risk>` | `<check / test / monitoring>` |
### Changeable implementation choices
- <Current implementation choice that may change without changing the public or architectural contract; state what must remain stable if it changes.>
Do not promote an implementation detail into a permanent constraint without an approved reason. Do not downgrade a real public or cross-package contract into a mere implementation preference.
## 4. Position in the package hierarchy

<Explain the package's actual position, allowed dependency direction and why this layer must not reach into higher or unrelated layers. Avoid copying a repository-wide generic stack when this package has a different topology.>
```mermaid
block-beta
    columns 1
    Dependents["Actual important dependants"]
    THIS["@nextrush/NAME"]
    Dependencies["Actual direct dependencies"]
    Dependents --> THIS
    THIS --> Dependencies
```
### Dependency rules
| Rule | Allowed / forbidden relationship | Reason | Enforcement |
| --- | --- | --- | --- |
| **Allowed** | `<actual dependency direction>` | `<why it is valid>` | `<rule / test / review>` |
| **Forbidden** | `<actual forbidden dependency>` | `<cycle, coupling or layer violation prevented>` | `<rule / test / review>` |
List direct dependencies accurately. Identify type-only, build-time and runtime dependencies separately when that distinction affects architecture or packaging. Do not treat a package that depends on this package as one of this package's dependencies. Mention transitive dependencies only when architecturally important.
## 5. Architectural overview and design principles

### Organising idea
<Explain the package's central mechanism in a few focused paragraphs. Describe how its responsibilities are divided, the main control/data path, what is stateful or pure, and what is delegated. Prefer a concrete mental model over a feature list. Define local terms that a new maintainer must understand.>
### Design principles and mechanisms
| Package-specific principle | Design consequence | Mechanism / enforcement | Evidence |
| --- | --- | --- | --- |
| `<principle>` | `<specific decision or constraint>` | `<module boundary / type / algorithm / lint / test>` | `<source / test / rule>` |
A principle without a mechanism is an aspiration. Do not write “modular,” “scalable,” “fast,” “loosely coupled” or “thread-safe” without defining what that means for this package and showing the mechanism or evidence.
### NextRush engineering principles applied
| Canonical principle | Why it matters here | Concrete consequence / trade-off | Evidence |
| --- | --- | --- | --- |
| `<only a relevant permanent principle>` | `<package-specific reason>` | `<design choice, boundary or limit>` | `<source / test / benchmark / rule>` |
Include only materially relevant principles. If a principle does not affect the package, omit it; do not add a generic sentence to fill the table. The canonical playbook remains authoritative for the full principles and their rule strength.
### Implementation boundary
| Boundary | Package responsibility | Portable contract / fallback | Specialised mechanism, if any |
| --- | --- | --- | --- |
| `<L1 / L2 / L3 / L4 / not applicable>` | `<what belongs here>` | `<portable semantics and tested fallback>` | `<runtime / OS / hardware mechanism or none>` |
Use the canonical L1–L4 definitions. State where capability detection occurs, who selects a specialised path, and how the fallback is verified. Do not use experimental techniques as default requirements or imply hardware portability without evidence.
## 6. Public surface and behavioural contract

<!-- Architecture records load-bearing contracts, not a duplicate full API manual. -->
### Public entry points
| Export / subpath | Kind | Purpose | Stability / since | Implementation / verification |
| --- | --- | --- | --- | --- |
| `<actual export>` | `<function / class / type / adapter / subpath>` | `<responsibility>` | `<actual promise / version>` | `<source / test>` |
### Load-bearing API or protocol contracts
| Contract | Input / precondition | Output / postcondition | Side effects / ordering | Errors / failure behaviour |
| --- | --- | --- | --- | --- |
| `<important API / protocol operation>` | `<accepted shape, state or precondition>` | `<result and guarantee>` | `<mutation, I/O, event, ordering>` | `<typed error, rejection, status or cleanup>` |
### Observable behaviour
- **Ordering:** <document only ordering callers may rely on.>
- **Idempotency:** <which operations are safe to repeat, if any.>
- **Mutation:** <what caller-owned values may be changed or retained.>
- **Side effects:** <I/O, timers, event listeners, global state, logging or other effects.>
- **Error contract:** <error types/codes, wrapping and caller-visible behaviour.>
Document only contracts that consumers or neighbouring packages can observe. Do not expose private implementation details as stable API. Link to README's API reference for exhaustive usage and to specs/tests for detailed contracts.
## 7. Module structure and contributor navigation

### Source layout
```text
<actual package layout; show only architecture-relevant paths>
├── <public-entry>         # <exports / composition responsibility>
├── <subsystem>/           # <subsystem responsibility>
│   ├── <module>.ts        # <specific role>
│   └── <module>.ts        # <specific role>
└── <module>.ts            # <specific role>
```
Do not assume `src/index.ts`, a particular framework, file extension or folder layout. Match the repository. Exclude tests, generated output and configuration from the source tree unless their location is architecturally important.
### Module responsibilities and boundaries
| Module / symbol | Owns | Receives / calls | Must not do | Evidence |
| --- | --- | --- | --- | --- |
| `<path / symbol>` | `<one primary responsibility>` | `<important input / collaborator>` | `<boundary it must preserve>` | `<source / test>` |
Explain important collaboration and dependency direction. Do not list every file or repeat the directory tree in prose. Combine tiny modules when their separate responsibilities do not matter to a maintainer.
### Contributor navigation map
| Task | Start at | Trace / inspect next | Verify with |
| --- | --- | --- | --- |
| Change a public export or contract | `<export map / entry / symbol>` | `<implementation / callers / dependants>` | `<API / compatibility tests>` |
| Change the primary execution path | `<entry / dispatcher>` | `<called modules / data structures>` | `<execution / regression tests>` |
| Change state or lifecycle | `<state owner / transition>` | `<callers / cleanup / failure path>` | `<lifecycle tests>` |
| Change a runtime integration | `<adapter / capability boundary>` | `<runtime-specific path / fallback>` | `<runtime parity tests>` |
| Change parsing / data / protocol handling | `<decoder / parser / representation>` | `<limits / validation / consumer>` | `<boundary / fuzz / conformance tests>` |
| Change performance-sensitive code | `<hot path / benchmark entry>` | `<workload / allocation / profiler>` | `<reproducible benchmark>` |
Replace every example with package-specific paths and actual test names. Delete rows that do not apply; add rows for important package tasks that are missing. This map is an agent and human entry point, not a substitute for code search.
## 8. Component relationships and data/control flow

### Component relationships
```mermaid
flowchart TD
    A["Actual component A"] --> B["Actual component B"]
    B --> C["Actual component C"]
```
<Show real call direction, ownership, interfaces and important dependency relationships. Remove the diagram if the module-boundary table already explains the design more clearly.>
### Data flow
| Stage | Data / representation | Transformation / validation | Owner after this stage |
| --- | --- | --- | --- |
| `<ingress>` | `<actual data>` | `<decode / validate / normalise>` | `<owner>` |
| `<processing>` | `<actual representation>` | `<transform / route / compute>` | `<owner>` |
| `<egress>` | `<result / event / bytes>` | `<serialize / transfer / release>` | `<owner>` |
### Control flow and delegation
<Explain who calls whom, which decisions control the path, where callbacks or hooks re-enter the package, and which work is delegated to another package, runtime or external system. Distinguish data flow from control flow when they have different boundaries or failure modes.>
## 9. Execution model and lifecycle

### Execution model
- **Entry:** <actual public entry point and invocation conditions.>
- **Execution style:** <sync / async / streaming / event-driven / worker-based / mixed.>
- **Scheduling boundary:** <event loop, task queue, worker, callback, kernel or none.>
- **Ordering:** <what is serial, concurrent, ordered or deliberately unspecified.>
- **Completion:** <return value, promise, stream, callback, event or lifecycle signal.>
- **Re-entry:** <whether callbacks or user code can re-enter this package.>
### Execution lifecycle
```mermaid
sequenceDiagram
    participant Caller
    participant Entry as Public entry
    participant Internal as Internal component
    participant Boundary as Dependency / platform
    Caller->>Entry: Actual operation
    Entry->>Internal: Actual delegation
    Internal->>Boundary: Actual interaction
    Boundary-->>Internal: Result / failure
    Internal-->>Caller: Result / event / failure
```
<Replace with the actual interaction. Include only participants that exist. Explain important ordering, timing, callback, timeout and error transitions.>
### State and resource lifecycle
```mermaid
stateDiagram-v2
    [*] --> Initial
    Initial --> Active
    Active --> Releasing
    Releasing --> Released
```
<Use only when the package owns meaningful state or a resource lifecycle. Show real states and valid transitions. Explain who initiates each transition, what happens when a transition fails, whether repeated operations are safe, and what happens after shutdown or cancellation.>
## 10. State, ownership and resource lifetime

### State ownership
| Owner | State / resource | Scope | Mutation / sharing rule | Release / cleanup owner |
| --- | --- | --- | --- | --- |
| `<actual owner>` | `<state / buffer / handle / cache / task>` | `<call / request / app / process>` | `<exclusive / immutable / shared / synchronised / transferred>` | `<who releases it and when>` |
### Ownership and transfer rules
- **Creation:** <who creates the state/resource and under which condition.>
- **Ownership:** <who is authoritative owner; distinguish owner from borrower.>
- **Mutation:** <who may mutate, under what guard or phase.>
- **Transfer / sharing:** <whether ownership is transferred, borrowed or shared.>
- **Release:** <normal cleanup, failure cleanup and shutdown cleanup.>
- **Retention:** <what outlives an operation and why; include cache or pool bounds.>
Do not use “owned by the package” when multiple components have different lifetimes. Identify the precise owner and release path. If a resource crosses a package boundary, document the transfer contract and failure responsibility.
## 11. Data structures and representation
| Structure / type | Purpose | Representation choice | Invariant / complexity | Trade-off / alternative |
| --- | --- | --- | --- | --- |
| `<type / structure>` | `<what it represents>` | `<array / map / trie / object / bytes / stream>` | `<key invariant and relevant cost>` | `<memory, lookup, mutation or compatibility cost>` |
```ts
// Include only a short representative type when its shape clarifies the design.
// Do not paste large source excerpts or duplicate the complete API reference.
```
Explain load-bearing representation decisions: key/value shape, ordering, lookup/update complexity, bounds, memory retention, copies, encoding, canonical form, alignment or layout only where relevant. Mention rejected representations when they explain a meaningful trade-off. Do not claim “zero-copy” unless the actual path proves no relevant copy at the stated boundary.
## 12. Runtime, platform and compatibility model

### Supported environments
| Environment / version range | Required capability | Path used | Fallback / unsupported behaviour | Verification |
| --- | --- | --- | --- | --- |
| `<runtime / OS / architecture / browser / service>` | `<API / feature>` | `<portable / specialised path>` | `<fallback or explicit unsupported result>` | `<matrix test / CI / docs>` |
### Runtime boundaries
- **Portable core:** <semantics that must remain portable, if applicable.>
- **Runtime adapter:** <runtime-specific API and isolation point, if applicable.>
- **OS / hardware adapter:** <platform-specific feature and capability check, if applicable.>
- **Experimental path:** <feature flag / isolation / fallback / adoption state, if applicable.>
- **Feature detection:** <where capability is detected; avoid user-agent or platform guesses.>
### Build and module resolution
- **Module format / exports:** <actual ESM/CJS and conditional export behaviour.>
- **Type declarations:** <actual declaration output and consumer contract.>
- **Build target / transforms:** <relevant compiler, bundler or runtime constraints.>
- **Side effects / tree shaking:** <actual package metadata and verified behaviour.>
- **Native / WASM boundary:** <ABI, memory, transfer, loading and fallback only if used.>
### Compatibility constraints
<Describe versioned protocols, runtime minimums, platform APIs, architecture support, endianness, ABI, feature requirements or known unsupported combinations that materially affect this package. Link to the canonical compatibility policy and actual test matrix. Do not write guessed version ranges.>
## 13. Configuration and initialization semantics
| Option / source | Default | Validation / constraints | Precedence | When applied / mutability | Security or resource impact |
| --- | --- | --- | --- | --- | --- |
| `<actual option / env / constructor input>` | `<actual default>` | `<type / range / allowed values>` | `<actual precedence>` | `<construction / startup / per operation; immutable or mutable>` | `<risk / limit / none>` |
Explain where configuration is read, normalised, validated and frozen. Record precedence only when multiple sources exist. State which changes require a new instance or restart and which may take effect dynamically. Identify secret handling, environment capture and tenant-specific configuration boundaries. Do not duplicate every README option; document the internal configuration model and link to the consumer-facing reference.
## 14. Performance and resource characteristics

CONDITIONAL: include a meaningful analysis for request-path, data-heavy, streaming, allocation-sensitive, latency-sensitive, startup-sensitive or resource-intensive packages. For other packages, omit this section unless a performance property is a real design constraint.
### Operation and complexity model
| Operation / path | Input size / bound | Algorithm / complexity | Allocation / data movement | Worst-case / adversarial concern |
| --- | --- | --- | --- | --- |
| `<operation>` | `<input dimensions / limit>` | `<algorithm and complexity>` | `<allocation, copies, decode, retained data>` | `<worst-case path and mitigation>` |
### Resource budget
| Resource | Unit / scope | Configured or derived bound | Behaviour at limit | Enforcement / verification |
| --- | --- | --- | --- | --- |
| `<queue / buffer / cache / connection / body / task>` | `<items and/or bytes; per request / worker / process>` | `<actual bound or explicitly unbounded>` | `<reject / shed / block / cancel / evict / degrade>` | `<code / test / config>` |
For queues and buffered work, apply the canonical dual-budget rule where applicable: bound both item count and retained bytes. State the scope of each limit and how aggregate use scales across workers, processes or tenants. Never write “bounded” without the measured or configured bound and the enforcement point. If a relevant resource is unbounded, state the consequence and whether that is accepted, temporary or a known risk.
### Memory and allocation model
- **Long-lived / shared:** <route tables, caches, pools, metadata or retained data.>
- **Per request / operation:** <temporary contexts, buffers, decoded values.>
- **Allocation / GC pressure:** <where objects or byte buffers are allocated and released.>
- **Copies / transformations:** <where data is copied, decoded, encoded or transferred.>
- **Pool / reuse policy:** <why pooling exists, ownership contract, cap and release; otherwise state that no pool is used.>
### Hardware-aware considerations
CONDITIONAL: record only relevant, evidence-backed design effects. Consider CPU topology and worker placement, cache locality/coherence and false sharing, memory bandwidth/NUMA, runtime/JIT/GC behaviour, SIMD/WASM/native acceleration, kernel/network/storage I/O, power/thermal limits and accelerator availability when the actual deployment and workload justify investigation. Source-level object field order does not prove physical memory layout. Do not hardcode cache line or ISA assumptions into portable logic. Keep platform specialisation behind capability checks and a verified fallback.
### Measurement evidence
| Field | Required detail |
| --- | --- |
| **Workload** | `<input size, request mix, data distribution, concurrency, duration>` |
| **Environment** | `<CPU/topology if relevant, memory, OS, runtime/build versions>` |
| **Method** | `<command, warm-up, repetitions, baseline, timer and profiler>` |
| **Metrics** | `<throughput, p50/p95/p99, memory, allocations, CPU, error rate, etc.>` |
| **Result** | `<measured values, variance/confidence and link to raw report>` |
| **Limitations** | `<noise, scope, machine specificity, missing counters or unmeasured paths>` |
Separate theoretical complexity, code inspection, microbenchmarks and realistic workload measurements. Do not compare results from different environments as if they were directly comparable. Account for warm-up, JIT tiering, GC, coordinated omission, timer overhead, concurrency and workload distribution where relevant. Never invent numbers or describe a benchmark as production evidence without stating its scope.
## 15. Concurrency and scheduling model

CONDITIONAL: include when multiple requests, tasks, callbacks, workers, threads, processes or overlapping lifecycle operations can interact.
- **Execution units:** <event loop, task, worker, thread, process or external actor.>
- **Parallelism vs concurrency:** <what runs in parallel and what only overlaps.>
- **Shared mutable state:** <what is shared, mutation guard and synchronisation.>
- **Isolation:** <per-request, per-tenant, per-worker or per-process boundaries.>
- **Ordering:** <guaranteed order, unspecified order and ordering point.>
- **Re-entry / duplicate invocation:** <what prevents or handles it.>
- **Idempotency:** <which operations are safe to repeat and under what key/scope.>
- **Scheduling / fairness:** <queues, priorities, yielding, starvation or fairness policy.>
- **Race protection:** <atomicity, locks, serialisation, immutable snapshots or other mechanism.>
Do not use “thread-safe” as a blanket statement in a runtime where the actual model is event-loop concurrency, shared memory, worker isolation or multi-process execution. State the concrete concurrency model and what is protected.
## 16. Failure, cancellation and recovery model

Describe failures as package behaviour, not merely as “errors are handled.”
| Failure scenario | Detection point | Observable result | State / resource after failure | Recovery / retry safety | Verification |
| --- | --- | --- | --- | --- | --- |
| `<invalid input / timeout / dependency failure / abort / overload>` | `<where detected>` | `<error / status / rejected promise / event>` | `<rollback / partial state / released / unknown>` | `<retry / idempotency / cleanup / no recovery>` | `<test / fault injection>` |
### Failure propagation
- **Error taxonomy:** <error classes/codes, protocol status or result variants.>
- **Wrapping / translation:** <where errors are transformed and what context survives.>
- **Propagation boundary:** <what callers can observe and what is contained.>
- **Multiple failures:** <aggregation, suppression or precedence, if applicable.>
- **Uncaught / unexpected failure:** <fallback behaviour and diagnostics.>
### Cancellation and deadlines
- **Cancellation source:** <AbortSignal, caller action, timeout, shutdown or disconnect.>
- **Propagation:** <which operations receive cancellation and which cannot be interrupted.>
- **Late completion:** <what happens if work completes after cancellation.>
- **Cleanup:** <which owner releases resources after abort or timeout.>
- **Deadline semantics:** <absolute/relative deadline and what happens on expiry, if used.>
### Recovery and overload
<Explain retries and their safety, partial completion, cleanup, rollback, graceful degradation, circuit breaking, admission control, load shedding or shutdown only where implemented or required. State what is not recoverable. Never promise exactly-once behaviour unless the complete protocol proves it.>
> [!WARNING] <One concrete package-specific failure or recovery trap that a contributor can break. Remove this callout if no specific warning is justified.>
## 17. Security and trust boundaries

CONDITIONAL: required when the package processes untrusted data, crosses a privilege/protocol boundary, exposes extensions, handles secrets or can consume meaningful shared resources. Security-sensitive packages MUST document relevant boundaries even if the implementation delegates enforcement to another layer.
```text
<Untrusted actor / input> --> <validation / decoding / permission boundary>
                           --> <trusted operation / downstream dependency>
```
| Boundary / threat | Untrusted capability | Control enforced here | Upstream / downstream assumption | Verification |
| --- | --- | --- | --- | --- |
| `<input / extension / tenant / network / file / runtime boundary>` | `<what attacker or caller can control>` | `<validation / isolation / limit / permission>` | `<what another layer must enforce>` | `<security test / fuzz / review>` |
Cover applicable concerns: input validation and canonicalisation, parser limits, resource exhaustion, tenant isolation, permissions, secret handling, unsafe extension code, deserialisation, path or prototype hazards, injection, timing or side-channel exposure, native/WASM memory boundaries and supply-chain assumptions. Do not list generic security tips; describe actual threats and controls relevant to this package. Identify controls that are absent or delegated. Never log credentials, tokens, personal data or sensitive payloads merely for debugging.
## 18. Observability and diagnostics
| Signal / mechanism | What it reveals | Where emitted / consumed | Cardinality / privacy constraint | Evidence |
| --- | --- | --- | --- | --- |
| `<error / log / metric / trace / hook>` | `<diagnostic purpose>` | `<module / integration>` | `<bounded labels; sensitive fields excluded>` | `<source / test / docs>` |
- **Errors:** <stable codes, context preservation and caller-visible detail.>
- **Logs:** <event boundaries and fields; avoid secrets and unbounded payloads.>
- **Metrics:** <counters, gauges, histograms and bounded label dimensions.>
- **Tracing:** <span boundaries, context propagation and sampling if supported.>
- **Debugging:** <reproduction hooks, diagnostic mode and known blind spots.>
- **Failure visibility:** <how operators or callers know when degradation occurs.>
Do not claim observability merely because the package calls `console` or throws an error. Explain which failure or performance questions can be answered and which remain invisible. If observability is owned by another package, identify the boundary and the contract relied upon.
## 19. Extension points and integration contracts

### Supported extension points
| Extension point | Contract / purpose | Lifecycle and ownership | Compatibility | Verification |
| --- | --- | --- | --- | --- |
| `<public hook / interface / adapter / plugin / registration>` | `<supported use and limits>` | `<setup / invocation / teardown / resource owner>` | `<stability promise>` | `<conformance / tests>` |
### Restricted or sealed areas
- <Internal ordering, representation, state transition or boundary that must not be overridden or bypassed, and why.>
### Extension obligations
<Explain required ordering, resource ownership, error propagation, cancellation, cleanup, compatibility, security and backpressure rules for extension authors. Do not label arbitrary internal classes as supported extension points.>
## 20. Architectural invariants and enforcement

The table records package rules that must remain true. The required change process is defined by the actual repository governance policy; do not invent an RFC requirement. A proposed change to an invariant MUST identify the impact and follow the applicable review / specification / decision process.
| ID | Invariant / contract | Why it must remain true | Implementation / enforcement | Verification / evidence | Change process |
| --- | --- | --- | --- | --- | --- |
| `<stable local ID>` | `<precise, falsifiable rule>` | `<failure prevented>` | `<source / type / lint / CI / manual / not enforced>` | `<named test / check / command>` | `<actual RFC / ADR / review policy>` |
Rules:
- Write invariants as statements that can be checked, not aspirations such as “the package should be fast, clean or maintainable.”
- Give important invariants stable local IDs when cross-references are useful.
- Link each invariant to the implementation boundary and the strongest available verification. Not every rule is best verified by a unit test; use static, integration, conformance, property, security or review evidence as appropriate.
- Mark intended but unenforced rules explicitly and record the gap. Do not imply an automated guard exists when enforcement is manual or absent.
- Keep the table concise. Detailed test cases belong in the testing section.
## 21. Engineering decisions and rejected alternatives

### Decision record
| Question / decision | Chosen approach | Alternatives considered | Trade-off accepted | Canonical record / status |
| --- | --- | --- | --- | --- |
| `<decision>` | `<choice>` | `<credible alternatives>` | `<cost / limitation>` | `<ADR / RFC / spec / local rationale; accepted / proposed / superseded>` |
### Rejected alternatives
#### <Alternative>
- **Why it was considered:** <problem or requirement it could solve.>
- **Why it was rejected:** <technical evidence, workload, contract or policy reason.>
- **Trade-off accepted:** <what the chosen design gives up.>
- **Reconsider when:** <specific condition that could change the decision.>
Do not duplicate a full ADR or RFC. Summarise the package-local consequence and link to the authoritative record. Do not present a proposal as an accepted architecture decision. Do not record alternatives rejected only by preference.
## 22. Known limitations, risks and deferred work
| Limitation / risk | Impact and affected boundary | Current mitigation | Owner / source | Revisit trigger / status |
| --- | --- | --- | --- | --- |
| `<known issue / assumption / debt>` | `<consumer / quality / resource / compatibility impact>` | `<actual mitigation or none>` | `<owner / issue / spec>` | `<trigger; open / accepted / deferred>` |
Include only known, meaningful risks. Distinguish a current limitation from a future idea, an accepted trade-off and an unresolved defect. Do not invent an owner or deadline. Link tracked work. State what cannot currently be guaranteed.
## 23. Testing and verification strategy

### Verification map
| Verification layer | What it proves / protects | Test or configuration location | Actual command / CI job | Status / gaps |
| --- | --- | --- | --- | --- |
| **Unit** | `<local logic and boundaries>` | `<actual path>` | `<actual command>` | `<existing / run / passed / gap>` |
| **Integration** | `<package and dependency behaviour>` | `<actual path>` | `<actual command>` | `<...>` |
| **Contract / invariant** | `<invariants in section 20>` | `<actual path / case>` | `<actual command>` | `<...>` |
| **Conformance / cross-runtime** | `<shared contract and platform parity>` | `<actual suite>` | `<actual command / matrix>` | `<...>` |
| **Property / differential / fuzz** | `<input space, parser, codec or algorithm>` | `<actual suite>` | `<actual command>` | `<...>` |
| **Concurrency / fault / lifecycle** | `<races, aborts, failure and cleanup>` | `<actual suite>` | `<actual command>` | `<...>` |
| **Capacity / soak / regression** | `<load, limits, stability and recovery>` | `<actual suite>` | `<actual command>` | `<...>` |
| **Performance** | `<measured workload and regression>` | `<benchmark>` | `<actual command>` | `<...>` |
| **Static / build / packaging** | `<types, exports, dependency rules, declarations>` | `<config / workflow>` | `<actual command>` | `<...>` |
### Required local commands
```sh
# Use only commands actually defined by the repository/package.

<build>
<typecheck>
<lint>
<test>
<conformance / benchmark, when applicable>
```
### Verification rules
- Distinguish tests that exist, tests that were run, tests that passed and tests that are missing. Do not mark a test as verified merely because it is present.
- Record only coverage thresholds and CI gates confirmed in current workflow configuration. Do not copy an old percentage as a universal requirement.
- For runtime-specific packages, identify the supported runtime/version matrix and the tests that cover each supported branch.
- For parsers, codecs, protocol handlers or untrusted input, identify relevant boundary, malformed-input, overflow and adversarial tests.
- For stateful or concurrent components, cover lifecycle ordering, duplicate operations, cancellation, late completion, race and cleanup paths as relevant.
- For resource-sensitive packages, verify caps, overload response, release and recovery; a happy-path unit test is not sufficient evidence of bounded use.
- For performance claims, link the reproducible benchmark and its methodology. A benchmark result does not replace correctness, security or compatibility tests.
## 24. Evolution, compatibility and migration

| Surface | Stability | Change allowed without migration? | Required process / evidence |
| --- | --- | --- | --- |
| **Public API / exports** | `<actual stability promise>` | `<yes / no / condition>` | `<semver / deprecation / tests>` |
| **Observable behaviour** | `<actual contract>` | `<yes / no / condition>` | `<compatibility tests / release note>` |
| **Cross-package contract** | `<actual contract>` | `<yes / no / condition>` | `<dependant coordination>` |
| **Internal implementation** | `<not public unless promised>` | `<actual freedom>` | `<invariant and regression checks>` |
| **Runtime / protocol support** | `<supported range>` | `<actual policy>` | `<matrix / migration / fallback>` |
- **Stable contract:** <what consumers may rely on.>
- **Internal details:** <what may change without consumer-visible notice.>
- **Deprecation / removal:** <actual notice and transition policy.>
- **Migration:** <compatibility shim, codemod, adapter or documented steps.>
- **Cross-package coordination:** <dependants, release order and contract tests.>
- **Roadmap:** <approved direction only; label proposals and research separately.>
Follow actual repository and package versioning policy. Do not invent a semver, release or deprecation promise inside this document.
## 25. Contributor and agent operating guide

### Read-before-change order
1. This architecture document and the package README.
2. Applicable root and agent instructions plus canonical engineering policies.
3. Relevant public exports, implementation modules and their callers.
4. The invariants, contracts and decisions affected by the requested change.
5. Relevant tests, conformance suites, CI rules and benchmark workloads.
6. Governing specs, OpenSpec capabilities, RFCs, ADRs and tracked risks.
### Safe-change procedure
1. **Frame the change:** identify package responsibility, caller-visible contract, affected tier/boundary and expected acceptance evidence.
2. **Trace impact:** inspect callers, dependants, dependency direction, state and resource owners, runtime branches, errors and failure paths.
3. **Identify protected rules:** list affected invariant IDs, public contracts, assumptions, security boundaries and compatibility obligations.
4. **Choose the smallest coherent change:** avoid unrelated refactors, premature abstractions and hidden behaviour changes.
5. **Implement with explicit ownership:** preserve cleanup, bounded resources, cancellation, portable fallbacks and extension contracts where applicable.
6. **Verify:** run actual targeted tests first, then required package/repository checks and relevant cross-runtime or performance checks.
7. **Reconcile documentation:** compare source, tests, specs and both package documents; update README, ARCHITECTURE or both according to impact.
8. **Report:** state files changed, contracts/invariants affected, commands run, observed results, benchmark evidence and unresolved gaps. Never claim a check passed if it was not run.
### Agent Experience requirements
This document MUST help an agent discover, understand, act, observe, verify and recover within this package. Therefore:
- **Discoverable:** stable headings, exact package identity, real source paths, public entry points, dependency direction and task-to-code navigation.
- **Understandable:** one clear mental model, ownership, data/control flow, terminology, contracts and relevant decisions.
- **Actionable:** supported extension points, sealed boundaries, change process, actual commands and test entry points.
- **Observable:** explain errors, diagnostics and how failure/degradation appears.
- **Verifiable:** link invariants and important claims to named checks or state plainly that enforcement/evidence is absent.
- **Secure:** identify trust boundaries, privileges, untrusted inputs and limits.
- **Recoverable:** describe cancellation, cleanup, partial failure, retries and shutdown where the package owns or affects them.
AX is a documentation quality requirement, not permission to expose secrets, private operational data or unnecessary internal implementation detail. Do not write a second agent prompt in this file; provide package-specific context that repository-level agent instructions can use.
### Documentation maintenance rules
- Update `README.md` when installation, public API, configuration, consumer usage, supported environments or user-visible behaviour changes.
- Update `ARCHITECTURE.md` when ownership, dependency direction, module roles, execution, state/resource lifecycle, invariants, concurrency, runtime boundaries, security, diagnostics, failure/recovery or internal performance strategy changes.
- Update both when a change affects both consumer-facing contract and internal design. Update neither for a refactor that leaves both documents accurate.
- Update specifications, RFCs or ADRs when the change alters a governed contract or accepted decision, following the actual repository process.
- Do not create documentation churn. Do not leave a changed contract or design undocumented. Recheck all links and diagrams touched by the change.
## 26. Architecture change and review checklist

Use this checklist for architecture-affecting changes. Delete an item only when its condition is genuinely irrelevant; do not tick an item merely because it was read. Add package-specific checks where this package has unusual risks.
### Scope and contracts
- [ ] Does the change preserve the package's purpose, responsibilities, non-goals and ownership boundaries?
- [ ] Have direct callers, dependants and cross-package contracts been inspected?
- [ ] Are public exports, inputs, outputs, side effects, ordering and errors unchanged, or is the migration and compatibility path explicit?
- [ ] Are assumptions about runtime, platform, dependency and caller still valid?
- [ ] Does the change respect package layering and forbidden dependency rules?
### Architecture and execution
- [ ] Are module responsibilities and component dependency direction still clear?
- [ ] Are data flow, control flow and execution ordering still correct?
- [ ] Are synchronous/asynchronous behaviour, scheduling and re-entry handled?
- [ ] Are state transitions and invalid/repeated lifecycle operations safe?
- [ ] Are public and internal interfaces changed at the correct boundary?
### Ownership and resource safety
- [ ] Is every important state/resource owner still explicit?
- [ ] Are mutation, sharing, transfer, retention and release rules correct?
- [ ] Are cleanup paths correct on success, error, abort, timeout and shutdown?
- [ ] Are buffers, caches, queues, tasks, connections and concurrency bounded where required, including both item and byte limits for queued data?
- [ ] Are pools or reuse mechanisms justified by ownership and measured evidence?
### Reliability, security and diagnostics
- [ ] Are errors propagated, translated and reported according to contract?
- [ ] Are partial failure, retry safety, idempotency and recovery understood?
- [ ] Does cancellation reach owned work, and is late completion harmless?
- [ ] Are trust boundaries, permissions, input validation and abuse limits intact?
- [ ] Are logs, metrics and traces useful without exposing secrets or high-cardinality data?
### Performance and portability
- [ ] Has algorithmic complexity and worst-case behaviour been considered first?
- [ ] Have data movement, allocation, memory retention and I/O costs been examined?
- [ ] Are tail latency, fairness and overload behaviour considered where relevant?
- [ ] Are hardware/runtime-specific paths isolated behind capability checks and portable fallbacks where the canonical boundary model requires them?
- [ ] Are performance claims supported by a reproducible workload and method?
- [ ] Have modern hardware mechanisms been considered only where workload and evidence make them relevant, not adopted for novelty?
### Verification and documentation
- [ ] Do tests protect the changed contracts, invariants, edge cases and failures?
- [ ] Have the relevant build, typecheck, lint, test and conformance commands run?
- [ ] Have runtime matrix, fuzz/property, load/soak or benchmark checks run when needed?
- [ ] Are all commands and results reported accurately, including failures/skips?
- [ ] Are README, ARCHITECTURE, specs, ADRs and RFCs accurate and updated as required?
- [ ] Do source/test links, diagrams, dependency rules and references remain correct?
- [ ] Are unresolved risks, assumptions and verification gaps recorded with impact?
## 27. References and related material

- **Consumer usage:** [`./README.md`](./README.md)
- **Canonical engineering playbook:** `<actual repository-relative link>`
- **Documentation / architecture policy:** `<actual canonical policy link>`
- **Agent / contributor instructions:** `<actual root instruction links>`
- **Package specifications / OpenSpec:** `<actual capability/specification links>`
- **RFCs:** `<relevant accepted or proposed RFCs>`
- **ADRs:** `<relevant decision records>`
- **Important source paths / symbols:** `<key implementation references>`
- **Important tests / conformance suites:** `<named tests and paths>`
- **Build / CI / packaging rules:** `<workflow and configuration references>`
- **Benchmarks / profiles:** `<reproducible reports, when relevant>`
- **Related packages:** `<direct collaborators and important dependants>`
Keep this list selective and useful. Do not add a reference merely because it exists. Use repository-relative links and identify the purpose of non-obvious references. A missing reference is better than an invented or broken one.
<!--
============================================================================
FINAL AUTHORING CHECKLIST — REMOVE THIS ENTIRE BLOCK BEFORE COMMITTING
============================================================================
IDENTITY AND CONTEXT
[ ] Purpose, consumers, collaborators, system boundaries and package ownership match current source, metadata and real call sites.
[ ] At-a-glance fields match package.json, exports, import graph and supported runtime/build configuration; no assumed entry point or layer remains.
[ ] Direct dependencies, dependants, type-only/build/runtime dependencies and forbidden dependency directions are distinguished accurately.
[ ] Responsibilities, non-goals, constraints, assumptions and public contracts are separate and do not contradict one another.

ARCHITECTURE AND EXECUTION
[ ] Overview provides a concrete mental model rather than a feature list.
[ ] Package-specific principles are paired with mechanisms and evidence.
[ ] Canonical engineering principles are applied selectively and accurately; their authority remains in the central playbook.
[ ] L1–L4 boundaries, portable semantics, capability detection and fallbacks match the actual design.
[ ] Public exports and load-bearing observable contracts are documented without duplicating the full README API reference.
[ ] Module map, component boundaries, data flow, control flow and task navigation match real source and call paths.
[ ] Execution model, lifecycle and state transitions reflect actual sync, async, worker, event-loop and external scheduling behaviour.
[ ] State/resource ownership, transfer, mutation, lifetime and cleanup are clear.
[ ] Important data structures explain representation choices and real trade-offs.

RUNTIME, RESOURCES AND QUALITY
[ ] Runtime/platform matrix, build/export behaviour and configuration semantics match supported versions, metadata and CI evidence.
[ ] Complexity, worst-case paths, memory, allocations, data movement and resource bounds are included when material.
[ ] Queues and buffered work have appropriate item and byte bounds or the unbounded risk is explicitly recorded.
[ ] Hardware-specific claims are conditional, correctly scoped and supported by suitable evidence; no speculative mandates remain.
[ ] Concurrency, scheduling, ordering, re-entry and idempotency are described where executions can interact.
[ ] Failure, error propagation, cancellation, partial completion, cleanup, overload and recovery are documented where relevant.
[ ] Security controls identify actual untrusted actors, boundaries, delegated assumptions and verification; sensitive data is not exposed.
[ ] Observability explains real diagnostic signals and privacy/cardinality limits; generic logging is not presented as complete observability.

GOVERNANCE AND VERIFICATION
[ ] Supported extension points are real; restricted/sealed areas are explicit.
[ ] Important invariants are precise and mapped to implementation/enforcement plus appropriate verification.
[ ] Decisions and rejected alternatives preserve meaningful rationale without duplicating ADRs/RFCs or presenting proposals as accepted.
[ ] Known limitations, risks and deferred work are honest, useful and linked to tracked work where it exists.
[ ] Testing strategy lists real test paths, commands, CI gates and evidence states.
[ ] No coverage, runtime, compatibility, resource or performance claim is invented or copied from stale documentation.
[ ] Evolution, deprecation, migration and cross-package coordination follow actual project policy.

AGENT EXPERIENCE AND PUBLICATION
[ ] Contributor navigation maps real tasks to source, callers, tests and checks.
[ ] An agent can identify what to read, what is safe to change, what must remain true, how to verify it and how to report gaps.
[ ] README/ARCHITECTURE/spec/ADR update rules reflect actual change impact.
[ ] Important factual claims have nearby source or verification links.
[ ] All links resolve; diagrams render and agree with prose and implementation.
[ ] No placeholder, empty section, generic filler, unsupported guarantee or hidden contradiction remains.
[ ] The package README links here and this document links back to the README.
[ ] All authoring comments and this checklist are removed from the generated package ARCHITECTURE.md.
============================================================================
-->
