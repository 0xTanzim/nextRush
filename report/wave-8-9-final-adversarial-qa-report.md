# Wave 8.9 — Final Adversarial QA, Critical Failure Discovery & Release Confidence Gate

**Date:** 2026-12-10  
**Branch:** `feat/ax-first-platform` (baseline HEAD `ba4205ee`, uncommitted Wave 8.9 fixes ready for maintainer review/commit)  
**Environment:** Linux `7.3.7-200.fc44.x86_64`, Node `v26.12.1`, pnpm `12.23.0`, Bun `1.4.5`, Deno `2.9.8`  
**Final Verdict:** **CONDITIONALLY READY**

---

## 1. Executive Summary & Final Release Verdict

Wave 8.9 conducted an independent adversarial QA, failure-discovery, cross-package contract, security, and external-consumer release gate across the full NextRush monorepo (42 packages under `packages/**`, `examples/ax-sandbox`, `apps/benchmark`, documentation, CLI tools, and scaffolding).

Rather than relying on Wave 8.6's historical green run, Wave 8.9 executed **25+ targeted failure probes across 8 adversarial classes (A–H)** designed to break lifecycle management, streaming, error boundaries, production redaction, AX/runtime parity, CLI behavior, prototype safety, and external tarball consumption.

### Key Outcomes

- **6 previously undetected product defects discovered and fixed (5 HIGH, 1 MEDIUM):**
  - `W89-001` **[HIGH]** (`@nextrush/stream`): Synchronous throw in `ctx.sse()` / `ctx.ndjson()` / `ctx.stream()` callback hung the HTTP request indefinitely because the rejection fired before `readyPromise` initialized `rejectReady`.
  - `W89-002` **[HIGH]** (`@nextrush/errors`): `errorHandler()` failed to guard `ctx.responded`, corrupting already-sent `200` responses by overwriting the status code to `500` while retaining the original `200` JSON body.
  - `W89-003` **[HIGH]** (`create-nextrush`): All three scaffold templates (`functional`, `class-based`, `full`) omitted `env: config.nodeEnv` on `createApp()` and `isProduction: config.nodeEnv === 'production'` on `errorHandler()`, disabling production security audits and leaking 5xx error messages/details/fixes in generated apps under `NODE_ENV=production`.
  - `W89-004` **[HIGH]** (`@nextrush/core`): Partial `app.ready()` failure rolled back `middlewareStack` but leaked extension resources (never called `destroy()` on already-booted extensions) and left stale entries in `_mwLedger` / `_mountLedger`, causing `ax.buildApplicationModel(app)` to contradict runtime state; `close()` reboot likewise retained extension ledger entries.
  - `W89-005` **[HIGH]** (`@nextrush/core` AX): `ax.explain(app, 'GET', ...)` returned `matched: false, reason: 'NO_ROUTE'` on full URLs (`http://localhost/health?a=1`) and paths with `#fragment` (`/health#top`), contradicting `app.fetch()` / `ax.trace()` (`200 OK`).
  - `W89-006` **[MEDIUM]** (`@nextrush/core` AX): `ax.batch()` `readPath()` read inherited prototype properties (e.g., `save: { proto: '__proto__' }` extracted `Object.prototype`).
- **Pre-existing baseline & test-infrastructure findings surfaced (not masked):**
  - `W89-B01` **[LOW — Pre-existing baseline in private `apps/benchmark`]**: `apps/benchmark/suites/ax-eval/probes.mjs:5:25` has an unused `pathToFileURL` import from commit `fcc883bb`, causing `nextrush-benchmark#test` (`lint-guard.test.js`) to fail (`791/792`).
  - `W89-I01` **[LOW — Test infrastructure flakiness under parallel load]**: `packages/adapters/node/src/__tests__/load-shedding.test.ts` uses `maxEventLoopDelayMs: 12`, which flakes when Vitest runs concurrently with other workspace packages; `packages/adapters/bun/src/__tests__/graceful-shutdown.test.ts` hit a transient `EADDRINUSE` (`0.0.0.0:37747`) under concurrent runs. Both pass `100%` sequentially (`350/350` and `117/117`).
- **All 6 product fixes verified via strict RED→GREEN TDD**, followed by clean bundle-size optimization (`edge-core-router` at `108.4 kB` min vs `111.0 kB` cap), full post-fix verification (`43/43` product + sandbox packages, **8,490/8,490** tests passing, `74/74` typecheck tasks, `0` lint errors, **15/15** repository guardrails + release-state guard passing), and an **18-package isolated `.tgz` external consumer E2E verification** (`0` leaks).

### Release Verdict: **CONDITIONALLY READY**

There are **zero unresolved Critical or High defects** in the publishable NextRush product packages. Publishing is **not yet unconditionally clear** solely because three bounded, documented prerequisites remain outside automated sandbox execution:

1. **Interactive TTY verification (BLOCKED in sandbox):** `pty.openpty()` raises `OSError('out of pty devices')` in this sandbox. A maintainer must run a manual interactive TTY smoke test of `nextrush dev` and `create-nextrush` prompts on a real developer terminal.
2. **Maintainer decision on diagnostic prefix:** Confirm whether `NR_CHECK_SCOPE_BUBBLED` (current implementation) should remain or align to `NR_DI_SCOPE_BUBBLED` (`check` vs `di` prefix convention).
3. **Wave 9 live multi-runtime conformance:** Live runtime execution on Bun, Deno, Edge (Workers/Miniflare), and AWS Lambda remains explicitly scoped to Wave 9 and is not claimed here.
4. **Optional pre-publish housekeeping:** Review and commit the Wave 8.9 fixes (and optionally remove the unused `pathToFileURL` import in `apps/benchmark/suites/ax-eval/probes.mjs` so root `pnpm test` passes `apps/benchmark` too).

