# Package Changes, Deletions & Reorganization Audit

**Repository:** `nextrush` (`feat/architecture-refoundation-wave2`, `HEAD` at `cadcd379`)
**Audit date:** `2026-12-26`
**Scope:** Full git history of deleted, renamed, split, added, and significantly modified packages across `packages/`, `apps/`, `examples/`, and pre-v3 directories, plus a repo-wide stale-reference sweep.

---

## Executive Summary

| Category | Count | Key Packages |
| --- | ---: | --- |
| Deleted workspace packages (v3/v4/v5) | 9 | `@nextrush/shared`, `@nextrush/timer`, `@nextrush/controllers`, `@nextrush/decorators`, `apps/playground`, `packages/middleware/test-final-1721840000`, `nextjs-app-14`, `nextjs-app-15`, `examples/openapi-basic` |
| Deleted pre-v3 legacy packages | 6 | `performance/`, `benchmarks/`, `v2/`, `v1/`, `v1/professional-benchmarks/`, `v1/benchmark/` |
| Renamed / relocated packages | 2 + 7 moves | `@nextrush/multipart` → `@nextrush/form-data`, `apps/docs` → `apps/website`, `packages/plugins/*` → `packages/extensions/*` & `packages/middleware/*` |
| Split / pure-contract packages | 2 | `@nextrush/types` (zero runtime exports; `./symbols` removed), `@nextrush/form-data` (new `./disk` subpath split) |
| Newly extracted domain packages | 10 | `@nextrush/http-codec`, `@nextrush/stage-meta`, `@nextrush/schema`, `@nextrush/stage`, `@nextrush/integration-tests`, `@nextrush/ax`, `@nextrush/observe`, `@nextrush/otel`, `@nextrush/profiler`, `@nextrush/telemetry` |
| Actionable stale references found | 5 clusters | `.changeset/shared-observe-ax-extraction.md`, `docs/RFC/request-data/061-opt-in-streaming-multipart.md`, `docs/RFC/framework-composition/{058,060}-*.md`, `.agents/skills/engineering-documentation/*` (`apps/docs`), `docs/guides/migration-extension-model.md` (`packages/controllers`) |

**Workspace verification notes:** Current `pnpm-workspace.yaml` includes `packages/*`, `packages/middleware/*`, `packages/extensions/*`, `packages/adapters/*`, `packages/interop/*`, `packages/adapters/conformance/deploy-verification/*`, `apps/*`, and `examples/*`. Zero deleted packages remain in `pnpm-workspace.yaml` or `package.json` dependency blocks.

---

## 1. Deleted / Hard-Removed Packages

### 1.1 `@nextrush/shared` (`packages/shared`)
- **Commit & date:** `63245eefd62205f3603c038d6e1524ddfdf466ca` (`2026-12-25`) — *refactor(architecture): delete @nextrush/shared and lock @nextrush/types to zero runtime exports* (introduced briefly on `2026-12-17` in `b8d6d52d47dda43685f57241bdd29c9e457d58f0` when extracting runtime helpers from `@nextrush/types`).
- **What was deleted:** Entire `packages/shared/` directory (`package.json`, 12 source modules across `encoding`, `error`, `executor`, `http`, `metadata`, `net`, `schema`, `settle`, `text`, `thenable`, `time`, `index`, plus 20 test suites, `agent-manifest.json`, configs, and docs).
- **Why necessary:** `@nextrush/shared` had grown into a multi-domain catch-all (`2,802` LOC per `ADR-0046`), forcing leaf middleware packages to pull in the `30.3 kB` pipeline execution engine and creating a depth-10 Turbo build critical path.
- **Where responsibilities moved:**
  - `encoding.ts`, `http.ts`, `metadata.ts`, `net.ts`, `text.ts`, `thenable.ts`, `time.ts` → `@nextrush/http-codec` (`packages/http-codec/src/`)
  - Middleware metadata, capabilities, audit tags, `auth-policy`, `defineMiddleware`, and symbols → `@nextrush/stage-meta` (`packages/stage-meta/src/`)
  - Standard Schema v1 runtime helpers → `@nextrush/schema` (`packages/schema/src/index.ts`)
  - Pipeline composition, `middleware-fastpaths.ts`, `stage-executor.ts`, and `settle.ts` → `@nextrush/stage` (`packages/stage/src/`, subpaths `./exec` and `./meta`)
  - `structured.ts` error helpers → `@nextrush/errors` (`packages/errors/src/structured.ts`)
  - Subsystem-owned `Symbol.for` keys → `packages/ax/src/symbols.ts`, `packages/class/src/symbols.ts`, `packages/core/src/symbols.ts`, `packages/http-codec/src/symbols.ts`, `packages/otel/src/symbols.ts`, `packages/runtime/src/symbols.ts`, `packages/stage-meta/src/symbols.ts`, `packages/stream/src/symbols.ts`
