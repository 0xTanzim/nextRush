# Proposal

## Why

`scripts/check-coverage.ts` currently fails against the unchanged `≥90% lines / ≥85% branches`
thresholds for ten published packages. These are the exact values measured in the explore session,
using `vitest run --coverage --maxWorkers=2` per package:

| Package | Lines | Branches | Deficit |
| --- | ---: | ---: | ---: |
| `@nextrush/di` | 95.36% | 83.59% | 1.41 pts |
| `@nextrush/class` | 92.34% | 84.21% | 0.79 pts |
| `@nextrush/core` | 90.84% | 83.37% | 1.63 pts |
| `@nextrush/cls` | 86.00% | 76.47% | 8.53 pts |
| `@nextrush/telemetry` | 87.61% | 76.92% | 8.08 pts |
| `@nextrush/otel` | 86.95% | 69.63% | 15.37 pts |
| `@nextrush/profiler` | 85.93% | 76.39% | 8.61 pts |
| `@nextrush/logger` | 89.53% | 82.54% | 2.46 pts |
| `@nextrush/events` | 86.20% | 78.04% | 6.96 pts |
| `@nextrush/adapter-nextjs` | 92.92% | 77.41% | 7.59 pts |

`LINE_THRESHOLD = 90` and `BRANCH_THRESHOLD = 85` in `scripts/check-coverage.ts` MUST remain
untouched, and **zero** packages may be added to `KNOWN_BELOW_THRESHOLD`. The uncovered branches
concentrate on failure paths that mature frameworks ship and defend: DI teardown double-faults,
controller metadata inheritance bleed, hostile error-payload serialization, AsyncLocalStorage
context bleed, W3C propagation attacks, redaction bypasses, event-listener mutation, and Next.js
catch-all/abort handling. Coverage is therefore evidence of missing adversarial hardening, not a
number to pad. The change matters because these are the failures that become production incidents:
a hung shutdown, a structured 400 turned into a bodyless response, a leaked tenant context, an
unbounded `tracestate` parse, a PII-bearing log line, or a double-connected inspector session.

This is a planning artifact. No source, test, threshold, or configuration file changes until a
separate apply request is approved.

## What Changes

Work is split into five strictly sequential waves of two packages. Every package follows the same
mandatory workflow: baseline audit → real-world incident research → branch triage (`DEAD_CODE` /
`REAL_BUG` / `MISSING_ADVERSARIAL_CASE`) → zero-comment sweep → capped verification gate → local
commit. Wave `N+1` MUST NOT start until Wave `N` passes its full gate.

### Wave 1 — Dependency Injection & Class Runtime

**`@nextrush/di`** — failure categories: circular `forwardRef` graphs, request-scope disposal
leaks, `SuppressedError` double faults, prototype-pollution token smuggling. Web-researched:
NestJS `#18181` (one-sided `forwardRef` request-scoped hang), `#17870` (3+ provider cycle
undetected), `#5778` (request-scoped provider in a cycle); CVE-2023-30857 (metadata prototype
pollution); V8 `SuppressedError`/`using` disposal semantics.
Hardening: 3–5 node and figure-8/diamond cycles; request-scoped `[Symbol.asyncDispose]` plus
handler throw preserving both errors and reverse-topological disposal; bounded
`shutdown({ timeout })` with a hanging hook and a throwing hook while remaining hooks still run;
`__proto__`/`constructor`/`prototype`/`toString` token isolation. `[DEAD_CODE]`: none confirmed
by `rg`; the `SYM_DISPOSE`/`SYM_ASYNC_DISPOSE` environment guards (`lifecycle.ts:4–19`) are
unreachable on Node≥22/Bun/Deno and remain a low-value deletion candidate only.

**`@nextrush/class`** — failure categories: sibling subclass metadata/route bleed, duplicate-route
silent overwrite, exception-stage ordering. Web-researched: NestJS `#2663`, `#1003` (route
override/conflict), `#228` (inherited controller decorators), commit `816bf48` (inherited
request-scoped filters); NestJS route-conflict detection release note.
Hardening: sibling `@Controller` subclasses prove zero metadata bleed; strict stage trace for
`Error` and non-`Error` throws (`'boom'`, `null`, `42`) and post-handler interceptor cleanup;
50 concurrent `Promise.all` requests with non-monotonic delays. `[DEAD_CODE]`: none confirmed.

### Wave 2 — Core Lifecycle & Async Context