---

## 2. Actual Repository Baseline & Git State

### Initial Baseline (Before Wave 8.9 Edits)

- **Branch:** `feat/ax-first-platform` at HEAD `ba4205ee` (5 unpushed local commits from Wave 8.6: `8eb8bc46`, `4683d638`, `7849a80f`, `77254fd7`, `ba4205ee`).
- **Pre-existing user work preserved untouched:**
  - `D .agents/skills/nextrush`
  - `?? .agents/nextrush`
- **Workspace inventory:**
  - 42 packages under `packages/**` (41 publishable public packages + `@nextrush/adapter-conformance`).
  - `examples/ax-sandbox` (hybrid functional + class-based + AX integration sandbox).
  - `apps/benchmark` (private benchmark suite), `apps/website` (documentation site).
- **Test hygiene scan:** `0` skipped, `.todo`, or `.only` tests across `packages/**`.
- **Pre-existing baseline failure identified:** `apps/benchmark/suites/ax-eval/probes.mjs:5:25` (`no-unused-vars` for `pathToFileURL`, introduced in `fcc883bb`).

### Final Git State (After Wave 8.9 Fixes)

- **20 repository source/test files modified** (plus this report `report/wave-8-9-final-adversarial-qa-report.md`); no commits created and nothing pushed.
- Pre-existing `.agents/` changes remain completely untouched.

---

## 3. Verification Scope & Methodology

Three independent sources of truth were compared on every subsystem:

1. **Public documentation & examples** (`README.md`, package docs, `examples/ax-sandbox`, scaffolded project output).
2. **Declared API & package contracts** (TypeScript `.d.ts` exports, `package.json` `exports`/`files`/`dependencies`, AX error codes, `nextrush.error.v1` wire envelope).
3. **Actual runtime behavior** (live HTTP via `app.fetch()` and `@nextrush/adapter-node`, subprocess CLI invocations, packed `.tgz` installation outside the monorepo).

Every suspected defect was tested with a live minimal reproduction before any code change. Every confirmed product fix followed strict Red-Green-Refactor TDD: write failing adversarial test → observe exact failure → implement minimal fix → observe green test → rebuild & verify full workspace and external consumer.

---

## 4. Critical Failure Attack Matrix (Classes A–H)

