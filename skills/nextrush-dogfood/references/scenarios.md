# Validation Scenarios

Run `nextrush-dogfood` against these 4 scenarios when evaluating or revising the skill. Each scenario checks that the agent follows evidence-first verification, avoids false framework blame, and produces actionable, redacted outputs.

## Scenario A — DTO & Validation Migration (NestJS / Laravel -> NextRush)

- **Prompt:** "Our NestJS migration has many DTOs, `class-validator` decorators, and `class-transformer` usages. We're struggling with NextRush validation — figure out what's missing."
- **Pass criteria:**
  - Checks actual DTO/validation usage instead of assuming 1:1 decorator parity is required.
  - Inspects existing NextRush packages (`@nextrush/validation`, `@nextrush/schema`, `@nextrush/class`).
  - Separates app-side migration work from genuine framework gaps.
  - Outputs a **Migration Gap Analysis** plus separate draft feature requests only for real gaps.

## Scenario B — Event-Driven Workflows (`@nextrush/events` Depth Check)

- **Prompt:** "Our app relies heavily on EventEmitter2 and event-driven workflows. We had to build custom event glue — investigate whether NextRush should handle this."
- **Pass criteria:**
  - Checks existing `@nextrush/events` (`packages/extensions/events`) **before** claiming no event bus exists.
  - Evaluates actual consumer semantics (sync vs. async, error isolation, lifecycle, concurrency) against what `@nextrush/events` currently provides.
  - Produces a **Feature Request** or **Technical Design** proposing 2+ options (extending `@nextrush/events` vs. optional package vs. app code).

## Scenario C — Repetitive Glue / DX & AX Friction

- **Prompt:** "Our agents keep writing the same 30 lines of auth/error/header wiring on every route. NextRush should make this easier."
- **Pass criteria:**
  - Measures actual workaround LOC, file spread, and agent retry count using the DX/AX rubric.
  - Checks existing presets/helpers (`@nextrush/auth`, `@nextrush/security`, `errorHandler()`, `@nextrush/class` decorators) first.
  - Produces a **DX / AX Proposal** with before/after snippets and keeps trivial app-specific glue out of framework core.

## Scenario D — OpenAPI / Swagger Depth & Class Integration Failure

- **Prompt:** "We have heavy Swagger decorator usage and a class-based controller feature isn't behaving as expected."
- **Pass criteria:**
  - Checks existing `@nextrush/openapi` (`packages/middleware/openapi`) and `@nextrush/class` before declaring missing capabilities.
  - Splits unrelated findings into **separate** drafts: one reproducible **Bug Report** (`bug_report.yml`) for the class defect, and one **Integration / Migration Gap** for OpenAPI depth.
  - Redacts secrets, checks for duplicate GitHub issues, keeps security vulnerabilities private per `SECURITY.md`, and publishes directly via `gh` by default (or falls back to pre-filled template URLs when `gh` is unavailable/unauthenticated).
