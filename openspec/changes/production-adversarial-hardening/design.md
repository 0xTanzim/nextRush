# Design

## Context

See `proposal.md` — Why for the measured baselines and motivation, and the four capability deltas
for the observable contracts. The relevant current state established during exploration:

- The coverage gate is real: `scripts/check-coverage.ts` runs each package's `vitest run
  --coverage --coverage.reporter=json-summary` and applies `≥90% lines / ≥85% branches`.
- The uncovered branches are not random: they concentrate in failure paths (`error-handler.ts`,
  `observe.ts`, `otlp-json.ts`, `otlp-protobuf.ts`, `cls/store.ts`, `events/emitter.ts`,
  `nextjs/index.ts`, profiler drivers).
- `@nextrush/core` already contains `finishErrorResponse`, which catches a throwing default error
  responder, and adapters already have a last-resort `commitDefaultUnanswered`. The confirmed
  defect is therefore not a hang; it is **loss of the structured error contract** when
  `NextRushError.details` contains `BigInt` or a circular reference.
- `@nextrush/di` exposes `instanceVisitor` as a production seam consumed by
  `packages/class/src/module-bootstrap.ts` (`createServiceTracingVisitor`), so its uncovered
  matrix is a missing adversarial surface, not dead code.
- `@nextrush/profiler/src/edge.ts` is the `workerd`/`edge-light` package entry
  (`package.json` conditional exports), and `deno-v8`/`bun-jsc` are real runtime drivers; their
  Node-test coverage gap is a capability-injection gap, not dead code.
- `@nextrush/telemetry`'s `w3c-codec.ts` guards `typeof globalThis.crypto === 'undefined'`; on the
  supported matrix (Node ≥22, Bun, Deno, workerd) `crypto.getRandomValues` always exists.

## Goals / Non-Goals

**Goals**

- Raise the ten packages above `90% lines / 85% branches` by exercising real failure contracts,
  not by padding.
- Fix the one confirmed production defect with Red-Green-Refactor.
- Delete only code proven unreachable on the supported runtime matrix, with `rg` evidence.
- Keep every behavioral guarantee expressed in the spec deltas, not only in tests.

**Non-Goals**

- No change to `LINE_THRESHOLD`, `BRANCH_THRESHOLD`, or `KNOWN_BELOW_THRESHOLD`.
- No new capability folder; no change-shaped spec stub.
- No broad rewrite, no public API change, no release/deploy, no `git push`.
- No test that only raises a counter without asserting an invariant.

## Decisions

### D1 — Treat coverage as a byproduct of adversarial contracts

Every package starts from its measured uncovered branch map and maps each hotspot to a
documented production failure class. A hotspot with no defensible failure contract is either
deleted (if unreachable) or left uncovered and disclosed — it is never "hit" with an `as any`
contortion. This is why the spec deltas are written first: tests implement the stated invariant.

### D2 — Per-wave isolated commits, strictly sequential

Each wave ends with its own coverage/typecheck/lint gate and a local commit. Wave `N+1` starts
only after Wave `N` is green. This bounds blast radius and keeps the CPU capped (`--maxWorkers=2`,
`--threads 2`, `--concurrency=2`).

### D3 — Fix the error-serialization defect at the responder boundary

`writeDefaultErrorResponse` currently hands `NextRushError.toJSON()` (which includes raw
`details`) to `ctx.json()`. The fix belongs at the serialization boundary, not in `@nextrush/errors`
and not in each adapter: coerce hostile detail values into a JSON-safe form (BigInt → string,
circular → marker, throwing getter/`toJSON` → contained marker) before committing. Alternative
considered: make every adapter's `json()` defensive — rejected because it duplicates the rule per
adapter and would not fix callers of the shared responder.

### D4 — Inject runtime capabilities instead of branching on runtime identity

Profiler drivers already accept dependency-injection parameters (`createSession`, `loadJsc`,
`getDeno`). Tests exercise Deno/Bun/edge paths by injecting those dependencies under Node, which
matches the framework's capability-negotiation architecture and avoids runtime-name branching.

### D5 — Delete dead code only behind a matrix proof

A branch is deleted only when (a) `rg` shows no caller/override, and (b) the supported runtime
matrix guarantees the condition. Otherwise it is retained and disclosed as low-value debt.

## Web-Research Bug-Parity Matrix

### Wave 1 — DI & Class Runtime

| Ecosystem evidence | Failure class | Uncovered NextRush hotspot | Durable invariant |
|---|---|---|---|
| NestJS `#18181` — one-sided `forwardRef` request-scoped provider hangs | cycle + request-scope | `di/compiler.ts` 341–360, `di/route-planner.ts` 320–338 | ordered `CircularDependencyError`, no hang |
| NestJS `#17870`, `#5778` — 3+ provider cycles / request-scoped cycles | multi-node cycles | `di/graph-analyzer.ts` 188–225 | exact cycle path |
| CVE-2023-30857 — metadata prototype pollution | prototype pollution | `di/metadata.ts` 155–167, token maps | hostile tokens stay opaque map keys |
| V8 `SuppressedError` / `using` semantics | disposal double-fault | `di/lifecycle.ts` 146–230 | both errors preserved, reverse-topo |
| NestJS `#2663`, `#1003` — route override/conflict | duplicate routes | `class/route-compiler.ts` 706–781 | conflict diagnosed, not silently overwritten |
| NestJS `#228`, commit `816bf48` — inherited controller decorators/filters | metadata inheritance bleed | `class/module-bootstrap.ts` 172–312, `provider-tracing.ts` 56–148 | sibling subclasses isolated |