| ID | Class | Attack Scenario | Result | Reference / Outcome |
|---|---|---|---|---|
| A1 | Lifecycle | Partial `app.ready()` failure after ext 1 registers middleware & resources, ext 2 throws | **CONFIRMED DEFECT → FIXED** | `W89-004` (`application-boot.ts`, `application.ts`) |
| A2 | Lifecycle | Double `ready()`, double `close()`, clean reboot after `close()` | **PASS (after W89-004)** | Reboot no longer retains extension AX ledger entries |
| A3 | Lifecycle | Shutdown (`server.close()`) during active slow HTTP request (`@nextrush/adapter-node`) | **PASS** | In-flight request drained cleanly before close settled |
| A4 | Lifecycle | Calling `app.use()` / `app.get()` / `app.route()` after `app.ready()` | **PASS** | Throws `APP_FROZEN` consistently |
| A5 | Lifecycle | Calling `app.fetch()` without explicit `app.ready()` when extensions exist | **PASS** | Auto-boots extensions cleanly once |
| A6 | Lifecycle | Hanging & throwing teardown hooks with `app.close({ timeout: 100 })` | **PASS** | Bounded at ~101ms, isolates `TeardownTimeoutError` & hook errors |
| B1 | Routing/MW | Static vs param vs wildcard precedence & multi-prefix mounts `app.route(['/v1', '/v2'], sub)` | **PASS** | Deterministic precedence across mounted prefixes & groups |
| B2 | Routing/MW | Duplicate route registration across overlapping root & mounted routers | **PASS** | Throws `NR_RTR_DUPLICATE_ROUTE` |
| B3 | Routing/MW | `errorHandler()` registered after `app.route()` | **PASS** | `ax.doctor()` flags `ERROR_HANDLER_AFTER_ROUTES`; core fallback still redacts 500s |
| B4 | Routing/MW | Non-Error thrown primitives (`string`, `null`, secret-bearing object, `Symbol`) in production | **PASS** | Returns redacted `500` `nextrush.error.v1` envelope |
| B5 | Routing/MW | Throwing after response already sent (`ctx.json()` then `throw`) | **CONFIRMED DEFECT → FIXED** | `W89-002` (`packages/errors/src/middleware.ts`) |
| B6 | Routing/MW | Synchronous throw inside `ctx.sse()` / `ctx.ndjson()` / `ctx.stream()` callback | **CONFIRMED DEFECT → FIXED** | `W89-001` (`packages/stream/src/run.ts`) |
| B7 | Routing/MW | Malformed percent-encoding (`/%E0%A4%A`), double slashes, 8 KB URL path | **PASS** | Safe 400/404 handling; no unhandled 500 crash |
| B8 | Routing/MW | Middleware invoking `next()` twice | **PASS** | Cleanly rejected without double dispatch |
| C1 | DI / Class | Double `registerModule(app, AppMod)` on same app | **PASS** | Throws `CLASS_DUPLICATE_ROUTE` |
| C2 | DI / Class | Circular dependencies, scope bubbling, request/transient isolation, disposal order | **PASS** | Verified in `@nextrush/di` (82/82) & `@nextrush/class` (91/91) |
| D1 | Cross-Pkg | Pack 18 public packages via `pnpm pack`, verify zero `src/`/`__tests__`/`workspace:*` leaks & isolated execution | **PASS** | 18/18 tarballs clean (`LEAK_VIOLATIONS=0`); isolated consumer verified |
| D2 | Cross-Pkg | `@nextrush/validation` + `@nextrush/body-parser` composition on malformed JSON & invalid schema | **PASS** | Consistent `400` `nextrush.error.v1` responses |
| E1 | AX / Inspect | `ax.explain(app, 'GET', 'http://localhost/health?a=1')` & `/health#top` vs runtime `app.fetch()` | **CONFIRMED DEFECT → FIXED** | `W89-005` (`packages/core/src/ax/queries.ts`) |
| E2 | AX / Inspect | `ax.batch()` `save` path reading `__proto__` / `constructor` | **CONFIRMED DEFECT → FIXED** | `W89-006` (`packages/core/src/ax/runtime.ts`) |
| E3 | AX / Inspect | `nextrush routes` on entry with top-level `await serve(app, { port: 39876 })` | **PASS** | `AX_CAPTURE` intercepts `serve()` without hanging or binding port |
| F1 | CLI/Scaffold | CLI execution in directory with spaces/`#`/`@`; `generate controller ../../evil`; throwing entry | **PASS** | Spaces work; traversal rejected; entry error returns `NR_ENTRY_LOAD_FAILED` (exit 1) |
| F2 | CLI/Scaffold | `nextrush diff --base -q` (flag injection into git); failed `nextrush batch` assertion | **PASS** | Rejects flag-like ref (`NR_GIT_UNAVAILABLE`, exit 1); failed batch exits 1 |
| F3 | CLI/Scaffold | Running `nextrush routes` from nested subdirectory `examples/ax-sandbox/src` | **DX LIMITATION** | `W89-D01` — resolves relative to `cwd`, does not walk up to parent `package.json` |
| F4 | CLI/Scaffold | Interactive TTY `nextrush dev` & `create-nextrush` prompts | **BLOCKED (ENV)** | Sandbox has no PTY devices (`OSError('out of pty devices')`) |
| G1 | Security | Scaffolded apps (`functional`, `class-based`, `full`) under `NODE_ENV=production` throwing 5xx `NextRushError` with `expose: true` | **CONFIRMED DEFECT → FIXED** | `W89-003` (`packages/create-nextrush/src/templates/*`) |
| G2 | Security | JSON body / query / route param prototype pollution (`__proto__`, `constructor.prototype`) | **PASS** | `Object.prototype` remains clean |
| G3 | Security | `@nextrush/static` path traversal (`/../`, `%2e%2e`, `%00`, symlink escape) | **PASS** | All traversal and symlink escape vectors blocked |
| G4 | Security | Telemetry `/__telemetry/report` in production & header redaction in `toAgentReport()` | **PASS** | Returns 404 in prod; `Authorization`/`Cookie` redacted |
| G5 | Security | `cors({ origin: '*', credentials: true })` | **PASS** | Throws `CORS_INVALID_CONFIG` |
| G6 | Security | `bodyParser({ limit: 64 })` on chunked `ReadableStream` without `Content-Length` | **PASS** | Enforces limit and returns `413 ENTITY_TOO_LARGE` |
| G7 | Security | `@nextrush/rate-limit` under 30 concurrent burst requests (cap 5) | **PASS** | Exact cap enforced (`5` allowed, `25` HTTP `429`) |
| G8 | Security | `@nextrush/cookies` CRLF injection & `__Host-` without `Secure`; `@nextrush/csrf` fail-closed | **PASS** | CRLF stripped, `PREFIX_REQUIRES_SECURE` thrown, forged/cross-origin POST blocked (`403`) |
| G9 | Security | `nextrush request --header "Authorization: Bearer ..."` secret redaction | **PASS** | Output marks `secretsRedacted: true` and masks token |

---

## 5. Detailed Confirmed Findings

### A. Confirmed Product Defects (All 6 Fixed & Verified)

#### `W89-001` — Synchronous Throw in Streaming Callback Hangs Request Indefinitely

| Field | Details |
|---|---|
| **ID** | `W89-001` |
| **Severity** | **HIGH** |
| **Component** | `@nextrush/stream` (`packages/stream/src/run.ts`) |
| **Expected behaviour** | A synchronous throw inside `ctx.sse(run)`, `ctx.ndjson(run)`, or `ctx.stream(run)` before the first `await`/write rejects the returned promise so the error middleware returns a 500 error response. |
| **Actual behaviour** | The request hung forever until client/server timeout. |
| **Reproduction** | Register `app.get('/sse', (ctx) => ctx.sse(() => { throw new Error('sync boom'); }))` and issue `await app.fetch(new Request('http://localhost/sse'))`. |
| **Evidence** | Observed `TestTimeoutError` in RED phase test (`packages/stream/src/__tests__/stream.test.ts`). |
| **Impact** | Any handler bug or synchronous validation failure inside an SSE/NDJSON/text stream callback permanently leaks an open HTTP connection and hangs the caller. |
| **Root cause** | In `runStream()`, the async IIFE ran synchronously up to the first `await`, threw into its `catch` block, and invoked `rejectReady?.(err)` *before* `new Promise((resolve, reject) => { rejectReady = reject; })` was constructed on the next lines — leaving `readyPromise` permanently pending. |
| **Fix** | Allocate `readyPromise` (binding `resolveReady`/`rejectReady`) before starting the async IIFE in `packages/stream/src/run.ts`. |
| **Regression test** | `packages/stream/src/__tests__/stream.test.ts` — verifies synchronous throws in `runTextStream`, `runSSEStream`, and `runNDJSONStream` reject promptly with the original error. |
| **Status** | **Fixed** |

---

