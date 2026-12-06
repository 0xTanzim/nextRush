# AGENTS.md — NextRush

NextRush is a TypeScript-first, multi-runtime backend framework. Its goal: **developers write less code, configure less, and understand more, while the framework stays correct, portable, secure, maintainable, and measurably fast.**

> **Mandatory AX-First Standard (Agent-Friendly by Default):** Every new API, error, CLI, doc, and architecture MUST be **AX-first (Agent Experience / Agent-Friendly)** alongside DX-first—preferring flat, predictable contracts, machine-readable diagnostics with actionable one-shot fixes, deterministic introspection, and zero hidden magic. Existing packages and subsystems MUST be upgraded progressively toward this AX-first standard whenever touched or refactored.

This is the project-wide entry point for coding agents. It defines stable constraints and tells agents where to find detailed procedures. Do not turn it into a duplicate of every skill or document. Read only what the task needs. A nested `AGENTS.md` adds more specific rules for its directory and takes precedence there when applicable.

---

## 1. Engineering principles

- **Developer experience is the product.** Provide one obvious, copy-paste-runnable golden path. Prefer convention over configuration when the framework can reliably infer or standardize a choice. Keep APIs discoverable, consistent, and easy to learn.
- **The framework owns complexity.** Prefer solving complexity once inside the framework rather than pushing it onto every application, provided the internal design remains understandable and maintainable.
- **Errors teach without leaking.** Explain what happened, why, and how to fix it. Development errors should be clear; production errors must protect secrets and application stability.
- **Public APIs are long-term contracts.** Export only what belongs in the public surface. Keep the API small and stable; consider migration cost before changing exports, types, defaults, errors, routing, middleware order, DI, or adapter behavior.
- **Hard gates:** correctness, security, compatibility, runtime portability, and maintainability are never traded away for a performance result.

---

## 2. Start with repository awareness

Before changing code or running project commands:

1. Confirm repository root, branch, working-tree state, and applicable nested `AGENTS.md` files.
2. Run `git status --short --branch`; inspect relevant diffs and preserve all existing user work.
3. Identify the package manager from the lockfile. Read relevant workspace configuration and `package.json` scripts before choosing commands.
4. Confirm runtime, compiler, package-manager, and tool versions when they affect the task.
5. Read the actual implementation, entrypoints, tests, and contracts around the change. Search by symbols and call paths; do not dump-read the repository.
6. Verify that referenced paths, scripts, skills, baselines, reports, and tool integrations still exist. Old documentation is a lead, not proof of current availability.
7. For non-trivial work, state the goal, constraints, acceptance criteria, affected areas, and a short plan before editing.

Use targeted source search, language-server navigation, and repository indexes such as `codebase-memory-mcp` when available. Indexes may be stale or partial; verify important findings against current source.

---

## 3. Evidence and uncertainty

Keep these distinct:

- **Observed behavior:** what a command, test, runtime, or application actually did.
- **Source-confirmed fact:** what the current implementation/configuration establishes.
- **Specified behavior:** what OpenSpec, RFCs, ADRs, or public docs say should happen.
- **External claim:** information from official docs, release notes, standards, or other sources.
- **Hypothesis:** a plausible explanation that still needs verification.

When implementation and specification disagree, report the mismatch and determine the intended authority for the task. Do not silently assume either is correct. OpenSpec governance files define the spec process; they do not prove the product code implements a requirement.

Never invent paths, line numbers, commands, tool availability, versions, test results, timings, or benchmark outcomes. Re-run old checks before presenting them as current evidence. For ecosystem behavior, use official documentation, release notes, or source for the exact version in use. State uncertainty, limitations, and contradictory evidence plainly.

---

## 4. Architecture and runtime boundaries

### Intended architecture

```text
Runtime (Node / Bun / Deno / Workers / Edge / Lambda)
   │ native request and runtime capabilities
   ▼
Adapter       normalizes the runtime boundary and exposes capabilities
   ▼
Core          owns request lifecycle, context, and error boundary
   ▼
Router        matches the request and resolves handler and route data
   ▼
Middleware    applies the applicable middleware chain
   ▼
Handler       executes application logic
   ▼
Response      Web Response or supported streaming response
   ▼
Adapter       writes to the runtime and respects backpressure
```