- **Impact:** Breaking for internal/direct consumers of `@nextrush/shared` (now mechanically forbidden by `scripts/validate-architecture-boundaries.ts`). Public `nextrush` facade remains source-compatible.
- **Stale refs / follow-up:** See Section 5.1 (`.changeset/shared-observe-ax-extraction.md`, `RFC-058`, `RFC-060`, `RFC-061`).

### 1.2 `@nextrush/timer` (`packages/middleware/timer`)
- **Commit & date:** `20e4cc239d56d03cd2c8d43ef3a64d8a54d35726` (`2026-12-06`) — *chore(timer): hard-remove @nextrush/timer and update references to @nextrush/telemetry*.
- **What was deleted:** Entire `packages/middleware/timer/` directory (`package.json`, `src/{constants,index,middleware,types}.ts`, 3 test suites, docs, configs) and `apps/website/content/docs/reference/(observability)/timer.mdx`. Total: 38 files changed, 2,632 deletions.
- **Why necessary:** Hard-removed per `RFC-055` (`OQ-04`) and `ADR-0041` to eliminate fragmented point-timing utilities in favor of the unified observability stack without deprecation shims.
- **Where responsibilities moved:** Modern `responseTime()` and `serverTiming()` moved into `@nextrush/telemetry` (`packages/telemetry/`).
- **Impact:** **Breaking change.** Direct imports from `@nextrush/timer` no longer exist.
- **Stale refs / follow-up:** Historical mentions remain in `RFC-001`, `RFC-041`, `RFC-055` (see Section 5.2). No live code or `package.json` references remain.

### 1.3 `@nextrush/controllers` (`packages/controllers`) & `@nextrush/decorators` (`packages/decorators`)
- **Commit & date:** `ae8b9a3a9044280b53e95b0ca44468ba8f97f995` (`2026-07-16`) — *feat(class)!: remove deprecated @nextrush/controllers and @nextrush/decorators* (preceded by merge into `@nextrush/class` on `2026-07-08` in `c0608b42748fb17ec2caa09e23a4b5cd5c7be6e8`).
- **What was deleted:** Entire `packages/controllers/` and `packages/decorators/` directories (both had been reduced to pure re-export shims over `@nextrush/class`), dead dependency entries in `apps/playground/package.json` and `packages/nextrush/package.json`, and `.changeset/config.json` `fixed` group entries.
- **Why necessary:** Both packages had no independent use case and existed solely as deprecated compatibility shims after `RFC-007` class consolidation.
- **Where responsibilities moved:** All decorators, controller registration, modules, guards, interceptors, filters, and lifecycle hooks live in `@nextrush/class` (`packages/class/`, public facade `nextrush/class`). Automated migration exists via `nextrush codemod consolidate-imports` (`packages/dev/src/codemods/consolidate-imports.ts`).
- **Impact:** **Breaking change.** Direct imports from `@nextrush/controllers` or `@nextrush/decorators` fail.
- **Stale refs / follow-up:** `docs/guides/migration-extension-model.md:133` still states `packages/controllers` names/imports are unchanged (Section 5.1). Manual `npm deprecate` for previously published npm versions is noted in `apps/website/content/docs/architecture/release-handbook.mdx:498`.

