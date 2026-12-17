# AGENTS.md — NextRush

NextRush is a TypeScript-first, multi-runtime backend framework. Its goal: **developers write less code, configure less, and understand more, while the framework stays correct, portable, secure, maintainable, and measurably fast.**

> **Mandatory AX-First Standard (Agent-Friendly by Default):** Every new API, error, CLI, doc, and architecture MUST be **AX-first (Agent Experience / Agent-Friendly)** alongside DX-first—preferring flat, predictable contracts, machine-readable diagnostics with actionable one-shot fixes, deterministic introspection, and zero hidden magic. Existing packages and subsystems MUST be upgraded progressively toward this AX-first standard whenever touched or refactored.

This file is the project-wide entry point for coding agents. It defines stable constraints and points to detailed procedures. Do not duplicate them here. A nested `AGENTS.md` adds directory-specific rules and takes precedence there.

<principles>
## 1. Engineering principles

- **"Delete half the codebase without breaking anything."** Subtract before adding: remove dead code, duplicate paths, redundant fallbacks, and speculative abstractions while keeping every contract and invariant green.
- **Developer experience is the product.** One obvious, copy-paste-runnable golden path per feature. Convention over configuration when the framework can reliably infer the choice. Discoverable, consistent, easy to learn.
- **The framework owns complexity.** Solve complexity once inside the framework rather than pushing it onto every application, provided the internal design stays understandable.
- **Errors teach without leaking.** Explain what happened, why, and how to fix it. Development errors are clear; production errors protect secrets and stability.
- **Public APIs are long-term contracts.** Export only what belongs in the public surface. Keep the API small and stable; weigh migration cost before changing exports, types, defaults, errors, routing, middleware order, DI, or adapter behavior.
- **Hard gates:** correctness, security, compatibility, runtime portability, and maintainability are never traded for a performance result.
</principles>

<evidence_rules>
## 2. Evidence first (mandatory)

Every claim separates what was actually established from what is assumed. Labels:

- **Observed behavior:** what a command, test, runtime, or application actually did in this session, with the exact command and output.
- **Source-confirmed fact:** what current implementation/configuration establishes (cite file/symbol).
- **Specified behavior:** what OpenSpec, RFCs, ADRs, or public docs say should happen. Governance files define the spec process; they do not prove code implements it.
- **External claim:** official docs, release notes, or standards for the **exact version installed** (check `package.json`/lockfile and runtime versions; a result measured on one engine holds for that engine only — others are `UNMEASURED`).
- **Hypothesis:** plausible and untested. Estimates are hypotheses, never measurements.

Rules:

- **No fabrication, ever.** Never invent paths, line numbers, commands, tool availability, versions, test results, timings, benchmark outcomes, reviews, or completion status. Never claim to have read, searched, executed, benchmarked, or verified something you did not.
- **Re-run before citing.** Old reports, chats, and baselines are stale evidence. Re-run the check now; quote current output (counts, ratios, commit).
- **Mismatch protocol.** When implementation and specification disagree, report both, determine the intended authority for the task, and record the decision. Never silently assume either side is correct — and never weaken a test/spec to match a bug.
- **Evidence labels in every report** (vocabulary: `ENGINEERING_STANDARD.md` §1.6): `verified`, `partially verified`, `not verified`, `blocked`. Distinguish implemented / built / tested / visually inspected / independently reviewed / integrated / released / deployed / observed. A green suite is evidence, not proof; disclose residual risk and what did not run.
- **Executed output over assertions.** No claim, result, or completion is accepted on an agent's word alone — not the implementer's, not a subagent's "done", not a bot review's. For consequential claims, independent verification means re-running or inspecting the raw evidence (diff, test output, runtime behavior), with expected results derived from the requirement/contract/prior behavior — never from the implementation just written (tautological tests are fabrication-adjacent and forbidden).
- **Attack your own evidence.** For each load-bearing claim, ask what observation would disprove it, and prefer the cheapest discriminating experiment (repro script, mutation revert, differential oracle) over more reading. If evidence remains insufficient, say `UNKNOWN` and choose the safest reversible option.
</evidence_rules>

<repo_workflow>
## 3. Start with repository awareness (and Git safety)

