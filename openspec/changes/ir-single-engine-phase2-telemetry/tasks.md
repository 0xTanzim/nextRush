# Tasks: Unified Core Telemetry Envelope, Pre-Compilation Telemetry IR Pass & Legacy Telemetry Compiler Deletion (`ir-single-engine-phase2-telemetry`)

> **Multi-Agent Execution References:**
> - **Constitution:** [AGENTS.md](../../../AGENTS.md)
> - **Proposal:** [proposal.md](./proposal.md) | **Design:** [design.md](./design.md)
> - **Hard Non-Negotiable Rules:**
>   1. **Test-First (`RED -> GREEN -> REFACTOR -> ATTACK`):** Every bug fix and behavior change MUST observe a failing RED test BEFORE editing production code, then turn GREEN, then pass adversarial mutation ATTACK checks.
>   2. **Behavior-First Test Naming (Zero Phase, Commit, Wave, or Ticket IDs):** Name EVERY new or reconciled test file, `describe(...)`, and `it(...)` block strictly after the durable domain behavior, invariant, contract, or defect (e.g., `telemetry-dispatch-envelope.test.ts` / `'records 504 on handler timeout without double-finalizing when the handler resolves late'`), NEVER after `Phase 2`, `Commit 1`, `Wave 2`, `P2-T3`, `CO-6`, or `RFC-058`.
>   3. **Bisect-Safe Commits:** Every commit MUST independently pass `pnpm build && pnpm verify`. Keep local unstaged [openspec/config.yaml](../../config.yaml) untouched. Do NOT push upstream until all local gates, CodeQL, and independent exact-`HEAD` reviews pass and the maintainer approves push.

## 1. Standalone Hygiene Prerequisite — Changeset Baseline Fix

- [x] 1.1 Remove the unpublished private `@nextrush/adapter-conformance` frontmatter entry from `.changeset/per-package-lint.md` in its own standalone chore commit so release metadata baselines stay clean across all subsequent commits.
  - **Completion evidence:** `pnpm validate:changeset-baselines` exits `0` cleanly on HEAD before feature work begins.

## 2. Additive Leaf Contracts, Live Trace-Correlation Fixes, Read-Only Next.js Dev Probe & Sentinel Exemplar Guard

- [x] 2.1 Write failing RED integration tests (using behavior-first naming) BEFORE modifying production code:
  - In `packages/errors/src/__tests__/trace-context-correlation.test.ts` (planned) and `packages/middleware/logger/src/__tests__/e3-telemetry-redaction.test.ts`: real non-mocked `createApp` + `createTelemetry()` tests proving (a) sampled `ratio: 1` requests populate error-envelope `traceId` and logger `trace_id` with the active W3C trace ID without mock symbol injection, and (b) unsampled `ratio: 0` requests NEVER emit `'00000000000000000000000000000000'`.
  - In `packages/adapters/nextjs/src/__tests__/mount-mismatch-diagnostics.test.ts` (planned): dev-mode `404` on `/api/items` against a telemetry-observed app mounting `GET /items` asserts `onRequestStart`/`onRequestEnd` run **once** and `/items` handler executes **zero** times.
  - In `packages/telemetry/src/__tests__/sentinel-exemplar-integrity.test.ts` (planned): tail-promoted unsampled slow/error request records metric count/latency WITHOUT storing an all-zero `'00000000000000000000000000000000'` exemplar.
  - **Completion evidence:** Observed RED failures on each new test against current `origin/main` (`f066f4b3`).

- [x] 2.2 Implement additive leaf contracts and live bug fixes (bisect-green, zero legacy deletion yet):
  - `packages/types/src/{telemetry.ts,http.ts,app-ir.ts,index.ts}`: export `TELEMETRY_CARRIER_KEY`, `RAW_ABORTED_KEY`, `RAW_SIGNAL_KEY`, `RAW_CLOSE_TARGET_KEY`, `INGRESS_TIME_KEY`, `methodToId()`, `GlobalStackStages`, `TelemetryEnvelopeHooks`, `TelemetryCarrier`, and additive `TelemetryIRPassResult` (verifying `0 B` growth on `di-leaf`). Update `@nextrush/types` public-surface tests and re-export `methodToId` in `@nextrush/router`.
  - `packages/errors/src/trace-context.ts` and `packages/middleware/logger/src/index.ts`: read `TELEMETRY_CARRIER_KEY` (`carrier.token?.traceCtx`) alongside existing keys, explicitly skipping `'00000000000000000000000000000000'`.
  - `packages/adapters/nextjs/src/index.ts`: replace synthetic `await engine(probeRequest)` in `diagnoseIfMismatched` with read-only `resolvedApp.compile().matcher?.match('GET', split.stripped) !== null`.
  - `packages/telemetry/src/core/telemetry.ts`: guard `bank.record` (`L670-674`) against recording sentinel all-zero `traceId` exemplars; bind options-closed additive `applyTelemetryIRPass` (capturing `childStageSpansMode`, `serverTiming`, `runInContext`, `isSampled`) onto `observer[TELEMETRY_IR_PASS_KEY]` while retaining the existing legacy compiler for this commit so every test remains green.
  - **Completion evidence:** All new RED tests turn GREEN; `pnpm build && pnpm verify && pnpm validate:bundle-size && pnpm validate:package-exports` pass; clean commit staged with explicit paths only.