### 1.4 `apps/playground`
- **Commit & date:** `eb1bb5576325e358f846d5e7906c92134841e5bd` (`2026-11-29`) — *chore(toolchain): adopt Bun 1.4.5, Node 24 / ES2025 baseline, and Turborepo 2.11 config*.
- **What was deleted:** `apps/playground/` (`package.json`, `tsconfig.json`, `src/index.ts`, controllers, guards, services).
- **Why necessary:** Toolchain modernization and workspace cleanup removed the unused scratch playground app.
- **Where responsibilities moved:** None (non-library demo app; real runtime verification lives in `packages/adapters/conformance` and `packages/integration-tests`).
- **Impact:** None on published packages.
- **Stale refs / follow-up:** Only historical references remain (`docs/RFC/class-runtime/005-plugin-system.md:48`, `docs/RFC/request-data/002-route-metadata.md:255`, `docs/audits/03-gap-checklist.md:749`).

### 1.5 `packages/adapters/conformance/deploy-verification/nextjs-app-14` & `nextjs-app-15`
- **Commit & date:** `eb1bb5576325e358f846d5e7906c92134841e5bd` (`2026-11-29`).
- **What was deleted:** Both Next.js 14 and Next.js 15 deploy-verification fixture apps (`package.json`, `app/`, `next.config.mjs`, `tsconfig.json`).
- **Why necessary:** The workspace catalog pinned `next` to v16, so keeping separate 14/15 fixture directories under the workspace catalog no longer tested distinct Next.js versions.
- **Where responsibilities moved:** Consolidated onto the current Next.js fixture/conformance harness in `packages/adapters/conformance/`.
- **Impact:** Internal conformance fixture change only.
- **Stale refs / follow-up:** `docs/RFC/runtime-adapters/049-nextjs-callable-handler.md` lines 36 & 424 still mention `nextjs-app-14/15` as historical context.

### 1.6 `examples/openapi-basic`
- **Commit & date:** `f974247d0e253592f28310cb81dc96672f81514f` (`2026-12-03`) — *chore(repo): remove obsolete report files and unused openapi-basic example*.
- **What was deleted:** `examples/openapi-basic/` (`package.json`, `README.md`, `src/index.ts`, `tsconfig.json`), along with 56 obsolete `report/` markdown files.
- **Why necessary:** Unused standalone example removed during repo hygiene cleanup.
- **Where responsibilities moved:** None (OpenAPI docs live in `apps/website/` and `@nextrush/openapi`).
- **Impact:** None on published packages. Zero stale references found.

### 1.7 `packages/middleware/test-final-1721840000`
- **Commit & date:** `d8321e7800e543cb306c4fbe10919d12bc2b8ddc` (`2026-07-31`) — *refactor: benchmark fairness audit and cleanup*.
- **What was deleted:** `packages/middleware/test-final-1721840000/package.json` (7 lines).
- **Why necessary:** Accidental temporary scratch directory committed under `packages/middleware/`.
- **Impact:** None. Zero stale references found.

### 1.8 Pre-v3 Legacy Package Removals
| Path | Commit | Date | Notes |
| --- | --- | --- | --- |
| `performance/package.json` | `f4385d5a48057a928cfc73d96ad9653b75876fd4` | `2026-04-26` | Replaced by modular v3 workspace architecture (`apps/benchmark/`) |
| `benchmarks/package.json` | `00fcf40be1179e4913571361b0cc491bb772f1cc` | `2025-09-30` | Replaced by multi-framework perf test servers |
| `v2/package.json` | `d713d2faa8d375c1ef91fee97667370ff5980cf6` | `2025-08-10` | Removed legacy v2 root package |
| `v1/package.json`, `v1/professional-benchmarks/package.json` | `4c5da3421faec6c1a738ecd3fda32031bd17ca32` | `2025-08-09` | Removed obsolete v1 packages |
| `v1/benchmark/package.json` | `bbdc3cdca5ac91c60df0f25d47665888d2898d55` | `2025-08-03` | Removed deprecated v1 benchmark package |