### Wave 2 — Core & CLS

| Ecosystem evidence | Failure class | Uncovered NextRush hotspot | Durable invariant |
|---|---|---|---|
| Fastify `#3994`, `#4908`, `GHSA-3qgw-9275-xf8w` — `ERR_HTTP_HEADERS_SENT` after timeout/hooks | post-commit double send | `core/application-pipeline.ts` 40–80 | committed response preserved, no second send |
| Bun `77afa71`, Node `dc318f2` — HEAD/204/304 body + Content-Length | payload leakage | `core` response helpers / adapter finalizers | bodyless statuses, HEAD parity |
| Node `BigInt`/circular `JSON.stringify` behavior | error-path serialization | `core/error-handler.ts` 54–79 | structured 4xx survives hostile details |
| Node `#41285`, `#33723`, `#66906`, Jest `#13653` — ALS context loss/`enterWith` | context bleed | `cls/store.ts` 160–585 | exact per-flow isolation |
| Node async_context “Context loss” docs | inactive-store behavior | `cls/store.ts` 468–505 | documented fallback, no stale store |

### Wave 3 — Telemetry & OTel

| Ecosystem evidence | Failure class | Uncovered NextRush hotspot | Durable invariant |
|---|---|---|---|
| CVE-2025-27513, `GHSA-xcq7-p3pf-p88h`, CVE-2026-126360, CVE-2026-114603 — unbounded `tracestate` / ReDoS | W3C smuggling / DoS | `telemetry/core/w3c-codec.ts` 290–345 | bounded parse, no throw |
| W3C trace-context header format — version/ID/flags rules | malformed traceparent | `w3c-codec.ts` 125–165 | fresh local context on invalid input |
| OTel cardinality overflow (plan baseline) | metric explosion | `telemetry/core/cardinality-guard.ts` 82–129 | overflow bucket + counter |
| SPSC ring drop accounting | backpressure | `telemetry/worker/spsc-ring.ts` 71–366 | drop-once, non-blocking |
| opentelemetry-js `#6220`, `#7328`, spec `#3314`, OTLP 1.11.1 | 429/503 retry storm | `otel/transport/otlp-http.ts`, `otel/sink.ts` 250–340 | bounded retry, partial-success accounting |
| OTLP non-finite encoding | invalid payload | `otel/codec/otlp-json.ts` 138–143, `otlp-protobuf.ts` | valid payload, no unhandled rejection |

### Wave 4 — Profiler & Logger

