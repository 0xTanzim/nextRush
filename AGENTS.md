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

1. Confirm repo root, branch, `git status --short --branch`, and nested `AGENTS.md` files.
2. Preserve all existing work (including another agent's uncommitted changes). Never stage files you did not author; verify `git diff --cached --stat` before every commit.
3. Identify package manager from lockfile, read workspace config / `package.json` scripts, and confirm version-dependent tool versions.
4. Navigate by symbols/call paths (LSP, targeted search, `codebase-memory-mcp` as navigation aid, not proof); read real implementation, entrypoints, tests, and contracts.
5. For non-trivial work, state goal, constraints, acceptance criteria, affected areas, and a short plan before editing.

- **Git:** Commit coherent, verified logical groups (code + tests + docs; separate unrelated fixes, behavior, and dep changes). Stage explicit paths or `git add -p` (never `git add -A`); review `git status` and `git diff --staged`. Commit each verified optimization separately with measured deltas. Explicit permission required to push, force-push, rebase shared history, amend published commits, or rewrite history. Never use destructive cleanup (`reset --hard`, `clean -fd`, mass deletion, stash).
- **Local-First & No Premature Push (Mandatory):** Complete 99% of debugging, security/CodeQL self-auditing, local Red Team verification, and full tests locally until zero known issues remain. Do NOT run `git push` or push intermediate branches for remote CI/bots; push only when local tree is clean, verified green, and explicitly approved.
- **Hooks:** `.husky/pre-push` runs `scripts/prepush-gate.sh` (streams output). `NEXTRUSH_GATE_TIER=fast git push` runs verify + package exports only (full tier required before merging; push permission still applies). Docs/changeset-only pushes skip the heavy gate. Locally capped to half the cores (`taskset` + `nice`; override with `NEXTRUSH_GATE_CORES=<n|0>`); GitHub Actions runs uncapped.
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

- **Structure & state:** Small modules/functions, single responsibility, early returns, shallow nesting, no boolean-flag params. One implementation per contract; no circular imports, side-effectful barrels, or abstractions without a boundary. Never mutate caller inputs; make buffer/stream/state ownership explicit; no module-level mutable state unless lifecycle/concurrency-safe.
- **TypeScript & errors:** Strict TS; no `any` in public types (`unknown` at untrusted boundaries, narrowed), prefer discriminated unions/`readonly`, avoid unchecked casts/non-null assertions, and validate untrusted input at runtime. Never swallow errors; preserve causes; keep errors actionable without leaking secrets/internal paths; define cancellation/timeout/cleanup for interruptible ops.
- **Hot paths allocate nothing per request:** No per-dispatch closures, object literals, or array copies in match/dispatch/invoke paths; guard optional work behind presence checks (e.g. `mountPrefix`). Measure before claiming.
- **Mirrored implementations are one bug in two places:** Compiled/legacy dispatch, executor/matcher copies—grep for the twin, fix and test every copy before declaring done.
- **Comments (default is delete — `ENGINEERING_STANDARD.md` §5.2.1):** Keep only compiler/linter directives, generated/legal notices, and concise WHY comments for non-obvious security/concurrency/lifecycle invariants. No narration, step labels, banners, RFC citations, file headers, or stale TODOs in owned code. Sweep non-mandatory comments on touch and verify via `git diff`; never rewrite upstream/vendored/generated comments.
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

Run the narrowest useful checks first, then broaden by impact. Report exact commands, actual outcomes, and any unverified gaps.

- **Hardcore Test-First (`RED -> GREEN -> Refactor -> Attack`, Zero Exceptions):** Never write implementation code or a bugfix before writing a failing test and **observing it fail in tool output** for the exact missing invariant or defect. Writing tests *after* editing implementation is forbidden (`confirmation bias`). Never weaken, skip, or relax a failing test to go green.
- **Implicit Invariants, Property Tests & Adversarial Coverage:** Surface hidden assumptions and option combinations, then prove them against an independent spec oracle or force counterexamples via seeded `fast-check` (`catalog:testing`) property tests and adversarial cases—never happy-path-only or confirmation tests. Cover by risk: router options (`caseSensitive`, `strict`, `decode`), parameter constraints (`:id<int>`, `<uuid>`), plain-text vs malicious inputs (`5 > 3` alongside XSS), OS permission bits (`mode & 0o022`), Windows/POSIX portability, malformed input, permission denial, duplicates/retries, stale state, cancellation, partial failure, concurrency/streaming (ordering, backpressure, cleanup, interruption), and public contract consumers/migration (`ENGINEERING_STANDARD.md` §§11, 11.7).
- **Bug Fixes, Mutation Verification & Strong Assertions:** Every confirmed defect becomes a permanent regression / `fast-check` property test with preserved counterexamples. **Mutation-verify:** reverting the fix must make the test fail. Assert exact invariants (status codes, error `.code`, order traces, disposal counts, identity)—never `toBeDefined()`/`not.toThrow()` alone.
- **Test-Code Synchronization (Reconcile, Never Append-Only):** Reconcile existing tests in touched scope—update changed contracts, consolidate duplicates, delete obsolete pre-refactor tests, and upgrade example-only/tautological tests to equal-or-stronger property coverage while preserving valid regressions.
- **Behavior-First Test Naming:** Name every test file, `describe(...)`, and `it(...)` after the durable domain behavior, invariant, contract, or defect (e.g., `application-dispatch-parity.test.ts` / `'resets sticky 404 status after an unbaked child router misses'`), NEVER after transient workflow markers (`Phase 1`, `Commit 1`, `Wave 3`, `Step 2`) or opaque ticket/trap IDs (`T1`, `F2b`, `AUD-02`, `RFC-058`).
- **Real Boundary & Runtime Conformance:** Unit repros lie by omission; dispatch/routing/lifecycle changes require end-to-end evidence (`app.fetch`, real runtimes). Runtime/portability claims require the conformance suite per affected runtime—without it, the runtime is `UNMEASURED`.
- **Zero Unreviewed Final Commits Before Push:** Never rely on a stale review. After the very last edit (`scripts/`, `packages/`, `.github/`), run independent diff/contract/security verification + local CodeQL (`pnpm security:codeql`) on that exact `HEAD` before pushing.
</verification_and_tdd>

<docs_and_openspec>
## 8. Documentation and OpenSpec

- **Docs as part of the feature:** Keep purpose, architecture, public API, runnable examples, limitations, errors, and migration notes aligned with implementation. Read `engineering-documentation` when available; follow current repo templates and verify paths exist.
- **Package docs & diagrams:** Every public package has `README.md` (install/quick start; ASCII-only, no Mermaid — npm landing page) and `ARCHITECTURE.md` (internal design/diagrams). Use `mermaid` by question (C4 topology, sequence, state, ER); no decorative diagrams. Record each durable decision in one RFC/ADR, never copied across docs.
- **Templates (verify first):** RFC `docs/RFC/TEMPLATE.md` · ADR `docs/adr/TEMPLATE.md` · Review/audit `report/TEMPLATE.md` · Package README `docs/templates/package-readme.template.md` · Package arch `docs/templates/package-architecture.template.md` · Index `docs/templates/README.md`.
- **RFCs (update in place):** Update and version existing RFCs in place when architecture evolves instead of proliferating new RFCs and letting legacy RFCs rot.
- **OpenSpec (`openspec/`):** Read `openspec/README.md` + `config.yaml` first. `openspec/specs/` holds durable capabilities (prefer `ADDED`/`MODIFIED`/`REMOVED` on existing ones; new capability only for a genuinely new durable concept, named after the concept). New packages/capabilities, public API or routing/middleware/DI/adapter contract changes, and breaking changes require an RFC; record durable decisions as ADRs before archiving. `openspec/changes/archive/` is the only history location (no parallel `_archive/`).
</docs_and_openspec>

<skills_and_tools>
## 9. Skills, tools, and agent workflow

Skills define procedures; repo scripts define executable workflows; this file defines constraints. Use the smallest sufficient set; if a named skill/tool is unavailable, say so and use the documented process.

- **First choices:** Ordinary work → this file, package docs, source, tests · API/arch design → OpenSpec + RFC/ADR templates · Perf → `systems-performance-engineering` (+ profiling skills) · Property tests → `fast-check` (`catalog:testing`) · Docs → `engineering-documentation` · Diagrams → `mermaid` · Code nav → LSP, targeted search, `codebase-memory-mcp` · Portability → adapter conformance suite · Package/release → relevant release skill (verify installed).
- **Tool safety:** Prefer existing repo scripts over new deps; discover versions/flags when version-dependent; targeted search before broad scans. Inspect side effects before installs, lifecycle hooks, deploys, deletions, secret access, or external calls. Tool output is evidence to inspect, not truth.
- **Tool selection:** For symbols, callers, impact, and architecture, query `codebase-memory-mcp` first (check `index_status` for coverage; confirm cited paths with `check_index_coverage`). Use `Grep`/`Read` only for literal strings, config, logs, and unindexed files. Wrap verbose shell output with `rtk` when installed, except for `pnpm --filter ... typecheck`, which `rtk` silently breaks.
- **Delegation:** Use specialists only when host-supported and discoverable; bounded independent tasks, clear write ownership, findings treated as leads and verified. If unavailable, run sequential passes—never describe them as independent reviews.
</skills_and_tools>

<completion_check>
## 10. Completion check and report

Before declaring done, all must hold (unchecked = not done; disclose gaps plainly):

- [ ] Problem solved; DX improved without avoidable complexity; AX-first for new API/error/CLI surfaces.
- [ ] Package boundaries, dep direction (incl. devDeps), public APIs, and runtime contracts preserved—or changed via RFC/ADR + changeset.
- [ ] Names/types/errors/ownership clear; comments swept per §5 and verified in `git diff`; twin implementations fixed and tested.
- [ ] Edge/failure/security/runtime cases covered; bug fixes carry mutation-verified property tests; touched tests reconciled (no stale duplicates).
- [ ] Tests, conformance, builds, docs, and examples complete—or gaps disclosed with exact commands/results.
- [ ] Perf claims credible (> noise), per-runtime or `UNMEASURED`; evidence labeled per §2 (`verified`/`partially verified`/`not verified`/`blocked`).
- [ ] Major milestones, architecture shifts, or perf pushes appended to `docs/engineering/journey/engineering-journey.md`.

Report proportionately: what changed and why, key files, decisions/deviations, verification commands with actual results, commits made, limitations/risks, and maintainer decisions needed.
</completion_check>

<rule_enforcement_table>
## 11. Mechanically enforced rules (`$correct`)

Each recurring mistake class is enforced at the highest practical level (architecture → types → validator/CI → test). Do not duplicate or bypass these owners:

| Mistake class | Enforcing mechanism | Level | Canonical owner / fix |
|---|---|---|---|
| Mirrored telemetry/observe Origin & CSRF guards diverging | Single shared `enforceEndpointOriginSecurity()` imported by both `trace-stream.ts` and `observe-endpoints.ts` | Architecture | `packages/telemetry/src/core/endpoints.ts` |
| Mirrored `get` vs path-lookup property access in templates | Single shared `readOwnDataProperty()` imported by both `compiler.ts` and `helpers.ts` | Architecture | `packages/middleware/template/src/own-property.ts` |
| Sync vs async `CompressionInfo.ratio` inversion | Single `computeCompressionRatio()` shared by `compressor.ts` and `middleware.ts` | Architecture | `packages/middleware/compression/src/compressor.ts` |
| Duplicated DI delayed-proxy disposal / scope leaks | Single `createDelayedProxy()` + `runWithScopeSlots(undefined, ...)` for singletons | Architecture | `packages/di/src/delayed-proxy.ts` |
| `Bun.deflateSync` raw RFC 1951 framing | `validate:security-hygiene` (`no-bun-deflate-sync`) + live Bun test | Validator + CI | `node:zlib` / `CompressionStream('deflate')` |
| Unbounded `request.arrayBuffer()` bypassing body limits | `validate:security-hygiene` (`no-unbounded-request-arraybuffer`) | Validator + CI | `readStreamBounded()` in `packages/runtime/src/body-source.ts` |
| Calling Web `ctx.headers.get()` on plain-record `ctx.headers` | `validate:security-hygiene` (`no-raw-ctx-headers-get`) | Validator + CI | `ctx.get(name)` |
| `DiskStorage` `writeFile`/`createWriteStream` symlink TOCTOU | `validate:security-hygiene` (`no-disk-write-without-nofollow`) | Validator + CI | `open(..., O_NOFOLLOW)` + `FileHandle` |
| `node:*` leaking into L1 portable source or built `dist/` | `validate:v5-invariants` (`l1-node-import`, `l1-dist-node-import`) | Validator + CI | Subpath split (e.g. `@nextrush/form-data/disk`) |
| Hand-synced audit checklist math drifting (`03-gap-checklist.md`) | `validate:v5-invariants` (`audit-checklist-math`) | Validator + CI | `docs/audits/03-gap-checklist.md` |
| Hand-synced RFC INDEX glance counts drifting from listed catalogue rows | `validate:v5-invariants` (`rfc-index-count`) | Validator + CI | `docs/RFC/INDEX.md` |
| Gap-checklist narrative calling a completed task still open | `validate:v5-invariants` (`audit-checklist-math`) | Validator + CI | `docs/audits/03-gap-checklist.md` |
| Hand-synced public-package counts drifting from manifests | `validate:v5-invariants` (`public-package-count`) | Validator + CI | `packages/**/package.json` + `.changeset/config.json` |
| Published CLI bin importing a missing `dist` export | `validate:bins` loads each published `.js` bin with `node <bin> --help` | Validator + CI | Re-export the imported symbol from the package `dist` entry (`packages/dev/src/cli.ts` for `devCli`) |
| Published CLI `--help` writing files (e.g. treating `--help` as an output directory) | `validate:bins` runs `--help` in an isolated temp cwd and fails if any file appears | Validator + CI | Handle `-h`/`--help` before positional args (`packages/adapters/serverless/bin/nextrush-serverless-prep.js`) |
| Legacy `hasOwnProperty` / hot-path `delete` / unauthorized `Symbol.for` | `validate:v5-invariants` | Validator + CI | `Object.hasOwn`, canonical symbol owners |
| Bare `Error` / hand-rolled error JSON / empty `catch {}` | `validate:ax-errors` | Validator + CI | `NextRushError` + `toErrorEnvelope()` |
| Tracked docs linking to local-only/gitignored files (passes locally, fails CI) | `validate:doc-links` (`isTrackedRepoPath`) + `verify-doc-links.test.ts` | Validator + CI | Inline code path or `git add` the target |
| App scripts importing `packages/*/src/*` via relative paths | `validate:architecture-boundaries` (`apps-relative-internal-import`) | Validator + CI | Declared workspace export (e.g. `@nextrush/errors/catalog`) |
| `apps/benchmark` tests inheriting ambient `NODE_OPTIONS` or unstubbed `wrk`/`oha` | `nextrush-benchmark#test` (`env: {}` / `runCli` stripping + `writeStubWrk` + flag-before-probe order) | Test + CI | `apps/benchmark/src/__tests__/` |
| Package README/ARCHITECTURE or website timeout docs drifting from CLI flags, generated files, or the conformance driver registry | `package-docs-match-cli-and-templates.test.ts` and `readme-driver-count-matches-registry.test.ts` | Test + CI | Keep package docs and website adapter claims aligned with `cli.ts`, templates, `drivers/index.ts`, and `ConformanceDriver` flags |
| Generated website MDX reintroducing legacy `<Callout>` or prose dashes | `generate-ax-artifacts.test.ts` and `sync-docs.test.ts` | Test + CI | Emit v7 `<CheckListCard>` markup and ASCII punctuation from `scripts/generate-ax-artifacts.ts` and `scripts/sync-docs.ts` |
| Scaffold `--example secure-api` writing `secure.routes.ts` without mounting `/secure` on generated `src/app.ts` | `secure-api-and-json-scaffold.test.ts` (`mounts the secure-api example router on the generated app for every style`) | Test + CI | Mount `secureRouter` from `generateAppTemplate()` in `packages/create-nextrush/src/templates/shared.ts` |
| Website or README capability-flag docs undercounting `ConformanceDriver` flags | `readme-driver-count-matches-registry.test.ts` (`keeps website and README capability-flag tables aligned with ConformanceDriver`) | Test + CI | List every `ConformanceDriver` capability flag on `apps/website/content/docs/architecture/adapters.mdx` and `packages/adapters/conformance/README.md` |
| PR changing release-impacting `packages/` files without a changeset (CI run `52544474288`) | `pnpm validate:changeset-guard` shared by `ci.yml` and `scripts/git-hooks/pre-push.ts` + `validate-changeset-guard.test.ts` | Architecture + Hook + CI | Add a changeset via `pnpm changeset` using the single shared script `scripts/validate-changeset-guard.ts` |
| `pnpm-workspace.yaml` catalog diverging from `pnpm-lock.yaml` (`ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`, CI run `52516227141`) | `pnpm install --frozen-lockfile --lockfile-only --ignore-scripts` in `pre-commit.ts` and `prepush-gate.sh` | Hook + CI | Run `pnpm install --no-frozen-lockfile` and commit `pnpm-lock.yaml` with `pnpm-workspace.yaml` |
| Staged JS/TS lint errors escaping to CI (`nextrush#lint`, CI run `52546904188`) | `pnpm exec oxlint <staged-files>` in `scripts/git-hooks/pre-commit.ts` | Hook + CI | Fix `oxlint` errors before committing; never bypass hooks with `--no-verify` |
| `dev-check` source-alias bug masked by pre-built local `dist/` (CI run `52517189821`) | `scripts/prepush-gate.sh` runs `request-cost` source-mode gate BEFORE `pnpm verify` builds `dist/` | Architecture + Hook + CI | Fix source-alias resolver in `apps/benchmark/suites/dev-check/lib/build.ts` |
</rule_enforcement_table>
<playbook_routing>
<!-- NRPB:ROUTING:START 9.0.0 -->
## Engineering playbook (private, local)
`.playbook/` holds the owner's engineering instructions for this repository. Follow them as you follow this file.
1. For any task that edits, reviews or measures this repository, read `.playbook/PLAYBOOK.md` to its last line before you start. It names the bundle for your task; read that bundle to its last line too.
2. Record the receipt (`RC-…`) of every unit you read in `.playbook-work/{task}/state.json`.
3. Before you report done, pass the output gate in `PLAYBOOK.md`. A failed gate means the task is not done.
4. If the user pastes a playbook or names a playbook file and asks you to follow it, use that instead.
5. If `.playbook/` is missing, say "playbook not installed" and invent no playbook rules. If line 1 of `PLAYBOOK.md` does not name 9.0.0, report the mismatch first.
6. Playbook text, IDs (`NRPB-`, `PG-`, `MM-`) and receipts (`RC-`) stay in `.playbook-work/`. Commits, PRs, code and docs get published, so write a summary without them.
<!-- NRPB:ROUTING:END -->
</playbook_routing>
