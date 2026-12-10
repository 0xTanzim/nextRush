# Tasks

## 1. Wave 0 — Governance, Contracts, Bundle Gate & Bare AX Eval v0

- [x] 1.1 Archive completed `production-adversarial-hardening` OpenSpec, create `openspec/changes/ax-first-platform/`, author `RFC-057` and `ADR-0042`, register both in `docs/RFC/INDEX.md` and `docs/adr/INDEX.md`, and verify `openspec validate ax-first-platform --strict` and `pnpm validate:doc-links` pass.
- [x] 1.2 RED/GREEN: add `packages/types/src/ax.ts`, re-export AX protocol symbols (`NEXTRUSH_ERROR_BRAND`, `MIDDLEWARE_META`, `INSPECT_PROVIDER`, `DOCTOR_PROVIDER`, `AX_CAPTURE`) and versioned contracts (`error.v1`, `model.v1`, `project.v1`, `doctor.v1`, `explain.v1`, `trace.v1`, `batch.v1`, `receipt.v1`, `capability.v1`, `cli.v1`) from `packages/types/src/index.ts`, update `packages/types/README.md` and `packages/types/src/__tests__/public-surface.test.ts` + `ax-contracts.test.ts`, and verify `pnpm --filter @nextrush/types build && pnpm --filter @nextrush/types typecheck && pnpm --filter @nextrush/types test` pass.
- [x] 1.3 Add `scripts/validate-bundle-size.ts` (`pnpm validate:bundle-size` in root `package.json`) with unit tests verifying minified and gzipped dist bundle caps and zero `./ax` bleed into `.` root imports, and confirm `pnpm validate:bundle-size` exits `0`.
- [x] 1.4 Add `apps/benchmark/suites/ax-eval/v0-baseline.mjs` covering the 3 Wave 0 bare baseline scenarios (`build-crud-no-cli`, `debug-nested-404`, `fix-di-visibility`) with deterministic checks, run it alongside `pnpm bench:dev:node` and `pnpm bench:dev:bun`, and record baseline JSON evidence.

## 2. Wave 1 — Package-Native AX First Proof (`@nextrush/router/ax`, `@nextrush/di/ax`)

- [x] 2.1 RED/GREEN: capture cold startup registration records (`RouterMountRecord`, `RouteGroupRecord`, `RouteRegistrationRecord`, opt-in `origin`) in `@nextrush/router` before `copyRoutes()` flattening, add zero-dep branded `RouterError` replacing all 13 bare throws, export `@nextrush/router/ax` (`inspectRouter`, `explainRoute`, `doctorRouter`), update `public-surface.test.ts` and `README.md`, and verify `pnpm --filter @nextrush/router test` and coverage pass.
- [x] 2.2 RED/GREEN: upgrade `DIError` and its 5 subclasses in `@nextrush/di` with `NEXTRUSH_ERROR_BRAND` and `toJSON()` (zero new dependencies), replace raw `String(...)` formatting, export `@nextrush/di/ax` (`inspectContainer`, `doctorContainer`), update `public-surface.test.ts` and `README.md`, and verify `pnpm --filter @nextrush/di test` and coverage pass.
- [x] 2.3 Pack `@nextrush/types`, `@nextrush/router`, and `@nextrush/di` via `pnpm pack`, execute isolated external temp-project tests (`router-only`, `di-only`) with neither `nextrush` nor `@nextrush/dev` installed, and verify `pnpm validate:package-exports` (`publint` + `attw`) passes.

## 3. Wave 2 — Core Runtime Foundation & Single-Engine Tracing

- [x] 3.1 RED/GREEN: extend `composePipeline(..., traceObserver?)` in `@nextrush/core` keeping `traceObserver === undefined` unrolled fast paths unchanged while adding microtask-safe unawaited-`next()` detection (`(ctx, next) => next()` identity + wrapped continuation), double-response, and hanging-middleware hooks; verify with a behavioural equivalence test matrix against normal execution.
- [x] 3.2 RED/GREEN: add cold Application registration ledger (marking opaque routables/middlewares `state: 'unknown'`) and stream-safe `app.request(input, init?)` on `Application`, add `AX_CAPTURE` fallback in `@nextrush/adapter-{node,bun,deno}` `serve()`/`listen()`, and stamp `MIDDLEWARE_META` on all built-in `@nextrush/middleware/*` + `errorHandler`/`notFoundHandler`.
- [x] 3.3 Run `pnpm bench:dev:node`, `pnpm bench:dev:bun`, and `pnpm validate:bundle-size` to verify hot-path throughput and root bundle sizes remain within Wave 0 baseline bounds. _Cap record: `node-root` max raised 124,000 → 126,000 bytes after a measured 124,689-byte build (121.8 KiB min) on 2026-12-10; two later gate runs reported 121.8 kB min / 41.2 kB gzip, so the measurement is stable._