This is a conceptual model, not proof of the current call order. Middleware may wrap routing or be route-specific. Trace the real request path before changing it. If the implementation differs, verify the intended design and update this diagram instead of forcing code to match an unverified picture.

### Boundary rules

- Dependencies point inward: adapters depend on core contracts; core, router, and middleware do not depend on runtime adapters. Avoid cycles.
- Keep one clear responsibility per component, explicit ownership, low coupling, and high cohesion. Prefer composition over inheritance.
- Treat each package as an independently understandable unit: one purpose, intentional dependencies, stable exports, tests, examples, and docs.
- Keep optional features and adapters out of default entrypoints unless the contract requires them and the cost is understood. Use boundary checks; propose a focused automated check when an important boundary is unenforced.

### Runtime independence is mandatory

The Web Platform is the portable foundation. Runtime-specific behavior belongs behind adapter boundaries.

- `core`, `router`, and `middleware` must not import runtime-specific APIs such as `node:*`, `process`, `Buffer`, `Deno`, or `Bun`. Prefer Web primitives (`Request`, `Response`, `ReadableStream`, `AbortSignal`, `URL`, `Uint8Array`, `TextEncoder`, `TextDecoder`, `crypto.subtle`) when they satisfy the contract.
- Select behavior through explicit capabilities and contracts, not scattered runtime-name checks. Adapter-specific optimizations are acceptable when they preserve the documented contract and provide a fallback where required.
- Do not promise a feature on a runtime until its capabilities and behavior are verified. Document intentional differences and unsupported behavior.
- For runtime-touching changes, run the actual adapter conformance suite on every affected supported runtime. The documented location is `packages/adapters/conformance`; confirm it exists and inspect its scripts before relying on that path.

A feature is not portable merely because it compiles on multiple runtimes. Its behavior must satisfy the documented contract on each supported runtime.

---

## 5. Implementation Quality and Comments

### Code and Types

- Prefer small modules/functions with one responsibility, early returns, and shallow nesting. Avoid boolean-flag parameters; use separate operations or a named options object when appropriate.
- Keep one implementation per contract. Avoid circular imports, side-effectful barrel files, hidden coupling, and abstractions without a clear benefit or boundary.
- Do not mutate caller-owned inputs. Make ownership and lifetime of buffers, request data, streams, and mutable state explicit. Avoid module-level mutable state and hidden globals unless the design requires them and their lifecycle/concurrency behavior is safe.
- Keep TypeScript strictness enabled. Do not introduce `any` into public types; accept `unknown` at untrusted boundaries and narrow it.
- Prefer discriminated unions, precise types, and `readonly` where they improve safety. Avoid unchecked casts and non-null assertions; isolate unavoidable cases and explain the safety invariant.
- Keep public generics and type-level computation understandable. Use `tsc --extendedDiagnostics` when type-checking or editor performance is a real concern.
- Validate untrusted input at runtime boundaries. TypeScript types alone do not validate runtime data.
- Never swallow errors. Preserve causes/context when translating errors. Make errors actionable without leaking secrets, credentials, internal paths, or sensitive production data.
- Define cancellation, timeout, partial-failure, and cleanup behavior for interruptible operations.

### Strict Source Code Comment Policy

- **No unnecessary comments.** Prefer self-explanatory code, clear names, types, contracts, and tests.
- **Zero-tolerance comment policy (default = delete).** Source code must stay clean and uncluttered. Keep ONLY comments that are 100% mandatory—meaning the code, compiler, linter, or public API contract would break or lose critical safety without them:
  1. Compiler/linter directives, suppression annotations, shebangs, generated-file notices, and legal/copyright notices.
  2. JSDoc `@type` annotations in plain `.mjs`/`.js` files needed for type-checking and type-aware linting.
  3. Public API JSDoc/TSDoc ONLY when types/signatures alone cannot express a critical contract, constraint, or usage requirement (never repeat parameter or return types).
  4. Concise WHY comments ONLY for non-obvious security, concurrency, resource-lifecycle, or runtime invariants where removing the comment would risk a real bug.
