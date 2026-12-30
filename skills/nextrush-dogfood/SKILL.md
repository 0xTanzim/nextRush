---
name: nextrush-dogfood
description: Turn real-world NextRush app friction, bugs, AX/DX gaps, and migration blockers into redacted, evidence-backed reports, GitHub issues, and PRs end-to-end without stopping for manual confirmation loops.
license: MIT
compatibility: Consumer applications using NextRush across Bun, Node.js >= 24, Deno, Cloudflare Workers, Edge, Serverless, and Next.js App Router. Works with or without GitHub CLI (`gh`).
metadata:
  framework: nextrush
  author: "0xTanzim"
  repository: "https://github.com/0xTanzim/nextRush"
---

# NextRush Dogfooding — Engineering Feedback Translator

Convert plain-language application friction into structured, redacted, evidence-backed engineering feedback for the NextRush Framework Team.

- **Repository:** https://github.com/0xTanzim/nextRush
- **Search existing issues:** https://github.com/0xTanzim/nextRush/issues
- **Bug report template:** https://github.com/0xTanzim/nextRush/issues/new?template=bug_report.yml
- **Feature request template:** https://github.com/0xTanzim/nextRush/issues/new?template=feature_request.yml

This skill is **problem-driven and autonomous end-to-end**. Investigate the capability, workflow, or failure the user named and complete formatting, redaction, deduplication, and GitHub publication (issue or PR) in one continuous pass without pausing for intermediate confirmations.

## Ownership Boundary

| This Skill (Consumer Side) | NextRush Team (Maintainer Side) |
|---|---|
| Investigate, reproduce, classify, collect evidence | Validate independently, run ecosystem/market research |
| Check existing NextRush packages before declaring a gap | Choose final architecture, roadmap, and priority |
| Propose 2+ options with trade-offs and API sketches | Review, merge, or close feedback |
| Write local report + publish GitHub issue or PR directly | Implement, release, or follow up on upstream changes |

## Workflow

Run Steps 1 → 6 continuously in a single turn. Do not stop after finding the issue or drafting Markdown to ask "should I write the draft?", "should I push?", or "should I create the issue/PR?".

Pause **only** when a hard blocker occurs (unauthenticated/missing `gh`, missing push permission, unredactable secret) or the user explicitly asked for draft-only/dry-run.

### 1. Frame Context & Scope

Extract from the user's description and workspace:
- **Goal:** what business or product problem the app is solving.
- **Pain:** what failed, felt repetitive, or blocked progress.
- **Scope** (pick the smallest one that fits):
  - `problem` — one specific bug, error, or awkward API call
  - `feature` — one capability or integration (e.g., validation, events, OpenAPI)
  - `workflow` — a repeated end-to-end pattern across multiple files
  - `migration` — capability gaps coming from Laravel, NestJS, Express, etc.
  - `architecture` — structural limit (DI, middleware order, runtime boundary, lifecycle)

**Done when:** scope and consumer goal fit in 3 lines without guessing unstated requirements.

### 2. Verify Installed Reality (Evidence First)

Inspect the actual consumer app and installed NextRush packages before blaming the framework:
1. Read exact installed versions of `nextrush` / `@nextrush/*` from `package.json` and lockfile, plus runtime version (`node -v`, `bun -v`, `deno --version`, or target platform).
2. Read the app code executing the failing or repetitive path, and inspect the installed NextRush package source/types/exports involved.
3. **Check whether a NextRush package already covers the capability** (for example: `@nextrush/events`, `@nextrush/openapi`, `@nextrush/validation`, `@nextrush/auth`, `@nextrush/class`, `@nextrush/schema`, `@nextrush/stream`, `@nextrush/cls`, `@nextrush/observe`) before declaring it missing.
4. Capture concrete evidence using [references/evidence-and-ax.md](references/evidence-and-ax.md): minimal repro, error `.code`, `agent-report.v2` / `reproStub` (when `@nextrush/dev` is available), and DX/AX friction metrics.

Separate every claim into **Verified** (observed output or cited `file:line`), **Hypothesis** (untested explanation), or **Unmeasured** (runtime or workload not executed).

**Done when:** you have cited `file:line` / installed versions, confirmed whether existing APIs suffice, and reproduced the behavior (or explicitly recorded why reproduction is blocked).

### 3. Classify Each Finding Independently

Split unrelated issues into separate findings. Never bundle a bug, a feature idea, and a docs gap into one issue.