**`@nextrush/core`** — failure categories: post-response/double-commit throws, `HEAD`/`204`/`304`
payload leakage, hostile error-payload serialization, abort-signal leaks. Web-researched: Fastify
`#3994`, `#4908`, advisory `GHSA-3qgw-9275-xf8w` (`ERR_HTTP_HEADERS_SENT` after timeout); Hono
node-server `#288`; Bun commit `77afa71` (HEAD/204/304 null body and `Content-Length`); Node
commit `dc318f2`.
Hardening: post-`json()`/`send()`/stream-commit throw containment; body suppression and `HEAD`
`Content-Length` parity for `HEAD`/`204`/`304`; invalid status and CRLF/illegal header rejection
before commit; error responder surviving `BigInt`/circular/throwing-getter payloads; mid-flight
abort plus `app.close()` drain. `[REAL_BUG]`: `writeDefaultErrorResponse` → `ctx.json()` can throw
on a `NextRushError.details` payload containing `BigInt` or a circular reference, turning a
structured 4xx into a bodyless response; fix under Red-Green-Refactor. `[DEAD_CODE]`: none.

**`@nextrush/cls`** — failure categories: ALS context loss and cross-tenant bleed. Web-researched:
Node `#41285`, `#33723` (EventEmitter ALS), `#66906` (v24 webstreams regression), Jest `#13653`
(`enterWith`), Node async_context “Context loss” docs.
Hardening: 50+ concurrent jittered flows with exact key isolation; nested scope mutation and
rejection leaving the outer scope untouched; read/write/bind outside any active store.
`[DEAD_CODE]`: none; slotCount 3/4 are reachable with 3/4 declared keys.

### Wave 3 — Telemetry Engine & OpenTelemetry Bridge

**`@nextrush/telemetry`** — failure categories: metric cardinality explosion, W3C header smuggling,
SPSC overflow, sink shutdown hangs. Web-researched: CVE-2025-27513 (unbounded `tracestate` DoS),
`GHSA-xcq7-p3pf-p88h`, CVE-2026-126360 (ReDoS), CVE-2026-114603; W3C trace-context header format.
Hardening: hostile `traceparent`/`tracestate`/`baggage` (invalid version `ff`, all-zero IDs,
oversized values, prototype keys) rejected or bounded without throwing; SPSC saturation with
accurate drop counters and a non-blocking hot path; three sinks where one throws, one hangs past
the timeout, and one resolves with bounded isolation; `sample: 0` plus ignored routes proving zero
`ctx._cold` materialization. `[DEAD_CODE]`: delete the crypto-absence fallback at
`core/w3c-codec.ts:203–209` (unreachable on every supported runtime; `rg` shows no override).

**`@nextrush/otel`** — failure categories: cold-start dropped spans, 429/503 retry storms,
non-finite metric serialization, partial batch rejection. Web-researched: opentelemetry-js `#6220`,
`#7328` (transient retry), specification `#3314` (429/502/503/504), OTLP 1.11.1 `Retry-After`.
Hardening: cold-start requests racing lazy `TELEMETRY_FLUSH_KEY` without dropped spans; 429/503/
malformed-JSON/abort with bounded retry/drop and no unhandled rejections; non-finite attributes
and oversized-attribute truncation; circuit-breaker half-open single-flight and partial-success
accounting. `[DEAD_CODE]`: none; the Edge `CompressionStream` path is real and stays.

### Wave 4 — Production Profiler & Structured Logger

**`@nextrush/profiler`** — failure categories: inspector session double-connect, overlapping
start/stop, heap-snapshot OOM, unsupported-runtime degradation. Web-researched: Node `#16852`
(double inspector connect crash), `#10858` (inspector already running), Node inspector docs
(`connect()` required; reconnect loses agent state).
Hardening: concurrent `start()`/`stop()`, stop-without-start, duplicate triggers, shutdown while
profiling; invalid sampling intervals/duration budgets; injected `createSession` failures and
unsupported capabilities degrading without throwing on request paths. `[DEAD_CODE]`: none;
`edge.ts` is the real `workerd`/`edge-light` entry and each runtime driver is reachable.

**`@nextrush/logger`** — failure categories: PII/JWT redaction bypass, hostile payload
serialization crash, stream backpressure/error handling. Web-researched: Pino `#521`, `#562`,
`#480`, `#1623` (redaction paths, nested objects, hyphens), commit `ab18ad9` (`__proto__`-safe
redaction shape), `redact#37`, `#19` (wildcard overlap/gaps).
Hardening: circular graphs, `BigInt`, throwing `toJSON`/getters, `Symbol` keys and `__proto__`
payloads; deep/array/mixed-case redaction; log-level filtering; 50-request child-logger binding
isolation; destination error/backpressure. `[DEAD_CODE]`: none.

### Wave 5 — Event System & Next.js Adapter

**`@nextrush/events`** — failure categories: listener-array mutation during `emit`, uncaught async
listener rejection, wildcard DoS, listener leaks. Web-researched: Node `events` docs (synchronous
dispatch, `once` semantics), Node `#46192` (`prepend*`), commit `36207c6` (`once` docs), and the
documented `off()`-during-`emit` behavior.
Hardening: add/remove/once listeners during sync and async `emit` without skipping siblings or
looping; listener #1 throws synchronously while #2 rejects asynchronously and #3 still runs;
wildcard/namespace boundaries, max-listener enforcement, abort/unsubscribe cleanup.
`[DEAD_CODE]`: none.