---

## 2. Renamed & Relocated Packages

| Old Path / Name | New Path / Name | Commit & Date | Impact |
| --- | --- | --- | --- |
| `packages/middleware/multipart` (`@nextrush/multipart`) | `packages/middleware/form-data` (`@nextrush/form-data`) | `586ee2a74eef724ccc4e191d7b983c010089c373` (`2026-07-30`) | **Breaking rename:** `multipart()` → `formData()`, `MultipartError` → `FormDataError`, `Multipart*` types → `FormData*`. |
| `apps/docs` | `apps/website` | `9399098cfadcf85a1912ca8f452ca5bd6152f730` (`2026-07-29`) | Internal docs site relocation (also moved `public/examples/docker-deploy/package.json`). |
| `packages/plugins/controllers` | `packages/controllers` *(later deleted)* | `d5b23198b42dd141a53567dfd938d97275cbbb2e` (`2026-07-07`) | Composition-First Extension Model migration; subsequently merged into `@nextrush/class` and removed. |
| `packages/plugins/{events,websocket}` | `packages/extensions/{events,websocket}` | `d5b23198b42dd141a53567dfd938d97275cbbb2e` (`2026-07-07`) | Reclassified as Extensions; package names unchanged. |
| `packages/plugins/{logger,openapi,static,template}` | `packages/middleware/{logger,openapi,static,template}` | `d5b23198b42dd141a53567dfd938d97275cbbb2e` (`2026-07-07`) | Reclassified as Middleware; package names unchanged. |

---

## 3. Split & Newly Extracted Packages

### 3.1 `@nextrush/types` — Locked to Zero Runtime Exports
- **Commit & date:** `63245eefd62205f3603c038d6e1524ddfdf466ca` (`2026-12-25`).
- **Changes:** Removed `./symbols` subpath (`packages/types/src/symbols.ts`) and all runtime exports (`79` runtime values evicted per `ADR-0046`). `packages/types/package.json` now exports only `.` with `"sideEffects": false` and zero runtime `dependencies`.
- **Why necessary:** Prevented runtime bloat, `Symbol.for` side-channels, and downstream `dist/*.js` runtime coupling while keeping compile-time `Context` / `Router` / `Container` ports acyclic.
- **Impact:** **Breaking** for direct importers of `@nextrush/types/symbols` or runtime values from `@nextrush/types`; enforced by `scripts/validate-architecture-boundaries.ts`.

### 3.2 `@nextrush/form-data` — `./disk` Subpath Split
- **Commit & date:** `dc53617e1f8af757fefcb00559c25a0f4fc224c2` (`2026-12-25`).
- **Changes:** Added `./disk` export (`packages/middleware/form-data/src/disk.ts` → `dist/disk.js`) and removed `DiskStorage` exports from the root `src/index.ts` barrel. Root now depends solely on portable L0/L1 packages (`@nextrush/http-codec`, `@nextrush/stage-meta`, `@nextrush/types`).
- **Why necessary:** Keeps the root `@nextrush/form-data` entry free of `node:*` imports (enforced by `validate:v5-invariants` `l1-node-import` / `l1-dist-node-import`).
- **Impact:** **Breaking** for consumers importing disk storage from `@nextrush/form-data` root instead of `@nextrush/form-data/disk`. Documented in `.changeset/form-data-disk-subpath.md`.