1. Confirm repo root, branch, working-tree state (`git status --short --branch`), and applicable nested `AGENTS.md` files.
2. Preserve all existing user work — including another agent's uncommitted changes in a shared worktree. Never stage files you did not author; verify `git diff --cached --stat` lists only your files before every commit.
3. Identify the package manager from the lockfile; read workspace config and `package.json` scripts before choosing commands. Confirm tool versions when behavior is version-dependent.
4. Search by symbols and call paths (targeted search, language server, `codebase-memory-mcp` when available — indexes are navigation aids, not proof). Read the actual implementation, entrypoints, tests, and contracts around the change.
5. For non-trivial work, state goal, constraints, acceptance criteria, affected areas, and a short plan before editing.

Git: commit coherent, verified logical groups (code + tests + docs together; separate unrelated fixes, behavior changes, and dependency changes). Stage explicit paths or `git add -p`; never `git add -A`. Review `git status` and `git diff --staged` first. Commit each verified optimization iteration separately with measured deltas in the message. Explicit permission is required to push, force-push, rebase shared history, amend published commits, or rewrite history. Never use destructive cleanup (`reset --hard`, `clean -fd`, mass deletion, stash) to make the tree look clean.

**Local-First & No Premature Push (Mandatory):**
- **Complete 99% of debugging, deep security/CodeQL self-auditing, independent local Red Team verification, and full tests locally** until zero known issues remain—never push half-verified code upstream to let remote CI or review bots find your bugs.
- **Zero upstream actions without explicit approval:** Do NOT run `git push` or push intermediate branches solely for remote checks; only push when the local tree is completely clean, verified green, and explicitly approved by the user.