- **Everything else is forbidden and MUST be deleted:** No file-header summaries, no internal/unexported JSDoc, no code narration (`// Handle...`, `// Ensure...`, `// Note:...`, `// Return...`), no branch/step labels (`// Fast Path 1: ...`, `// Step 1: ...`, `// Collect ...`), no inline RFC/version citations (`// Bridge RFC-009 / RFC-022...`), no section banners, no commented-out code, no historical notes, and no stale TODO/FIXME comments.
- **No redundant documentation.** Keep architecture, usage instructions, and design explanations in external docs, never duplicated in source files.
- **Comments are not ground truth.** Verify relevant comments against implementation, types, contracts, and tests. Never blindly trust potentially outdated or misleading explanations.
- **Mandatory full-file cleanup on touch & diff gate.** Whenever an agent creates, opens for editing, modifies, reviews, or refactors ANY source file, it MUST sweep the entire touched file and delete ALL existing non-mandatory, ugly, or clutter comments (not only its own diff), then inspect `git diff` before finishing so zero non-mandatory comments remain. Do not expand cleanup into unrelated files.
- **No comment accumulation.** Never introduce unnecessary comments or reintroduce previously removed ones. Keep retained comments accurate when implementation changes.
- **Verification.** Comment cleanup MUST NOT unintentionally change runtime behavior, public API contracts, or tooling behavior. Run relevant checks after modifications.

---

## 6. Performance engineering

NextRush runs on managed JavaScript runtimes and JIT engines. Optimizers, garbage collectors, event loops, and platform capabilities differ by runtime and version. Shape code so the runtime can execute it efficiently, but verify behavior instead of relying on folklore. Ordinary TypeScript does not directly control CPU registers, cache lines, or garbage collection.

For non-trivial performance work—hot-path changes, bottleneck investigations, performance-sensitive architecture decisions, optimization, benchmark comparisons, or regression audits—read `systems-performance-engineering` before planning the implementation. For profiling or formal audits, also read `framework-profiling` or `framework-audit-profiling` when the skill exists and applies. Discover real installed paths; do not infer availability from a name in this file.

Investigate from higher-level causes toward lower-level effects:

1. Algorithmic complexity and data structures.
2. Unnecessary work; move reusable work to startup when lifecycle semantics allow it.
3. Lazy parsing/materialization when it preserves the contract.
4. Allocations, object lifetime, GC, and retained memory.
5. Runtime/JIT behavior, event-loop blocking, I/O, and syscalls where evidence points there.
6. Cache locality, pages, TLB, CPU counters, and hardware effects only when supported by measurements.

This order is a reasoning guide, not a set of mechanical rules. Do not assume stack allocation, pooling, typed arrays, fewer `await` expressions, manual buffering, or a particular object shape is automatically faster. Validate on realistic workloads and affected runtimes.

### Optimization evidence

A meaningful optimization should have:

- **A measured reason:** evidence the code contributes to the workload's cost, or a clear architecture-level reason for the change.
- **A reproducible baseline:** same machine, runtime/tool versions, build mode, flags, inputs, concurrency, and workload before/after. Include run-to-run spread; the gain must exceed noise.
- **Correctness evidence:** normal, boundary, malformed, cancellation, and failure cases as relevant. Use differential, property-based, or fuzz tests for optimized paths where suitable.
- **Bounded ownership:** explicit lifetime for caches, queues, buffers, pools, and retained request data. No unbounded growth.
- **End-to-end relevance:** state which real metric should improve. A microbenchmark win alone does not prove an application-level win.
- **Regression protection:** a relevant test, benchmark, budget, or documented follow-up.
- **Runtime impact:** measurements on every affected supported runtime, or a clear record of what could not be tested and why.

Prefer a fast path with explicit preconditions and a safe general fallback when complexity warrants it; both paths must preserve the same contract. Do not keep changes whose gain is within noise or whose complexity/risk exceeds the demonstrated benefit. Never make the public API harder to use for an insignificant speed gain.

### Benchmark and audit rules

Inspect existing harnesses, scripts, baselines, budgets, known failures, and prior reports before creating new tooling. Measure the layer that matters: handler cost, real HTTP behavior, throughput, latency, cold start, bundle size, allocations, memory retention, or CPU attribution.