#### `W89-002` — `errorHandler()` Corrupts Already-Sent Responses Into Hybrid Status/Body

| Field | Details |
|---|---|
| **ID** | `W89-002` |
| **Severity** | **HIGH** |
| **Component** | `@nextrush/errors` (`packages/errors/src/middleware.ts`) |
| **Expected behaviour** | If a handler sends a response (`ctx.json({ sent: true })`) and subsequently throws (e.g., in post-response cleanup or audit logic), `errorHandler()` must log the error and leave the already-committed HTTP status (`200`) and body intact. |
| **Actual behaviour** | `errorHandler()` returned HTTP `500` paired with the `200` success payload `{"sent":true}` — a corrupted hybrid response violating HTTP semantics. |
| **Reproduction** | Mount `errorHandler()`, register a route that calls `ctx.json({ sent: true })` then throws `new Error('post-send')`, and inspect response status + JSON body. |
| **Evidence** | Observed RED phase failure in `packages/errors/src/__tests__/middleware.test.ts`: `AssertionError: expected 500 to be 200`. |
| **Impact** | Downstream clients/proxies receive a 500 error status with a 200 success JSON body, breaking error-envelope parsers and retry logic. |
| **Root cause** | `handleCaught()` unconditionally assigned `ctx.status = status` before calling `ctx.json(body)`. Because `ctx.json()` short-circuits when `ctx.responded === true` but `ctx.status` is still writable, the status was overwritten without updating the body. |
| **Fix** | Added `if (ctx.responded) { return; }` immediately after `logger(err, ctx)` in `handleCaught()` (`packages/errors/src/middleware.ts`). |
| **Regression test** | `packages/errors/src/__tests__/middleware.test.ts` — verifies error is still logged while HTTP `200` status and original JSON body remain untouched. |
| **Status** | **Fixed** |

---

#### `W89-003` — Scaffolded Applications Disable Production Mode & Leak 5xx Error Details

| Field | Details |
|---|---|
| **ID** | `W89-003` |
| **Severity** | **HIGH** |
| **Component** | `create-nextrush` (`packages/create-nextrush/src/templates/{functional,class-based,full}.ts`) |
| **Expected behaviour** | Generated applications run with `NODE_ENV=production` must have `app.isProduction === true` (enabling production `SECURITY_AUDIT` checks at boot) and `errorHandler` configured with `isProduction: true` (redacting internal 5xx `message`, `details`, and `fix` even when `expose: true`). |
| **Actual behaviour** | Generated `src/app.ts` emitted `createApp({ router })` (so `app.isProduction` was `false`) and `errorHandler({ includeStack: config.nodeEnv !== 'production' })` (so `isProduction` defaulted to `false`), leaking `postgres://admin:SECRET_DB_PASS@db:5432/prod` and `details` on 5xx `NextRushError` with `expose: true` under `NODE_ENV=production`. |
| **Reproduction** | Scaffold any template (`functional`, `class-based`, `full`), boot with `NODE_ENV=production`, throw `new NextRushError('postgres://admin:SECRET_DB_PASS@db:5432/prod', { status: 500, expose: true, details: { key: 'secret' } })`, and inspect response body and `app.isProduction`. |
| **Evidence** | Reproduced live secret leakage in response body across all three templates; confirmed `app.isProduction === false` under `NODE_ENV=production`. |
| **Impact** | Every new application scaffolded via `create-nextrush` shipped to production without production security audits enabled and vulnerable to internal error/credential disclosure on 5xx `NextRushError` responses. |
| **Root cause** | `createApp()` requires explicit `env` (runtime-independent core does not read `process.env.NODE_ENV`) and `errorHandler()` requires explicit `isProduction`; the scaffold templates read `config.nodeEnv` but only passed `includeStack`. |
| **Fix** | Updated all 3 templates (`functional.ts`, `class-based.ts`, `full.ts`) to emit `createApp({ router, env: config.nodeEnv })` and `errorHandler({ includeStack: config.nodeEnv !== 'production', isProduction: config.nodeEnv === 'production' })`. |
| **Regression test** | Updated assertions in `packages/create-nextrush/src/__tests__/{generator,unified-app-idiom,ax-scaffold-split,deno-check-real}.test.ts` (462/462 passing including real `deno check`), plus verified end-to-end in isolated external consumer test. |
| **Status** | **Fixed** |

---

#### `W89-004` — Partial Boot Failure Leaks Extensions & Leaves Stale AX Ledger State

| Field | Details |
|---|---|
| **ID** | `W89-004` |
| **Severity** | **HIGH** |
| **Component** | `@nextrush/core` (`packages/core/src/application-boot.ts`, `packages/core/src/application.ts`, `packages/core/src/lifecycle.ts`) |
| **Expected behaviour** | When `app.ready()` fails mid-boot (e.g., extension 2 throws), already-booted extensions must have `destroy()` invoked in reverse order (error-isolated), and `_mwLedger` / `_mountLedger` must roll back alongside `middlewareStack` so AX inspection matches runtime state. Reboot via `close()` must similarly clear extension-added ledger entries. |
| **Actual behaviour** | Already-booted extensions never had `destroy()` called on failed boot (leaking open pools/handles/timers), and `_mwLedger` / `_mountLedger` retained ghost entries contradicting runtime state. |
| **Reproduction** | Register extension A (adds middleware + tracks `destroy()`) and extension B (throws in `setup()`), call `await app.ready()` (rejects), inspect `destroyed` count and `ax.buildApplicationModel(app).middleware`. |
| **Evidence** | Observed RED phase failure in `packages/core/src/__tests__/lifecycle-reboot.test.ts`: `destroyed === 0` and ghost middleware present in `buildApplicationModel(app)`. |
| **Impact** | Failed startups leak open connections/file handles/timers and produce false AX inspection models showing middleware/mounts that do not exist at runtime. |
| **Root cause** | `rollbackFailedBoot()` tracked `middlewareStack.length` only (`preBootStackLength`), did not snapshot `_mwLedger`/`_mountLedger`, and did not track booted extensions for reverse teardown. |
| **Fix** | Replaced scalar baseline with `_bootBaselines?: [number, number, number]` (`saveBootBaselines`/`resetBootStacks`), tracked `booted` extensions in `runApplicationBoot()`, and invoked reverse error-isolated `destroy()` in `rollbackFailedBoot()`. |
| **Regression test** | `packages/core/src/__tests__/lifecycle-reboot.test.ts` — verifies reverse error-isolated teardown and exact `_mwLedger`/`_mountLedger` rollback on failed boot and reboot. |
| **Status** | **Fixed** |