### 3.3 Domain-Sovereign & Architectural Extractions
| Package | Commit & Date | Purpose / Origin |
| --- | --- | --- |
| `@nextrush/http-codec` (`packages/http-codec`) | `3ce2f4f481f62ab292156ff9b9328366a6d28abd` (`2026-12-25`) | L0 wire/HTTP/net/encoding/text/thenable/time/metadata helpers extracted from `@nextrush/shared` |
| `@nextrush/stage-meta` (`packages/stage-meta`) | `3ce2f4f481f62ab292156ff9b9328366a6d28abd` (`2026-12-25`) | L0 leaf metadata, capabilities, audit tags, `auth-policy`, `defineMiddleware`, and symbols |
| `@nextrush/schema` (`packages/schema`) | `3ce2f4f481f62ab292156ff9b9328366a6d28abd` (`2026-12-25`) | L1 Standard Schema v1 runtime helpers |
| `@nextrush/stage` (`packages/stage`) | `3ce2f4f481f62ab292156ff9b9328366a6d28abd` (`2026-12-25`) | L1 pipeline composition, `stage-executor.ts`, `middleware-fastpaths.ts`, and `settle.ts` (`./exec`, `./meta`) |
| `@nextrush/integration-tests` (`packages/integration-tests`) | `c04370a7e14c49764f23c3b6349c817911f04fc0` (`2026-12-24`) | Extracted cross-package integration tests to decouple upward `devDependencies` |
| `@nextrush/ax` (`packages/ax`) | `cb275837c55c5ec1e05e0fb4753ac7d67ab9a54c` (`2026-12-17`) | Extracted Agent Experience engine (~4.9k LOC) from `@nextrush/core` |
| `@nextrush/observe` (`packages/observe`) | `361e0c80e76c80b50b304fae51e9d0be12a426eb` (`2026-12-17`) | Extracted `observe()` / `ObserveModule` meta-package wrapping `telemetry`, `otel`, `profiler` |
| `@nextrush/otel`, `@nextrush/profiler`, `@nextrush/telemetry` | `bb86a2c2`, `d5d5bbcf`, `81ddc164` (`2026-12-06`) | New 3-package observability stack replacing `@nextrush/timer` (`RFC-055`) |
| `@nextrush/cls` (`packages/cls`) | `e56c12285f5ae9f945e401a918a4c4030a5f56c9` (`2026-12-06`) | Ambient async context package |
| `@nextrush/class` (`packages/class`) | `c0608b42748fb17ec2caa09e23a4b5cd5c7be6e8` (`2026-07-08`) | Consolidated `@nextrush/decorators` + `@nextrush/controllers` (`RFC-007`) |

---

## 4. Significantly Modified Packages (Wave 2 Hardening)

Key behavior, contract, and security changes on `feat/architecture-refoundation-wave2` (ahead of `origin/feat/architecture-refoundation-wave2`):