Use production builds unless development behavior is the subject. Record runtime/tool versions, machine, flags, warm-up, concurrency, payloads, middleware, and load-generator setup. Check that the load generator is not the bottleneck. Report throughput, errors, and useful latency percentiles (at least p50 and p99; add p95/p99.9 when relevant). State whether coordinated omission is corrected. Keep cold-start and warmed steady-state measurements separate. A raw runtime is a contextual floor, not a feature-equivalent framework comparison.

Hardware counters may be unavailable or misleading in containers/VMs; disclose that limitation. Audits are read-only unless implementation is explicitly requested. Never change code, dependencies, budgets, lockfiles, or known-failure registries just to make an audit pass, and never erase audit history.

### Bundle budgets vs. verified performance

Bundle-size caps in `budgets.json` are guardrails against accidental bloat, not a reason to downgrade verified performance optimizations. Try recovering the bytes cleanly elsewhere first; if a verified, high-value optimization still exceeds a bundle cap, prioritize real performance and explicitly update the budget with measured justification (separate from read-only audits, where budgets stay untouched).

Detailed cost models, runtime-specific profiler flags, measurement procedures, and optimization patterns belong in the performance skills and repository tooling, not duplicated here.

---

## 7. Verification and compatibility

Find the repository's real scripts and conventions first. Run the narrowest useful checks, then broaden verification based on impact.

- Add/update tests for every behavior change, including relevant boundaries and failure paths.
- Check affected package tests, type checks, lint, build, examples, and docs as appropriate.
- For adapter/runtime changes, run conformance on every affected supported runtime.
- For public API, routing, middleware, DI, or architecture changes, inspect affected callers and compatibility surfaces; add migration guidance when needed.
- For concurrency, streaming, and lifecycle changes, consider cancellation, backpressure, ordering, duplicates, retries, interruption, cleanup, and partial failure.
- For input/security changes, consider malformed input, resource exhaustion, abuse cases, and information leakage.

A support claim must be backed by tests and documented capability claims. Report exact commands and actual outcomes. If a check cannot run, explain why and what remains unverified. Never claim success before inspecting the result.

### Hard Adversarial Testing & TDD Standard

Soft tests that merely confirm the happy path or inflate line-coverage numbers are forbidden. Write tests designed to **break the implementation** under real production stress:

- **Strict Red-Green-Refactor TDD:** For every bug fix or edge-case hardening, write the failing adversarial test first and observe it fail for the exact defect before modifying production code. Never weaken, skip, or relax an assertion to make a suite turn green.
- **Assert exact invariants, never weak checks:** Verify exact HTTP status codes, error classes and `.code` values, execution-order traces, disposal counts, and instance identity (`toBe` / `not.toBe`) — never rely on `toBeDefined()` or `not.toThrow()` alone.
- **Mandatory adversarial coverage categories (apply all that fit the subsystem):**
  1. **Complex graphs & cycles:** Multi-node cycles (3–5+ hops), intersecting figure-8 cycles, diamond + cycle hybrids, one-sided vs mutual `delay()`, eager constructor property access, and circular module imports.
  2. **Concurrency & async interleaving:** Run 20–50+ concurrent `Promise.all` requests with non-monotonic async delays to prove zero cross-request state bleed, zero race conditions, and exact reverse-topological cleanup.
  3. **Execution order & compound failures:** Verify strict stage ordering (`middleware -> guard -> validator -> interceptors -> handler -> filters -> onRequestEnd`), post-handler throws, non-Error thrown primitives (`throw 'str'`), `SuppressedError` when both handler and disposal fail, and shutdown partial-failure isolation + timeouts.
  4. **Encapsulation, inheritance & abuse cases:** Test prototype-pollution keys (`__proto__`, `constructor`, `prototype`, `toString`), cross-module private token collisions/smuggling, sibling subclass metadata bleed, duplicate routes, and malformed inputs.
  5. **Real-world ecosystem failure parity:** Mirror documented production bugs and tricky edge cases from mature frameworks (e.g., NestJS, Spring Boot, Fastify, Hono) rather than toy unit mocks.

---

## 8. Documentation and OpenSpec

### Documentation

Documentation is part of the feature. Keep docs, examples, migration notes, and tests aligned with implementation. Feature docs should cover the relevant purpose, architecture, public API, runnable examples, use cases, limitations, trade-offs, errors/troubleshooting, and migration notes.

Every public package should provide:

