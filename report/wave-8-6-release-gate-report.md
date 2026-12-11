# Wave 8.6 — Independent Verification, Production Readiness & Release Gate Report

- **Date:** 2026-12-10
- **Branch:** `feat/ax-first-platform`
- **Runtime Baseline:** Node.js `v26.12.1`, pnpm `12.23.0`, TypeScript `7.0.2`, Vitest `5.1.2`, tsdown `0.23.7`
- **Final Verdict:** **CONDITIONALLY READY**

---

## 1. Executive Summary

- **Final Verdict:** **CONDITIONALLY READY**
  - Every mandatory release gate passes on the final checkout: all **43 workspace package suites** (42 packages + `ax-sandbox`; **586 test files, 8,485 tests, 0 failed, 0 skipped**), workspace `pnpm lint` (0 errors), `pnpm typecheck` (74/74 tasks), `pnpm verify:release-state`, all **14 repository validation guardrails**, all **5 isolated `pnpm pack` external consumer proofs**, all **39 CLI contract probes**, all **29 programmatic AX API & runtime-parity probes**, and end-to-end compilation + execution of all **3 scaffold styles** (`functional`, `class-based`, `full`).
  - Release is **conditionally ready** solely because one bounded, non-critical public-contract choice requires explicit maintainer sign-off (`NR_CHECK_SCOPE_BUBBLED` vs `NR_DI_SCOPE_BUBBLED` diagnostic code unification — a breaking change if renamed silently), interactive TTY watch-loop verification is `BLOCKED` in this non-TTY sandbox (`process.stdin.isTTY === false`), and full live-runtime Bun/Deno/Edge/Lambda conformance is explicitly deferred to Wave 9.
- **Critical Regressions Caught & Fixed (Missed by Wave 8.5):**
  1. `@nextrush/core:typecheck` failed with 4 TypeScript errors in `packages/core/src/__tests__/ax-explain-and-doctor-regressions.test.ts` (added in Wave 8.5). **Fixed.**
  2. `nextrush:typecheck` failed with 1 TypeScript error in `packages/nextrush/src/__tests__/dev-cli-launcher.test.ts` due to `DevCliModule.cli` excluding `void`. **Fixed.**
  3. `pnpm lint` failed with 2 `oxlint` errors (`packages/adapters/bun/src/context.ts:104` `no-floating-promises` and `packages/telemetry/src/core/core-compiler.ts:43` `no-unnecessary-condition`). **Fixed.**
  4. `@nextrush/adapter-conformance` failed 12 tests in `packages/adapters/conformance/src/suite.ts:788` (stale pre-AX expectation missing `schema: 'nextrush.error.v1'`). **Fixed.**
  5. `@nextrush/adapter-nextjs` failed 1 test in `packages/adapters/nextjs/src/__tests__/body-and-header-edges.test.ts:66` (stale pre-`878de7f9` expectation asserting `500 INTERNAL_ERROR` instead of `400 BODY_CONSUMED`). **Fixed.**
  6. `nextrush codemod consolidate-imports` doubled `cwd` when given an absolute path (`join(cwd, file)` instead of `resolve(cwd, file)` in `packages/dev/src/commands/codemod.ts`). **Fixed with regression test.**
- **Wave 8.5 Outstanding Issues Fixed:**
  - Removed `"src"` from `package.json` `"files"` across all **16** public packages that previously shipped `src/__tests__/*.test.ts` inside npm tarballs (`dist/*.js.map` retains inline `sourcesContent`; all 41 public packages pass `publint + attw`).
  - Fixed `nextrush --version` and `--help` to report the invoked `nextrush` framework version (`nextrush v4.4.0 (@nextrush/dev v1.1.5)`) dynamically from `package.json` with zero hardcoding.
  - Fixed unknown CLI commands to emit structured `nextrush.cli.v1` + `nextrush.error.v1` (`code: 'CLI_UNKNOWN_COMMAND'`, exit code `1`) by default and human-readable stderr with `--plain`.
  - Implemented deterministic semantic model-to-model snapshot diff (`nextrush diff <before.json> <after.json>`) reusing `nextrush.diff.v1` (`mode: 'snapshot'`) while preserving existing git lockfile diff (`nextrush diff [--base <ref>]`).
  - Standardized all three `create-nextrush` scaffold styles (`functional`, `class-based`, `full`) on built-in `errorHandler({ includeStack: config.nodeEnv !== 'production' })` from `'nextrush'`, removing the hand-rolled `src/middleware/error-handler.ts` in `full`.

---

## 2. Baseline Comparison (Current Repository vs Wave 8.5 Claims)

