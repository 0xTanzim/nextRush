# RFC-057: NextRush AX-First Platform — Package-Native Framework Intelligence

| Field | Value |
|---|---|
| **RFC ID** | `RFC-057` |
| **Template version** | `vNext` |
| **Status** | `Approved` |
| **Profile** | `High-impact` |
| **Created** | `2026-12-10` |
| **Last updated** | `2026-12-10` |
| **Author(s)** | Tanzim Hossain |
| **Proposal owner** | Tanzim Hossain |
| **Decision owner** | Tanzim Hossain |
| **Reviewers** | Core, Router, DI/Class, Security, Observability, Dev Tooling |
| **Group** | `framework-composition` |
| **Affected packages** | `@nextrush/types`, `@nextrush/errors`, `@nextrush/router`, `@nextrush/di`, `@nextrush/core`, `@nextrush/class`, `@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/runtime`, `@nextrush/stream`, `@nextrush/middleware/*`, `@nextrush/extensions/*`, `@nextrush/adapters/*`, `@nextrush/interop/express-bridge`, `nextrush`, `@nextrush/dev`, `create-nextrush`, `apps/website`, `apps/benchmark` |
| **Change type** | `Architecture` / `Public API` / `Diagnostics` / `Security` / `Tooling` |
| **Compatibility impact** | `Non-breaking` (additive `./ax` and `./agent-manifest.json` exports, `app.request()`, `@nextrush/types` AX contracts, and additive `schema: 'nextrush.error.v1'` field on default plain-error/404 JSON responses) |
| **Implementation status** | `In progress` (Wave 0 complete; Waves 1–10 scheduled) |
| **Supersedes** | `RFC-023` (absorbs and generalises the unbuilt `@nextrush/dev` `doctor` draft into package-native + workspace `doctor`) |
| **Superseded by** | `—` |
| **Related** | `RFC-002`, `RFC-004`, `RFC-019`, `RFC-020`, `RFC-021`, `RFC-038`, `RFC-055`, `RFC-056`, `ADR-0005`, `ADR-0008`, `ADR-0009`, `ADR-0013`, `ADR-0024`, `ADR-0041`, `ADR-0042` |

**Profile rationale:** Cross-cutting architectural contract governing error envelopes, runtime introspection subpaths, package manifests, trust boundaries across Coding/CI/Production SRE agents, and hot-path/bundle invariants across all publishable packages.

---

## Progress Tracker

**Work progress:** `[██░░░░░░░░░░░░░░░░░░]` **9%** — **1 / 11** applicable milestones complete  
**RFC status:** `Approved` · **Implementation:** `In progress` · **Updated:** `2026-12-10`  
**Current focus:** `M-00 complete (contracts, governance, bundle/perf/eval baselines); next M-01 (@nextrush/router/ax & @nextrush/di/ax)`  
**Blockers:** `None`

---

## 0. Revision History

- **v1 (`2026-12-10`)** — Approved Package-Native AX Master Architecture (incorporating v1→v2→v3 design reviews): package-native `./ax` subpaths, three connected knowledge models, brand-matched zero-dependency leaf diagnostics, single-engine `composePipeline(..., traceObserver?)`, four split structural hashes, `stdout`-isolated PTY-safe always-JSON CLI, Milestone 1 checkpoint gate, five isolated tarball proofs, and explicit deferral of MCP and `AX-Serve` to Future Work.

---

## 1. Summary (TL;DR)

> **Governing Principle:** *An AI agent should never need to guess how NextRush works when NextRush can expose that information through a stable, machine-readable, and verifiable interface—with zero fabricated facts, zero hidden uncertainty, and zero unverified success claims.*