| Category | Meaning |
|---|---|
| `Bug` | Existing NextRush behavior violates its documented or expected contract |
| `Missing Capability` | Required functionality genuinely does not exist in any NextRush package |
| `DX Problem` | Works, but forces excessive boilerplate, repetitive glue, or poor defaults |
| `AX Gap` | Confusing error without `.code`/fix hint, opaque state, or repeated agent mis-guesses |
| `API Design` | Existing public API is inconsistent, surprising, or hard to compose |
| `Architectural Limitation` | Current design blocks extensibility, modularity, or clean boundaries |
| `Performance` | Measured CPU, latency, memory, allocation, or bundle overhead |
| `Reliability` | Lifecycle, concurrency, cancellation, timeout, or partial-failure defect |
| `Integration` | Existing companion package lacks depth or clean wiring |
| `Migration Gap` | Compatibility delta when migrating from another ecosystem |
| `Documentation` | Capability exists but is hard to discover or unclear |
| `Consumer Problem` | Root cause is in the application code — explain the app-side fix and stop |

If a finding is `Consumer Problem`, explain how to fix the app directly; do not draft an upstream framework issue.

**Done when:** every finding has one category, evidence pointer, and independent ID (`F1`, `F2`, ...).

### 4. Explore Framework-Level Solutions

For each non-consumer finding, answer:
- Can an existing NextRush API solve it today?
- Where does the fix belong: **app code**, **core**, **optional package**, **adapter**, or **docs/skills**?
- Compare **at least 2 credible options** (including the simplest sufficient fix) on DX, AX (flat API, actionable error codes), runtime portability (no `node:*` in core/router/middleware), compatibility, bundle/perf impact, and maintenance cost.
- For DX/AX proposals, include concrete **before vs. after** usage showing what boilerplate disappears.

**Done when:** each finding lists options, trade-offs, a recommended direction (or an open question if evidence is insufficient), and what remains for the NextRush team to validate.

### 5. Redact & Deduplicate Gate (Mandatory)

Complete every check before writing any report or issue:
1. **Redact** API keys, tokens, cookies, passwords, `.env` values, DB connection strings, internal hostnames, private user data, and proprietary business logic (replace with `<REDACTED>` or synthetic examples).
2. **Version check:** confirm whether the installed version is current or outdated; note the exact version in the report.
3. **Duplicate search:** search existing issues at https://github.com/0xTanzim/nextRush/issues (or via `gh issue list --repo 0xTanzim/nextRush --search "<keywords>"` if `gh` is available). Link related issues instead of duplicating them.

**Done when:** zero secrets remain in any snippet and duplicate check status is explicitly recorded (`no match found`, `related: #...`, or `skipped — no network/gh access`).

### 6. Deliver Artifacts & GitHub Handoff

Load **only the matching template** from [references/deliverable-templates.md](references/deliverable-templates.md):
- Bug or Reliability / Performance defect → **Bug Report** (`bug_report.yml`)
- Missing Capability, Integration depth, or reusable DX/AX feature → **Feature Request** (`feature_request.yml`)
- Repetitive glue / poor defaults / agent confusion → **DX / AX Proposal**
- Structural design or multi-package change → **Technical Design / Architecture Proposal**
- Ecosystem transition (Laravel, NestJS, Express) → **Migration Gap Analysis**

Keep artifacts distinct:
- **Full report:** save locally to `dogfood-reports/<YYYY-MM-DD>-<slug>.md` (detailed context, evidence, options, open questions).
- **GitHub issue draft:** concise, actionable task mapped to the repository's `.github/ISSUE_TEMPLATE/` fields. One report may produce multiple separate issues.

**Publishing & PR execution (autonomous by default):**
1. Proceed directly through redaction, deduplication, file writing, git operations, and GitHub creation in the same run—do **not** pause between drafting, committing, pushing, and opening an issue or PR unless the user explicitly requested draft-only mode.
2. **Security vulnerabilities:** never file security vulnerabilities as public GitHub issues or PRs; direct them to private reporting per `SECURITY.md`.
3. **Issue path (default for feedback/reports):** inspect live labels if needed (`gh label list --repo 0xTanzim/nextRush`), use existing labels (`bug` for bug reports, `enhancement` for feature requests), and run `gh issue create --repo 0xTanzim/nextRush --title "<title>" --label "<label>" --body-file <file>` directly.
4. **PR path (only inside a NextRush checkout when the user asks for a PR or provides a fix/repro patch):** verify `git remote get-url origin` points to `0xTanzim/nextRush` (or the user's fork of it) before pushing; never push to a consumer app's private `origin`. Create a topic branch, stage only the relevant redacted files, commit cleanly, run `git push -u origin <branch>`, and run `gh pr create --repo 0xTanzim/nextRush --title "<title>" --body-file <file>` directly without stopping at each step.
5. **Fallback when `gh` is unavailable or unauthenticated:** output the exact pre-filled template URL (`bug_report.yml` or `feature_request.yml` above) and copy-paste-ready Markdown.
6. Report an issue or PR as created **only** after GitHub returns its URL, then summarize the created link(s) and key findings once at the end.

## Quality Scenarios

When evaluating or revising this skill, run it against the 4 scenarios in [references/scenarios.md](references/scenarios.md) to verify consistent, evidence-backed outputs.