| Package | Commit(s) & Date | Summary of Change | Breaking / API Impact |
| --- | --- | --- | --- |
| `@nextrush/testing` | `3d702370` (`2026-12-25`) | Replaced automatic body-parser installation with explicit `@nextrush/body-parser` opt-in (`RFC-062`). | **Breaking** (`feat(testing)!`); see `.changeset/testing-v2-explicit-body-parser.md`. |
| `@nextrush/telemetry` & `@nextrush/observe` | `b1120731` (`2026-12-26`), `44fad4be` (`2026-12-26`), `e349490f`, `64847092`, `46de4455` (`2026-12-25`) | Unified `enforceEndpointOriginSecurity()` into `packages/telemetry/src/core/endpoints.ts` (exported from `@nextrush/telemetry`); isolated multi-app ALS; hardened CSRF/Origin/JSON guards, `HistogramBank` counts/saturation, and retryable `cls-loader`. | Additive export on `@nextrush/telemetry`; fail-closed security behavior on endpoints. |
| `@nextrush/compression` | `dc53617e` (`2026-12-25`), `44fad4be` (`2026-12-26`), `6e6d4a73` (`2026-12-25`) | Replaced `Bun.deflateSync` raw RFC 1951 framing with RFC 1950 deflate; fixed ratio math via shared `computeCompressionRatio()`; eliminated br/gzip wire mismatch; BREACH gzip-only negotiation hardening. | Bug/security fix; no API signature removal. |
| `@nextrush/core` | `d1a90068`, `2685c946`, `b40c38e4`, `85942470`, `e0ea4c7f`, `1353c728`, `ab235eb3` (`2026-12-25`) | Deduplicated `compileRoutes` on boot; added `ExtensionSetupScope`; froze symbol/Map/Set/Date metadata; replayed complex router snapshots on close; hardened poisoned-app guards, `CLASS_REBIND_KEY` seal, `CLASS_OBSERVED_KEY` own-data check, and boot ALS `onClose` guard. | Internal hardening; stricter invariants on IR/extension mutation. |
| `@nextrush/runtime` | `96779849`, `e0ea4c7f`, `3a053120` (`2026-12-25`) | Bounded streaming body reads (`readStreamBounded()`); fixed adopted `Response` status/cookies; isolated `DeadlineScheduler` errors and fixed bucket skip; rejected C1 control chars in header guards. | Security/correctness fix. |
| `@nextrush/di` | `e0ea4c7f` (`2026-12-25`) | Fixed delayed-proxy scope isolation via single `createDelayedProxy()` + `runWithScopeSlots(undefined, ...)` for singletons. | Bug/isolation fix. |
| `@nextrush/template` | `6c85fdd5` (`2026-12-25`), `44fad4be` (`2026-12-26`) | Confined `createViewEngine` realpath/cache; stripped EJS/Pug dangerous options; isolated Handlebars instances; hardened `get` lookup via shared `readOwnDataProperty()`. | Security fix. |
| `@nextrush/static` | `6e6d4a73` (`2026-12-25`), `44fad4be` (`2026-12-26`) | Fixed HEAD/stream teardown; hardened RFC 9110 `Range`/`If-Range` handling. | Correctness/RFC fix. |
| `@nextrush/router` | `6e6d4a73`, `d1a90068` (`2026-12-25`) | Rollback on failed `addRoute`; deduplicated route compilation with `@nextrush/core`. | Correctness/perf fix. |
| `@nextrush/stream` & adapters | `3a053120`, `efc220e9`, `0ae90995`, `8e380f20` (`2026-12-25`) | Aligned `StreamAbortedError` to `NR_STREAM_ABORTED` envelope; hardened Node streaming/cookies/timeouts/adopt, Bun FIFO drain, Deno fast-batch headers, GCF/Azure compressed bodies, Lambda TTFB, GCF peer IP, and Edge WebSocket close dispatch + `maxConnections`/`maxRooms`. | Correctness/security fixes across runtimes. |
| `@nextrush/express-bridge`, `@nextrush/csrf`, `@nextrush/cookies`, `@nextrush/helmet` | `88b8c3fb`, `e194bb77`, `e349490f` (`2026-12-25`) | Hardened proxy/`writeHead`/cookie merge, blocked overlong UTF-8 and `__Secure-` bypass, expanded `127.0.0.0/8` loopback, synchronous `reportingEndpoints` validation in Helmet. | Helmet fails fast at construction on invalid `reportingEndpoints`. |
| `@nextrush/ax`, `@nextrush/class`, `@nextrush/dev`, `@nextrush/create-nextrush`, `@nextrush/profiler` | `64c2491e`, `64847092`, `46de4455`, `8e380f20` (`2026-12-25`) | Verified stage effects & redacted trace hop secrets; wired `@Validate` to all parameter decorators; realpath build cleanup; fixed `secure-api` template & `--json` `finishScaffold`; Bun 1.5 JSC profiler support. | Correctness/security fixes. |

---

## 5. Stale Reference Sweep

Repo-wide `git grep` was executed for `@nextrush/shared`, `@nextrush/timer`, `@nextrush/controllers`, `@nextrush/decorators`, `@nextrush/multipart`, `apps/docs`, `apps/playground`, `test-final-1721840000`, `nextjs-app-14`, `nextjs-app-15`, and `openapi-basic`.