NextRush upgrades its existing packages into a **package-natively self-describing, CLI-independent, zero-bloat AI-First (AX-first) framework**. Individual packages (`@nextrush/router`, `@nextrush/di`, `@nextrush/core`, `nextrush`) expose optional tree-shakeable `./ax` introspection subpaths and offline `agent-manifest.json` descriptors that operate standalone without `@nextrush/dev` CLI, an MCP server, or network access, and compose upward into one Web-portable `nextrush.model.v1` Runtime Application Model. Default `.` production bundles incur zero unimported AX engine bytes, hot-path request dispatch remains unbranched, production `5xx` wire responses remain strictly fail-closed while feeding redacted `OperatorErrorRecord` diagnostics to authorized SRE telemetry, and `@nextrush/dev` becomes a thin, `stdout`-isolated, always-JSON CLI projection over a single `nextrush.capability.v1` registry.

---

## 1a. Terminology

- **Package-Native AX:** Each package with inspectable state exposes its own `./ax` subpath (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`) and `agent-manifest.json`, usable independently of `nextrush` or `@nextrush/dev`.
- **Three Connected Knowledge Models:** (1) *Framework Knowledge Model* (offline per-package `agent-manifest.json`, `llms.txt`, `AGENTS.md`, `errors.json`), (2) *Runtime Application Model* (`nextrush.model.v1`, Web-portable, zero `node:fs`), and (3) *Workspace Project Model* (`nextrush.project.v1`, filesystem inspection confined to `@nextrush/dev`).
- **Epistemic Knowledge State (`KnowledgeState`):** Explicit tag (`'declared' | 'observed' | 'inferred' | 'unknown'`) attached to model nodes and diagnostic findings so heuristics or opaque third-party middleware are never misrepresented as observed fact.
- **Dual-Channel Error Boundary:** Fail-closed public HTTP `nextrush.error.v1` wire response for untrusted clients paired with a redacted, fingerprinted `OperatorErrorRecord` for trusted operator logs and auth-gated `/_nextrush/agent-report`.

---

## 2. Decision Summary

1. Define versioned AX wire contracts (`error.v1`, `model.v1`, `project.v1`, `doctor.v1`, `explain.v1`, `trace.v1`, `batch.v1`, `receipt.v1`, `capability.v1`, `cli.v1`) and cross-bundle runtime protocol symbols (`NEXTRUSH_ERROR_BRAND`, `MIDDLEWARE_META`, `INSPECT_PROVIDER`, `DOCTOR_PROVIDER`, `AX_CAPTURE`) in `@nextrush/types`.
2. Ship tree-shakeable `./ax` subpaths (`"sideEffects": false`, zero external runtime deps) on `@nextrush/router`, `@nextrush/di`, `@nextrush/core`, and `nextrush`, plus build-generated `agent-manifest.json` in every publishable package.
3. Keep `@nextrush/router` and `@nextrush/di` depending only on `@nextrush/types` by branding `RouterError` and `DIError` via `NEXTRUSH_ERROR_BRAND` (`Symbol.for('nextrush.error.v1')`); keep throw sites slim and store rich `fix`/`hint`/`docs`/`migrations` prose in tree-shakeable `@nextrush/errors/catalog` and `errors.json`.
4. Extend `composePipeline(..., traceObserver?)` as one shared dispatch engine (`traceObserver === undefined` returns existing unrolled hot-path runners; `trace()` reuses the exact engine with microtask-safe unawaited-`next()` detection, 400/401/403/404/405 attribution, stream bounds, and secret-header redaction).
5. Compute four independent canonicalized model hashes (`apiHash`, `topologyHash`, `securityHash`, `modelHash`) and emit truthful `nextrush.receipt.v1` verification receipts separating `PASS`, `FAIL`, `NOT_RUN`, and `SKIPPED` (stamping `overridesUsed: true` when `withOverrides()` is active).
6. Split `create-nextrush` templates into side-effect-free `src/app.ts` and thin `src/index.ts` (`serve(app)`), and project `nextrush.capability.v1` into `@nextrush/dev` as a PTY-safe always-JSON CLI (`--plain` opt-out) with `process.stdout.write` isolation. Defer MCP and `AX-Serve` to Future Work.

---

## 2a. Decision Drivers

1. **Modularity preservation (`ADR-0005`, `ADR-0009`):** Leaf and functional installs must enjoy first-class AX without installing `@nextrush/dev` or `nextrush`.
2. **Hot-path & edge-bundle discipline:** Zero extra branches on production request dispatch and zero unimported AX engine or prose-catalog bytes in production bundles.
3. **Three isolated trust boundaries:** Separate `dev` (local read + in-memory execution), `ci` (ephemeral verification receipts), and `ops` (read-only, auth-gated, redacted production diagnostics).
4. **Deterministic truth over guesswork:** Eliminate divergent trace engines, false `contractHash` refactor alarms, `stdout` JSON corruption from user `console.log()`, and PTY `isTTY` misdetection.

---

## 3. Problem & Motivation

### 3.1 Observed Baseline Gaps at Commit `ec6711ac`

- **Error fragmentation (Observed):** Source audit across `packages/**/src` (excluding tests and `node_modules`) found **190** bare `throw new Error/TypeError/RangeError/SyntaxError` occurrences across 25 packages, **5** empty `catch {}` blocks (`logger`: 2, `websocket`: 2, `template`: 1), and **40** raw `String(err)` calls. `writeDefaultErrorResponse()`, `errorHandler()`, and `notFoundHandler()` omit `schema: 'nextrush.error.v1'` on plain errors and 404s; `DIError` and `ClassError` lack `toJSON()` and `NEXTRUSH_ERROR_BRAND`.
- **Opaque routing & mounting after registration (Observed):** `Router.getRoutes()` returns flat `RouteDefinition[]`, while `Router.mount()` (`copyRoutes()`) and `Application.route()` (`mountRouterToStack()`) flatten sub-routers into middleware without preserving the mount/group hierarchy or middleware ordering for inspection.
- **No package-native `./ax` or `app.request()` (Observed):** `@nextrush/router`, `@nextrush/di`, and `@nextrush/core` expose only `.` root entrypoints; `Application` exposes `app.fetch(Request)` (`packages/core/src/application.ts:338`) without a relative-path/JSON convenience `app.request()`, and `packages/dev/src/commands/inspect.ts:204` throws when given a functional `createApp()` entry.
- **Stale offline/online agent metadata (Observed):** `packages/nextrush` ships no offline `llms.txt` or `errors.json` in its tarball, `create-nextrush` emits no `AGENTS.md` and couples `serve(app)` into `src/index.ts`, and `apps/website/src/app/agent-spec.json/route.ts:94` lists non-existent `createNodeAdapter`.

### 3.2 Measured Pre-Change Performance & Bundle Baselines (`ec6711ac`)

Recorded on `2026-12-10` via `pnpm bench:dev:node` and `pnpm bench:dev:bun`:

- **Source bundle sizes (`dev-check`):** `hello-nextrush-root`: `101.9 KB` (cap `106 KB`), `hello-nextrush-bun`: `104.5 KB` (cap `109 KB`), `hello-nextrush-node`: `122.2 KB` (cap `127 KB`).
- **Cold start (`n=1000` routes):** Node `86.5 ms` (`0.72×` Hono `119.3 ms`); Bun `21.1 ms` (`0.70×` Hono `30.2 ms`).
- **In-process dispatch:** Node `0.578 µs/req` (functional), `0.55 µs/req` (class); Bun `1.973 µs/req` (`0.89×` Hono `2.22 µs/req`), 12-header `2.97 µs/req` (`0.96×` Hono `3.10 µs/req`).

---

## 4. Goals & Non-Goals

### 4.1 Goals

- Package-native `./ax` subpaths and `agent-manifest.json` working in isolated `.tgz` tarball installs (`router-only`, `di-only`, `core+router`, `nextrush` without CLI, `nextrush` + CLI).
- Universal `nextrush.error.v1` wire envelope, slim hot throws + cold catalog hydration, Dual-Channel production isolation, and mechanical CI enforcement (`pnpm validate:ax-errors`).
- Single-engine `trace()` with behavioural equivalence tests, 400/401/403/404/405 root-cause attribution, microtask-safe unawaited-`next()` detection, stream/SSE bounds, and default secret redaction.
- PTY-safe always-JSON `@nextrush/dev` CLI with `stdout` isolation, `nextrush.project.v1` workspace health (`doctor --env`), `withOverrides()`, and `nextrush check` emitting `nextrush.receipt.v1`.
- Empirical AX evaluation harness (Wave 0 bare baseline, hard Milestone 1 checkpoint after Wave 6, full lab in Wave 10) and separate live OTLP collector sustained-load verification (Wave 9).

### 4.2 Non-Goals

- MCP server adapter (`nextrush mcp` / `/_nextrush/mcp`) — deferred to Future Work.
- `AX-Serve` user-application `/llms.txt` / tool-manifest middleware package — deferred to Future Work.
- Universal static TypeScript call-graph impact analysis or automated AST source-file patching.
- Claiming probabilistic LLMs will never hallucinate (NextRush guarantees deterministic, provenance-tagged framework outputs).

---

## 5. Impact

- **Public API additions:** `@nextrush/types` AX schemas & symbols; `app.request()`; `@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`; `@nextrush/errors/catalog`; per-package `./agent-manifest.json`; `nextrush/{llms.txt,AGENTS.md,errors.json}`; `@nextrush/dev` JSON CLI commands; `create-nextrush` `src/app.ts` + `AGENTS.md`.
- **Wire response addition:** Default plain-error and `notFoundHandler()` 404 JSON responses gain `schema: 'nextrush.error.v1'` (plus `traceId` when active) alongside existing `error`, `message`, `code`, `status`.
- **Dependency graph:** Unchanged for all leaf and core packages (zero new third-party runtime dependencies).

---

## 6. Proposed Solution (overview)

Organize NextRush AX into four clean layers:
1. **Layer 0 (`@nextrush/types`):** Shared versioned schemas (`*.v1`), `AXProvider` interface, epistemic states, and five runtime `Symbol.for(...)` protocol keys.
2. **Layer 1 (Package-Native Core + `./ax` Subpaths):** Cold startup registration ledgers in `Router` and `Application`, stream-safe `app.request()`, single-engine `composePipeline(..., traceObserver?)`, slim branded errors, `MIDDLEWARE_META` tags, `AX_CAPTURE` adapter fallback, and standalone `@nextrush/router/ax` + `@nextrush/di/ax`.
3. **Layer 2 (`@nextrush/core/ax` → `nextrush/ax` & Offline Manifests):** Lazy `buildApplicationModel()` (`apiHash`, `topologyHash`, `securityHash`, `modelHash`), `tree`, `inspect`, `middleware`, `doctor`, `explain`, `context`, `trace`, `withOverrides`, `batch`, `snapshot`, `createReceipt`, `@nextrush/errors/catalog`, and per-package `agent-manifest.json`.
4. **Layer 3 (`@nextrush/dev` & `create-nextrush`):** `nextrush.project.v1` workspace scanner (`doctor --env`), `stdout`-isolated universal entry loader, PTY-safe always-JSON CLI commands generated from `nextrush.capability.v1`, and split `src/app.ts` + `src/index.ts` templates.

---

## 6a. Trade-offs

- **Subpath surface maintenance vs. zero production bundle cost:** Exporting `./ax` and `./agent-manifest.json` increases `package.json` `exports` and `public-surface.test.ts` entries, traded deliberately for 0 bytes of unimported AX code in production edge/Lambda bundles.
- **Explicit `--probe-get` opt-in vs. zero-config live crawling:** Requiring `probeGet: true` prevents accidental state mutation or DB connection crashes during `snapshot()`, at the cost of one explicit flag when live GET probing is desired.

---

## 7. Architecture

```text
Trust Surfaces:  [ dev: local read + in-memory exec ]  |  [ ci: ephemeral receipts ]  |  [ ops: read-only auth-gated prod ]

┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ Layer 3: @nextrush/dev CLI (Always-JSON, stdout-isolated) + nextrush.project.v1 (node:fs)│
└────────────────────────────────────────────┬─────────────────────────────────────────────┘
                                             │ projects nextrush.capability.v1
┌────────────────────────────────────────────▼─────────────────────────────────────────────┐
│ Layer 2: @nextrush/core/ax -> nextrush/ax (Web-portable, zero fs, 0 bytes if unimported) │
│   buildApplicationModel (apiHash | topologyHash | securityHash | modelHash)              │
│   tree · inspect · middleware · doctor · explain · context · trace · withOverrides · ... │
└──────────────┬─────────────────────────────┬──────────────────────────────┬──────────────┘
               │                             │                              │
┌──────────────▼──────────────┐ ┌────────────▼─────────────┐ ┌──────────────▼──────────────┐
│ @nextrush/router/ax         │ │ @nextrush/di/ax          │ │ [INSPECT/DOCTOR_PROVIDER]   │
│ + agent-manifest.json       │ │ + agent-manifest.json    │ │ @nextrush/class & telemetry │
└──────────────┬──────────────┘ └────────────┬─────────────┘ └──────────────┬──────────────┘
               └─────────────────────────────┼──────────────────────────────┘
                                             ▼
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ Layer 0: @nextrush/types (Schemas *.v1 + Protocol Symbols: NEXTRUSH_ERROR_BRAND, etc.)   │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 7a. Architecture Invariants

1. **Zero CLI Lock-In:** Every runtime AX operation (`request`, `model`, `tree`, `inspect`, `middleware`, `doctor`, `explain`, `context`, `trace`, `withOverrides`, `batch`, `snapshot`, `createReceipt`) executes in plain TypeScript/JavaScript without `@nextrush/dev`.
2. **Portable Core Purity:** `@nextrush/types`, `@nextrush/errors`, `@nextrush/router`, `@nextrush/di`, `@nextrush/core`, and `@nextrush/class` (including their `./ax` subpaths) MUST NOT import `node:*`, `process`, `Buffer`, `Bun`, or `Deno`.
3. **Single Dispatch Engine:** `trace()` MUST execute through `composePipeline(..., traceObserver)`—never a parallel middleware interpreter.
4. **Honest Epistemics & Receipts:** Every finding carries `state: 'declared' | 'observed' | 'inferred' | 'unknown'` and `evidence[]`; receipts separate `PASS`, `FAIL`, `NOT_RUN`, and `SKIPPED` and stamp `overridesUsed`.
5. **Production Fail-Closed Wire:** Unhandled `5xx` wire responses in production never expose stack traces, internal paths, or `fix` prose; operator diagnostics flow exclusively to structured logs and authorized telemetry endpoints.

---

## 8. Detailed Design

### 8.1 Layer 0 Protocol Symbols & Wire Contracts (`@nextrush/types`)
- **Runtime symbols:**
  - `NEXTRUSH_ERROR_BRAND = Symbol.for('nextrush.error.v1')`
  - `MIDDLEWARE_META = Symbol.for('nextrush.middleware.meta')`
  - `INSPECT_PROVIDER = Symbol.for('nextrush.inspect.provider')`
  - `DOCTOR_PROVIDER = Symbol.for('nextrush.doctor.provider')`
  - `AX_CAPTURE = Symbol.for('nextrush.ax.capture')`
  (Reuses existing `ROUTE_METADATA`, `SECURITY_AUDIT`, and `MIDDLEWARE_NAME_KEY`.)
- **Canonical schemas:** `NextRushErrorEnvelope` (`nextrush.error.v1`), `OperatorErrorRecord`, `ApplicationModel` (`nextrush.model.v1`), `WorkspaceProjectModel` (`nextrush.project.v1`), `DoctorReport` (`nextrush.doctor.v1`), `RouteExplainReport` (`nextrush.explain.v1`), `RequestTraceReport` (`nextrush.trace.v1`), `BatchRunReport` (`nextrush.batch.v1`), `VerificationReceipt` (`nextrush.receipt.v1`), `CapabilityContract` (`nextrush.capability.v1`), and `CliEnvelope` (`nextrush.cli.v1`).

### 8.2 Cold Registration Ledgers & Single-Engine Tracing
- `Router` records `RouterMountRecord`, `RouteGroupRecord`, and `RouteRegistrationRecord` before `copyRoutes()` flattens trie nodes; `Application` records `MiddlewareRegistrationRecord` and mount edges before `mountRouterToStack()` wraps routers. Source `origin` (`file:line:column`) is captured only when `NEXTRUSH_AX_ORIGINS=1` or `diagnostics.captureOrigins === true`.
- `composePipeline(stack, warnDoubleResponse, terminalLast, traceObserver?)` returns the existing unrolled closures when `traceObserver === undefined`. When `traceObserver` is provided, it tracks `ret === nextPromise` tail-call identity plus wrapped `next()` continuation settlement so valid `(ctx, next) => next()` passthroughs are never falsely flagged as unawaited `next()`.

### 8.3 Split Hashes, 4xx Attribution, Stream Safety & Redaction
- `buildApplicationModel()` computes deterministic canonicalized digests (`apiHash`, `topologyHash`, `securityHash`, `modelHash`) and projects `ROUTE_METADATA` schemas without calling `app.ready()`.
- `trace()` redacts `authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, and `x-auth-token` by default (`showSecrets: true` opt-in), bounds `text/event-stream` and `application/x-ndjson` streams via `AbortController` (`maxEvents = 10`, `timeoutMs = 5000`, `maxBodyBytes = 4096`), and attributes `400`/`422` (route schema + issues), `401`/`403` (short-circuiting guard/middleware + `origin`), and `404`/`405` (`explain()`).

### 8.4 `stdout`-Isolated CLI & Entry Loading (`@nextrush/dev`)
- `cli-output.ts` intercepts `process.stdout.write` while importing user entries and running `request`/`trace`/`batch`, capturing user `console.log()` calls into `logs[]` (or `stderr`) and emitting only `nextrush.cli.v1` JSON to the real `stdout` descriptor—never gating JSON mode on `stdout.isTTY`.

---

## 9. Alternatives Considered

1. **Package-Native `./ax` + Symbol-Branded Leaves + Cold Catalog + Thin CLI (Selected):** Zero leaf dependency growth, zero unimported production bundle bytes, 100% CLI-independent parity.
2. **CLI-Only AX in `@nextrush/dev` (`@hono/cli` style):** Simpler initial packaging, but leaves plain TS/JS, edge, Next.js, and leaf-package users without AX.
3. **Eager Methods & Full Prose Catalog in `@nextrush/core` / `@nextrush/errors` Root:** Convenient single import, but bloats production edge/serverless bundles with cold diagnostic code and unused error prose.

---

## 10. Rejected Ideas

- **Second Replay/Trace Interpreter:** Rejected because subtle divergence from `composePipeline()` error/short-circuit semantics causes agents to chase phantom bugs.
- **TTY-Based Auto-Plain CLI Output:** Rejected because coding agent harnesses run commands inside PTYs (`stdout.isTTY === true`), which would break JSON parsing.
- **Standalone `@nextrush/ax` and `@nextrush/mcp` Packages in v1:** Rejected to avoid premature package sprawl; MCP and `AX-Serve` are deferred to Future Work.

---

## 11. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| User `console.log()` corrupting CLI JSON `stdout` | Intercept `process.stdout.write` during CLI entry load and request execution; emit final JSON directly to original `stdout`. |
| Top-level `serve(app)` or DB connect hanging CLI entry import | Split `create-nextrush` templates into pure `src/app.ts` + `src/index.ts`; wire `AX_CAPTURE` fallback in `serve()`/`listen()`; emit `NR_CLI_ENTRY_BOOT_FAILED` on boot errors. |
| Infinite SSE/NDJSON streams hanging `request`/`trace` | Detect streaming media types and abort cleanly after `maxEvents` / `timeoutMs` / `maxBodyBytes`. |
| Unverified tooling adding token drag | Record Wave 0 bare baseline, enforce Hard Milestone 1 Checkpoint after Wave 6, and prune drag in Wave 10. |

---

## 12. Backward Compatibility & Migration

- **100% additive exports:** Existing `.`, `./class`, `./cls`, `./nextjs`, and `./observe` entrypoints preserve all current runtime and type exports.
- **Additive `schema: 'nextrush.error.v1'` on plain HTTP errors & 404s:** Preserves `error`, `message`, `code`, `status`; strict `toEqual` tests asserting exact 4-key bodies are updated in Wave 3 and noted in changesets.
- **Native Web-spec throws preserved:** Spec-required `TypeError`/`RangeError` throws in stream/Web adapters remain native and are explicitly annotated with `// ax-allow: web-spec` for `pnpm validate:ax-errors`.

---

## 13. Cross-Cutting Concerns

- **Security & Privacy:** Three strict trust surfaces (`dev`, `ci`, `ops`); production `5xx` fail-closed; `/_nextrush/agent-report` gated by `assertEndpointAuth`; default header/cookie/query redaction in traces and operator records.
- **Runtime Portability:** All `./ax` subpaths (`router`, `di`, `core`, `nextrush`) remain pure Web/ES modules verified across Node, Bun, Deno, and `workerd`; `node:fs` workspace scanning lives exclusively in `@nextrush/dev`.
- **Performance & Bundle Size:** Gated by `pnpm bench:dev:node`, `pnpm bench:dev:bun`, and `pnpm validate:bundle-size` (`esbuild` minify+gzip on built `dist/` outputs).

---

## 14. Success Metrics

1. **Zero-CLI Tarball Proof:** All 5 isolated `pnpm pack` `.tgz` fixtures (`router-only`, `di-only`, `core+router`, `nextrush` no-CLI, `nextrush` + CLI) pass outside the monorepo.
2. **Zero Bundle/Hot-Path Regression:** Unimported `./ax` adds `0` bytes to minified+gzipped root `.` bundles; `bench:dev` stays within baseline variance.
3. **100% Mechanical Error Hygiene:** `pnpm validate:ax-errors` reports `0` unapproved bare throws, `0` empty `catch {}`, and `0` raw `String(err)` across `packages/**/src/**`.
4. **Measurable Positive AX Lift:** Milestone 1 (post-Wave 6) and Wave 10 evals demonstrate higher pass rate / lower retry & token cost vs. Wave 0 bare baseline.

---

## 15. Implementation Plan & Testing

| ID | Milestone | Exit Condition & Required Evidence | Status |
|---|---|---|---|
| `M-00` | Wave 0 — Governance, `@nextrush/types` AX contracts, bundle gate & AX Eval v0 baseline | OpenSpec + RFC-057 + ADR-0042 committed; `@nextrush/types` AX contracts & surface-lock green; `validate:bundle-size`, `bench:dev`, and AX Eval v0 baselines recorded | `Done` |
| `M-01` | Wave 1 — Package-native `@nextrush/router/ax` & `@nextrush/di/ax` + Tarball Proofs 1–2 | Cold router mount/group ledger, branded `RouterError` & `DIError`, `./ax` subpaths, and isolated `router-only` + `di-only` `.tgz` tarball tests green | `Not started` |
| `M-02` | Wave 2 — Core runtime foundation (`app.request`, single-engine `composePipeline`, `AX_CAPTURE`, `MIDDLEWARE_META`) | Behavioural equivalence suite (`trace` vs `fetch`), `bench:dev`, and `validate:bundle-size` green | `Not started` |
| `M-03` | Wave 3 — Unified slim `nextrush.error.v1`, cold `@nextrush/errors/catalog` & Dual-Channel prod errors | Plain/404/branded errors emit `nextrush.error.v1`; prod `5xx` fail-closed + `agent-report.v2` `reproStub` verified | `Not started` |
| `M-04` | Wave 4 — Canonical `nextrush.model.v1` & `@nextrush/core/ax` → `nextrush/ax` engine | Split hashes, 4xx trace attribution, stream caps, `withOverrides`, `batch`, `snapshot`, `context`, and `createReceipt` green | `Not started` |
| `M-05` | Wave 5 — Per-package `agent-manifest.json`, offline `nextrush` docs, compile-time TS AX & split `create-nextrush` `src/app.ts` | `generate-ax-artifacts.ts`, `docs:sync:check`, `/docs/errors/*`, and scaffold matrix tests green | `Not started` |
| `M-06` | Wave 6 — Always-JSON `@nextrush/dev` CLI (`stdout`-isolated) + `nextrush.project.v1` + **Hard Milestone 1 Gate** | All CLI projections + `doctor --env` + `check` receipt green; Milestone 1 lift vs Wave 0 baseline measured | `Not started` |
| `M-07` | Wave 7 — Repo-wide error/catch/`String(err)` sweep & `pnpm validate:ax-errors` CI lock | `0` violations across `packages/**/src/**` + negative fixture test green | `Not started` |
| `M-08` | Wave 8 — Complex `examples/ax-sandbox` & all 5 isolated `.tgz` tarball proofs | Zero-CLI and Full-CLI suites pass against nested/SSE/hybrid-DI/adversarial sandbox | `Not started` |
| `M-09` | Wave 9 — Live OTLP collector sustained load proof & multi-runtime conformance | Loopback OTLP Protobuf/JSON load harness + Node/Bun/Deno/`workerd` conformance green | `Not started` |
| `M-10` | Wave 10 — Public Empirical Agent DX Lab | 6 scenarios × ≥5 runs across profiles recorded with distributions; zero-lift drag pruned | `Not started` |

---

## 16. Rollback & Recovery

Each wave lands as an atomic, verified commit with additive subpath exports. Any wave failing bundle-size, `bench:dev`, `publint`/`attw`, or Milestone 1 AX lift gates can be reverted independently without breaking `.` root consumers.

---

## 17. Future Work

1. **MCP Adapter (`nextrush mcp` & `127.0.0.1`/Origin-hardened dev `/_nextrush/mcp`):** Deferred until core package-native AX and CLI lift are empirically proven; will project directly from `nextrush.capability.v1`.
2. **AX-Serve (`@nextrush/openapi` `/llms.txt` & Agent Tool Manifests):** Let applications *built with* NextRush expose machine-readable tool manifests and retryable `nextrush.error.v1` contracts to external calling agents.
3. **Static Call-Graph Impact & Codemod Automation:** Optional static TS impact analysis if `nextrush diff` graph deltas prove insufficient on large monorepos.

---

## 18. Open Questions

None blocking Waves 0–10. MCP tool granularity will be decided empirically when Future Work item #1 is opened.

---

## 19. Decisions Log

- **`2026-12-10` (`ADR-0042`):** Adopted package-native `./ax` subpaths, `@nextrush/types` symbol-branded leaf diagnostics, cold error-catalog hydration, single-engine `composePipeline` tracing, split model hashes, and PTY-safe `stdout`-isolated Always-JSON CLI; deferred MCP and `AX-Serve` out of v3 scope.

---

## 20. References

- `docs/adr/framework-composition/ADR-0042-package-native-ax-architecture.md`
- `openspec/changes/ax-first-platform/`
- `docs/RFC/framework-composition/020-framework-composition-integrity.md` (`ADR-0009`)
- `docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md` (`ADR-0041`)
