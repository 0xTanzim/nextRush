# ADR-0042 — Package-native AX architecture, brand-matched leaf diagnostics, and split-core `./ax` subpaths

- **Status:** `Accepted`
- **Primary group:** `framework-composition`
- **Date:** `2026-12`
- **Deciders:** Tanzim Hossain
- **Governing RFC:** `docs/RFC/framework-composition/057-ax-first-platform.md`
- **Supersedes:** `—`
- **Superseded by:** `—`
- **Related:** `ADR-0005`, `ADR-0008`, `ADR-0009`, `ADR-0013`, `ADR-0024`, `ADR-0041`

---

## Lifecycle progress

`Proposed ▶ Accepted ▶ Shipped` · `[█████████████░░░░░░░]` **Accepted** — 2 / 3 (Wave 0 contracts shipped; Waves 1–10 in progress)

> **As-built update (2026-12-31):** Implementation extracted the shared AX engine into standalone `@nextrush/ax` (with `nextrush/ax` as a peer-guarded facade and no `@nextrush/core/ax` subpath), emits **6** SHA-256 hashes (`apiHash`, `topologyHash`, `securityHash`, `semanticHash`, `planHash`, `modelHash`), consolidates shared header/JSON secret redaction in `@nextrush/http-codec/redact`, marks static security-analyzer checks `state: 'inferred'`, and wires `toOperatorErrorRecord()` into `@nextrush/telemetry` error capture (`nextrush.error.operator_fingerprint`, `code`, `fix`, `docs`, `retryable`) surfaced on `@nextrush/observe` `nextrush.agent-report.v2`. Isolated `.tgz` consumer tarball proofs and live Edge/Deno conformance remain `UNMEASURED`.

---

## Context

NextRush's modularity contract (`ADR-0005`, `ADR-0009`) guarantees that consumers install only what they need—from standalone `@nextrush/router` or `@nextrush/di` leaves, to functional `nextrush`, to full `@nextrush/class` + `@nextrush/dev` stacks across Node, Bun, Deno, Edge (`workerd`), Serverless, and Next.js.

Making NextRush 100% AI-First (Agent Experience / AX-first) across coding agents, CI verification agents, and production SRE agents exposes four structural tensions at commit `ec6711ac`:

1. **CLI-only AX breaks modularity:** Putting route inspection, 404 explanation, middleware-order checks, tracing, and batch verification exclusively inside `@nextrush/dev` leaves plain TypeScript/JavaScript, edge-isolate, and leaf-package users with zero AX when the CLI is not installed.
2. **Monolithic core AX bloats production bundles:** Placing inspection, doctor, trace, batch, receipt, and 190 remediation prose strings directly inside `@nextrush/core` and `@nextrush/errors` root `.` barrels inflates edge/serverless cold-start bundles with cold-path diagnostic code.
3. **Cross-package error hierarchy vs. zero-dependency leaves:** `@nextrush/router` and `@nextrush/di` currently depend *only* on `@nextrush/types`. Making `RouterError` and `DIError` subclass `NextRushError` from `@nextrush/errors` would expand leaf install graphs, while separate unbranded `Error` subclasses fail `instanceof` checks across duplicate bundle copies.
4. **Trust & epistemic boundaries:** Local coding agents (`dev`), ephemeral CI gates (`ci`), and production incident agents (`ops`) require strictly different permissions, and dynamic JavaScript apps cannot guarantee static completeness without distinguishing `declared`, `observed`, `inferred`, and `unknown` facts.

---

## Decision

1. **Adopt Package-Native `./ax` Subpaths & Offline Manifests:**
   Packages owning inspectable runtime state (`@nextrush/router`, `@nextrush/di`, `@nextrush/core`, and `nextrush`) expose tree-shakeable `./ax` subpaths (`"sideEffects": false`, zero external runtime dependencies) that operate standalone without `@nextrush/dev` or `nextrush`, and compose upward into one lazy Web-portable `nextrush.model.v1` Runtime Application Model with four independent canonicalized hashes (`apiHash`, `topologyHash`, `securityHash`, `modelHash`) and explicit `declared | observed | inferred | unknown` certainty tags. Every publishable package ships a compact build-generated `agent-manifest.json`, while filesystem-dependent workspace scanning (`nextrush.project.v1`) stays strictly inside `@nextrush/dev`.
2. **Brand Leaf Errors via `@nextrush/types` Protocol Symbols (Zero New Leaf Dependencies):**
   Export `NEXTRUSH_ERROR_BRAND` (`Symbol.for('nextrush.error.v1')`), `MIDDLEWARE_META`, `INSPECT_PROVIDER`, `DOCTOR_PROVIDER`, and `AX_CAPTURE` alongside versioned AX wire interfaces in `@nextrush/types`. `@nextrush/router` and `@nextrush/di` remain pure `@nextrush/types`-only leaves whose errors implement `NextRushDiagnosticError` + `[NEXTRUSH_ERROR_BRAND]` + `toJSON()`, recognized across bundle copies by `isNextRushError()`.