---

#### `W89-005` — `ax.explain()` Disagrees with Runtime on Full URLs & `#fragment`

| Field | Details |
|---|---|
| **ID** | `W89-005` |
| **Severity** | **HIGH** |
| **Component** | `@nextrush/core` AX (`packages/core/src/ax/queries.ts`) |
| **Expected behaviour** | `ax.explain(app, 'GET', 'http://localhost/health?a=1')` and `ax.explain(app, 'GET', '/health#top')` must match the same route that `app.fetch()` and `ax.trace()` execute (`200 OK`). |
| **Actual behaviour** | Both returned `{ matched: false, reason: 'NO_ROUTE' }` while `app.fetch()` and `ax.trace()` matched `/health` (`200 OK`). |
| **Reproduction** | Register `app.get('/health', ...)` and call `explain(app, 'GET', '/health#top')` and `explain(app, 'GET', 'http://localhost/health?a=1')`. |
| **Evidence** | Observed RED phase failure in `packages/core/src/__tests__/ax-explain-and-doctor-regressions.test.ts`: `expected false to be true`. |
| **Impact** | Agents and developers invoking `nextrush explain` or `ax.explain()` with copied full URLs or hash fragments receive false-negative `NO_ROUTE` diagnostics contradicting actual server behavior. |
| **Root cause** | `explain()` only stripped `?query` via `indexOf('?')` without parsing full `http://`/`https://` URLs or stripping `#fragment`. |
| **Fix** | Added `normalizeExplainPath()` in `packages/core/src/ax/queries.ts` to extract `pathname` from full URLs and strip `?query` and `#fragment` consistently with runtime dispatch. |
| **Regression test** | `packages/core/src/__tests__/ax-explain-and-doctor-regressions.test.ts` — covers `/health#top`, `/health?a=1#frag`, and `http://localhost:3000/health?a=1#top`. |
| **Status** | **Fixed** |

---

#### `W89-006` — `ax.batch()` `readPath()` Reads Prototype-Chain Properties

| Field | Details |
|---|---|
| **ID** | `W89-006` |
| **Severity** | **MEDIUM** |
| **Component** | `@nextrush/core` AX (`packages/core/src/ax/runtime.ts`) |
| **Expected behaviour** | `ax.batch()` variable extraction (`save: { proto: '__proto__', ctor: 'constructor' }`) must only traverse own enumerable/data properties and return `undefined` for prototype-chain keys. |
| **Actual behaviour** | `save: { proto: '__proto__' }` extracted `Object.prototype` and `save: { ctor: 'constructor' }` extracted `Object`. |
| **Reproduction** | Run `batch(app, [{ method: 'GET', path: '/health', save: { proto: '__proto__', ctor: 'constructor' } }])` and inspect `result.steps[0].saved`. |
| **Evidence** | Observed RED phase failure in `packages/core/src/__tests__/ax-engine.test.ts`: `expected { …(12) } to be undefined`. |
| **Impact** | Untrusted or agent-generated batch specs can inspect prototype chain objects and produce unexpected serialization/interpolation behavior. |
| **Root cause** | `readPath()` indexed `(cur as Record<string, unknown>)[part]` without checking `Object.prototype.hasOwnProperty.call(cur, part)`. |
| **Fix** | Added `if (!Object.prototype.hasOwnProperty.call(cur, part)) return undefined;` in `readPath()` (`packages/core/src/ax/runtime.ts`). |
| **Regression test** | `packages/core/src/__tests__/ax-engine.test.ts` — verifies `__proto__`, `constructor`, and `toString` resolve to `undefined`. |
| **Status** | **Fixed** |

---

### B. Pre-Existing Baseline & Infrastructure Findings (Not Product Regressions)

| ID | Severity | Component | Observation | Status |
|---|---|---|---|---|
| `W89-B01` | LOW | `apps/benchmark` (private) | `apps/benchmark/suites/ax-eval/probes.mjs:5:25` has an unused `pathToFileURL` import from commit `fcc883bb`, failing `nextrush-benchmark#test` (`lint-guard.test.js`, `791/792`). Does not affect any publishable package. | Confirmed pre-existing baseline (left untouched per Wave 8.9 scope) |
| `W89-I01` | LOW | `@nextrush/adapter-node` & `@nextrush/adapter-bun` tests | Under heavy multi-package parallel test contention, `packages/adapters/node/src/__tests__/load-shedding.test.ts` (`maxEventLoopDelayMs: 12`) can shed the initial `GET /` request (`503` vs `200`), and `packages/adapters/bun/src/__tests__/graceful-shutdown.test.ts` hit a transient `EADDRINUSE` on `0.0.0.0:37747`. Both pass `100%` sequentially (`350/350` and `117/117`). | Confirmed CI-concurrency flake (product `createLoadShedder()` verified sound) |