| Area | Discovered | Historical Claim (Wave 8.5) | Difference | Evidence |
|---|---:|---:|---|---|
| Workspace packages (`packages/**`) | 42 | 42 | 0 | `packages/**` manifest scan (note: total pnpm workspace projects = 52 including root, 2 `apps/*`, 2 `examples/*`, and 5 `deploy-verification/*`) |
| Public packages | 41 | 41 | 0 | All 41 publishable packages under `packages/**`; 1 private package under `packages/**` (`@nextrush/adapter-conformance`) |
| Public export entries | 54 | 54 | 0 | Counted across all 41 public `package.json` `exports` maps |
| AX manifests | 41 | 41 | 0 | `agent-manifest.json` present in all 41 public packages |
| Published CLI binaries | 4 packages / 5 bin entries | 4 | Clarified | `nextrush` (`nextrush`), `@nextrush/dev` (`nextrush`, `nextrush-dev`), `create-nextrush` (`create-nextrush`), `@nextrush/adapter-serverless` (`nextrush-serverless-prep`) |
| CLI commands | 20 (+ `g` alias) | 20 | 0 | 4 core (`dev`, `build`, `generate`/`g`, `codemod`) + 16 AX (`inspect`, `doctor`, `tree`, `routes`, `middleware`, `explain`, `context`, `request`, `batch`, `snapshot`, `diff`, `check`, `docs`, `search`, `schema`, `agent-init`) |
| Programmatic AX APIs | 18 runtime + 3 class helpers | 18 + 3 | 0 | 13 in `@nextrush/core/ax` & `nextrush/ax` + 3 in `@nextrush/router/ax` + 2 in `@nextrush/di/ax` + 3 class inspection helpers (`RegisteredApplication.inspect()`, `formatInspectionText`, `formatInspectionMermaid`) |
| Validation scripts | 14 (+ `verify:release-state`) | 14 | +1 guard | All 14 named scripts in root `package.json` + `verify:release-state` |
| Test suites (`packages/**` + `ax-sandbox`) | 43 packages / 586 files / 8,485 tests | 6 packages + sandbox (2,445 tests) | +36 packages / +6,040 tests | Wave 8.5 had skipped 36 workspace packages, missing 13 failing tests and 2 lint + 5 typecheck errors |

---

## 3. Full Workspace Regression Report (Final Code State)

### 3.1 Package-by-Package Test, Typecheck & Build Matrix

All 43 package suites (`42` under `packages/**` + `examples/ax-sandbox`) executed via `pnpm --filter "<pkg>" test`, workspace typecheck via `pnpm typecheck` (`turbo run typecheck`, 74/74 tasks), and builds via `pnpm exec turbo run build --filter="./packages/**"`.

| Package | Test Suites | Passed | Failed | Skipped | Typecheck | Build |
|---|---:|---:|---:|---:|---|---|
| `@nextrush/adapter-bun` | 9 | 117 | 0 | 0 | PASS | PASS |
| `@nextrush/adapter-conformance` (private) | 21 | 1,165 | 0 | 0 | PASS | N/A |
| `@nextrush/adapter-deno` | 9 | 110 | 0 | 0 | PASS | PASS |
| `@nextrush/adapter-edge` | 12 | 121 | 0 | 0 | PASS | PASS |
| `@nextrush/adapter-nextjs` | 7 | 51 | 0 | 0 | PASS | PASS |
| `@nextrush/adapter-node` | 41 | 350 | 0 | 0 | PASS | PASS |
| `@nextrush/adapter-serverless` | 17 | 99 | 0 | 0 | PASS | PASS |
| `@nextrush/body-parser` | 18 | 373 | 0 | 0 | PASS | PASS |
| `@nextrush/class` | 13 | 91 | 0 | 0 | PASS | PASS |
| `@nextrush/cls` | 4 | 27 | 0 | 0 | PASS | PASS |
| `@nextrush/compression` | 4 | 181 | 0 | 0 | PASS | PASS |
| `@nextrush/cookies` | 19 | 418 | 0 | 0 | PASS | PASS |
| `@nextrush/core` | 44 | 582 | 0 | 0 | PASS | PASS |
| `@nextrush/cors` | 4 | 90 | 0 | 0 | PASS | PASS |
| `@nextrush/csrf` | 5 | 172 | 0 | 0 | PASS | PASS |
| `@nextrush/dev` | 52 | 450 | 0 | 0 | PASS | PASS |
| `@nextrush/di` | 6 | 82 | 0 | 0 | PASS | PASS |
| `@nextrush/errors` | 17 | 264 | 0 | 0 | PASS | PASS |
| `@nextrush/events` | 4 | 104 | 0 | 0 | PASS | PASS |
| `@nextrush/express-bridge` | 14 | 100 | 0 | 0 | PASS | PASS |
| `@nextrush/form-data` | 4 | 80 | 0 | 0 | PASS | PASS |
| `@nextrush/health` | 2 | 18 | 0 | 0 | PASS | PASS |
| `@nextrush/helmet` | 2 | 146 | 0 | 0 | PASS | PASS |
| `@nextrush/logger` | 6 | 118 | 0 | 0 | PASS | PASS |
| `@nextrush/openapi` | 5 | 30 | 0 | 0 | PASS | PASS |
| `@nextrush/otel` | 11 | 81 | 0 | 0 | PASS | PASS |
| `@nextrush/profiler` | 10 | 89 | 0 | 0 | PASS | PASS |
| `@nextrush/rate-limit` | 3 | 110 | 0 | 0 | PASS | PASS |
| `@nextrush/request-id` | 2 | 65 | 0 | 0 | PASS | PASS |
| `@nextrush/router` | 47 | 706 | 0 | 0 | PASS | PASS |
| `@nextrush/runtime` | 44 | 555 | 0 | 0 | PASS | PASS |
| `@nextrush/security` | 2 | 7 | 0 | 0 | PASS | PASS |
| `@nextrush/static` | 6 | 146 | 0 | 0 | PASS | PASS |
| `@nextrush/stream` | 5 | 62 | 0 | 0 | PASS | PASS |
| `@nextrush/telemetry` | 26 | 266 | 0 | 0 | PASS | PASS |
| `@nextrush/template` | 4 | 231 | 0 | 0 | PASS | PASS |
| `@nextrush/testing` | 3 | 16 | 0 | 0 | PASS | PASS |
| `@nextrush/types` | 6 | 47 | 0 | 0 | PASS | PASS |
| `@nextrush/validation` | 7 | 101 | 0 | 0 | PASS | PASS |
| `@nextrush/websocket` | 4 | 60 | 0 | 0 | PASS | PASS |
| `ax-sandbox` (`examples/ax-sandbox`) | 3 | 20 | 0 | 0 | PASS (`tsc --noEmit`) | N/A |
| `create-nextrush` | 44 | 462 | 0 | 0 | PASS | PASS |
| `nextrush` | 20 | 122 | 0 | 0 | PASS | PASS |
| **TOTAL** | **586** | **8,485** | **0** | **0** | **74/74 PASS** | **PASS** |