## 3. Atomic Single-Engine Telemetry Cutover, Structural Runner Finalization & Legacy Compiler Deletion

- [x] 3.1 Write failing RED core, telemetry, Node, and Web runner test suites (behavior-first naming, zero workflow/ticket IDs) BEFORE cutting over:
  - `packages/core/src/__tests__/telemetry-dispatch-envelope.test.ts` (planned): covers (a) bare custom `{ onRequestStart, onRequestEnd }` observer (verifying exact 1x start/end without IR pass), (b) minimal observer missing `onRequestStart`/`onRequestEnd` (safe pass-through), (c) pre-boot `setTelemetryObserver()` swap (full telemetry -> bare custom -> full telemetry, zero stale state), (d) unbaked custom router + telemetry, (e) 2-phase `compileApp()` producing distinct `modelHash` for `trace: false` vs traced routes and `inspectCompiledIR()` clearing `'HAS_TELEMETRY'` on `trace: false` while preserving app-level `hasTelemetry: true`, (f) throwing `observer.onRequestEnd` propagating error while detaching carrier/listeners in `finally`.
  - `packages/telemetry/src/__tests__/compiled-route-telemetry-parity.test.ts` (planned): covers (a) interleaved auth guard `401` short-circuit NEVER calling `onRouteMatched` for `/admin/*`, (b) `trace: false` recording Tier-1 `onRouteMatched` metrics with zero child stage spans, (c) `autoHead` (`HEAD` method ID `5`) and `ALL` (`POST` method ID `1`), (d) `childStageSpans: 'none'` emitting zero child spans, (e) shared middleware at two positions preserving distinct `MIDDLEWARE_NAME_KEY` and `RESOLVED_PROMISE` sentinel, (f) strictly-scoped `tel.middleware()` elision preserving 2nd telemetry instances, router-level `use()`, standalone middleware, and `Server-Timing`, (g) `@nextrush/class` controller routes emitting zero duplicate handler spans while preserving DI service CLS parent trace IDs.
  - `packages/adapters/node/src/__tests__/node-telemetry-settlement.test.ts` (planned) & `packages/runtime/src/__tests__/web-runner-telemetry-settlement.test.ts` (planned): live real-HTTP Node + Web runner tests covering timeout `504` (while `ctx.status === 200`) racing late handler resolve/reject + 20 concurrent fast requests (asserting exact 1x `onRequestEnd(504)`, zero carrier corruption), `ctx.throw(404)` -> `404`, custom `setErrorHandler(422)` -> `422`, hung async `setErrorHandler` -> `504`, `options.fetch.onError` -> `418`, throwing formatter -> `500`, client TCP destroy mid-error-handler, sampled client abort `499` with `process.getActiveResourcesInfo()` 0-leak check, sampled & unsampled SSE/NDJSON `claimOwnership()` streaming ownership, Node load-shedding `503` emitting zero orphan `onRequestEnd`, and `app.fetch` `INGRESS_TIME_KEY` stamping.
  - **Completion evidence:** Observed RED failures against current codebase across core, telemetry, Node, and runtime suites.