**`@nextrush/adapter-nextjs`** — failure categories: locked/pre-used `Request` body, optional
catch-all normalization, stream cancellation, multi-`Set-Cookie` splitting, spoofed
`x-forwarded-for`. Web-researched: Next.js `#87140` (`trailingSlash`), route.js docs (`params`
promise, request body), next-auth `#13526` (empty/malformed JSON body), Vercel catch-all `#4915`.
Hardening: `undefined`/`[]`/`['a','b']`/URL-encoded `%2F`/trailing-slash catch-all params that
preserve routing contracts; pre-consumed and empty bodies; mid-stream cancellation; multi-
`Set-Cookie` preservation; trusted vs untrusted proxy-hop resolution; malformed URL/header
resilience. `[DEAD_CODE]`: none.

## Capabilities

### New Capabilities

None. Every behavior belongs to an existing durable capability; change-shaped spec folders are
forbidden.

### Modified Capabilities

- `core-middleware`: strengthens class-runtime stage ordering under non-`Error` throws and adds
  durable guarantees for DI graph disposal, ambient request-context isolation, and event-dispatch
  failure isolation.
- `runtime-adapter-contract`: strengthens “a request is never left unanswered” with hostile
  error-payload serialization and adds body-suppression/header-grammar rejection guarantees.
- `observability`: strengthens bounded transport saturation and adds hostile W3C propagation
  rejection, bounded sink-shutdown isolation, OTLP retry/non-finite handling, profiler
  single-flight degradation, and logger redaction/serialization guarantees.
- `web-adapters`: adds Next.js App Router catch-all, body, cancellation, multi-`Set-Cookie`, and
  proxy-trust parity to the existing Next.js bridge contract.

## Non-Negotiable Constraints & Forbidden Anti-Patterns

Any of the following is an instant rejection and MUST be reverted:

1. **Happy-path/toy padding** — no “hello world”, single-valid-input, or getter/setter tests
   written only to touch lines. Test compound failures, races, malformed/hostile inputs,
   cancellation, backpressure, and state corruption.
2. **Weak/hollow assertions** — no `toBeDefined()`, `not.toThrow()`, `toBeTruthy()`, or snapshot
   dumps alone. Assert exact HTTP status, exact error class and `.code`, `SuppressedError`,
   execution-order traces, disposal counts, and `toBe`/`not.toBe` identity.
3. **Mocking away the bug surface** — do not mock the router, DI container, ALS store, stream, or
   adapter internals in integration/concurrency tests. Use the real runtime, real timers, real
   `Promise.all` contention, and real failing/hanging callbacks.
4. **Gaming coverage or rules** — no edits to `scripts/check-coverage.ts`, no additions to
   `KNOWN_BELOW_THRESHOLD`, no threshold lowering, no `/* v8 ignore */`, `@ts-ignore`,
   `@ts-expect-error`, `oxlint-disable`, `.skip`, `.todo`, or equivalent suppressions.
5. **Testing impossible/dead code** — no `as any` contortions to reach unreachable branches.
   Audit all callers with `rg`; delete confirmed dead branches instead.
6. **Skipping web research** — every package MUST cite real ecosystem issues/CVEs/post-mortems
   before adding tests.
7. **Sequential-only async tests** — where the module owns async state, lifecycle, queues, or ALS,
   run 20–50+ concurrent `Promise.all` interleavings with non-monotonic delays.
8. **Silent edits/comment clutter** — zero narration comments, TODOs, debug `console.log`, or temp
   files; enforce `AGENTS.md` zero-comment policy and inspect `git diff`.
9. **CPU saturation/zombie processes** — strict caps: `vitest --maxWorkers=2`,
   `oxlint --threads 2`, `turbo --concurrency=2`; one heavy job at a time; terminate every child
   process/server after each wave.
10. **Unauthorized push/remote ops** — strictly local. **NO `git push`**, no `gh`, no `npm publish`,
    no history rewrite (`reset --hard`, `rebase`) at any point.

## Impact

- **Affected packages:** `@nextrush/di`, `@nextrush/class`, `@nextrush/core`, `@nextrush/cls`,
  `@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler`, `@nextrush/logger`,
  `@nextrush/events`, `@nextrush/adapter-nextjs`.
- **Public surfaces:** no planned breaking API change; behavioral guarantees tighten. The one
  confirmed defect fix (error-payload serialization) preserves the documented status/body contract.
  Any signature or error-code change discovered during apply MUST be recorded as **BREAKING**
  before implementation.
- **Runtimes:** Node, Bun, Deno, Edge/Workers, and serverless boundaries as each package declares.
- **Gates:** per-wave `vitest --coverage --maxWorkers=2`, `typecheck`, `oxlint --threads 2`; final
  `turbo run verify --concurrency=2`, all seven `validate:*` scripts, and
  `bun scripts/check-coverage.ts` at exit 0.
- **Non-goals:** no threshold or exclusion change; no broad rewrite; no new capability; no remote
  publication; no implementation in this proposal phase.