### 3.2 Workspace Lint, Website Build & All 15 Guardrail Gates

| Gate / Script | Status | Evidence |
|---|---|---|
| `pnpm lint` | PASS | Exit 0 (`oxlint` across all packages + website lint) |
| `pnpm typecheck` | PASS | Exit 0 (74/74 turbo tasks) |
| `pnpm --filter website build` | PASS | Exit 0 (full Next.js SSG build) |
| `pnpm verify:release-state` | PASS | 45 workspace packages clean |
| `pnpm validate:bins` | PASS | Bin launcher integrity verified |
| `pnpm validate:esm-only` | PASS | 42 packages ESM-only, no CJS |
| `pnpm validate:package-exports` | PASS | 41 public packages verified with `publint` + `attw` |
| `pnpm validate:bundle-size` | PASS | router-leaf 33.6 kB min (11.9 kB gz), di-leaf 39.4 kB min (12.5 kB gz), edge-core-router 108.4 kB min (36.7 kB gz), node-root 122.0 kB min (41.3 kB gz), zero AX bleed |
| `pnpm validate:ax-errors` | PASS | 497 source files scanned, 0 violations |
| `pnpm validate:manifest-composition` | PASS | 42 packages canonical manifest shape |
| `pnpm validate:package-registry` | PASS | 41 publishable packages in 1:1 registry parity |
| `pnpm validate:lint-rules` | PASS | 5/5 `node --test` assertions passed |
| `pnpm validate:doc-links` | PASS | 4,653+ links across 624+ Markdown files |
| `pnpm validate:build-plugins` | PASS | 9/9 `node --test` assertions passed |
| `pnpm validate:changeset-baselines` | PASS | 3 packages across 2 changesets valid |
| `pnpm validate:hot-path-fences` | PASS | 4/4 hot-path fences OK |
| `pnpm artifacts:ax:check` | PASS | 89 generated AX artifacts up to date |
| `pnpm docs:sync:check` | PASS | All synced doc targets up to date |

---

## 4. CLI Verification Matrix

Executed directly against real published binaries (`packages/nextrush/bin/nextrush.js`, `packages/dev/bin/nextrush.js`, `packages/dev/bin/nextrush-dev.js`, `packages/create-nextrush/bin/create-nextrush.js`, `packages/adapters/serverless/bin/nextrush-serverless-prep.js`) in `examples/ax-sandbox`, temp directories, and isolated `/tmp` installed consumers.