### 5.1 Actionable Stale References (Recommended Follow-Up)
| File | Line(s) | Stale Reference | Issue / Recommended Fix |
| --- | --- | --- | --- |
| `.changeset/shared-observe-ax-extraction.md` | 8, 13 | `@nextrush/shared`, `@nextrush/shared/executor` | Instructs consumers to import from a deleted package. Update to reference `@nextrush/stage/exec` and domain packages (`@nextrush/http-codec`, `@nextrush/stage-meta`, `@nextrush/schema`, `@nextrush/stage`) or supersede with deletion changeset. |
| `docs/RFC/request-data/061-opt-in-streaming-multipart.md` | 256 | `@nextrush/shared` | States `@nextrush/form-data` depends on `@nextrush/types` and `@nextrush/shared`; actual deps are `@nextrush/http-codec`, `@nextrush/stage-meta`, `@nextrush/types`. |
| `docs/RFC/framework-composition/060-ir-platform-lock.md` | 41, 127, 361, 683 | `@nextrush/shared/executor`, `packages/shared/src/executor/stage-executor.ts` | Points to deleted path; update to `packages/stage/src/stage-executor.ts` (`@nextrush/stage/exec`). |
| `docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md` | 151 | `packages/shared/src/executor/middleware-fastpaths.ts` | Points to deleted path; update to `packages/stage/src/middleware-fastpaths.ts`. |
| `.agents/skills/engineering-documentation/{README.md,SKILL.md}` & `standards/EDS-{008,009,012}-*.md` & `templates/{guide,tutorial}.md` | multiple | `apps/docs`, `apps/docs/source.config.ts` | 7 references still point to `apps/docs` after rename to `apps/website` (`9399098c`). |
| `docs/guides/migration-extension-model.md` | 133 | `packages/controllers` | States "package names and imports are unchanged — no action needed", which is superseded by the `2026-07-16` removal of `@nextrush/controllers`. |

### 5.2 Historical Records & Intentional References (No Action Required)
- **Guardrails & validators:** `scripts/validate-architecture-boundaries.ts` (`2201-2215`) and `scripts/__tests__/validate-architecture-boundaries.test.ts` (`271`, `944-999`) intentionally forbid `@nextrush/shared`.
- **Migration codemod & docs:** `packages/dev/src/codemods/consolidate-imports.ts`, `packages/dev/src/commands/codemod.ts`, `apps/website/content/docs/migrate/{breaking-changes,deprecations}.mdx`, and `apps/website/content/docs/architecture/release-handbook.mdx` intentionally reference `@nextrush/controllers` and `@nextrush/decorators` to guide migration.
- **Changelogs, ADRs, archived OpenSpec changes, and engineering journey logs:** `CHANGELOG.md`, `packages/*/CHANGELOG.md`, `docs/adr/package-governance/ADR-0046-*.md`, `openspec/changes/archive/*`, `docs/engineering/*`, and older blog posts (`apps/website/content/blog/why-nextrush-class-consolidation.mdx`) are immutable historical records.
- **Historical RFC prose:** `docs/RFC/release-process/001-hybrid-versioning.md`, `docs/RFC/runtime-adapters/041-recorded-response-model.md`, `docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md`, `docs/RFC/runtime-adapters/049-nextjs-callable-handler.md`, `docs/RFC/class-runtime/005-plugin-system.md`, and `docs/RFC/request-data/002-route-metadata.md` mention removed packages/fixtures in historical context.

---

## 6. Verification Notes & Evidence Scope

- **Verified:** Git deletion/rename/addition history via `git log --diff-filter=D|R|A`; exact commit SHAs, dates, and diff stats via `git show --stat` and `git log -1`; current workspace globs via `pnpm-workspace.yaml`; package manifests for `@nextrush/types`, `@nextrush/form-data`, and `@nextrush/testing`; stale references via repo-wide `git grep`.
- **Not run (out of scope for docs-only audit):** Package builds, test suites, runtime conformance, and npm registry deprecation status checks (manual `npm deprecate` for `@nextrush/controllers` and `@nextrush/decorators` remains an external maintainer action per `release-handbook.mdx:498`).