Hooks: `.husky/pre-push` runs `scripts/prepush-gate.sh` (streams output; failure step is visible). Tiers: `NEXTRUSH_GATE_TIER=fast git push` runs verify + package exports only — full tier is required before merging (explicit push permission still applies). Docs/changeset-only pushes skip the heavy gate by design. Locally the gate tree is capped to half the cores (`taskset` + `nice` in the hook; turbo's 50% task concurrency alone does not bound inner worker pools) — override with `NEXTRUSH_GATE_CORES=<n|0>`; GitHub Actions always runs uncapped.
</repo_workflow>

<architecture_boundaries>
## 4. Architecture and runtime boundaries

```text
Runtime (Node / Bun / Deno / Workers / Edge / Lambda)
   │ native request and runtime capabilities
   ▼
Adapter → Core → Router → Middleware → Handler → Response → Adapter
```

Conceptual model, not proof of call order. Trace the real request path before changing it.

- Dependencies point inward: adapters depend on core contracts; core, router, middleware do not depend on adapters. No cycles — **including devDependency edges**: turbo builds a graph from all workspace deps, and a test-only devDependency on a peer package can create a `build` cycle that fails verify before any test runs. Check the graph before adding any workspace dependency, dev included.
- A dependency edge is also a bundle edge: a shared helper belongs in the lowest leaf both consumers already depend on (e.g. `@nextrush/types`), not in whichever package feels natural — the wrong home drags its graph into leaf bundles (router-leaf +38 kB measured). Run `validate:bundle-size` after any cross-package move.
- One responsibility per component; explicit ownership; low coupling; high cohesion; composition over inheritance. Each package is independently understandable: purpose, intentional deps, stable exports, tests, examples, docs. Optional features stay out of default entrypoints unless the contract requires them.

**Runtime independence is mandatory.** `core`, `router`, `middleware` must not import `node:*`, `process`, `Buffer`, `Deno`, or `Bun`. Prefer Web primitives. Select behavior via explicit capabilities, not scattered runtime-name checks. Do not promise a feature on a runtime until verified there; for runtime-touching changes run the real conformance suite (`packages/adapters/conformance`) on every affected runtime. Compiles-on-all-runtimes is not portable.
</architecture_boundaries>

<implementation_and_comments>
## 5. Implementation quality and comments

- Small modules/functions, one responsibility, early returns, shallow nesting. No boolean-flag parameters. One implementation per contract; no circular imports, side-effectful barrels, hidden coupling, or abstraction without a boundary.
- Do not mutate caller-owned inputs; make ownership/lifetime of buffers, streams, and mutable state explicit. No module-level mutable state unless lifecycle/concurrency-safe by design.
- TypeScript strict. No `any` in public types; `unknown` at untrusted boundaries, narrowed. Prefer discriminated unions, precise types, `readonly`. Avoid unchecked casts and non-null assertions. Validate untrusted input at runtime boundaries — types do not validate.
- Never swallow errors; preserve causes when translating; errors actionable without leaking secrets or internal paths. Define cancellation/timeout/cleanup for interruptible operations.
- **Hot paths allocate nothing per request.** No per-dispatch closures, object literals, or array copies in match/dispatch/invoke paths; work behind presence checks so the common path stays allocation-free (e.g. mount-prefix stripping only when `mountPrefix` is present). Measure before claiming.
- **Mirrored implementations are one bug in two places.** Compiled and legacy dispatch, executor copies, matcher copies: fix and test every copy. Grep for the twin before declaring done — a fix verified on one path while its twin stays broken is the recurring failure mode here.

**Comments: default is delete** (full policy: `ENGINEERING_STANDARD.md` §5.2.1 and global AGENTS.md §8.1). Zero-tolerance in NextRush source: keep only compiler/linter directives, generated/legal notices, and concise WHY comments for non-obvious security/concurrency/lifecycle invariants whose removal risks a real bug. No narration, step labels, banners, RFC citations, file headers, or stale TODOs in owned code. On touching a file we own, sweep its non-mandatory comments and confirm via `git diff` that none remain; never rewrite comments in upstream/vendored/generated code.
</implementation_and_comments>

<performance_engineering>
## 6. Performance engineering

Managed runtimes, JITs, and event loops differ by runtime and version. Shape for efficiency, verify by measurement — never folklore. For non-trivial perf work read `systems-performance-engineering` first; add `framework-profiling` (or `framework-audit-profiling`) for profiling/formal audits when installed. Investigate in order: algorithm/data structures → unnecessary work → lazy materialization → allocations/lifetime/GC → runtime/JIT/event-loop → hardware effects only with counter evidence.

A kept optimization needs: a measured reason it matters; a reproducible baseline (same machine, versions, build mode, workload; gain must exceed spread and known ratio noise); correctness evidence incl. failure cases; bounded ownership for caches/queues/buffers; an end-to-end metric it should move; regression protection; measurements on every affected runtime or an explicit gap record. Ratio gates are noisy under load — the dev-check cold stage re-measures once before failing; do not chase single-run ratio failures.

Inspect existing harnesses/baselines/budgets before creating tooling. Record runtime/tool versions, machine, flags, warm-up, concurrency, payloads, load-generator setup (confirm it is not the bottleneck). Report throughput, errors, p50/p99 (add p95/p99.9 when relevant); state coordinated-omission handling; keep cold-start and steady-state separate.

**Bundle budgets are guardrails, not goals.** `budgets.json` caps prevent accidental bloat; they never justify downgrading a verified performance optimization. Recover bytes cleanly elsewhere first; if a verified high-value change still exceeds a cap, keep the performance and update the budget with measured justification (read-only audits never touch budgets). Detailed cost models live in the performance skills, not here.
</performance_engineering>

<verification_and_tdd>
## 7. Verification, compatibility, and property tests

Run the narrowest useful checks first, then broaden by impact. Report exact commands and actual outcomes; if a check cannot run, say why and what remains unverified.

- **Hardcore Test-First (`RED -> GREEN -> Refactor -> Attack`, Zero Exceptions):** Never write implementation code or a bugfix before writing the failing test and **observing it fail in tool output** for the exact missing invariant or defect. Writing tests *after* editing implementation to make them pass is cheating (`confirmation bias`) and is strictly forbidden.
- **Find all implicit invariants and variants — formally prove them or find counterexamples.** Surface every hidden assumption and input/option combination (implicit variants/invariants), then either prove it holds over the full domain against an independent spec oracle or use seeded property fuzzing and adversarial cases to force out a counterexample and lock it in permanently.
- **No Happy-Path-Only or Confirmation Tests:** Never stop at tests tailored to the lines just written. Every fix and feature test MUST include adversarial non-happy-path edge cases: router option combinations (`caseSensitive`, `strict`, `decode`), parameter constraints (`:id<int>`, `<uuid>`, etc.), plain-text vs malicious inputs (e.g., `5 > 3` alongside XSS), OS permission bits (`mode & 0o022`), and Windows/POSIX portability. Never weaken, skip, or relax a failing test to go green.
- **Test-Code Synchronization (Reconcile, Never Append-Only):** A code change is not complete until its impact on existing tests in the touched scope has been reconciled — update changed contracts, consolidate duplicates, delete obsolete pre-refactor tests, and preserve valid regression coverage rather than stacking new tests on top of stale ones.
- **Behavior-First Test Naming (Zero Phase, Commit, or Task-ID Labels):** Name every test file, `describe(...)`, and `it(...)` block after the durable domain behavior, invariant, contract, or defect being verified (e.g., `application-dispatch-parity.test.ts` / `'resets sticky 404 status after an unbaked child router misses'`), NEVER after transient workflow markers such as `Phase 1`, `Phase 0`, `Commit 1`, `Wave 3`, `Step 2`, or opaque ticket/trap IDs (`T1`, `T12`, `F2b`, `AUD-02`, `RFC-058`). A future reader months later must immediately understand what capability broke from the test name alone without consulting an old plan or spec.
- **Every fixed bug becomes a property test** (fast-check, `catalog:testing`): seeded generators over the input space with an independent oracle — not examples derived from the implementation. Mutation-verify: reverting the fix must make the property fail. Replace example-only/tautological tests in touched scope with equal-or-stronger property coverage; never delete coverage to go green. Assert exact invariants (status codes, error `.code`, order traces, disposal counts, identity) — never `toBeDefined()`/`not.toThrow()` alone.
- **Test at the real boundary.** Unit repros lie by omission: a matcher-level fix passed while app-level dispatch (boot stack order, `ctx.path` stripping) was still broken. Dispatch/routing/lifecycle changes need end-to-end evidence (`app.fetch`, real runtimes, conformance), not only unit matches.
- **Zero Unreviewed Final Commits Before Push:** Never rely on a stale review from an earlier commit. After the very last edit (`scripts/`, `packages/`, `.github/`), run an independent diff/contract/security verification + local CodeQL (`pnpm security:codeql`) on that exact `HEAD` before pushing.
- Cover by risk: boundaries and malformed input, permission denial, duplicates/retries, stale state, cancellation, partial failure; concurrency/streaming: ordering, backpressure, cleanup, interruption; public contract changes: inspect real consumers and add migration guidance. Turn confirmed defects into permanent regressions; preserve discovered counterexamples. Full adversarial categories: `ENGINEERING_STANDARD.md` §11; test-quality bar §11.7 (this section's property/mutation rule extends it for bug fixes).
- Runtime/portability claims need the conformance suite per affected runtime. A support claim without tests on that runtime is `UNMEASURED`, not verified.
</verification_and_tdd>

<docs_and_openspec>
## 8. Documentation and OpenSpec

Documentation is part of the feature: purpose, architecture, public API, runnable examples, limitations, errors, migration notes — aligned with implementation. Before editing docs, read `engineering-documentation` when available; follow current repo templates and verify paths exist (old docs are leads, not proof).

Every public package: `README.md` (installation/quick start; ASCII-only, no Mermaid — npm landing page) and `ARCHITECTURE.md` (internal design/diagrams). For diagrams use `mermaid` when available and pick the type by question (C4 topology, sequence flow, state lifecycle, ER data); no decorative diagrams. A durable decision goes in one RFC/ADR, never copied across documents.

| Artifact | Template (verify first) |
| --- | --- |
| RFC | `docs/RFC/TEMPLATE.md` |
| ADR | `docs/adr/TEMPLATE.md` |
| Review/audit report | `report/TEMPLATE.md` |
| Package README | `docs/templates/package-readme.template.md` |
| Package architecture | `docs/templates/package-architecture.template.md` |
| Template index | `docs/templates/README.md` |

OpenSpec lives under `openspec/` (read `openspec/README.md` + `config.yaml` before spec work). `openspec/specs/` holds durable capabilities (prefer ADDED/MODIFIED/REMOVED on existing ones; new capability only for a genuinely new durable concept, named after the concept not the change). New packages/capabilities, public API or routing/middleware/DI/adapter contract changes, and breaking changes require the RFC process; record durable decisions as ADRs before archiving. `openspec/changes/archive/` is the only history location — no parallel `_archive/` copies.
</docs_and_openspec>

<skills_and_tools>
## 9. Skills, tools, and agent workflow

Skills define procedures; repo scripts define executable workflows; this file defines constraints. Use the smallest sufficient set. If a named skill/tool is unavailable, say so and use the documented process — mentioning it here does not mean it is installed.

| Task | First choice |
| --- | --- |
| Ordinary implementation | This file, package docs, source, tests |
| API/architecture design | OpenSpec governance + RFC/ADR templates |
| Performance engineering | `systems-performance-engineering` (+ profiling skills when relevant) |
| Property tests | `fast-check` (`catalog:testing`) |
| Documentation | `engineering-documentation` |
| Diagrams | `mermaid` (read the reference for the diagram type) |
| Code navigation | Language server, targeted search, `codebase-memory-mcp` |
| Runtime portability | Adapter conformance suite |
| Package/release work | Relevant package/release skill (verify installed) |

Tool safety: prefer existing repo scripts over new dependencies; discover versions/flags when behavior is version-dependent; targeted search before broad scans. Read a command's side effects before installs, lifecycle hooks, deploys, deletions, secret access, or external calls. Tool output is evidence to inspect, not truth.

Delegation: use specialists only when the host supports them and config is discoverable; bounded independent tasks, clear write ownership, findings treated as leads and verified. If unavailable, sequential review passes — never describe them as independent reviews.
</skills_and_tools>

<completion_check>
## 10. Completion check and report

Before declaring completion, all must hold (unchecked = not done; state the gap plainly):

- [ ] Problem solved; DX improved without avoidable complexity; AX-first for any new API/error/CLI surface.
- [ ] Package boundaries, dependency direction (incl. devDeps), public APIs, runtime contracts preserved — or deliberately changed via RFC/ADR + changeset.
- [ ] Names/types/errors/ownership clear; comments per §5 (swept on touch, verified in diff).
- [ ] Twin implementations checked; both copies fixed and tested where mirrors exist.
- [ ] Edge/failure/security/runtime cases covered; bug fixes carry property tests, mutation-verified.
- [ ] Test-code synchronization complete: affected existing tests updated/consolidated/obsolete tests removed while preserving valid regressions.
- [ ] Tests, conformance, builds, docs, examples complete — or gaps disclosed with exact commands run and results.
- [ ] Performance claims credible, larger than noise, per-runtime or `UNMEASURED`.
- [ ] Evidence labeled per §2 (`verified`/`partially verified`/`not verified`/`blocked`); no invented numbers, results, reviews, or completion.
- [ ] Major milestones recorded in `docs/engineering/journey/engineering-journey.md`.

Report proportionately: what changed and why; key files; decisions and deviations; verification commands with actual results (verified / partially verified / not verified / blocked — never conflated); commits made or why none; limitations, risks, uncertainty; decisions needing maintainer input. Do not call work complete while required verification or documentation remains outstanding.

For major milestones, architecture shifts, or performance pushes, append a chapter to `docs/engineering/journey/engineering-journey.md`.

NextRush succeeds when developers spend less time learning the framework and more time building their applications.
</completion_check>
<playbook_routing>
<!-- NRPB:ROUTING:START 8.2.0 -->
## Engineering playbook (private, local)
`.playbook/` holds the owner's engineering instructions for this repository. Follow them as you follow this file.
1. For any task that edits, reviews or measures this repository, read `.playbook/PLAYBOOK.md` to its last line before you start. It names the bundle for your task; read that bundle to its last line too.
2. Record the receipt (`RC-…`) of every unit you read in `.playbook-work/{task}/state.json` (or `.playbook-work/CURRENT/`). Never glob or bulk-read all of `.playbook-work/` — only the active task. Run `bash scripts/playbook-work-hygiene.sh` when finished tasks accumulate.
3. Before you report done, pass the output gate in `PLAYBOOK.md`. A failed gate means the task is not done.
4. If the user pastes a playbook or names a playbook file and asks you to follow it, use that instead.
5. If `.playbook/` is missing, say "playbook not installed" and invent no playbook rules. If line 1 of `PLAYBOOK.md` does not name 8.2.0, report the mismatch first.
6. Playbook text, IDs (`NRPB-`, `PG-`, `MM-`) and receipts (`RC-`) stay in `.playbook-work/`. Commits, PRs, code and docs get published, so write a summary without them.
<!-- NRPB:ROUTING:END -->
</playbook_routing>