| Binary / Command | Scenario | Exit Code | Status | Evidence |
|---|---|---:|---|---|
| `nextrush --version` | Workspace & isolated `.tgz` | 0 | PASS | Prints `nextrush v4.4.0 (@nextrush/dev v1.1.5)` + runtime info |
| `nextrush --help` | Global help | 0 | PASS | Displays `v4.4.0 (@nextrush/dev v1.1.5)` + all 20 commands |
| `@nextrush/dev` (`nextrush --version`) | Installed `nextrush` resolution | 0 | PASS | Resolves `nextrush v4.4.0 (@nextrush/dev v1.1.5)` |
| `nextrush-dev --help` | Legacy dev launcher | 0 | PASS | Prints dev usage |
| `create-nextrush --help` | Scaffold launcher | 0 | PASS | Prints scaffold usage; generates all 3 styles in Proof 5 |
| `nextrush-serverless-prep --help` | Serverless prep binary | 0 | PASS | Prints serverless prep usage |
| `dev` | `--help` + non-TTY unit suites | 0 | PASS | Non-TTY lifecycle verified; live interactive TTY watch loop is `BLOCKED` (no TTY in sandbox) |
| `build` | Compile `examples/ax-sandbox` | 0 | PASS | Emits compiled output to custom `--outDir` |
| `generate` / `g` | `generate controller invoice`, `g service billing` | 0 | PASS | Writes `src/controllers/invoice.controller.ts` & `src/services/billing.service.ts` |
| `codemod` | `consolidate-imports <abs-path> --dry-run` | 0 | PASS | Fixed `join` -> `resolve` bug; rewrites `@nextrush/controllers` cleanly |
| `tree` / `tree --plain` | Hybrid app JSON & plain text | 0 | PASS | Valid `nextrush.cli.v1` JSON and non-JSON plain text |
| `routes` | `--prefix /api` filter | 0 | PASS | Filtered strictly to `/api*` routes |
| `middleware` | Middleware chain inspection | 0 | PASS | Returns ordered middleware list |
| `inspect` | Hybrid app & `src/registered-entry.ts` | 0 | PASS | Both functional and `@Module` inspection succeed |
| `doctor` / `doctor --env` | App diagnostics & workspace checks | 0 | PASS | Valid `nextrush.doctor.v1` and workspace environment report |
| `explain` | `GET /health`, `QUERY /api/v1/items/search`, `GET /assets/app.js` | 0 | PASS | `QUERY` method and `.js` URL paths handled without false entry theft |
| `context` | Agent context report | 0 | PASS | Valid `nextrush.cli.v1` JSON |
| `request` | `request /health` | 0 | PASS | Returns status 200 with hop trace |
| `batch` | Valid steps JSON + malformed JSON | 0 / 1 | PASS | Returns `nextrush.batch.v1` (`ok: true`) on valid; exit 1 on malformed JSON |
| `snapshot` | Hybrid app snapshot | 0 | PASS | Emits `model` (`nextrush.model.v1` with `hashes.modelHash`) + `doctor` (`nextrush.doctor.v1`) |
| `diff` (git mode) | Default lockfile guard against `HEAD` | 0 | PASS | Emits `nextrush.diff.v1` with lockfile hash |
| `diff` (snapshot mode) | `diff before.json after.json` + malformed JSON | 0 / 1 | PASS | Emits `nextrush.diff.v1` (`mode: 'snapshot'`, `before.hash`, added/removed/changed routes, mounts, middleware, DI, doctor); exit 1 (`NR_SNAPSHOT_INVALID` / `NR_SNAPSHOT_NOT_FOUND`) on bad input |
| `check` | Receipt gate | 1 (dirty tree) | PASS | Correctly propagates exit code & `nextrush.cli.v1` receipt details |
| `docs` / `search` / `schema` / `agent-init` | Static AX commands | 0 | PASS | Capabilities, search matches, 11 schema IDs, agent workflow manifest |
| Unknown command (JSON) | `nextrush nonexistent-cmd` | 1 | PASS | Stdout `nextrush.cli.v1` (`ok: false`, `code: 'CLI_UNKNOWN_COMMAND'`, `status: 400`), stderr empty |
| Unknown command (`--plain`) | `nextrush nonexistent-cmd --plain` | 1 | PASS | Stderr human-readable error with `CLI_UNKNOWN_COMMAND`, stdout empty |
| Invalid flag / missing entry | `--bogus-flag` / `does-not-exist.ts` | 1 | PASS | Exit 1 with `CLI_USAGE` (400) and `NR_ENTRY_NOT_FOUND` (404) |

---

## 5. AX API Verification Matrix

All **18 runtime AX exports** plus **3 class inspection helpers** were independently verified against compiled `dist/` artifacts (`29/29` assertions PASS):