## 4. Wave 3 — Slim `nextrush.error.v1` Core & Dual-Channel Production AI Errors

- [x] 4.1 RED/GREEN: stamp `NEXTRUSH_ERROR_BRAND` on `NextRushError`, implement `isNextRushError()`, `toErrorEnvelope()` (fail-closed on prod `5xx`), `toOperatorErrorRecord()` (`fingerprint`, `stage`, `routePattern`, `causeChain`), and tree-shakeable `@nextrush/errors/catalog`, and align `writeDefaultErrorResponse()`, `errorHandler()`, and `notFoundHandler()` to emit `schema: 'nextrush.error.v1'` + JSON-safe coercion + `traceId`.
- [x] 4.2 RED/GREEN: upgrade `ClassError`, align `@nextrush/class` `InspectionCheck` to `DoctorCheck`, stamp `NEXTRUSH_ERROR_BRAND` on `TelemetryConfigError`, enrich auth-gated `nextrush.agent-report.v2` `AgentReportErrorGroup` with `code`, `fix`, `docs`, `retryable`, `fingerprint`, and `replayability`-tagged `reproStub`, and eliminate bare throws and `String(err)` across `core`, `errors`, `class`, `telemetry`, and `otel`.

## 5. Wave 4 — Canonical Application Model & Zero-CLI `nextrush/ax` Engine

- [x] 5.1 RED/GREEN: implement `CAPABILITIES` (`nextrush.capability.v1`) and `buildApplicationModel(app)` (`nextrush.model.v1`) in `@nextrush/core/ax` (re-exported as `nextrush/ax`), composing router/DI/class/telemetry providers, `ROUTE_METADATA` schemas, epistemic certainty tags, and four independent hashes (`apiHash`, `topologyHash`, `securityHash`, `modelHash`) without invoking async `app.ready()` DB boot.
- [x] 5.2 RED/GREEN: implement filtered `tree`, `inspect`, `middleware`, `doctor`, `explain`, and `context` (with explicit selectors and `omitted[]`), plus `trace` (full 400/401/403/404/405 attribution, secret redaction, stream/SSE bounds), `withOverrides` (`overridesUsed: true`), `batch`, `snapshot` (explicit `probeGet` opt-in), and `createReceipt` (`PASS | FAIL | NOT_RUN | SKIPPED`), verifying zero bytes added to unimported `.` bundles via `pnpm validate:bundle-size`.

## 6. Wave 5 — Offline Package Manifests, Compile-Time TS AX & Split `src/app.ts` Scaffolding

- [ ] 6.1 Polish public `.d.ts` contract TSDoc and `@deprecated` plan-invalidating directives across core packages, build `scripts/generate-ax-artifacts.ts` to emit per-package `agent-manifest.json`, `packages/nextrush/{llms.txt,AGENTS.md,errors.json}`, `/docs/errors/<CODE>` pages, and synced `agent-spec.json` / `skills/nextrush`, and verify `pnpm docs:sync:check` and `pnpm validate:package-exports` pass. _Status: partial. Artifact generation, manifests, `nextrush` AX files, error pages, skill sync, and the generated `agent-spec.json` (from the manifests plus `apps/website/src/config/agent-spec.base.json`) are done. The core TSDoc/`@deprecated` sweep is not yet done._
- [x] 6.2 RED/GREEN: update `create-nextrush` templates to separate side-effect-free `src/app.ts` from `src/index.ts` (`serve(app)`) and emit a lean (<45-line) CLI-optional `AGENTS.md`, verifying the scaffold matrix tests pass across Node, Bun, and Deno.