- `README.md` for installation, quick start, and usage (npm landing page); keep it ASCII-only and do not use Mermaid there.
- `ARCHITECTURE.md` for internal design and diagrams.

Before editing docs, READMEs, or architecture pages, discover and read `engineering-documentation` when available. Follow its Diátaxis, MDX, accessibility, example, review, and publishing rules. Use current repository templates; verify paths rather than assuming they have not changed. Fill templates and remove instructional placeholders before publishing.

| Artifact | Expected template (verify first) |
| --- | --- |
| RFC | `docs/RFC/TEMPLATE.md` |
| ADR | `docs/adr/TEMPLATE.md` |
| Review/audit report | `report/TEMPLATE.md` |
| Package README | `docs/templates/package-readme.template.md` |
| Package architecture | `docs/templates/package-architecture.template.md` |
| Template index | `docs/templates/README.md` |

For diagrams, use `mermaid` when available and choose the right type: C4 for topology, sequence for request flow, state for lifecycle, ER for data, or block/packet for structure. Read the relevant diagram reference. Do not add decorative diagrams. A finding that becomes a durable decision belongs in an RFC/ADR; do not copy the same decision into multiple documents.

### OpenSpec and durable decisions

NextRush uses OpenSpec under `openspec/`. Read `openspec/README.md` and `openspec/config.yaml` before changing requirements or running a spec-driven workflow.

- `openspec/specs/` describes durable capabilities. Prefer editing an existing capability with ADDED / MODIFIED / REMOVED requirements.
- Create a new capability only for a genuinely new durable product capability; justify why it cannot fit an existing one. Name it after the durable concept (`router`), not a temporary change (`router-fastpath`, `router-cleanup`). Every spec needs a real purpose, not a `TBD` stub.
- New packages, new capabilities, public API changes, routing/middleware/DI/adapter contract changes, and breaking changes require the RFC process in project governance. Record durable decisions as ADRs before archiving the change.
- `openspec/changes/archive/` is the designated history location. Do not create parallel `_archive/` folders or leave renamed copies of superseded plans, code, or docs in the active tree. Recover old versions from Git history.

---

## 9. Skills, tools, and agent workflow

This file defines constraints; skills define detailed procedures; repository scripts define executable workflows. Use the smallest set of tools needed. Do not load every skill or run every tool for every task.

| Task | First choice | Notes |
| --- | --- | --- |
| Ordinary implementation | Local `AGENTS.md`, package docs, source, tests | Follow the existing package pattern. |
| API/architecture design | OpenSpec governance and RFC/ADR templates | Apply the Faultline gate below for substantial changes. |
| Performance engineering | `systems-performance-engineering` | Add `framework-profiling` for profiling or `framework-audit-profiling` for formal audits when relevant and installed. |
| Documentation | `engineering-documentation` | Use current templates and docs-site instructions. |
| Diagrams | `mermaid` | Read the reference for the selected diagram type. |
| Code navigation | IDE/language server, targeted search, `codebase-memory-mcp` when available | Indexes are navigation aids, not proof. |
| Runtime portability | Actual adapter conformance suite | Discover supported runtimes and suite commands from current config. |
| Package/release work | Relevant package or release skill | Verify the skill is installed and read its instructions. |

If a named skill/tool is unavailable, say so and use the repository's documented process. Mentioning a skill here does not mean it is installed, enabled, or automatically invoked.

### Tool safety

- Prefer existing repo scripts and installed tools over new dependencies. Discover commands from lockfiles, workspace config, package scripts, tool config, and skill instructions; do not invent command names or assume a package manager.
- Confirm tool versions and flags when behavior is version-dependent. Node, Bun, Deno, and other runtimes do not share every profiler flag or behavior.
- Use targeted search first. Use broad scans only when necessary.
- Before installing packages, invoking remote code, deploying, changing services, deleting files, accessing secrets, or triggering lifecycle hooks, inspect the command/script and understand its side effects. Ask before ambiguous or destructive actions and follow stricter host permissions.
- Treat tool output and generated reports as evidence to inspect, not unquestionable truth. Verify important results against source, tests, and exit status.

### Delegation

Use specialist agents only when the host supports them and their configuration is discoverable. Delegate bounded, independent tasks; keep write ownership clear and avoid multiple agents editing the same files. Treat delegated findings as leads and verify important evidence. If specialists are unavailable, use sequential review passes and do not describe them as independent reviews.