### C. Non-Blocking DX Observations

| ID | Severity | Component | Observation | Status |
|---|---|---|---|---|
| `W89-D01` | LOW | `@nextrush/dev` CLI | Running `nextrush routes` from a nested subdirectory (e.g. `examples/ax-sandbox/src`) fails with `NR_ENTRY_NOT_FOUND` because entry discovery checks relative to `process.cwd()` without walking up to the nearest `package.json`. Documented workaround: run from project root or pass explicit entry path. | Observed DX limitation |
| `W89-D02` | LOW | `create-nextrush` CLI | Running `create-nextrush <dir>` without `--yes` under non-TTY stdin EOF exits `0` without scaffolding (Clack prompt cancellation). Passing `--yes` or all flags explicitly works deterministically. | Observed DX behavior |

---

## 6. Expected-vs-Actual Behaviour Discrepancies

| Area | Documented / Implied Contract | Observed Actual Behaviour | Resolution |
|---|---|---|---|
| Production error redaction in scaffolded apps | Generated apps running with `NODE_ENV=production` redact 5xx internal error details and enforce production security audits | Templates omitted `env: config.nodeEnv` and `isProduction: config.nodeEnv === 'production'` | **Fixed (`W89-003`)** |
| Streaming error handling | Throwing inside `ctx.sse()` / `ctx.ndjson()` / `ctx.stream()` surfaces to error middleware | Sync throw before first `await` hung request indefinitely | **Fixed (`W89-001`)** |
| Post-response throw handling | Once `ctx.responded === true`, response is immutable | `errorHandler()` mutated `ctx.status = 500` on an already-sent 200 body | **Fixed (`W89-002`)** |
| Failed boot cleanup & AX truth | Failed `ready()` cleans up resources and leaves AX model consistent with runtime | Extensions were not destroyed; `_mwLedger`/`_mountLedger` kept ghost entries | **Fixed (`W89-004`)** |
| `ax.explain()` vs runtime routing | `ax.explain()` matches the same URL inputs that `app.fetch()` / `ax.trace()` match | Full URLs and `#fragment` returned `NO_ROUTE` | **Fixed (`W89-005`)** |
| Diagnostic code naming (`check` vs `di`) | `NR_CHECK_SCOPE_BUBBLED` vs `NR_DI_SCOPE_BUBBLED` | Implemented as `NR_CHECK_SCOPE_BUBBLED` | **Maintainer decision pending** (carried from Wave 8.6) |

---

## 7. Cross-Package & External-Consumer End-to-End Results

An isolated external-consumer verification packed **18 public packages** with `pnpm pack` into a clean `/tmp` directory outside the monorepo:

- **Packages packed:** `@nextrush/types`, `@nextrush/errors`, `@nextrush/stream`, `@nextrush/runtime`, `@nextrush/router`, `@nextrush/di`, `@nextrush/core`, `@nextrush/class`, `@nextrush/adapter-node`, `@nextrush/body-parser`, `@nextrush/cors`, `@nextrush/helmet`, `@nextrush/logger`, `@nextrush/request-id`, `@nextrush/validation`, `@nextrush/dev`, `nextrush`, `create-nextrush`.
- **Tarball hygiene:** `18/18` clean — `0` `src/` leaks, `0` `__tests__/` leaks, `0` `*.test.*` leaks, `0` `workspace:*` protocol leaks.
- **Filesystem isolation:** `fs.realpathSync()` confirmed zero resolution into `/home/tanzim/project/framework/nextrush`.
- **External consumer runtime proof (`RUNTIME_6_FIXES_E2E=PASS`):**
  - `app.isProduction === true` under `env: 'production'`.
  - `GET /secret-500` returned HTTP `500` with `SUPER_SECRET_PASS` and `sk_live_999` completely redacted (`W89-003`).
  - `GET /sse-sync-throw` returned HTTP `500` promptly within milliseconds (`W89-001`).
  - `GET /post-send-throw` preserved HTTP `200` and `{"delivered":true}` (`W89-002`).
  - `ax.explain(app, 'GET', '/health#top')` and `ax.explain(app, 'GET', 'http://localhost/health?x=1#section')` both returned `matched: true` (`W89-005`).
  - `ax.batch()` `save: { proto: '__proto__', ctor: 'constructor' }` returned `undefined` (`W89-006`).
  - Partial `failApp.ready()` destroyed `ext-ok` (`destroyed === 1`) and rolled back `buildApplicationModel(failApp).middleware.length === 0` (`W89-004`).
- **Packed `nextrush` CLI proof:** `nextrush routes`, `nextrush explain ... 'http://localhost/health#top'`, and `nextrush doctor` all returned valid `ok: true` structured JSON envelopes against the isolated external app.
- **Scaffold verification across all 3 styles (`functional`, `class-based`, `full`):** All three generated `src/app.ts` with `env: config.nodeEnv` and `isProduction: config.nodeEnv === 'production'`.

---

## 8. Security, Reliability & Recovery Findings

### Verified Defenses Passing Adversarial Probes