- [x] 3.2 Implement the atomic single-engine telemetry cutover, runner finalization, and legacy compiler deletion (bisect-green end-to-end):
  - `packages/core/src/compiler/telemetry-envelope.ts` (new): single core-owned `createTelemetryEnvelope()` with pooled `TelemetryCarrierImpl` (`BRIDGE_POOL`, cap 64), `finalized`/`owned`/`abortedInFlight` state machine (NEVER pooling from async `onAbort`/`onDeadline` while handler/stream is live), `try/finally` cleanup around `onRequestEnd`, `RAW_*` disconnect precedence (sampled-only), bare-observer `sampled` default (`hooks.isSampled?.(token) ?? token?.traceCtx?.sampled ?? true`), and CLS `runInContext`.
  - `packages/core/src/compiler/compile-app.ts`: split into Phases A/B/C; resolve `MIDDLEWARE_NAME_KEY` in `toStageIR()` & `metadata.trace` label; run options-closed `TELEMETRY_IR_PASS_KEY` BEFORE materializing `modelHash`, `executionTier`, `matcher`, `fallbackExec`, `overflowExecutors`, `slotsById`, and `CompiledDispatchPlan`; keep app-global `!hasTelemetry` on `directHandlerOnly`; attach post-guard `onRouteMatched` preamble onto `baseSlotExec` ONLY using runtime `methodToId(ctx.method)`; wrap `dispatchRaw`, `dispatchTracked`, AND unbaked `legacyRaw` with `createTelemetryEnvelope()`; expose `finalizeTelemetry(ctx, statusCode, error?)` on `CompiledApp` and `Application`.
  - `packages/core/src/{application.ts,application-pipeline.ts,ax/compiled-ir.ts}`: delete `TELEMETRY_COMPILER_KEY`, `_telemetryCompiler`, `TelemetryCompilerFn`, and `application.ts:562-564` bypass; fix `describeDeoptReasons` in `compiled-ir.ts:40` to check `(caps & RouteCaps.HAS_TELEMETRY) !== 0` only.
  - `packages/runtime/src/{boot-gate.ts,web-runner.ts,universal-runner.ts}` and `packages/adapters/node/src/adapter.ts`: add structural optional `finalizeTelemetry?` on `BootableApp`/`WebRunnerApp` (zero `@nextrush/core` import); wire exact `Response.status` / Node status finalization across `onDeadline`/`onNodeTimeout` (`504`), `handleDispatchError`/`handleError` (`404`/`422`/`418`/`500`), `finishFormatted`/`failFormatted`, and sync-throw catches; stamp `INGRESS_TIME_KEY` in `universal-runner.ts`.
  - `packages/telemetry/src/core/{ir-pass.ts,telemetry.ts}` and `packages/router/src/route-id.ts`: implement per-`StageIR`-occurrence wrapping (`{ ...stage, fn }` + handler-specific wrapper preserving return values & `RESOLVED_PROMISE`, skipping `trace: false`, `[CLASS_OBSERVED_KEY]`, `childStageSpans === 'none'`, and strictly-scoped global self-`tel.middleware()`). **DELETE** `compileInstrumentedApplicationCallback`, `compileInstrumentedStack`, `createFunctionalRouteDispatcher`, `instrumentStack`, `settleTelemetryError`, `CoreCompilerHelpers`, and `UNSAMPLE_CARRIER_MAP` (also dropping dead `UNSAMPLE_CARRIER_MAP` reads in `telemetry.ts` and `route-id.ts`, and centralizing symbol imports from `@nextrush/types`).
  - Reconcile all affected existing tests (`coverage-boost.test.ts`, `s2-wave2-telemetry-hotpath.test.ts`, `m2-concurrency-security.test.ts`, `m4-guard-stream-route.test.ts`, `application-dispatch-parity.test.ts`, `compiler-properties.fuzz.test.ts`), renaming any touched phase/wave test descriptions to durable behavior-first names.
  - **Completion evidence:** All new & existing tests turn GREEN; **ATTACK mutation verification** proving temporarily (a) removing the `baseSlotExec` `onRouteMatched` preamble, (b) skipping `finalizeTelemetry` on `onDeadline` `504`, or (c) returning the carrier to `BRIDGE_POOL` inside `onDeadline` causes tests to fail RED, then restoring GREEN; `pnpm build && pnpm verify` exits `0`.

## 4. Seeded Property Fuzzing, Parameterized Telemetry Allocation Probe & Changeset

- [x] 4.1 Add seeded `fast-check` property fuzz tests (behavior-first naming) attacking mixed route tables (static, param, constrained, wildcard, `autoHead`, `ALL`, interleaved auth guards, `trace: false`, shared middleware, sync/async throws, timeouts, and aborts) asserting exact 1x `onRequestEnd` status parity and zero `onRouteMatched` leaks on blocked guards.
  - **Completion evidence:** Seeded `fast-check` suite passes cleanly under `pnpm --filter @nextrush/core test` and `pnpm --filter @nextrush/telemetry test`.