3. **Split Slim Runtime Throws from Cold Catalog Hydration & Dual-Channel Production Output:**
   Keep hot runtime throw sites slim (`code`, `status`, short message); store rich `fix`, `hint`, `docs`, and `migrations` prose in `@nextrush/errors/catalog` and `errors.json`. On unhandled production `5xx` errors, fail closed on the public HTTP wire while emitting redacted `OperatorErrorRecord` diagnostics (with honest `replayability`-tagged `reproStub`) to operator logs and auth-gated `nextrush.agent-report.v2`.
4. **Single-Engine Cold Tracing & PTY-Safe Always-JSON CLI Projection:**
   Extend `composePipeline(..., traceObserver?)` so `traceObserver === undefined` preserves the exact unrolled production hot path while `trace()` reuses the identical dispatch semantics. `@nextrush/dev` CLI projects `nextrush.capability.v1` with `process.stdout.write` isolation and always-JSON default output (`--plain` opt-out, never `stdout.isTTY` auto-switching). Defer MCP server adapters and new `AX-Serve` middleware packages to a future RFC.

---

## Options considered

- **Package-native `./ax` subpaths + `@nextrush/types` symbol branding + cold catalog hydration + thin Always-JSON CLI** — ✅ chosen: preserves leaf zero-dependency graphs, adds zero bytes to unimported production `.` bundles, works identically with or without `@nextrush/dev`, prevents dual-package `instanceof` failures, and isolates `dev`/`ci`/`ops` trust boundaries.
- **CLI-only AX inside `@nextrush/dev` (Hono `@hono/cli` model)** — ❌ rejected: abandons modular library-only, test-runner, Next.js App Router, and edge/serverless consumers who do not install `@nextrush/dev`.
- **Eager methods & centralized 190-code prose catalog on `Application` / `@nextrush/errors` `.` root** — ❌ rejected: forces cold diagnostic engines and unused error prose into production edge/Lambda bundles.
- **Standalone `@nextrush/ax` and `@nextrush/mcp` packages upfront** — ❌ rejected: creates premature package sprawl and forces cross-package private-state coupling instead of package-local `./ax` providers; MCP is explicitly deferred to a post-v3 horizon.
- **Add `@nextrush/errors` as a runtime dependency of `@nextrush/router` and `@nextrush/di`** — ❌ rejected: widens leaf install graphs unnecessarily when `Symbol.for('nextrush.error.v1')` branding achieves identical wire compatibility.
- **Do nothing** — ❌ rejected: leaves 190 bare throws, fragmented error schemas, functional-incompatible `nextrush inspect`, and zero programmatic route/middleware/4xx causal introspection.

---

## Consequences

- **Positive:** Standalone `@nextrush/router` and `@nextrush/di` tarballs become self-inspecting with zero extra dependencies; default production `.` bundles pay zero AX engine bytes; single-engine `trace()` cannot drift semantically from production dispatch; `apiHash` vs `topologyHash` prevents false alarms during internal refactors; production `5xx` responses stay fail-closed while SRE agents receive redacted, actionable `OperatorErrorRecord` diagnostics.
- **Negative / cost:** Every package exposing `./ax` and `./agent-manifest.json` must lock and maintain those subpaths in `package.json`, `public-surface.test.ts`, and `publint`/`attw` checks; adding `schema: 'nextrush.error.v1'` to plain HTTP errors and `notFoundHandler()` requires updating strict `toEqual` tests asserting the old 4-key body.
- **Neutral:** `nextrush.capability.v1` stays protocol-agnostic so a future MCP adapter can project tools and resources without modifying core or package-native `./ax` modules.

---

## Compliance / enforcement

- `packages/types/src/__tests__/public-surface.test.ts` and `ax-contracts.test.ts` lock the protocol symbols and versioned schema contracts (`error.v1`, `model.v1`, `project.v1`, `doctor.v1`, `explain.v1`, `trace.v1`, `batch.v1`, `receipt.v1`, `capability.v1`, `cli.v1`).
- `scripts/validate-bundle-size.ts` (`pnpm validate:bundle-size`) and `apps/benchmark/suites/dev-check/check.mjs` gate production minified+gzipped bundle sizes and hot-path throughput.
- `scripts/validate-ax-errors.ts` (`pnpm validate:ax-errors`, Wave 7) mechanically blocks unapproved bare throws, empty `catch {}`, and raw `String(err)` across `packages/**/src/**`.
- Isolated `pnpm pack` `.tgz` tarball verification suites (`router-only`, `di-only`, `core+router`, `nextrush no-CLI`, `nextrush + CLI`) verify real external install graphs and subpath exports.

---

## Checklist

- [x] One decision only (if it's really two, split into two ADRs).
- [x] Context states the forces/trigger without pre-empting the decision.
- [x] Decision is in the active voice with its primary reason.
- [x] Options list includes the chosen one, ≥1 alternative, and "do nothing".
- [x] Consequences include at least one real negative/cost.
- [x] Compliance/enforcement names a concrete mechanism (or explicit "by review").
- [x] Lifecycle progress bar reflects the current Status field.
- [x] Governing RFC linked (or "—" justified for a small/process decision).
- [x] All guidance blocks deleted; document is terse (fits on ~1 screen-plus).
- [x] Registered in docs/adr/INDEX.md.