| Package / Subpath | Exported APIs Verified | Status | Evidence |
|---|---|---|---|
| `@nextrush/core/ax` & `nextrush/ax` (13 exports, 1:1 parity) | `CAPABILITIES`, `buildApplicationModel`, `tree`, `inspect`, `middleware`, `doctor`, `explain`, `context`, `trace`, `withOverrides`, `batch`, `snapshot`, `createReceipt` | PASS | Deterministic `hashes.modelHash`, no duplicate routes, valid provenance states (`declared`/`observed`/`inferred`/`unknown`), `withOverrides()` returns isolated app without mutating original container, `trace()` captures hops, `batch()` passes `nextrush.batch.v1`, `createReceipt()` emits `nextrush.receipt.v1` |
| `@nextrush/router/ax` (3 exports) | `inspectRouter`, `explainRoute`, `doctorRouter` | PASS | Route listing, live match explanation, and router health checks verified |
| `@nextrush/di/ax` (2 exports) | `inspectContainer`, `doctorContainer` | PASS | Provider count, scope metadata, and container checks verified |
| `@nextrush/class` / `nextrush/class` (3 helpers) | `RegisteredApplication.inspect()`, `formatInspectionText`, `formatInspectionMermaid` | PASS | Verified both in workspace and isolated Proof 2 (`AppModule`, Mermaid `flowchart`) |

---

## 6. Graph Correctness & Runtime Parity Report

Independently constructed multi-mount (`rootRouter` + `/api` + `/api/v1` + `group('/v1')`), case-insensitive (`caseSensitive: false`), non-strict (`strict: false`), DI-backed production application and compared `explain()` / `buildApplicationModel()` directly against live `app.fetch()` execution:

- **Determinism & Integrity:** Repeated `buildApplicationModel(app)` calls produced identical `hashes.modelHash`, zero duplicate `METHOD path` entries, complete nested mount prefixes (`/api/v1/users/me`, `/api/v1/users/:id`, `/api/v1/ping`), and valid provenance states.
- **Runtime Parity (`explain()` vs `app.fetch()`):**
  - Case-insensitive `GET /HEALTH`: `matched=true` / HTTP `200` (PASS)
  - Trailing slash `GET /health/`: `matched=true` / HTTP `200` (PASS)
  - Static-before-param `GET /api/v1/users/me` vs `:id`: `matchedRoute.pattern === '/api/v1/users/me'` / runtime returned `{ who: 'me' }` HTTP `200` (PASS)
  - Parameter match `GET /api/v1/users/42`: `matched=true` / HTTP `200` (PASS)
  - Group route `GET /api/v1/ping`: `matched=true` / HTTP `200` (PASS)
  - HTTP `QUERY /api/v1/items/search`: `matched=true` / HTTP `200` (PASS)
  - Unknown route `GET /nope`: `matched=false` / HTTP `404` (PASS)
  - Disallowed method `DELETE /health` (with `allowedMethods()`): `matched=false` / HTTP `405` (PASS)
  - Production error redaction `GET /api/v1/secret-crash`: HTTP `500`, `schema: 'nextrush.error.v1'`, zero secret or stack trace leakage (PASS)
- **Scale:** 150-route application modeled accurately (`routes.length === 150`) in under 200 ms.

---

## 7. Five Isolated `pnpm pack` Tarball Proof Reports

Packed **20 workspace packages** via `pnpm pack` into clean external `/tmp` directories outside the monorepo. Verified via `tar -tzf` that **0 of 20 tarballs** contain `src/`, `__tests__/`, or `*.test.*` files, and verified via `realpathSync` that **0 imports** resolve back into `/home/tanzim/project/framework/nextrush`.

| Proof | Packages Tested | Tarball Leaks | Strict `NodeNext` `tsc` | Runtime / CLI Evidence | Status |
|---|---|---:|---|---|---|
| **Proof 1** (`nextrush` + `nextrush/ax`) | `nextrush` + core/router/errors/runtime/stream/types/adapter-node | 0 | PASS | `realpathSync` outside monorepo; all 4 offline artifacts (`agent-manifest.json`, `llms.txt`, `AGENTS.md`, `errors.json`) present; `buildApplicationModel`, `explain`, `doctor`, `snapshot`, `trace` pass | **PASS** |
| **Proof 2** (`nextrush/class` + `@nextrush/di`) | Proof 1 + `@nextrush/class`, `@nextrush/di` | 0 | PASS | `registerModule`, `reg.inspect()`, `formatInspectionText`, `formatInspectionMermaid`, `inspectContainer`, `doctorContainer`, live `GET /api/greet` -> `200 {"msg":"hi"}` | **PASS** |
| **Proof 3** (Published CLI binaries) | `nextrush` + `@nextrush/dev` + core deps | 0 | N/A | Isolated `node_modules/nextrush/bin/nextrush.js`: `--version` -> `nextrush v4.4.0 (@nextrush/dev v1.1.5)`, `routes` -> exit 0, `snapshot` + `diff` -> exit 0 with real `modelHash`, unknown cmd -> `CLI_UNKNOWN_COMMAND` exit 1 (re-verified post-final-edit) | **PASS** |
| **Proof 4** (`@nextrush/telemetry` + `@nextrush/otel`) | `nextrush/observe` + `@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/cls` | 0 | PASS | `observe({ service, endpoints: false })`, `obs.middleware()`, `obs.toAgentReport()` (`nextrush.agent-report.v2`), `obs.doctor()` (`nextrush.doctor.v1`, `healthy`), clean `shutdown()` | **PASS** |
| **Proof 5** (`create-nextrush` + 3 scaffold styles) | `create-nextrush` + packed `nextrush` & class/DI stack | 0 | PASS (all 3 styles) | Executed isolated `create-nextrush` binary for `functional`, `class-based`, and `full`; all 3 use built-in `errorHandler()`, pass strict `tsc --noEmit`, return `200` health, `404` missing, and `500` `nextrush.error.v1` with production secret/stack redaction | **PASS** |