---

## 10. Git and change safety

- Commit coherent, verified logical groups. A group should be independently reviewable and include relevant code, tests, docs, examples, and migration notes.
- Separate unrelated fixes, refactors from behavior changes, docs-only work, dependency/lockfile changes, and audit artifacts when that improves review.
- Do not commit every tiny edit or combine unrelated work into one large commit.
- Stage explicit paths or use `git add -p`; never blindly use `git add -A` or `git add .`. Review `git status` and `git diff --staged` before committing. Leave unrelated user changes untouched.
- Run relevant checks before committing. Follow the existing commit style. Do not commit during read-only audits or when the user says not to.
- Commit each verified optimization iteration separately, recording what changed, benchmark achievements, and measured deltas in the commit message so git history preserves before/after comparisons.
- Explicit permission is required to push, force-push, rebase shared history, amend published commits, or rewrite shared history.
- Never use destructive cleanup (`reset --hard`, `clean -fd`, mass deletion, stash) to make the tree look clean. Never discard user work without approval.
- Read scripts before operations that install dependencies, run lifecycle hooks, deploy, delete files, contact external services, or may access secrets. Avoid new dependencies unless they clearly improve the solution; change the lockfile only deliberately.

---

## 12. Completion check and report

Before declaring completion, ask:

1. Does the change solve the problem and improve developer experience without avoidable complexity?
2. Are package boundaries, dependency direction, public APIs, and runtime contracts preserved or deliberately changed through the right process?
3. Are names, types, errors, ownership, and comments clear without redundant explanation?
4. Are relevant edge cases, failure paths, security concerns, and runtime differences covered?
5. Are required tests, conformance checks, builds, docs, examples, and benchmarks complete—or are remaining gaps disclosed?
6. For performance work, is the improvement credible and larger than measurement noise?
7. Is the design understandable and maintainable, not merely clever or locally faster?
8. For major milestones, architecture shifts, or performance pushes, did you record a numbered chapter in `docs/engineering/journey/` and index it in `docs/engineering/journey/engineering-journey.md`?

At the end of a task, report proportionately: what changed and why; key files/areas touched; verification commands and actual results; commits made or why none were made; known limitations, risks, uncertainty, and checks not run; and decisions requiring maintainer input.

Do not call work complete while required verification or documentation remains outstanding. State the gap plainly.

---

NextRush succeeds when developers spend less time learning the framework and more time building their applications.


<!-- NEXT RUSH ENGINEERING PLAYBOOK ROUTING — START -->

# NextRush — Engineering Playbook Entry Point

**Version:** 7.0.0  
**Status:** Active  
**Authority:** Private NextRush Engineering Playbook

## Purpose

This file is the entry point for AI coding agents working in the NextRush repository.

The complete engineering and agent-governance standard is maintained in:

`.playbook/PLAYBOOK.md`

## Mandatory Execution Protocol

1. Consult `.playbook/PLAYBOOK.md` before performing engineering work that falls under its scope.
2. Identify and follow the applicable engineering principles, technical requirements, implementation constraints and verification procedures.
3. Search the master document for relevant module headings and requirements rather than relying on outdated module filenames or routing maps.
4. Follow applicable proof gates before declaring engineering work complete.
5. Verify implementation claims with actual tests, measurements and observable evidence. Never report unverified results as proven.
6. Follow repository-specific instructions in `AGENTS.md`, `CLAUDE.md` and relevant project documentation alongside the engineering playbook.
7. If project instructions conflict with the playbook, identify the conflict and resolve it explicitly. Never silently ignore security, correctness or safety requirements.

## Playbook Management

- The project-local playbook is a version-pinned reference.
- Do not directly modify it to introduce project-specific engineering rules.
- Project-specific requirements belong in the appropriate repository documentation.
- Playbook upgrades must be intentionally sourced from the private engineering playbook and reviewed before adoption.
- Do not expect the project repository to contain the private playbook generator, source modules, registries or build scripts.

## Core Rule

**Use the engineering playbook as the engineering authority, use repository documentation as the project-specific authority, and support every important engineering claim with evidence.**

<!-- NEXT RUSH ENGINEERING PLAYBOOK ROUTING — END -->