- **Production redaction & security audits:** Fixed across all scaffold templates (`W89-003`); core fallback and `errorHandler({ isProduction: true })` both redact 5xx internals and non-Error thrown values.
- **Prototype pollution defense:** JSON body, query strings, route params, and `ax.batch()` `readPath()` (`W89-006`) all prevent prototype pollution and prototype-chain leakage.
- **Path traversal & symlink containment:** `@nextrush/static` blocked `/../`, `/%2e%2e/`, `/%2e%2e%2f`, `/..%2f`, `%00`, and symlink escape (`followSymlinks: false`).
- **Header/cookie/CSRF/CORS hardening:** `@nextrush/cookies` strips CRLF and enforces `PREFIX_REQUIRES_SECURE` on `__Host-`; `@nextrush/csrf` fails closed and rejects forged/cross-origin POST (`403`); `@nextrush/cors` rejects `{ origin: '*', credentials: true }` (`CORS_INVALID_CONFIG`).
- **Resource & DoS bounds:** `@nextrush/body-parser` enforces byte limits even on chunked streams without `Content-Length` (`413 ENTITY_TOO_LARGE`); `@nextrush/rate-limit` enforces exact caps under 30 concurrent bursts (`5` allowed, `25` HTTP `429`).
- **CLI & telemetry secret protection:** `nextrush request` masks `Authorization` headers (`secretsRedacted: true`); telemetry hides `/__telemetry/report` in production (404) and redacts auth/cookie headers; `nextrush diff --base -q` blocks git flag injection (`NR_GIT_UNAVAILABLE`).
- **Graceful shutdown & failure recovery:** `@nextrush/adapter-node` drains in-flight requests on `server.close()`; `app.close({ timeout })` isolates hanging/throwing teardown hooks; failed `app.ready()` now destroys booted extensions and rolls back AX ledgers cleanly (`W89-004`).

---

## 9. Team Implementation & Completeness Audit

- **Coherence:** Public exports across all 41 publishable packages pass `publint` + `@arethetypeswrong/cli` (`validate:package-exports`) and ESM-only enforcement (`validate:esm-only`).
- **Duplication discovered & removed during Wave 8.9:** `Application.route()` in `packages/core/src/application.ts` duplicated mount-prefix normalization and deduplication already performed in `mountRouterToStack()` (`packages/core/src/route-mount.ts`), and `validateExtensionNeedsExist()` in `packages/core/src/lifecycle.ts` rebuilt a `Set` of extension names already maintained in `target.extensionNames`. Consolidating both improved clarity and brought `edge-core-router` minified size down to `108.4 kB` (`2.6 kB` under the `111.0 kB` budget).
- **Documentation & artifacts parity:** `validate:doc-links` (`4,653` links across `625` Markdown files), `artifacts:ax:check` (`89` files), `docs:sync:check`, and `validate:package-registry` (`41/41` publishable packages) all pass.
- **Gap identified:** `apps/benchmark` has a pre-existing lint test failure (`W89-B01`) not caught by root `pnpm lint` (because root `lint` scopes to `packages/` + `apps/website`).

---

## 10. Fixes Applied & Regression Tests Added

| Finding | Production Files Changed | Regression Test Files Updated |
|---|---|---|
| `W89-001` | `packages/stream/src/run.ts` | `packages/stream/src/__tests__/stream.test.ts` |
| `W89-002` | `packages/errors/src/middleware.ts` | `packages/errors/src/__tests__/middleware.test.ts` |
| `W89-003` | `packages/create-nextrush/src/templates/{functional,class-based,full}.ts` | `packages/create-nextrush/src/__tests__/{generator,unified-app-idiom,ax-scaffold-split,deno-check-real}.test.ts` |
| `W89-004` + bundle cleanup | `packages/core/src/{application-boot,application,lifecycle,route-mount}.ts` | `packages/core/src/__tests__/lifecycle-reboot.test.ts` |
| `W89-005` | `packages/core/src/ax/queries.ts` | `packages/core/src/__tests__/ax-explain-and-doctor-regressions.test.ts` |
| `W89-006` | `packages/core/src/ax/runtime.ts` | `packages/core/src/__tests__/ax-engine.test.ts` |

All touched production source files were audited for strict comment hygiene and zero unintended public API changes.

---

## 11. Full Final Verification Results (Post-Final-Edit)

| Check | Exact Command | Result |
|---|---|---|
| Full workspace build | `pnpm build` | **PASS** (exit 0, 31.9s) |
| Full product + sandbox test suite (43 packages) | `pnpm turbo run test --filter="./packages/**" --filter="ax-sandbox" --concurrency=1` | **PASS** — **43/43 packages, 8,490/8,490 tests passing** |
| Workspace typecheck | `pnpm typecheck` | **PASS** (74/74 tasks) |
| Sandbox strict typecheck | `pnpm --filter ax-sandbox exec tsc --noEmit` | **PASS** (0 errors) |
| Workspace lint | `pnpm lint` | **PASS** (0 errors) |
| Bin validation | `pnpm validate:bins` | **PASS** |
| ESM-only policy | `pnpm validate:esm-only` | **PASS** (42 packages) |
| Package exports (`publint` + `attw`) | `pnpm validate:package-exports` | **PASS** (41 public packages) |
| Production bundle-size & zero-AX-bleed | `pnpm validate:bundle-size` | **PASS** (`router-leaf`: 33.6 kB, `di-leaf`: 39.4 kB, `edge-core-router`: 108.4 kB / 111.0 kB max, `node-root`: 122.1 kB / 126.0 kB max) |
| AX error guardrail | `pnpm validate:ax-errors` | **PASS** (498 source files, 0 violations) |
| Manifest composition | `pnpm validate:manifest-composition` | **PASS** (42 packages) |
| Package registry parity | `pnpm validate:package-registry` | **PASS** (41/41 packages) |
| Custom lint rules | `pnpm validate:lint-rules` | **PASS** (5/5 tests) |
| Documentation links | `pnpm validate:doc-links` | **PASS** (4,653 links across 625 files) |
| Build plugins | `pnpm validate:build-plugins` | **PASS** (9/9 tests) |
| Changeset baselines | `pnpm validate:changeset-baselines` | **PASS** (3 packages across 2 changesets) |
| Hot-path fences | `pnpm validate:hot-path-fences` | **PASS** (4 fences) |
| AX artifacts sync | `pnpm artifacts:ax:check` | **PASS** (89 files up to date) |
| Docs sync | `pnpm docs:sync:check` | **PASS** |
| Release-state guard | `pnpm verify:release-state` | **PASS** (45 workspace packages) |
| Isolated 18-package `.tgz` consumer E2E | `pnpm pack` → `/tmp` unpack → Node runtime + packed CLI + 3 scaffold styles | **PASS** (`LEAK_VIOLATIONS=0`, `RUNTIME_6_FIXES_E2E=PASS`) |
| `apps/benchmark` private test suite | `pnpm turbo run test --concurrency=1 --force` | **FAIL (pre-existing `W89-B01`)** — `791/792`, unused `pathToFileURL` in `apps/benchmark/suites/ax-eval/probes.mjs:5:25` |