---

## 8. Outstanding Wave 8.5 Issue Disposition

| # | Wave 8.5 Issue | Disposition | Root Cause & Evidence |
|---:|---|---|---|
| 1 | Package tarball hygiene (16 public packages shipping `src` & tests) | **FIXED** | Removed `"src"` from `files` in all 16 `package.json` manifests; `dist/*.js.map` retains inline `sourcesContent`; 0/41 public packages declare `src` in `files`; 0/20 packed tarballs contain `src/` or `__tests__/`; 41/41 pass `publint + attw`. |
| 2 | Scaffold error-handler inconsistency (`full` custom file; `class-based` omitted) | **FIXED** | Standardized `functional`, `class-based`, and `full` templates on built-in `errorHandler({ includeStack: config.nodeEnv !== 'production' })` from `'nextrush'`; removed `src/middleware/error-handler.ts`; all 3 styles compiled & executed in Proof 5. |
| 3 | CLI version mismatch (`1.1.5` vs `4.4.0`) | **FIXED** | `dev-cli-launcher.ts` reads `nextrush/package.json` dynamically and `packages/dev/src/cli.ts` resolves installed `nextrush` version, printing `nextrush v4.4.0 (@nextrush/dev v1.1.5)` (zero hardcoded version). Verified in workspace & Proof 3. |
| 4 | Unknown CLI command output (plain stderr vs `nextrush.cli.v1`) | **FIXED** | Unknown commands now emit `nextrush.cli.v1` + `nextrush.error.v1` (`CLI_UNKNOWN_COMMAND`, status 400, actionable fix) on stdout with exit code 1, or human-readable stderr with `--plain`. Verified in unit tests & Proof 3. |
| 5 | Snapshot-to-snapshot diff (`nextrush diff`) | **FIXED** | Added semantic model-to-model comparison (`nextrush diff <before.json> <after.json>`) in `packages/dev/src/commands/snapshot-diff.ts`, reusing `nextrush.diff.v1` (`mode: 'snapshot'`) while preserving existing git lockfile diff (`nextrush diff [--base <ref>]`). |
| 6 | Scaffold router boilerplate (`createRouter()` + `createApp({ router })`) | **ACCEPTED_WITH_REASON** | Explicitly locked across all 3 styles by `packages/create-nextrush/src/__tests__/unified-app-idiom.test.ts` (task 6.3): `functional` uses `router.get(...)` directly, and sharing one explicit idiom across `functional`, `class-based`, and `full` keeps `nextrush` and bare `@nextrush/core` code structurally identical. |
| 7 | Inspect pipeline duplication (`inspect.ts` vs `ax-inspect.ts`) | **ACCEPTED_WITH_REASON** | Inspected both files: `ax-inspect.ts` already delegates `@Module` and `--mermaid` flows to `runInspect()` in `inspect.ts` and uses `loadAxTarget()`/`projectEntry()` for functional apps. Further merging risks breaking legacy `runInspect()` exports (`packages/dev/src/commands/__tests__/inspect.test.ts`) with minimal simplification benefit. |
| 8 | Diagnostic code duplication (`NR_CHECK_SCOPE_BUBBLED` vs `NR_DI_SCOPE_BUBBLED`) | **REQUIRES_MAINTAINER_DECISION** | `NR_CHECK_SCOPE_BUBBLED` is a documented public contract in `@nextrush/class` (`types.ts`, `inspect.ts`, website reference & troubleshooting docs, `ax-eval` benchmark), whereas `NR_DI_SCOPE_BUBBLED` is the `@nextrush/di`/`@nextrush/core` doctor code. Renaming either silently is a breaking change. **Recommendation:** Either keep distinct layer prefixes (`NR_CHECK_*` for boot checks vs `NR_DI_*` for DI doctor) or deprecate `NR_CHECK_SCOPE_BUBBLED` with an alias in the next minor release. |
| 9 | CLI argument parsing duplication (`ax-args.ts` vs command parsers) | **ACCEPTED_WITH_REASON** | Audited `ax-args.ts`: all parsed flags (`--prefix`, `--max-routes`, `--include`, `--category`, `--state`, `--plain`, `--strict`, `--probe-get`, `--mermaid`, `--base`, `--header`, `--body`) are wired and tested; adding a generic meta-parser across `dev`/`build`/`codemod`/`ax` would introduce unnecessary abstraction. Fixed `codemod.ts` absolute-path bug (`resolve` instead of `join`). |
| 10 | Telemetry complexity (`packages/telemetry/src/core/observe.ts`, ~1,773 lines) | **ACCEPTED_WITH_REASON** | All 266 telemetry tests, 81 otel tests, lint, typecheck, bundle-size, and hot-path fences pass. Splitting `observe.ts` immediately prior to release carries hot-path/bundle regression risk without fixing a user defect; recommended as a post-release internal refactor. |
| 11 | Telemetry configuration overlap (`exportTo` vs `tracesUrl`/`metricsUrl`/`logsUrl`) | **VERIFIED_NOT_PRESENT** | Verified in `packages/telemetry/src/core/observe.ts` and `packages/otel/src/transport/otlp-http.ts:64-71`: this is standard OpenTelemetry OTLP semantics (`OTEL_EXPORTER_OTLP_ENDPOINT` base URL vs per-signal `OTEL_EXPORTER_OTLP_{TRACES,METRICS,LOGS}_ENDPOINT` overrides, where per-signal URLs take precedence over `exportTo`). Both are needed for split-backend OTLP setups and are covered by existing tests. |
| 12 | Verification coverage gap (only 6 packages run in Wave 8.5) | **FIXED** | Executed all 43 workspace package suites (8,485 tests), full workspace lint/typecheck/build, and all 14 validation guardrails; caught and fixed 13 failing tests, 2 lint errors, and 5 typecheck errors. |
| 13 | Tarball verification gap (5 proofs not rerun after Wave 8.5) | **FIXED** | Re-packed and re-executed all 5 isolated external tarball proofs against the final code state (Proofs 1–5 all PASS). |
| 14 | Interactive CLI TTY watch loop gap | **BLOCKED** | Automation sandbox has no interactive TTY (`process.stdout.isTTY === false`, `process.stdin.isTTY === false`). Non-TTY dev lifecycle unit/integration tests in `@nextrush/dev` pass; manual interactive TTY watch smoke test required on a developer terminal prior to publish. |