| Ecosystem evidence | Failure class | Uncovered NextRush hotspot | Durable invariant |
|---|---|---|---|
| Node `#16852` — double inspector connect crash | session race | `profiler/drivers/node-v8.ts` 137–209 | single-flight capture |
| Node `#10858` — inspector already running | double connect | `profiler/drivers/node-v8.ts` 142–159 | structured unsupported result |
| Node inspector docs — reconnect loses agent state | stop/start lifecycle | `profiler/handler.ts`, `watchdog.ts` 165–230 | deterministic stop/shutdown |
| Pino `#521`, `#562`, `#480`, `#1623`, commit `ab18ad9`, `redact#37`, `#19` | redaction bypass | `logger/index.ts` 81–120 | nested/array/mixed-case redaction |
| `JSON.stringify` hostile payloads | logging crash | `logger/index.ts` 199–228, 291–297 | bounded, parseable record |

### Wave 5 — Events & Next.js

| Ecosystem evidence | Failure class | Uncovered NextRush hotspot | Durable invariant |
|---|---|---|---|
| Node `events` docs, `#46192`, commit `36207c6` — `off`/`once` during `emit` | listener mutation | `events/emitter.ts` 95–328, 425–478 | at-most-once, siblings run |
| Node `events` sync dispatch — `AggregateError`/async rejection | error isolation | `events/emitter.ts` 180–226, 440–478 | later listeners run |
| Next.js `#87140` — `trailingSlash` | catch-all normalization | `nextjs/index.ts` 59–67 | normalized path/params |
| Next.js route.js docs — `params` promise/body | body + params | `nextjs/index.ts` 97–140, `boot.ts` | consumed/empty body safe |
| next-auth `#13526` — empty/malformed JSON body | request body | `nextjs/index.ts` handler path | defined error, no hang |
| Vercel catch-all `#4915` | optional catch-all | `nextjs/index.ts` 59–67 | parity with direct requests |

## Dead Code & Unreachable Branch Audit

`rg` was run over `packages/` and `apps/` excluding `dist/` and `coverage/`.

| Location | Decision | `rg` / matrix rationale |
|---|---|---|
| `packages/telemetry/src/core/w3c-codec.ts:68–70` (`hasCrypto` guard) and `:203–209` (`else { Math.random … }`) | **DELETE** | `rg "Math.random" packages/telemetry/src` returns only this block. `ensurePoolBytes` only returns `-1` when `byteLength > CSPRNG_POOL_BYTES` or crypto is absent; on the supported matrix (Node ≥22, Bun, Deno, workerd) `globalThis.crypto.getRandomValues` is always present. Replace the conditional with an unconditional `crypto.getRandomValues` call; add a runtime-matrix assertion test that fails if `crypto.getRandomValues` is absent. |
| `packages/di/src/lifecycle.ts:5` and `:8` — `typeof Symbol !== 'undefined'` conjunct | **RETAIN** | `rg "typeof Symbol !== 'undefined'" packages` returns only these two lines. The conjunct is always true on the supported matrix, but removing it yields no measurable benefit and touches a safety guard; recorded as low-value debt. |
| `packages/telemetry/src/core/w3c-codec.ts:56–65` `formatBytesFallback` | **RETAIN** | Reachable where `Uint8Array.prototype.toHex` is absent (e.g. Node 22). `rg "formatBytesFallback"` shows it is the sole fallback used at lines 179/189/198/219. |
| `packages/otel/src/compress/gzip.ts:53–92` `compressWithStream` | **RETAIN** | Required on Edge where `node:zlib` is unavailable; `rg` shows it is the only non-node compression path. |
| `packages/profiler/src/edge.ts:13–15` `selectProfilerDriver` | **RETAIN** | `package.json` maps `workerd`/`edge-light` to `dist/edge.js`; `tsdown` builds `src/edge.ts`. Real entry point, not dead. |
| `packages/profiler/src/drivers/{deno-v8,bun-jsc}.ts` | **RETAIN** | Real runtime drivers selected by the registry; uncovered only because Node tests do not inject their capabilities. |

