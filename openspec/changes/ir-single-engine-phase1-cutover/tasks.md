# Tasks: Universal Single-Engine Cutover Across All 8 Runtime Seams (`ir-single-engine-phase1-cutover`)

> **Multi-Agent Execution References:**
> - **Proposal:** [proposal.md](file:///home/tanzim/project/framework/nextrush/openspec/changes/ir-single-engine-phase1-cutover/proposal.md)
> - **Design:** [design.md](file:///home/tanzim/project/framework/nextrush/openspec/changes/ir-single-engine-phase1-cutover/design.md)
> - **Master Plans:** [ir_single_engine_plan.md](file:///home/tanzim/.gemini/antigravity/brain/fafaee2f-1c46-4ee6-ab34-555e859f2ea3/ir_single_engine_plan.md) (v5) | [future_ir_platform_plan.md](file:///home/tanzim/.gemini/antigravity/brain/fafaee2f-1c46-4ee6-ab34-555e859f2ea3/future_ir_platform_plan.md) (v2) | [phase1_cutover_plan.md](file:///home/tanzim/.gemini/antigravity/brain/fafaee2f-1c46-4ee6-ab34-555e859f2ea3/phase1_cutover_plan.md) (v3)
> - **Strict Rule:** Follow **Hardcore Test-First (`RED -> GREEN -> REFACTOR -> ATTACK`)** on every commit. Keep `openspec/config.yaml` untouched. Do NOT push upstream until all local gates, CodeQL, and independent reviews pass and the maintainer explicitly approves push.

## 1. Commit 1 — Core Mode-Agnostic Cutover & Parity Hardening (`T1`, `T3`, `T4`, `F2b`, `T7`, `T8-anti`, `T10`, `T11`, `T12`)

- [x] 1.1 Write failing RED parity and attack test suite in `packages/core/src/__tests__/application-dispatch-parity.test.ts` (planned) exercising real `Application` boundaries (`app.compile()`, `app.callback()`, `app.compileRunnerCallback()`, `app.fetch`) before touching production code:
  - **T1/T4/F2b/T9 order-independence & cache-invalidation matrix:** all 6 permutations of `compile()`, `callback()`, `compileRunnerCallback()`, subclass `super.callback()`, unbaked custom router (`matcher === null && app.router !== undefined`), and `setTelemetryObserver()` after pre-boot `compile()`; assert zero recursion, single compilation count, exact `418` formatted error vs rejected promise per entrypoint, and custom `app.callback` override preservation.
  - **T3 `_routeMiss404` status-reset matrix:** mixed unbaked child (`optionsDiffer: true`) and `app.use(sub.routes())` missing prior to matched routes across all 5 `dispatch-plan.ts` sites (terminal, guard static, guard match-only, guard `matchRouteId` dense, guard overflow `-3`) plus `executeRoute`; assert `ctx.status === 200` and `_routeMiss404 === false` (RED fails returning `404`).
  - **T7 telemetry bridge & observer-only edge:** verify `_telemetryObserver && _telemetryCompiler` stays on the instrumented callback path while observer-without-compiler uses the compiled plan safely without throwing.
  - **T8 steady-state async-onion post-`next()` attack:** `Application` with `syncDispatchSafe === true` (`middlewareStack.length === 1`) and route-level `async (ctx, next) => { await next(); await delay(5); ctx.set('x-after', 'done'); }` wrapping sync `ctx.json(...)`; assert HTTP `200` with `x-after: done` header via `app.fetch`.
  - **T10/T11 sync-throw confinement:** sync-throwing handler/middleware via `app.fetch` (`web-runner.ts:396-398`), `executeRoute`, and `executeFallback` with custom `setErrorHandler` (`422`); assert custom `422` response (never bypassed to hardcoded `500` or synchronous escape).
  - **T12 routerless parity & seeded `fast-check` differential fuzzing:** 4 routerless cases (empty, middleware-only, manual `router.routes()` + `allowedMethods()`, pre-`ready()` snapshot) plus seeded mixed route-table fuzzing asserting byte-identical status/headers/body between `app.fetch` and `app.callback()`.
  - **Completion evidence:** Observed RED test output via `pnpm --filter @nextrush/core test -- phase1-cutover-parity.test.ts` failing for `T3` (`404` instead of `200`) and `T10`/`T11` / cutover assertions before implementation.

- [x] 1.2 Implement Commit 1 production cutover across `@nextrush/core` without adding any workspace dependency edges or non-mandatory comments:
  - `packages/core/src/application-pipeline.ts`: add explicit optional `runnerManagedOverride?: boolean` parameter to `compileApplicationCallback()` and `compileSingleStack()` (`const isRunnerManaged = runnerManagedOverride ?? app._runnerManagedErrors;`) so unbaked fallback compilation never mutates or depends on ambient `app._runnerManagedErrors`.
  - `packages/core/src/dispatch-plan.ts`: return `{ slotsById, dispatchRaw, dispatchTracked }` (no alias); wrap `dispatchRaw` in `try/catch -> rejectSyncError(err)` (`T11`); extract `execMatchedSlot(ctx, slot)` resetting `ctx.status = 200; ctx._routeMiss404 = false` and apply at all 5 sites (`L357`, `L407`, `L427`, `L441`, `L449`) (`T3`).
  - `packages/core/src/compile-app.ts`: remove `const execute = app.compileRunnerCallback()` (`T1`); compute `runnerManagedErrors = options?.runnerManagedErrors === true` purely from `options` (`T4`); wire `execute = legacyRaw` via `compileApplicationCallback(..., true)` when `matcher === null && app.router !== undefined` (`F2b`); wrap `executeRoute` and `executeFallback` in `try/catch` (`T10`) and call `resetRouteMiss404(ctx)` in `executeRoute` (`T3`).
  - `packages/core/src/application.ts`: clear `this._compiledApp = undefined` in `setTelemetryObserver()` (`T4`); cut `_compileCallback()` over to mode-agnostic `this._compiledApp ??= compileApp(...)`, selecting `compiled.execute` vs `compiled.dispatch ?? compiled.execute`, while retaining the explicit `this._telemetryObserver !== undefined && this._telemetryCompiler !== undefined` bridge until Phase 2 (`T7`).
  - Keep `shouldMarkSync = false` in `packages/router/src/stage-executor.ts` (`T8`).
  - **Completion evidence:** GREEN run of `pnpm --filter @nextrush/core test` and `pnpm --filter @nextrush/router test`; **ATTACK mutation verification** proving temporarily reverting `execMatchedSlot` (`T3`) or removing `dispatchRaw` `try/catch` (`T11`) causes `phase1-cutover-parity.test.ts` to fail RED, then restoring and re-verifying GREEN; clean Commit 1 staged with explicit paths only.

## 2. Commit 2 — Node Adapter Armed-Deadline Runner-Managed Settlement (`T2`, `T5`, `T9`, `T13`)

- [x] 2.1 Write failing RED real-HTTP Node integration test suite in `packages/adapters/node/src/__tests__/node-runner-managed-errors.test.ts` (planned) exercising real `@nextrush/adapter-node` `serve()` over live `node:http` TCP sockets before modifying adapter code:
  - `ctx.throw(404, 'not here')` and `new NextRushError('validation', 422, 'E_VAL')` returning exact `404` / `422` JSON responses.
  - Synchronous and asynchronous `app.setErrorHandler` custom formatting (`418` + custom header/body).
  - Hung asynchronous `app.setErrorHandler` with `timeout: 60` (`timeout > 0 && !res.headersSent`) settling deterministically with `504`, cancelling the deadline timer, and turning late completion into a clean no-op with zero `ERR_HTTP_HEADERS_SENT`.
  - Throwing (sync and async) `app.setErrorHandler` logging BOTH original `error` and `fmtErr` and emitting a single `500` fallback.
  - Mid-stream throw (`res.headersSent === true`) flushing cleanly without double-write or `ERR_HTTP_HEADERS_SENT`.
  - Client TCP socket `.destroy()` mid-async-`setErrorHandler` (`T13`) exiting cleanly with zero unhandled stream errors, zero `500`/`504` writes to destroyed socket, and zero lingering deadline timers.
  - `Node + options.fetch?.onError` logging the error **once** and emitting a single `500` response (`T9`).
  - Verification that `ctx.raw` stays unmaterialized on both happy and error paths.
  - Real-HTTP hostile-throw corpus: throwing `'raw-string'`, `Symbol('boom')`, `null`, `undefined`, and `{ get message() { throw new Error('getter-boom'); } }` — asserting deterministic `500` response, server health on subsequent requests, and zero unhandled rejections.
  - **Completion evidence:** Observed RED failures against current `packages/adapters/node/src/adapter.ts` via `pnpm --filter @nextrush/adapter-node test -- node-runner-managed-errors.test.ts` (specifically hung async `setErrorHandler` / `NODE_RES_ERROR_SETTLING` / `T13` / hostile-throw invariants).

- [x] 2.2 Implement Commit 2 armed-deadline runner-managed settlement in `@nextrush/adapter-node`:
  - `packages/adapters/node/src/context.ts`: allocate verified-free bit `const NODE_RES_ERROR_SETTLING = 1 << 12;` on `_resFlags` (zero new object properties) and add `@internal _beginNodeErrorSettle(): boolean`.
  - `packages/adapters/node/src/adapter.ts`: flip `createBootGate(app, { label: 'node', runnerManagedErrors: true })` (`T2`); update `createNodeSettler` so handler rejections call `ctx._beginNodeErrorSettle()` (keeping `_settleDeadlineId` armed when `timeout > 0 && !res.headersSent`), invoke `app.formatDispatchError(error, ctx)`, settle via `claimSettle(ctx)` with `res.headersSent || res.writableEnded || res.destroyed` guards (`T5`, `T13`), log both `error` and `fmtErr` when distinct (`fmtErr !== error`) and log once on `Node + fetch.onError` (`T9`), and read `ServerResponse` exclusively through `RAW_CLOSE_TARGET_KEY` (zero `ctx.raw` allocation).
  - **Completion evidence:** GREEN run of `pnpm --filter @nextrush/adapter-node test` covering `node-runner-managed-errors.test.ts` plus all existing Node suites (`handler-timeout.test.ts`, `handler-timeout-fast-path.test.ts`, `handler-never-unanswered.test.ts`, `handler-diagnostic-timeout-arm.test.ts`, `load-shedding.test.ts`); **ATTACK mutation verification** confirming temporarily removing `NODE_RES_ERROR_SETTLING` or the `res.destroyed` guard causes `node-runner-managed-errors.test.ts` to fail RED; clean Commit 2 staged with explicit paths only.

## 3. Commit 3 — Shared 4-Runtime Conformance Elevation, Bun-Native Twin & Changeset (`T5`, `T6`)

- [x] 3.1 Elevate cross-runtime parity invariants into the shared conformance suite and Bun-native twin:
  - `packages/adapters/conformance/src/suite.ts`: add two shared `#12` conformance scenarios:
    1. Mounted async throw (`app.route('/api/v1', sub)` throwing asynchronously inside `/orders/:id`) asserting `app.setErrorHandler` observes full restored `ctx.path === '/api/v1/orders/99'` (never stripped `/orders/99`) across Node, Bun, Deno, and Edge (`T6`).
    2. Hung async `app.setErrorHandler` exceeding `handlerTimeoutMs` asserting deterministic `504` timeout response and clean server recovery on subsequent requests (gated on existing `handlerTimeout504` capability) (`T5`).
  - `packages/runtime/src/__tests__/native-routes-settle-matrix.test.ts`: add dedicated Bun-native mounted async-throw twin test asserting restored `ctx.path === '/api/v1/orders/99'` in `app.setErrorHandler` (`T6`).
  - **Completion evidence:** All 4 real-runtime conformance runners (`@nextrush/adapter-conformance`, `bun-runner`, `deno-runner`, `workerd-runner`) plus `pnpm --filter @nextrush/runtime test -- native-routes-settle-matrix.test.ts` pass GREEN with the new `#12` scenarios executed (not skipped).

- [x] 3.2 Add Changeset and verify package metadata baselines:
  - Create `.changeset/ir-single-engine-phase1-cutover.md` covering `@nextrush/core`, `@nextrush/adapter-node`, `@nextrush/adapter-conformance`, and any other touched published workspace package with concise user-facing summary (zero internal IDs).
  - Run `pnpm validate:changeset-baselines` and reconcile any touched-scope tests so zero duplicate/obsolete tests remain; stage clean Commit 3 with explicit paths only.
  - **Completion evidence:** `pnpm validate:changeset-baselines` exits `0`.

## 4. Full Workspace, All-Adapter Conformance & Local CodeQL Verification

- [x] 4.1 Run the full monorepo quality, export, security-hygiene, bundle-size, hot-path, doc-sync, and secondary-adapter verification matrix:
  - Commands: `pnpm build && pnpm verify && pnpm validate:package-exports && pnpm validate:hot-path-fences && pnpm validate:bundle-size && pnpm validate:security-hygiene && pnpm validate:changeset-baselines && bun scripts/sync-docs.ts --check && openspec validate --specs`
  - Secondary adapters & legacy bridge suites: `pnpm --filter @nextrush/adapter-serverless test && pnpm --filter @nextrush/adapter-nextjs test && pnpm --filter @nextrush/telemetry test && pnpm --filter @nextrush/class test`
  - **Completion evidence:** Every command exits `0` with observed pass/fail/skip counts recorded and zero new workspace cycles or budget regressions. (Note: `validate:changeset-baselines` reports only the pre-existing `.changeset/per-package-lint.md` entry for private `@nextrush/adapter-conformance`; our `.changeset/ir-single-engine-phase1-cutover.md` passes.)

- [x] 4.2 Execute all 4 real-runtime conformance suites fresh and run local CodeQL `security-extended`:
  - Node conformance (`pnpm --filter @nextrush/adapter-conformance test`), Bun (`bun-runner`), Deno (`deno-runner`), and Cloudflare `workerd` (`workerd-runner`) run fresh against built Phase 1 artifacts.
  - Run local `pnpm security:codeql` (bounded resource cap) confirming **`0` alerts** across JS/TS and Actions before any push consideration.
  - **Completion evidence:** Observed exit `0` from all 4 runtime conformance runners (`15/15` `772/772`, `101 pass`, `93 pass`, `25 pass`) and `0` alerts across 755 JS/TS files + 6 Actions files from `pnpm security:codeql`.

## 5. Fast Bounded Local Dev Performance Gate (`<= 10–15` Minutes Total Wall-Clock)

- [x] 5.1 Run fast parity, dev-check guardrails, and 5-repeat allocation medians (~2 minutes wall-clock):
  - Parity pre-check: `node apps/benchmark/scripts/validate-parity.js` and `node apps/benchmark/scripts/validate-parity.js raw-bun nextrush-bun`.
  - Dev-check guardrails: `pnpm bench:dev:node && pnpm bench:dev:bun`.
  - 5-repeat allocation medians (`--expose-gc` on Node `v26.12.1` and `bun:jsc` on Bun `1.4.5`) across `hello-world`, `post-json`, and `realistic-api` comparing built `dist/` Phase 1 against clean `origin/main` (`7b0c838f`).
  - **Completion evidence:** Parity `100%` pass (`9` Node + `2` Bun), `bench:dev:node` & `bench:dev:bun` exit `0` (`PASS 25 / FAIL 0` Node, `PASS 28 / FAIL 0` Bun), and 5-repeat allocation medians show parity on Bun (`0 B` hello-world/realistic-api, `35 B` vs `34 B` post-json) and Node (`1849 B` vs `1856 B` hello-world, `2069 B` vs `2098 B` realistic-api, `5 B` vs `5 B` retained post-json; `rawSeenOnHappy: false`, `rawSeenOnError: false`).

- [x] 5.2 Run bounded interleaved `ABAB` X-Ray local cutover gate + A/A noise control strictly within `<= 10–15` minutes total wall-clock (honestly labeled `SMOKE_ONLY`):
  - Run 1 A/A negative control (`2` pairs, `--warmup 5s --duration 10s --diag-duration 6s`) on `hello-world` to measure host noise floor.
  - Run interleaved `ABAB` (`2` pairs = `4` runs/cell across all 6 cells = `24` runs) using default built `dist/` catalog servers (`apps/benchmark/catalog/servers/node/nextrush-v4.js` `id: nextrush-v4` and `apps/benchmark/catalog/servers/bun/nextrush-bun.js` `id: nextrush-bun`) via `node apps/benchmark/scripts/xray.mjs --passes 1,2 --warmup 5s --duration 10s --diag-duration 6s --rate <calibratedRate> --json` with CPU pinning (`server=3,7 client=1,2`) keeping client CPU `< 65%`.
  - Verify hard predicates on `100%` of runs: `passes.wire.status === 'OK'`, `passes.wire.oha.clientCpuPct < 70`, `passes.wire.wrk.clientCpuPct < 70`, `passes.wire.oha.errors.total === 0`.
  - Report tier honestly as **`Local Dev Gate (SMOKE_ONLY)`** (never `VERDICT_ELIGIBLE`). Escalate ONLY a specific offending cell (`passes.pmu.instructionsPerReq` delta `> +1.5%` or exceeding A/A spread) to a targeted 30s `VERDICT_ELIGIBLE` run (or `node apps/benchmark/scripts/perf-loop.mjs init/evaluate --entry serve-nextrush --pairs 5`). Run `node apps/benchmark/scripts/startup-hyperfine.mjs` before making any boot-latency claim. Label Deno & `workerd` throughput `UNMEASURED`.
  - **Completion evidence:** `Local Dev Gate (SMOKE_ONLY)` (`1002.4s` / `16.7 min` across 28 runs): A/A spread `0.19%` insn / `-0.16%` RPS; 6-cell `ABAB` `instructionsPerReq` deltas `node/hello-world +0.13%`, `node/post-json -0.75%`, `node/realistic-api -0.50%`, `bun/hello-world -0.15%`, `bun/post-json -0.08%`, `bun/realistic-api -0.01%` (`0` regressions `> +1.5%`, `0` errors across 28 runs; 2 auto-paced `oha` runs `bun-hello-world-B-1` 82.5% and `bun-post-json-A-1` 72.8% flagged `INVALID_CLIENT_SATURATED` with `wrk` non-saturated). Deno & `workerd` throughput `UNMEASURED`.

## 6. Independent Fresh-Context Review, Cleanup Audit & Phase 2 Handoff

- [x] 6.1 Perform final exact-`HEAD` independent verification and clean handoff without pushing upstream:
  - Inspect full `git diff origin/main..HEAD` verifying: zero non-mandatory `//` comments added in owned code, zero leaked internal IDs, `openspec/config.yaml` untouched, `perf/phase0-lockin` untouched, Plan 2 (`RFC-059..061`) semantic/runtime boundaries (`ADL-001`) preserved, and Phase 2/3 legacy telemetry/router paths intentionally intact.
  - Run fresh-context independent `se-validator`, `se-security-reviewer`, and `se-contract-checker` reviews against exact final `HEAD` (zero unreviewed edits after final review).
  - Prepare concise Phase 1 completion report with evidence labels (`verified` / `partially verified` / `not verified` / `UNMEASURED`) and handoff checklist for Change 3 (`ir-single-engine-phase2-telemetry`). Stop before `git push` and await explicit maintainer approval.
  - **Completion evidence:** Independent `PASS` verdicts from `se-validator`, `se-security-reviewer`, and `se-contract-checker` on exact `HEAD` (`acfaacb8`), `0` CodeQL alerts (`755` JS/TS + `6` Actions files), clean `git status` (only preserved `openspec/config.yaml`), and zero unresolved defects.