---

## 9. Complexity & Telemetry Configuration Audit

### `ObserveOptions` Classification (`packages/telemetry/src/core/observe.ts`)

| Category | Options | Notes |
|---|---|---|
| **REQUIRED** | *(none — zero-config works via `observe()`)* | `service` defaults from `OTEL_SERVICE_NAME` / `package.json` |
| **SENSIBLE_DEFAULT** | `service`, `environment`, `protocol` (`'auto'`), `sample`, `slowMs`, `captureErrors`, `errorSampleCapPerSec`, `wideEvents`, `metricsIntervalMs` (60s when OTLP metrics configured), `childStageSpans` (`'middleware-and-async'`), `endpoints` (`'dev'`) | Safe, predictable defaults out of the box |
| **OPTIONAL** | `namespace`, `version`, `release`, `commitSha`, `instanceId`, `exportTo`, `tracesUrl`, `metricsUrl`, `logsUrl`, `headers`, `ignore`, `traceServices`, `limits`, `redact`, `baggage`, `cardinality`, `sinks`, `profiler`, `sourceContext`, `onError`, `advanced` | Standard OTLP/observability extension points |
| **REDUNDANT / UNNECESSARY** | None confirmed | `tracesUrl`/`metricsUrl`/`logsUrl` override `exportTo` per OTel OTLP spec (precedence: explicit per-signal option > env per-signal URL > explicit `exportTo` + `/v1/<signal>` > `OTEL_EXPORTER_OTLP_ENDPOINT` + `/v1/<signal>`) |
| **UNSAFE_TO_DEFAULT** | `headers` (auth tokens), `exportTo` / signal URLs (external egress), `endpoints.authorizeControl` | Never auto-configured without user/env intent |

---

## 10. Security & Performance Report

- **Production Hot-Path & Bundle Isolation:**
  - `pnpm validate:hot-path-fences`: **4/4 fences PASS**.
  - `pnpm validate:bundle-size`: **PASS** (`router-leaf`: 33.6 kB min / 11.9 kB gzip; `di-leaf`: 39.4 kB min / 12.5 kB gzip; `edge-core-router`: 108.4 kB min / 36.7 kB gzip; `node-root`: 122.0 kB min / 41.3 kB gzip; zero AX modules in production entrypoints).
  - `nextrush` V8 TurboFan inlining bytecode budget gate (`v8-bytecode-gate.test.ts`): **PASS** (2/2 tests).
- **Security Controls Verified:**
  - Production error redaction (`nextrush.error.v1`, zero stack traces or secret leakage) verified across `core`, `adapter-nextjs`, `ax-sandbox`, and all **3 scaffold styles** (`functional`, `class-based`, `full`).
  - Pre-consumed Web Request bodies return `400 BODY_CONSUMED` (`nextrush.error.v1`) without leaking internals.
  - AX error guardrail (`pnpm validate:ax-errors`): **497 source files scanned, 0 violations**.
  - Bounded streaming truncation (preventing infinite SSE hangs) and prototype-pollution guards verified in full `@nextrush/core`, `@nextrush/runtime`, and `@nextrush/body-parser` suites.