No other branch is marked for deletion. Uncovered branches without a deletion decision are
`MISSING_ADVERSARIAL_CASE` or `REAL_BUG` and are handled by tests/fixes.

## Adversarial & TDD Strategy

### Assertion vocabulary (no hollow checks)

- Exact status codes and exact error `.code` strings.
- Execution-order traces recorded into an array and asserted with `toEqual`/`toBe`.
- Disposal counts and `toBe`/`not.toBe` reference identity.
- `SuppressedError` instance checks with both `.error` (disposal) and `.suppressed` (primary).
- No `toBeDefined()`, `not.toThrow()`, or `toBeTruthy()` used as the only evidence.

### Concurrency contract

Where the module owns async state/lifecycle (DI request scopes, CLS, telemetry SPSC/queues,
sinks, logger child bindings, events, adapter streams), tests run 20–50 concurrent
`Promise.all` flows with non-monotonic timer/microtask delays and assert per-flow exact values.

### Red-Green-Refactor plan

1. **RED — error-payload serialization (`@nextrush/core`)**
   - Test: a `NextRushError` with `status: 400`, `expose: true`, and `details: { big: 10n,
     loop: circular }` flows through `writeDefaultErrorResponse`.
   - Observe: `ctx.json` throws, `finishErrorResponse` catches, the adapter commits a bodyless
     400 / generic 500.
   - Run it and confirm it fails for that reason before touching production code.
2. **GREEN** — coerce hostile detail values to JSON-safe forms at the responder boundary; keep
   `details` intact for normal payloads. Test asserts exact `400`, JSON content type, and the
   preserved error `code`.
3. **REFACTOR** — keep the coercion helper private and single-purpose; no broad catch.
4. **Candidate bugs** — OTel IPv6-mapped private-target blocking, profiler overlapping capture,
   logger `hasQueryParams`: write the failing test first; fix only if it fails. If the current
   behavior is already correct, convert the test into a regression guard and record “no defect”.

### Coverage as byproduct

After each wave, `vitest run --coverage --maxWorkers=2` must show `≥90% lines / ≥85% branches`.
If a package is still short, the remaining hotspot is re-triaged; thresholds are never touched.

## Resource & Lifecycle Guardrails

- `vitest --maxWorkers=2`; `oxlint --threads 2`; `turbo --concurrency=2`. One heavy job at a time.
- Never run packages in parallel for coverage.
- After each wave: kill/verify no live vitest/turbo/server processes; remove generated
  `coverage/` and `.vitest/` artifacts.
- `AGENTS.md` zero-comment gate: inspect `git diff` for every touched file; no narration comments,
  TODOs, debug `console.log`, or temp files.
- Commit locally per wave with a focused message. **No `git push`**, no history rewrite.
- Preserve unrelated pre-existing work (`pnpm-workspace.yaml`, concurrent OpenSpec archive/sync
  changes) untouched.

## Risks / Trade-offs

- [Coverage still short after real tests] → re-triage the hotspot; never add padding or lower
  thresholds. Disclose remaining debt.
- [Error-payload fix changes emitted body shape] → keep normal `details` byte-identical; only
  hostile values are coerced. Assert both normal and hostile cases.
- [Dead-code deletion breaks an unsupported runtime] → gate deletion behind a runtime-matrix
  assertion; revert inside the wave if any conformance signal fails.
- [Flaky concurrency tests] → use deterministic non-monotonic delays and exact per-flow keys;
  avoid wall-clock thresholds.
- [Per-wave commits accumulate] → keep each wave commit independently revertible; no push.

## Migration Plan

No deployment or data migration. Work is local-only on `feat/http-query-method`. Rollback for any
wave is `git revert` of that wave's local commit. The only production-code deletion
(`w3c-codec.ts`) is behind a matrix assertion and can be reverted independently.

## Open Questions

- Whether to delete the low-value `typeof Symbol !== 'undefined'` conjuncts in
  `di/lifecycle.ts` (no behavioral need). Deferrable; does not change specs, approach, or tasks.