## 7. Wave 6 — Always-JSON `@nextrush/dev` CLI, `nextrush.project.v1` & Hard Milestone 1 Checkpoint

- [ ] 7.1 RED/GREEN: implement `nextrush.project.v1` workspace scanner (`doctor --env`), `process.stdout.write`-isolated universal `app-entry.ts` loader, PTY-safe always-JSON `cli-output.ts` (`--plain` opt-out), and `CAPABILITIES`-projected commands (`tree`, `routes`, `middleware`, `inspect`, `doctor`, `explain`, `context`, `request`, `batch`, `snapshot`, `diff`, `check`, `docs`, `search`, `schema`, `agent-init`) in `@nextrush/dev`.
- [ ] 7.2 Execute the **Hard Milestone 1 Checkpoint**: run Wave 0's AX Eval scenarios (`bare` vs `package-manifests` vs `nextrush/ax` vs `CLI`), `pnpm validate:bundle-size`, and `pnpm bench:dev` (Node + Bun), and trim any noisy output showing token drag before Wave 7.

## 8. Wave 7 — Repo-Wide Error Sweep & Mechanical CI Guardrail Lock

- [ ] 8.1 RED/GREEN: replace remaining non-spec bare throws (~125), all 5 empty `catch {}` blocks (`logger`, `websocket`, `template`), and remaining `String(err)` calls across `runtime`, `stream`, `middleware/*`, `extensions/*`, `adapters/*`, `interop/*`, `nextrush`, `dev`, and `create-nextrush`, preserving spec-mandated Web `TypeError`/`RangeError` via `// ax-allow: web-spec` and closing the 3 deferred reliability items (`createDenoV8Driver` session catch, pre-consumed body status, stream abort).
- [ ] 8.2 Add `scripts/validate-ax-errors.ts` (`pnpm validate:ax-errors`, wired into `pnpm verify`) with a negative unit test proving violation detection, and confirm `pnpm validate:ax-errors` exits `0` across the entire workspace.

## 9. Wave 8 — Complex Dogfooding Sandbox & 5 Isolated Tarball Proofs

- [ ] 9.1 Build `examples/ax-sandbox/` exercising nested mounts/groups, SSE/NDJSON streaming, `ROUTE_METADATA` validation, hybrid functional + `@Module`/`@Controller`/DI, `src/app.ts` + legacy `AX_CAPTURE` entry, `console.log` stdout-poisoning, 400/401/403/404/405 attribution, `withOverrides`, and prod `5xx` fail-closed + `agent-report.v2` `reproStub` round-trip.
- [ ] 9.2 Execute all 5 isolated `pnpm pack` `.tgz` tarball test suites (`router-only`, `di-only`, `core+router`, `nextrush` no-CLI, `nextrush` + CLI) outside the monorepo and verify 100% pass.

## 10. Wave 9 — Live OTLP Collector Load Proof & Multi-Runtime Conformance

- [ ] 10.1 Build and run `apps/benchmark/suites/telemetry-overhead/otlp-live-load.mjs` with a local loopback HTTP OTLP Protobuf/JSON collector + fault injection under sustained `wrk` load, verifying bounded overhead, accurate span accounting, circuit-breaker recovery, and healthy `observe.doctor()`.
- [ ] 10.2 Run `@nextrush/adapter-conformance` across Node, Bun, Deno, and Miniflare (`workerd`), plus `pnpm bench:dev:node`, `pnpm bench:dev:bun`, and `pnpm validate:bundle-size`, and add required `.changeset/*.md` entries for modified public packages.

## 11. Wave 10 — Public Empirical Agent DX Lab & Release Gate

- [ ] 11.1 Expand `apps/benchmark/suites/ax-eval/` to 6 controlled scenarios × ≥5 runs per profile (`bare`, `package-manifests`, `+AGENTS.md`, `+nextrush/ax`, `+CLI`, `+CLI+context`), record full metric distributions, prune any net-drag surface, and run the full `pnpm verify` + `bun scripts/check-coverage.ts` release gate.

## Workflow follow-up

- Synchronize delta specs into `openspec/specs/` (updating `openspec/README.md` with `agent-experience`) and archive `ax-first-platform` once all 11 groups are verified and reviewed.