---

## 11. Changed Files & Commits

Changes are organized into clean, logical commits on `feat/ax-first-platform` (not pushed):

1. **Workspace regressions (lint, typecheck, conformance, nextjs):**
   - `packages/core/src/__tests__/ax-explain-and-doctor-regressions.test.ts`
   - `packages/nextrush/src/dev-cli-launcher.ts`
   - `packages/adapters/bun/src/context.ts`
   - `packages/telemetry/src/core/core-compiler.ts`
   - `packages/adapters/conformance/src/suite.ts`
   - `packages/adapters/nextjs/src/__tests__/body-and-header-edges.test.ts`
2. **Package tarball hygiene (16 public packages):**
   - Removed `"src"` from `"files"` in `packages/adapters/{bun,deno,edge,nextjs,node,serverless}/package.json`, `packages/middleware/{body-parser,cors,helmet,openapi,security,validation}/package.json`, and `packages/{errors,router,runtime,stream}/package.json`.
3. **CLI contracts (version source, unknown command JSON/plain, snapshot diff, codemod path resolution):**
   - `packages/dev/src/cli.ts`
   - `packages/dev/src/commands/ax-args.ts`
   - `packages/dev/src/commands/ax-commands.ts`
   - `packages/dev/src/commands/ax-gate.ts`
   - `packages/dev/src/commands/snapshot-diff.ts` (new)
   - `packages/dev/src/commands/codemod.ts`
   - `packages/dev/src/__tests__/cli-wave86-contracts.test.ts` (new, 6 tests)
   - `packages/nextrush/src/dev-cli-launcher.ts`
4. **Scaffold error-handler consistency:**
   - `packages/create-nextrush/src/templates/full.ts`
   - `packages/create-nextrush/src/templates/class-based.ts`
   - `packages/create-nextrush/src/__tests__/generator.test.ts`
   - `packages/create-nextrush/src/__tests__/integration.test.ts`
   - `packages/create-nextrush/src/__tests__/unified-app-idiom.test.ts`
   - `packages/create-nextrush/ARCHITECTURE.md`
5. **Release-gate report:**
   - `report/wave-8-6-release-gate-report.md`

---

## 12. Release Readiness Scorecard

| Gate | Status | Evidence | Remaining Risk |
|---|---|---|---|
| Full workspace regression | **PASS** | 43/43 packages, 586 files, 8,485 tests, 0 failed, 0 skipped; `pnpm lint`, `pnpm typecheck` (74/74), `pnpm build` | Low |
| Public package integrity | **PASS** | 41/41 pass `publint + attw`; 0/41 declare `src` in `files`; 0/20 packed tarballs contain `src/` or tests | Low |
| Five isolated tarball proofs | **PASS** | Proofs 1–5 pass outside monorepo (`realpathSync`, strict `NodeNext` `tsc`, offline AX artifacts, CLI, telemetry, scaffold) | Low |
| CLI contract correctness | **PASS** | 39/39 probes pass across 4 binaries; `--version`, structured `CLI_UNKNOWN_COMMAND`, `diff` snapshot-to-snapshot, `codemod` abs paths | Interactive TTY watch loop `BLOCKED` in non-TTY sandbox |
| AX API correctness | **PASS** | 18 runtime exports + 3 class helpers verified (`29/29` assertions) | Non-critical maintainer decision on `NR_CHECK_SCOPE_BUBBLED` vs `NR_DI_SCOPE_BUBBLED` |
| Graph and runtime parity | **PASS** | Live `app.fetch()` matches `explain()` across case-insensitive, trailing slash, static-before-param, nested mounts, `QUERY`, 404, 405 | Low |
| Scaffold usability | **PASS** | All 3 styles (`functional`, `class-based`, `full`) generated from packed `create-nextrush`, strict `tsc` clean, live HTTP & prod error redaction verified | Low |
| Configuration and complexity | **PASS** | OTLP `exportTo` vs per-signal URL precedence confirmed; `observe.ts` options classified | `observe.ts` internal split deferred post-release (low risk) |
| Security | **PASS** | Prod 500 redaction across all 3 scaffold styles + core/nextjs; 0 AX error violations across 497 files | Low |
| Performance and hot paths | **PASS** | 4/4 hot-path fences, bundle-size caps, zero AX bleed, V8 bytecode inlining gate pass | Low |
| Documentation and schemas | **PASS** | `artifacts:ax:check` (89 files), `docs:sync:check`, `validate:doc-links`, `validate:package-registry` all pass | Low |
| Runtime compatibility | **DEFERRED (Wave 9)** | Node 26 verified end-to-end; all adapter unit/conformance suites pass under Node | Live Bun, Deno, Edge, Lambda conformance explicitly scoped to Wave 9 |