---

## 12. Blocked & Environment-Dependent Checks

### 1. Interactive TTY Verification (`BLOCKED`)

- **Reason:** Inside this sandbox, `pty.openpty()` raises `OSError('out of pty devices')`; no pseudo-terminal is available. Non-TTY tests do not substitute for interactive TTY verification.
- **Exact manual maintainer verification steps:**
  ```bash
  # 1. Interactive create-nextrush wizard (verify arrow keys, prompts, Ctrl-C cancellation, and final scaffold)
  node packages/create-nextrush/bin/create-nextrush.js /tmp/nr-tty-check

  # 2. Interactive nextrush dev hot-reload & clean Ctrl-C shutdown
  cd examples/ax-sandbox
  npx nextrush dev
  # While running: edit a route file -> verify hot reload; press Ctrl-C -> verify clean exit without orphan process
  ```

### 2. Multi-Runtime Live Conformance (Deferred to Wave 9)

- Adapter unit/mocked tests pass on Node (`@nextrush/adapter-bun`: 117, `@nextrush/adapter-deno`: 110, `@nextrush/adapter-edge`: 121, `@nextrush/adapter-serverless`: 99, `@nextrush/adapter-conformance`: 1,165), and `create-nextrush` runs real `deno check`.
- Full live-runtime HTTP conformance execution on Bun, Deno, Cloudflare Workers/Edge, and AWS Lambda is **not** claimed here and remains scoped to Wave 9.

---

## 13. Remaining Risks & Maintainer Decisions

1. **Maintainer decision (carried from Wave 8.6):** Decide whether diagnostic code `NR_CHECK_SCOPE_BUBBLED` stays as-is or aligns to `NR_DI_SCOPE_BUBBLED` before locking v4.4 public AX error contracts.
2. **Accepted non-blocking risks:**
   - `W89-D01`: `nextrush` CLI expects to run from the app root (or with an explicit entry argument) rather than walking parent directories from nested `src/` folders.
   - `W89-I01`: Parallel CI runs may occasionally trigger the 12 ms event-loop-delay threshold in `load-shedding.test.ts` or port contention in `adapter-bun` `graceful-shutdown.test.ts`; consider relaxing `maxEventLoopDelayMs` slightly and using port `0` in a follow-up test-hygiene PR.
   - `W89-B01`: Pre-existing unused import in private `apps/benchmark/suites/ax-eval/probes.mjs` breaks unfiltered `pnpm test`.

---

## 14. Exact Next Actions & Pre-Publish Release Checklist

- [ ] Review the 6 Wave 8.9 fixes via `git diff` and commit them in logical groups (leaving `.agents/` untouched).
- [ ] (Recommended) Remove the unused `pathToFileURL` import in `apps/benchmark/suites/ax-eval/probes.mjs:5` so root `pnpm test` passes `87/87` tasks cleanly.
- [ ] Run the manual interactive TTY smoke checks from Section 12 on a local terminal (`create-nextrush` wizard + `nextrush dev` reload & Ctrl-C).
- [ ] Record maintainer decision on `NR_CHECK_SCOPE_BUBBLED` vs `NR_DI_SCOPE_BUBBLED`.
- [ ] Push local commits (`feat/ax-first-platform`) and verify CI pipeline green.
- [ ] Proceed with npm publishing workflow (`pnpm release:check` → `pnpm release`) once the above checks pass, and schedule Wave 9 for live Bun/Deno/Edge/Lambda conformance.

---

## 15. Evidence References

- **Fixes & regression tests:**
  - `packages/stream/src/run.ts`, `packages/stream/src/__tests__/stream.test.ts` (`W89-001`)
  - `packages/errors/src/middleware.ts`, `packages/errors/src/__tests__/middleware.test.ts` (`W89-002`)
  - `packages/create-nextrush/src/templates/{functional,class-based,full}.ts`, `packages/create-nextrush/src/__tests__/{generator,unified-app-idiom,ax-scaffold-split,deno-check-real}.test.ts` (`W89-003`)
  - `packages/core/src/{application-boot,application,lifecycle,route-mount}.ts`, `packages/core/src/__tests__/lifecycle-reboot.test.ts` (`W89-004`)
  - `packages/core/src/ax/queries.ts`, `packages/core/src/__tests__/ax-explain-and-doctor-regressions.test.ts` (`W89-005`)
  - `packages/core/src/ax/runtime.ts`, `packages/core/src/__tests__/ax-engine.test.ts` (`W89-006`)
- **Pre-existing benchmark baseline issue:** `apps/benchmark/suites/ax-eval/probes.mjs:5:25`, `apps/benchmark/src/__tests__/core/lint-guard.test.js:19`.
- **Parallel test contention references:** `packages/adapters/node/src/__tests__/load-shedding.test.ts:24`, `packages/adapters/bun/src/__tests__/graceful-shutdown.test.ts`.