- [x] 4.2 Add parameterized Node + Bun telemetry allocation & overhead probe script (`createTelemetry({ serviceName: 'bench', sampling: { ratio } })` across `off`, `ratio: 0.01`, `ratio: 1.0`) and add `.changeset/ir-single-engine-phase2-telemetry.md` covering all touched published packages (`@nextrush/types`, `@nextrush/core`, `@nextrush/telemetry`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/adapter-node`, `@nextrush/adapter-nextjs`, `@nextrush/errors`, `@nextrush/logger`).
  - **Completion evidence:** `pnpm validate:changeset-baselines` exits `0`; allocation probe runs cleanly on Node & Bun.

## 5. Full Workspace, All-Runtime Conformance & Local CodeQL Verification

- [x] 5.1 Execute the full monorepo quality, export, security-hygiene, bundle-size, hot-path, doc-link, doc-sync, changeset, and observability/class verification matrix:
  - `pnpm build && pnpm verify && pnpm validate:package-exports && pnpm validate:hot-path-fences && pnpm validate:bundle-size && pnpm validate:security-hygiene && pnpm validate:doc-links && pnpm validate:changeset-baselines && bun scripts/sync-docs.ts --check && openspec validate --specs`
  - Focused suites: `@nextrush/types`, `@nextrush/core`, `@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/class`, `@nextrush/stream`, `@nextrush/errors`, `@nextrush/logger`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/adapter-node`, `@nextrush/adapter-nextjs`, `@nextrush/adapter-serverless`.
  - **Completion evidence:** Every command exits `0` with exact pass/fail/skip counts and net LOC / bundle deltas recorded.

- [x] 5.2 Execute all 4 real-runtime conformance suites fresh (Node `@nextrush/adapter-conformance`, Bun `bun-runner`, Deno `deno-runner`, Cloudflare `workerd-runner`) plus local `pnpm security:codeql` (`javascript-security-extended`).
  - **Completion evidence:** All 4 runtime conformance runners exit `0` and `pnpm security:codeql` reports **`0` alerts** across JS/TS and Actions.
  - Observed: Node vitest 772/772; Bun real-runner 101/101; Deno real-runner 93/93 (incl. #54 after unsampled carrier attach); workerd 25/25; `pnpm security:codeql` → `PASS: 0 alerts`.

## 6. Honest Performance & Allocation Verification + Independent Final Review

- [ ] 6.1 Run fast parity + dev-check + telemetry allocation comparison + bounded local X-Ray check (honest tiering, zero invented claims):
  - Parity: `node apps/benchmark/scripts/validate-parity.js` and `node apps/benchmark/scripts/validate-parity.js raw-bun nextrush-bun`.
  - Guardrails: `pnpm bench:dev:node && pnpm bench:dev:bun`.
  - Telemetry-ON allocation probe (`off`, `ratio: 0.01`, `ratio: 1.0`) comparing `origin/main` (`f066f4b3`) vs Phase 2 on Node & Bun (empirically measuring the `-1 WeakMap / -1 object` unsampled reduction).
  - Telemetry-OFF bounded local dev X-Ray (`node apps/benchmark/scripts/xray.mjs --rt <node|bun> --server <relpath> --passes 1,2 --warmup 5s --duration 10s --diag-duration 6s --json`, automatic pinning, `70%` saturation check, `0` errors), reported honestly as **`SMOKE_ONLY`**. If any cell regresses beyond measured A/A spread, escalate that cell to `node apps/benchmark/scripts/perf-loop.mjs init/evaluate --entry serve-nextrush --pairs 5` or `30s` `VERDICT_ELIGIBLE` X-Ray. Label Deno & `workerd` throughput `UNMEASURED`.
  - **Completion evidence:** Recorded exact commands, runtime versions, wall-clock, saturation (`0` runs `>= 70%`), `0` errors, and measured allocation/throughput deltas.

- [ ] 6.2 Perform final exact-`HEAD` independent verification and clean handoff without pushing upstream:
  - Inspect full `git diff origin/main..HEAD` verifying: zero non-mandatory `//` comments added in owned code, zero workflow/ticket IDs (`Phase`, `Commit`, `Wave`, `P2-T*`, `CO-*`) in any new/touched test names, zero leaked internal IDs, `openspec/config.yaml` untouched, and exact net LOC count verified.
  - Run fresh-context independent `se-validator`, `se-security-reviewer`, and `se-contract-checker` reviews on exact final `HEAD` (zero unreviewed edits after final review).
  - Stop before `git push` and present the evidence-labeled completion report to the maintainer for explicit push approval.
  - **Completion evidence:** Independent `PASS` verdicts from all 3 reviewers on exact final `HEAD` + `0` CodeQL alerts.
